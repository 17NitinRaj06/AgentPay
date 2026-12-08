from __future__ import annotations

import os
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

fs = pytest.importorskip("google.cloud.firestore")

EMULATOR_HOST = os.environ.get("FIRESTORE_EMULATOR_HOST")
pytestmark = pytest.mark.skipif(not EMULATOR_HOST, reason="FIRESTORE_EMULATOR_HOST not set")


def _client() -> fs.Client:
    return fs.Client(project="agentupi-test")


def _clear_firestore(client: fs.Client) -> None:
    for col in ["payments", "ledger", "audit", "idempotency", "daily", "velocity", "policies", "payees", "agents", "vault", "counters", "agent_tokens", "rate_limits"]:
        for doc in client.collection(col).stream():
            doc.reference.delete()


@pytest.fixture()
def db() -> fs.Client:
    os.environ.setdefault("FIRESTORE_EMULATOR_HOST", "127.0.0.1:8085")
    client = _client()
    _clear_firestore(client)
    return client


def seed(db: fs.Client) -> None:
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    db.collection("vault").document("main").set({"status": "ACTIVE", "balance_paise": 200000, "held_paise": 0, "policy_version": 1, "updated_at": now})
    db.collection("policies").document("1").set({
        "max_per_txn_paise": 50000,
        "approval_above_paise": 30000,
        "daily_limit_paise": 120000,
        "allowed_categories": ["food", "groceries", "dev-tools"],
        "payee_mode": "ALLOWLIST",
        "velocity_max": 5,
        "velocity_window_s": 120,
        "auto_freeze_on_velocity": True,
        "created_at": now,
        "created_by": "owner@example.com",
    })
    for vpa, name, cat in [
        ("chai.corner@oksim", "Chai Corner", "food"),
        ("grocer.mart@oksim", "Grocer Mart", "groceries"),
        ("domainhub@okaxis", "DomainHub", "dev-tools"),
    ]:
        db.collection("payees").document(vpa).set({"display_name": name, "category": cat, "listed": True})
    db.collection("agents").document("agt_demo").set({"name": "Demo Agent", "budget_daily_paise": None, "revoked_at": None, "created_at": now, "last_used_at": None})
    db.collection("counters").document("ledger").set({"next_seq": 0})
    db.collection("counters").document("audit_head").set({"seq": 0, "hash": "0" * 64})


def make_client(db: fs.Client, *, owner_claim=True, auth_time=None, demo_mode=True):
    from app.main import create_app
    from app.auth.agent_token import issue_agent_token

    app = create_app()
    app.state.db = db
    app.state.now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    if auth_time is None:
        auth_time = int(app.state.now.timestamp())
    app.state.settings.demo_mode = demo_mode
    app.state.settings.dashboard_origin = "http://localhost:5173"
    app.state.owner_verify = lambda token, check_revoked=False: {
        "uid": "owner1", "email": "owner@example.com", "email_verified": True, "owner": owner_claim, "auth_time": auth_time
    }
    agent_token = issue_agent_token(db, agent_id="agt_demo", name="Demo Agent", now=app.state.now)
    client = TestClient(app)
    return client, agent_token


def owner_headers():
    return {"Authorization": "Bearer owner-id-token", "Origin": "http://localhost:5173"}


def agent_headers(token: str):
    return {"Authorization": f"Bearer {token}"}


def test_owner_routes_and_stepup(db: fs.Client):
    seed(db)
    client, _ = make_client(db)

    me = client.get("/owner/me", headers=owner_headers())
    assert me.status_code == 200
    assert me.json()["owner"] is True

    ov = client.get("/owner/overview", headers=owner_headers())
    assert ov.status_code == 200
    assert ov.json()["balance_paise"] == 200000

    # step-up required on policy write (stale auth_time)
    stale_client, _ = make_client(db, auth_time=1_000_000_000)
    denied = stale_client.put("/owner/policy", headers=owner_headers(), json={
        "max_per_txn_paise": 50000,
        "approval_above_paise": 30000,
        "daily_limit_paise": 120000,
        "allowed_categories": ["food","groceries","dev-tools"],
        "payee_mode": "allowlist_only",
        "velocity_max_attempts": 5,
        "velocity_window_seconds": 120
    })
    assert denied.status_code == 401
    assert denied.json()["error"]["code"] == "REAUTH_REQUIRED"


def test_approve_flow_with_payload_hash(db: fs.Client):
    seed(db)
    client, token = make_client(db)

    # create pending approval payment
    p = client.post("/v1/payments", headers=agent_headers(token), json={
        "payee_vpa": "grocer.mart@oksim",
        "amount_inr": 420,
        "category": "groceries",
        "note": "weekly",
        "idempotency_key": "22222222-2222-2222-2222-222222222222",
        "intent": {"instruction": "Order groceries worth 420 from grocer.mart", "reason": "User request"}
    })
    assert p.status_code == 200
    body = p.json()
    assert body["status"] == "PENDING_APPROVAL"
    payment_id = body["payment_id"]
    # get payload hash from approvals queue
    q = client.get("/owner/approvals", headers=owner_headers())
    assert q.status_code == 200
    items = q.json()
    item = next(i for i in items if i["payment_id"] == payment_id)
    payload_hash = item["payload_hash"]

    # wrong hash -> INVALID_STATE
    bad = client.post(f"/owner/approvals/{payment_id}/approve", headers=owner_headers(), json={"payload_hash": "bad"})
    assert bad.status_code == 409
    assert bad.json()["error"]["code"] == "INVALID_STATE"

    ok = client.post(f"/owner/approvals/{payment_id}/approve", headers=owner_headers(), json={"payload_hash": payload_hash})
    assert ok.status_code == 200
    assert ok.json()["status"] == "SETTLED"
    assert ok.json()["utr"]


