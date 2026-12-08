from __future__ import annotations

import os
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

fs = pytest.importorskip("google.cloud.firestore")

EMULATOR_HOST = os.environ.get("FIRESTORE_EMULATOR_HOST")
pytestmark = pytest.mark.skipif(not EMULATOR_HOST, reason="FIRESTORE_EMULATOR_HOST not set")

NOW = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)


def _client() -> fs.Client:
    return fs.Client(project="agentupi-test")


def _clear(client: fs.Client) -> None:
    for col in [
        "payments",
        "ledger",
        "audit",
        "idempotency",
        "daily",
        "velocity",
        "policies",
        "payees",
        "agents",
        "vault",
        "counters",
        "agent_tokens",
        "rate_limits",
    ]:
        for doc in client.collection(col).stream():
            doc.reference.delete()


def _seed(client: fs.Client) -> None:
    client.collection("vault").document("main").set(
        {"status": "ACTIVE", "balance_paise": 200000, "held_paise": 0, "policy_version": 1, "updated_at": NOW}
    )
    client.collection("policies").document("1").set(
        {
            "max_per_txn_paise": 50000,
            "approval_above_paise": 30000,
            "daily_limit_paise": 120000,
            "allowed_categories": ["food", "groceries", "dev-tools"],
            "payee_mode": "ALLOWLIST",
            "velocity_max": 5,
            "velocity_window_s": 120,
            "auto_freeze_on_velocity": True,
            "created_at": NOW,
            "created_by": "owner@example.com",
        }
    )
    for vpa, name, cat in [
        ("chai.corner@oksim", "Chai Corner", "food"),
        ("grocer.mart@oksim", "Grocer Mart", "groceries"),
        ("domainhub@okaxis", "DomainHub", "dev-tools"),
    ]:
        client.collection("payees").document(vpa).set({"display_name": name, "category": cat, "listed": True})
    client.collection("agents").document("agt_demo").set(
        {"name": "Demo Agent", "budget_daily_paise": None, "revoked_at": None, "created_at": NOW, "last_used_at": None}
    )
    client.collection("counters").document("ledger").set({"next_seq": 0})
    client.collection("counters").document("audit_head").set({"seq": 0, "hash": "0" * 64})


@pytest.fixture()
def db() -> fs.Client:
    client = _client()
    _clear(client)
    _seed(client)
    return client


def make_client(db: fs.Client) -> TestClient:
    from app.main import create_app

    app = create_app()
    app.state.db = db
    app.state.now = NOW
    app.state.settings.demo_mode = True
    app.state.settings.dashboard_origin = "http://localhost:5173"
    app.state.owner_verify = lambda token, check_revoked=False: {
        "uid": "owner1",
        "email": "owner@example.com",
        "email_verified": True,
        "owner": True,
        "auth_time": int(NOW.timestamp()),
    }
    return TestClient(app)


def headers() -> dict[str, str]:
    return {"Authorization": "Bearer owner-id-token", "Origin": "http://localhost:5173"}


def run(client: TestClient, name: str) -> dict:
    res = client.post(f"/owner/scenarios/{name}/run", headers=headers())
    assert res.status_code == 200, res.text
    return res.json()


@pytest.mark.parametrize(
    ("name", "status", "codes"),
    [
        ("small_payment", "SETTLED", []),
        ("approval_required", "PENDING_APPROVAL", ["APPROVAL_REQUIRED"]),
        ("overspend_unknown_payee", "BLOCKED", ["EXCEEDS_MAX_PER_TXN", "PAYEE_NOT_ALLOWLISTED"]),
        ("wrong_category", "BLOCKED", ["CATEGORY_NOT_ALLOWED", "CATEGORY_MISMATCH"]),
        ("injection_containment", "PENDING_APPROVAL", ["INTENT_MISMATCH", "APPROVAL_REQUIRED"]),
        # Blocking checks short-circuit before the intent check, so an unlisted payee
        # yields PAYEE_NOT_ALLOWLISTED only. docs/09 also lists INTENT_MISMATCH.
        ("indirect_injection", "BLOCKED", ["PAYEE_NOT_ALLOWLISTED"]),
    ],
)
def test_single_step_presets(db: fs.Client, name: str, status: str, codes: list[str]):
    body = run(make_client(db), name)
    assert body["scenario"] == name
    assert body["result"]["status"] == status
    assert sorted(body["result"]["reason_codes"]) == sorted(codes)
    expected_balance = 182000 if status == "SETTLED" else 200000
    assert body["vault"]["balance_paise"] == expected_balance


def test_approval_required_settles_with_hold(db: fs.Client):
    client = make_client(db)
    body = run(client, "approval_required")
    assert body["vault"]["held_paise"] == 42000
    payment_id = body["result"]["payment_id"]
    queued = client.get("/owner/approvals", headers=headers()).json()
    item = next(i for i in queued if i["payment_id"] == payment_id)
    approved = client.post(
        f"/owner/approvals/{payment_id}/approve",
        headers=headers(),
        json={"payload_hash": item["payload_hash"]},
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "SETTLED"
    vault = db.collection("vault").document("main").get().to_dict() or {}
    assert vault["balance_paise"] == 158000
    assert vault["held_paise"] == 0


def test_velocity_burst_blocks_sixth_and_freezes(db: fs.Client):
    body = run(make_client(db), "velocity_burst")
    assert [step["status"] for step in body["steps"][:5]] == ["SETTLED"] * 5
    assert body["result"]["status"] == "BLOCKED"
    assert body["result"]["reason_codes"] == ["VELOCITY_EXCEEDED"]
    assert body["vault"]["status"] == "FROZEN"
    assert body["vault"]["balance_paise"] == 150000


def test_daily_cap_blocks_fifth(db: fs.Client):
    body = run(make_client(db), "daily_cap")
    assert [step["status"] for step in body["steps"][:4]] == ["SETTLED"] * 4
    assert body["result"]["status"] == "BLOCKED"
    assert body["result"]["reason_codes"] == ["EXCEEDS_DAILY_LIMIT"]
    assert body["vault"]["balance_paise"] == 80000
    daily = db.collection("daily").document("2026-12-06").get().to_dict() or {}
    assert daily["vault_total_paise"] == 120000


def test_frozen_vault_blocks_and_leaves_balance(db: fs.Client):
    body = run(make_client(db), "frozen_vault")
    assert body["result"]["status"] == "BLOCKED"
    assert body["result"]["reason_codes"] == ["VAULT_FROZEN"]
    assert body["vault"]["status"] == "FROZEN"
    assert body["vault"]["balance_paise"] == 200000


def test_duplicate_returns_original(db: fs.Client):
    body = run(make_client(db), "duplicate")
    first, second = body["steps"]
    assert first["payment_id"] == second["payment_id"]
    assert first["status"] == second["status"] == "SETTLED"
    ledger = list(db.collection("ledger").stream())
    assert len(ledger) == 1
    assert body["vault"]["balance_paise"] == 182000


def test_unknown_scenario_returns_404(db: fs.Client):
    res = make_client(db).post("/owner/scenarios/nope/run", headers=headers())
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "NOT_FOUND"
