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


def make_client(db: fs.Client):
    from app.main import create_app
    from app.auth.agent_token import issue_agent_token

    app = create_app()
    app.state.db = db
    app.state.now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    app.state.owner_verify = lambda token, check_revoked=False: {
        "uid": "owner1", "email": "owner@example.com", "email_verified": True, "owner": True, "auth_time": 1_765_015_000
    }
    agent_token = issue_agent_token(db, agent_id="agt_demo", name="Demo Agent", now=app.state.now)
    client = TestClient(app)
    return client, agent_token


def owner_headers():
    return {"Authorization": "Bearer owner-id-token"}


def agent_headers(token: str):
    return {"Authorization": f"Bearer {token}"}


def test_healthz_and_security_headers(db: fs.Client):
    seed(db)
    client, _ = make_client(db)
    res = client.get("/healthz")
    assert res.status_code == 200
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["cache-control"] == "no-store"


def test_agent_vault_and_payment_flow(db: fs.Client):
    seed(db)
    client, token = make_client(db)

    v = client.get("/v1/vault", headers=agent_headers(token))
    assert v.status_code == 200
    body = v.json()
    assert body["status"] == "ACTIVE"
    assert body["balance_paise"] == 200000

    p = client.post("/v1/payments", headers=agent_headers(token), json={
        "payee_vpa": "chai.corner@oksim",
        "amount_inr": 180,
        "category": "food",
        "note": "chai",
        "idempotency_key": "11111111-1111-1111-1111-111111111111",
        "intent": {"instruction": "Pay 180 to chai.corner@oksim", "reason": "User request"}
    })
    assert p.status_code == 200
    pay = p.json()
    assert pay["status"] == "SETTLED"
    assert pay["reason_codes"] == []

    listing = client.get("/v1/payments?limit=10", headers=agent_headers(token))
    assert listing.status_code == 200
    assert len(listing.json()) >= 1

    got = client.get(f"/v1/payments/{pay['payment_id']}", headers=agent_headers(token))
    assert got.status_code == 200
    assert got.json()["payment_id"] == pay["payment_id"]