def test_reset_reseeds_and_keeps_agent_tokens(db: fs.Client):
    seed(db)
    client, _token = make_client(db)
    assert list(db.collection("agent_tokens").stream())

    res = client.post("/owner/reset", headers=owner_headers())
    assert res.status_code == 200
    assert res.json() == {"ok": True, "reset": True}

    vault = db.collection("vault").document("main").get().to_dict() or {}
    assert vault["status"] == "ACTIVE"
    assert vault["balance_paise"] == 200000
    assert vault["held_paise"] == 0
    assert vault["policy_version"] == 1

    policy = db.collection("policies").document("1").get().to_dict() or {}
    assert policy["max_per_txn_paise"] == 50000
    assert policy["allowed_categories"] == ["food", "groceries", "dev-tools"]

    ledger = [doc.to_dict() for doc in db.collection("ledger").stream()]
    assert len(ledger) == 1
    assert ledger[0]["type"] == "TOPUP"
    assert ledger[0]["amount_paise"] == 200000
    assert ledger[0]["balance_after_paise"] == 200000
    assert (db.collection("counters").document("ledger").get().to_dict() or {})["next_seq"] == 1

    audit = [doc.to_dict() for doc in db.collection("audit").stream()]
    assert len(audit) == 1
    assert audit[0]["seq"] == 1
    assert audit[0]["event"] == "GENESIS"
    assert audit[0]["prev_hash"] == "0" * 64
    head = db.collection("counters").document("audit_head").get().to_dict() or {}
    assert head["seq"] == 1
    assert head["hash"] == audit[0]["hash"]

    assert list(db.collection("agent_tokens").stream())


def test_topup_intent_confirm_flow(db: fs.Client):
    seed(db)
    client, _token = make_client(db)

    created = client.post("/owner/topup", headers=owner_headers(), json={"amount_paise": 50000})
    assert created.status_code == 200, created.text
    body = created.json()
    assert body["simulated"] is True
    assert body["amount_paise"] == 50000
    assert "/sim-pay?ref=" in body["sim_pay_url"]
    ref = body["ref"]

    vault = db.collection("vault").document("main").get().to_dict() or {}
    assert vault["balance_paise"] == 200000

    status = client.get(f"/sim-pay/{ref}")
    assert status.status_code == 200
    assert status.json()["status"] == "PENDING"
    assert status.json()["amount_paise"] == 50000

    confirmed = client.post(f"/sim-pay/{ref}/confirm")
    assert confirmed.status_code == 200, confirmed.text
    result = confirmed.json()
    assert result["simulated"] is True
    assert result["balance_paise"] == 250000
    assert len(result["utr"]) == 12 and result["utr"].isdigit()

    vault = db.collection("vault").document("main").get().to_dict() or {}
    assert vault["balance_paise"] == 250000
    ledger = [doc.to_dict() for doc in db.collection("ledger").stream()]
    topups = [entry for entry in ledger if entry["type"] == "TOPUP"]
    assert len(topups) == 1
    assert topups[0]["amount_paise"] == 50000
    assert topups[0]["balance_after_paise"] == 250000
    assert any(doc.to_dict().get("event") == "TOPUP" for doc in db.collection("audit").stream())

    again = client.post(f"/sim-pay/{ref}/confirm")
    assert again.status_code == 200
    assert again.json()["utr"] == result["utr"]
    assert len([doc for doc in db.collection("ledger").stream()]) == len(ledger)


def test_topup_confirm_rejects_expired_intent(db: fs.Client):
    seed(db)
    client, _token = make_client(db)
    created = client.post("/owner/topup", headers=owner_headers(), json={"amount_paise": 50000}).json()
    ref = created["ref"]
    db.collection("topup_intents").document(ref).update({
        "expires_at": datetime(2020, 1, 1, tzinfo=timezone.utc),
    })
    res = client.post(f"/sim-pay/{ref}/confirm")
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "INVALID_STATE"
    vault = db.collection("vault").document("main").get().to_dict() or {}
    assert vault["balance_paise"] == 200000


def test_topup_limits_and_unknown_reference(db: fs.Client):
    seed(db)
    client, _token = make_client(db)
    too_big = client.post("/owner/topup", headers=owner_headers(), json={"amount_paise": 10000001})
    assert too_big.status_code == 400
    assert too_big.json()["error"]["code"] == "VALIDATION_ERROR"
    missing = client.get("/sim-pay/sim_missing")
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "NOT_FOUND"
