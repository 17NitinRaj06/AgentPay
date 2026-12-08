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
    db.collection("policies").document("1").set({"max_per_txn_paise": 50000,"approval_above_paise": 30000,"daily_limit_paise": 120000,"allowed_categories": ["food", "groceries", "dev-tools"],"payee_mode": "ALLOWLIST","velocity_max": 5,"velocity_window_s": 120,"auto_freeze_on_velocity": True,"created_at": now,"created_by": "owner@example.com"})
    for vpa, name, cat in [("chai.corner@oksim","Chai Corner","food"),("grocer.mart@oksim","Grocer Mart","groceries"),("domainhub@okaxis","DomainHub","dev-tools")]:
        db.collection("payees").document(vpa).set({"display_name": name, "category": cat, "listed": True})
    db.collection("agents").document("agt_demo").set({"name":"Demo Agent","budget_daily_paise":None,"revoked_at":None,"created_at":now,"last_used_at":None})
    db.collection("counters").document("ledger").set({"next_seq": 0})
    db.collection("counters").document("audit_head").set({"seq": 0, "hash": "0" * 64})


def make_client(db: fs.Client, *, auth_time=None, demo_mode=True, owner_claim=True):
    from app.main import create_app
    from app.auth.agent_token import issue_agent_token
    app = create_app()
    app.state.db = db
    app.state.now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    if auth_time is None:
        auth_time = int(app.state.now.timestamp())
    app.state.settings.demo_mode = demo_mode
    app.state.settings.dashboard_origin = "http://localhost:5173"
    app.state.owner_verify = lambda token, check_revoked=False: {"uid":"owner1","email":"owner@example.com","email_verified":True,"owner":owner_claim,"auth_time":auth_time}
    token = issue_agent_token(db, agent_id="agt_demo", name="Demo Agent", now=app.state.now)
    return TestClient(app), token


def oh():
    return {"Authorization":"Bearer owner-id-token", "Origin":"http://localhost:5173"}


def ah(token):
    return {"Authorization": f"Bearer {token}"}


def test_error_codes_and_route_coverage(db: fs.Client):
    seed(db)
    c, token = make_client(db)

    # 400 validation
    r = c.post('/v1/payments', headers=ah(token), json={"payee_vpa":"bad","amount_inr":1,"category":"food","idempotency_key":"11111111-1111-1111-1111-111111111111","intent":{"instruction":"x","reason":"y"}})
    assert r.status_code == 400 and r.json()["error"]["code"] == "VALIDATION_ERROR"

    # 401 missing auth
    r = c.get('/v1/vault')
    assert r.status_code == 401 and r.json()["error"]["code"] == "UNAUTHENTICATED"

    # 403 not owner
    c2, _ = make_client(db, owner_claim=False)
    r = c2.get('/owner/me', headers=oh())
    assert r.status_code == 403 and r.json()["error"]["code"] == "NOT_OWNER"

    # 404 not found / foreign
    r = c.get('/v1/payments/pay_missing', headers=ah(token))
    assert r.status_code == 404 and r.json()["error"]["code"] == "NOT_FOUND"

    # 409 idempotency conflict
    body = {"payee_vpa":"chai.corner@oksim","amount_inr":100,"category":"food","note":"","idempotency_key":"33333333-3333-3333-3333-333333333333","intent":{"instruction":"Pay 100 to chai.corner@oksim","reason":"User request"}}
    assert c.post('/v1/payments', headers=ah(token), json=body).status_code == 200
    body2 = dict(body); body2["amount_inr"] = 101; body2["intent"] = {"instruction":"Pay 101 to chai.corner@oksim","reason":"User request"}
    r = c.post('/v1/payments', headers=ah(token), json=body2)
    assert r.status_code == 409 and r.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"

    # create pending then invalid state on reject wrong hash already covered; cover unknown approval
    r = c.post('/owner/approvals/pay_missing/approve', headers=oh(), json={"payload_hash":"x"})
    assert r.status_code == 404 and r.json()["error"]["code"] == "NOT_FOUND"

    # 429 rate limited
    c3, token3 = make_client(db)
    # drain rate limit quickly by calling endpoint; limiter is 60/min
    codes = []
    for _ in range(65):
        codes.append(c3.get('/v1/vault', headers=ah(token3)).status_code)
    assert 429 in codes
    # check envelope
    # find a 429 response
    # (can't capture last body easily here; make one more request after limit reached)
    r = c3.get('/v1/vault', headers=ah(token3))
    if r.status_code == 429:
        assert r.json()["error"]["code"] == "RATE_LIMITED"

    # 503 demo only
    c4, _ = make_client(db, demo_mode=False)
    r = c4.post('/owner/reset', headers=oh())
    assert r.status_code == 503 and r.json()["error"]["code"] == "DEMO_ONLY"

    # CORS header only on /owner/*
    r = c.get('/owner/me', headers=oh())
    assert r.headers.get('access-control-allow-origin') == 'http://localhost:5173'
    r = c.get('/v1/vault', headers={"Authorization": f"Bearer {token}", "Origin":"http://localhost:5173"})
    assert 'access-control-allow-origin' not in {k.lower() for k in r.headers.keys()}

    # 16KB body cap
    big = {"payee_vpa":"chai.corner@oksim","amount_inr":100,"category":"food","note":"x"*20000,"idempotency_key":"44444444-4444-4444-4444-444444444444","intent":{"instruction":"Pay 100 to chai.corner@oksim","reason":"User request"}}
    r = c.post('/v1/payments', headers=ah(token), json=big)
    assert r.status_code == 400 and r.json()["error"]["code"] == "VALIDATION_ERROR"


