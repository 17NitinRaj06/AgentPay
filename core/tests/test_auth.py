from __future__ import annotations

import os
from datetime import datetime, timezone

import pytest
from fastapi import Depends, FastAPI, HTTPException, Request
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


def make_app(db: fs.Client, *, verify_owner=None) -> FastAPI:
    from app.auth.agent_token import authenticate_agent_token
    from app.auth.firebase_owner import require_owner_auth, require_stepup_auth

    app = FastAPI()
    app.state.db = db
    app.state.now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)

    def agent_dep(request: Request):
        auth = request.headers.get("authorization")
        return authenticate_agent_token(request.app.state.db, auth, now=request.app.state.now)

    @app.get("/v1/payments/{payment_id}")
    def agent_get_payment(payment_id: str, agent=Depends(agent_dep)):
        snap = db.collection("payments").document(payment_id).get()
        if not snap.exists:
            raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Not found"})
        data = snap.to_dict() or {}
        if data.get("agent_id") != agent["agent_id"]:
            raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Not found"})
        return {"payment_id": payment_id, "agent_id": data.get("agent_id")}

    @app.get("/owner/me")
    def owner_me(request: Request):
        return require_owner_auth(request.headers.get("authorization"), verify=verify_owner)

    @app.post("/owner/freeze")
    def owner_freeze(request: Request):
        require_stepup_auth(
            request.headers.get("authorization"),
            verify=verify_owner,
            now=request.app.state.now,
            max_age_s=300,
        )
        return {"ok": True}

    return app


def test_agent_token_on_owner_route_returns_401(db: fs.Client) -> None:
    from app.auth.agent_token import issue_agent_token

    token = issue_agent_token(db, agent_id="agt_a", name="A")
    app = make_app(db, verify_owner=lambda _tok, check_revoked=False: {"uid": "owner1", "email_verified": True, "owner": True, "auth_time": 1_700_000_000})
    client = TestClient(app)

    res = client.get("/owner/me", headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 401


def test_firebase_token_on_agent_route_returns_401(db: fs.Client) -> None:
    app = make_app(db, verify_owner=lambda _tok, check_revoked=False: {"uid": "owner1", "email_verified": True, "owner": True, "auth_time": 1_700_000_000})
    client = TestClient(app)
    res = client.get("/v1/payments/pay_x", headers={"Authorization": "Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.fake.sig"})
    assert res.status_code == 401


def test_missing_owner_claim_returns_403(db: fs.Client) -> None:
    app = make_app(db, verify_owner=lambda _tok, check_revoked=False: {"uid": "u1", "email_verified": True, "owner": False, "auth_time": 1_700_000_000})
    client = TestClient(app)
    res = client.get("/owner/me", headers={"Authorization": "Bearer firebase-id-token"})
    assert res.status_code == 403


def test_stale_auth_time_returns_401_reauth_required(db: fs.Client) -> None:
    app = make_app(db, verify_owner=lambda _tok, check_revoked=False: {"uid": "u1", "email_verified": True, "owner": True, "auth_time": 1_000_000_000})
    client = TestClient(app)
    res = client.post("/owner/freeze", headers={"Authorization": "Bearer firebase-id-token"})
    assert res.status_code == 401
    body = res.json()
    # support either envelope shape
    code = (body.get("detail") or {}).get("code") or (body.get("error") or {}).get("code")
    assert code == "REAUTH_REQUIRED"


def test_revoked_agent_token_rejected(db: fs.Client) -> None:
    from app.auth.agent_token import issue_agent_token, revoke_agent

    token = issue_agent_token(db, agent_id="agt_a", name="A")
    revoke_agent(db, agent_id="agt_a")
    app = make_app(db)
    client = TestClient(app)
    res = client.get("/v1/payments/pay_x", headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 403
    body = res.json()
    code = (body.get("detail") or {}).get("code") or (body.get("error") or {}).get("code")
    assert code == "AGENT_REVOKED"


def test_agent_a_cannot_read_agent_b_payment(db: fs.Client) -> None:
    from app.auth.agent_token import issue_agent_token

    token_a = issue_agent_token(db, agent_id="agt_a", name="A")
    issue_agent_token(db, agent_id="agt_b", name="B")
    db.collection("payments").document("pay_b1").set({"agent_id": "agt_b", "status": "SETTLED"})

    app = make_app(db)
    client = TestClient(app)
    res = client.get("/v1/payments/pay_b1", headers={"Authorization": f"Bearer {token_a}"})
    assert res.status_code == 404


def test_issue_and_revoke_agent_append_audit_and_do_not_store_raw_token(db: fs.Client) -> None:
    from app.auth.agent_token import hash_agent_token, issue_agent_token, revoke_agent

    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    token = issue_agent_token(
        db,
        agent_id="agt_a",
        name="Agent A",
        now=now,
        actor="owner@example.com",
        audit_hmac_key="test-audit-key",
    )
    revoke_agent(db, agent_id="agt_a", now=now, actor="owner@example.com", audit_hmac_key="test-audit-key")

    # raw token is never stored as a doc id or field; only hash doc exists
    token_hash = hash_agent_token(token)
    token_snap = db.collection("agent_tokens").document(token_hash).get()
    assert token_snap.exists
    assert token_snap.to_dict().get("agent_id") == "agt_a"
    # ensure no doc keyed by raw token
    assert not db.collection("agent_tokens").document(token).get().exists

    audits = [d.to_dict() for d in db.collection("audit").stream()]
    events = [a.get("event") for a in audits]
    assert "AGENT_CREATE" in events
    assert "AGENT_REVOKE" in events
    # raw token must never appear in audit payloads/log fields
    blob = str(audits)
    assert token not in blob
    assert token_hash not in blob
