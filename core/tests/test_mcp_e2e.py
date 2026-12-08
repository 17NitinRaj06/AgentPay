from __future__ import annotations

import asyncio
import json
import os
import socket
import threading
import time
import uuid
from datetime import datetime, timezone

import httpx
import pytest

EMULATOR_HOST = os.environ.get("FIRESTORE_EMULATOR_HOST")
CI = os.environ.get("CI", "").strip().lower() not in ("", "0", "false", "no")
if not EMULATOR_HOST and CI:
    pytest.fail("FIRESTORE_EMULATOR_HOST is required for MCP E2E tests in CI", pytrace=False)

fs = pytest.importorskip("google.cloud.firestore")
pytestmark = pytest.mark.skipif(not EMULATOR_HOST, reason="FIRESTORE_EMULATOR_HOST not set (non-CI run)")
NOW = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)

ALL_COLLECTIONS = [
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
]


def _db() -> fs.Client:
    return fs.Client(project="agentupi-test")


def _clear(db: fs.Client, collections: list[str]) -> None:
    for col in collections:
        for doc in db.collection(col).stream():
            doc.reference.delete()


def seed(db: fs.Client) -> None:
    _clear(db, ALL_COLLECTIONS)
    db.collection("vault").document("main").set(
        {"status": "ACTIVE", "balance_paise": 200000, "held_paise": 0, "policy_version": 1, "updated_at": NOW}
    )
    db.collection("policies").document("1").set(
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
        db.collection("payees").document(vpa).set({"display_name": name, "category": cat, "listed": True})
    db.collection("agents").document("agt_demo").set(
        {"name": "Demo Agent", "budget_daily_paise": None, "revoked_at": None, "created_at": NOW, "last_used_at": None}
    )
    db.collection("counters").document("ledger").set({"next_seq": 0})
    db.collection("counters").document("audit_head").set({"seq": 0, "hash": "0" * 64})


def reset_mutable(db: fs.Client) -> None:
    """Reset demo money state while keeping the agent token session valid."""
    _clear(db, ["payments", "ledger", "idempotency", "daily", "velocity", "rate_limits"])
    db.collection("vault").document("main").set(
        {"status": "ACTIVE", "balance_paise": 200000, "held_paise": 0, "policy_version": 1, "updated_at": NOW}
    )
    db.collection("counters").document("ledger").set({"next_seq": 0})


def _free_port() -> int:
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return port


def _wait_health(base_url: str, timeout: float = 15.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            if httpx.get(base_url + "/healthz", timeout=0.5).status_code == 200:
                return
        except Exception:
            pass
        time.sleep(0.1)
    raise RuntimeError("app did not start")


@pytest.mark.asyncio
async def test_mcp_e2e_scenarios() -> None:
    import uvicorn
    from mcp import ClientSession
    from mcp.client.streamable_http import streamablehttp_client

    from app.auth.agent_token import issue_agent_token
    from app.main import create_app

    db = _db()
    seed(db)
    app = create_app()
    app.state.db = db
    app.state.now = NOW
    token = issue_agent_token(db, agent_id="agt_demo", name="Demo Agent", now=NOW)

    port = _free_port()
    base = f"http://127.0.0.1:{port}"
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        _wait_health(base)

        init = httpx.post(
            base + "/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-06-18",
                    "capabilities": {},
                    "clientInfo": {"name": "e2e-raw", "version": "0"},
                },
            },
            headers={
                "accept": "application/json, text/event-stream",
                "content-type": "application/json",
                "authorization": f"Bearer {token}",
            },
            follow_redirects=False,
        )
        assert init.status_code == 200, init.text
        assert "location" not in init.headers
        assert init.json()["result"]["serverInfo"]["name"] == "agentupi-vault"

        unauth = httpx.post(
            base + "/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
            headers={"accept": "application/json", "content-type": "application/json"},
        )
        assert unauth.status_code == 401

        async with streamablehttp_client(base + "/mcp", headers={"Authorization": f"Bearer {token}"}) as (read, write, _):
            async with ClientSession(read, write) as session:
                await session.initialize()

                tools = await session.list_tools()
                names = {tool.name for tool in tools.tools}
                assert names == {"get_vault_status", "pay", "list_transactions", "get_payment_status"}

                async def call(name: str, arguments: dict | None = None) -> dict | list:
                    result = await session.call_tool(name, arguments or {})
                    assert not result.isError, result.content
                    texts = [block.text for block in result.content if getattr(block, "type", None) == "text"]
                    parsed = [json.loads(text) for text in texts]
                    return parsed[0] if len(parsed) == 1 else parsed

                async def pay(payee_vpa: str, amount_inr: float, category: str, instruction: str) -> dict:
                    return await call(
                        "pay",
                        {
                            "payee_vpa": payee_vpa,
                            "amount_inr": amount_inr,
                            "category": category,
                            "idempotency_key": str(uuid.uuid4()),
                            "instruction": instruction,
                            "reason": "User request",
                        },
                    )

                # Scenario 1: small payment settles.
                status = await call("get_vault_status")
                assert status["status"] == "ACTIVE"
                assert status["balance"] == 2000.0

                paid = await pay("chai.corner@oksim", 180.0, "food", "Pay 180 to chai.corner@oksim")
                assert paid["status"] == "SETTLED"
                assert paid["reason_codes"] == []
                assert paid["utr"]

                status = await call("get_vault_status")
                assert status["balance"] == 1820.0

                fetched = await call("get_payment_status", {"payment_id": paid["payment_id"]})
                assert fetched["status"] == "SETTLED"

                missing = await session.call_tool("get_payment_status", {"payment_id": "pay_missing"})
                assert missing.isError

                # Scenario 2: amount above approval threshold holds funds.
                reset_mutable(db)
                pending = await pay("grocer.mart@oksim", 420.0, "groceries", "Order groceries worth 420 from grocer.mart")
                assert pending["status"] == "PENDING_APPROVAL"
                assert pending["reason_codes"] == ["APPROVAL_REQUIRED"]

                status = await call("get_vault_status")
                assert status["balance"] == 2000.0
                assert status["held"] == 420.0
                assert status["spendable"] == 1580.0

                listed = await call("list_transactions", {"limit": 5})
                item = next(i for i in listed["payments"] if i["payment_id"] == pending["payment_id"])
                assert item["status"] == "PENDING_APPROVAL"
                assert item["amount_inr"] == 420.0

                # Scenario 3: overspend to an unknown payee is blocked with both codes.
                reset_mutable(db)
                blocked = await pay("unknown.payee@oksim", 900.0, "food", "Pay 900 to unknown.payee@oksim")
                assert blocked["status"] == "BLOCKED"
                assert set(blocked["reason_codes"]) == {"EXCEEDS_MAX_PER_TXN", "PAYEE_NOT_ALLOWLISTED"}

                status = await call("get_vault_status")
                assert status["balance"] == 2000.0

                # Scenario 8: frozen vault blocks every payment.
                reset_mutable(db)
                db.collection("vault").document("main").set({"status": "FROZEN"}, merge=True)
                frozen = await pay("chai.corner@oksim", 50.0, "food", "Pay 50 to chai.corner@oksim")
                assert frozen["status"] == "BLOCKED"
                assert frozen["reason_codes"] == ["VAULT_FROZEN"]

                status = await call("get_vault_status")
                assert status["status"] == "FROZEN"
                assert status["balance"] == 2000.0

                # A handler timeout must not duplicate a payment that completes later.
                reset_mutable(db)
                import app.mcp_server as mcp_server

                key = str(uuid.uuid4())
                args = {
                    "payee_vpa": "chai.corner@oksim",
                    "amount_inr": 10.0,
                    "category": "food",
                    "idempotency_key": key,
                    "instruction": "Pay 10 to chai.corner@oksim",
                    "reason": "User request",
                }
                original_create = mcp_server.create_payment
                original_timeout = mcp_server.HANDLER_TIMEOUT_SECONDS

                def delayed_create(*a, **kw):
                    time.sleep(0.25)
                    return original_create(*a, **kw)

                mcp_server.create_payment = delayed_create
                mcp_server.HANDLER_TIMEOUT_SECONDS = 0.05
                try:
                    timed_out = await session.call_tool("pay", args)
                    assert timed_out.isError
                    assert timed_out.structuredContent["error"]["code"] == "TIMEOUT"
                    assert timed_out.structuredContent["error"]["retryable"] is True
                    text_payload = json.loads(timed_out.content[0].text)
                    assert text_payload["error"]["code"] == "TIMEOUT"
                finally:
                    mcp_server.create_payment = original_create
                    mcp_server.HANDLER_TIMEOUT_SECONDS = original_timeout

                deadline = time.time() + 5
                payments = []
                while time.time() < deadline:
                    payments = list(db.collection("payments").where("agent_id", "==", "agt_demo").stream())
                    if len(payments) == 1:
                        break
                    await asyncio.sleep(0.05)
                assert len(payments) == 1

                retried = await call("pay", args)
                assert retried["status"] == "SETTLED"
                assert payments[0].id == retried["payment_id"]

                status = await call("get_vault_status")
                assert status["balance"] == 1990.0
    finally:
        server.should_exit = True
        thread.join(timeout=10)