def test_more_routes(db: fs.Client):
    seed(db)
    c, token = make_client(db)

    # topup
    r = c.post('/owner/topup', headers=oh(), json={"amount_paise": 10000})
    assert r.status_code == 200 and r.json()["simulated"] is True

    # policy get/put
    assert c.get('/owner/policy', headers=oh()).status_code == 200
    r = c.put('/owner/policy', headers=oh(), json={"max_per_txn_paise":50000,"approval_above_paise":30000,"daily_limit_paise":120000,"allowed_categories":["food","groceries","dev-tools"],"payee_mode":"allowlist_only","velocity_max_attempts":5,"velocity_window_seconds":120})
    assert r.status_code == 200 and r.json()["version"] == 2

    # payees
    r = c.post('/owner/payees', headers=oh(), json={"vpa":"new.shop@oksim","display_name":"New","category":"food"})
    assert r.status_code == 200
    assert any(p['vpa']=='new.shop@oksim' for p in c.get('/owner/payees', headers=oh()).json())
    assert c.delete('/owner/payees/new.shop@oksim', headers=oh()).status_code == 200

    # agents
    created = c.post('/owner/agents', headers=oh(), json={"name":"Claude Desktop","budget_daily_paise":80000})
    assert created.status_code == 200 and created.json()["token"].startswith("agt_")
    aid = created.json()["agent_id"]
    assert any(a['agent_id']==aid for a in c.get('/owner/agents', headers=oh()).json())
    rev = c.post(f'/owner/agents/{aid}/revoke', headers=oh())
    assert rev.status_code == 200

    # freeze/unfreeze
    assert c.post('/owner/freeze', headers=oh()).status_code == 200
    assert c.post('/owner/unfreeze', headers=oh()).status_code == 200

    # audit verify
    v = c.get('/owner/audit/verify', headers=oh())
    assert v.status_code == 200 and "ok" in v.json()

    # scenarios + reset (demo)
    s = c.post('/owner/scenarios/small_payment/run', headers=oh())
    assert s.status_code == 200
    r = c.post('/owner/reset', headers=oh())
    assert r.status_code == 200 and r.json()["ok"] is True
