from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone

import pytest

fs = pytest.importorskip("google.cloud.firestore")

from app.policy.engine import PaymentRequestInput
from app.services.approvals import (
    ApprovalError,
    approve_payment,
    expire_pending_payments,
    get_payment,
    reject_payment,
)
from app.services.clock import FakeClock
from app.services.payments import create_payment
from app.services.vault import freeze_vault, unfreeze_vault

EMULATOR_HOST = os.environ.get("FIRESTORE_EMULATOR_HOST")
pytestmark = pytest.mark.skipif(not EMULATOR_HOST, reason="FIRESTORE_EMULATOR_HOST not set")


def _client() -> fs.Client:
    return fs.Client(project="agentupi-test")


def _clear_firestore(client: fs.Client) -> None:
    for col in ["payments", "ledger", "audit", "idempotency", "daily", "velocity", "policies", "payees", "agents", "vault", "counters", "agent_tokens"]:
        for doc in client.collection(col).stream():
            doc.reference.delete()


@pytest.fixture()
def db() -> fs.Client:
    os.environ.setdefault("FIRESTORE_EMULATOR_HOST", "127.0.0.1:8085")
    client = _client()
    _clear_firestore(client)
    return client


def seed_base(db: fs.Client, *, balance_paise: int = 200000, daily_limit_paise: int = 120000) -> None:
    db.collection("vault").document("main").set(
        {"status": "ACTIVE", "balance_paise": balance_paise, "held_paise": 0, "policy_version": 1, "updated_at": datetime.now(timezone.utc)}
    )
    db.collection("policies").document("1").set(
        {
            "max_per_txn_paise": 50000,
            "approval_above_paise": 30000,
            "daily_limit_paise": daily_limit_paise,
            "allowed_categories": ["food", "groceries", "dev-tools"],
            "payee_mode": "ALLOWLIST",
            "velocity_max": 5,
            "velocity_window_s": 120,
            "auto_freeze_on_velocity": True,
            "created_at": datetime.now(timezone.utc),
            "created_by": "test@example.com",
        }
    )
    for vpa, name, cat in [
        ("chai.corner@oksim", "Chai Corner", "food"),
        ("grocer.mart@oksim", "Grocer Mart", "groceries"),
        ("domainhub@okaxis", "DomainHub", "dev-tools"),
    ]:
        db.collection("payees").document(vpa).set({"display_name": name, "category": cat, "listed": True})
    db.collection("agents").document("agt_demo").set(
        {"name": "Demo Agent", "budget_daily_paise": None, "revoked_at": None, "created_at": datetime.now(timezone.utc), "last_used_at": None}
    )
    db.collection("counters").document("ledger").set({"next_seq": 0})
    db.collection("counters").document("audit_head").set({"seq": 0, "hash": "0" * 64})


def make_req(**overrides: object) -> PaymentRequestInput:
    data: dict[str, object] = dict(
        agent_id="agt_demo",
        payee_vpa="grocer.mart@oksim",
        amount_paise=42000,
        category="groceries",
        note="Weekly groceries",
        intent_instruction="Order groceries worth 420 from grocer.mart",
        intent_reason="User request",
    )
    data.update(overrides)
    return PaymentRequestInput(**data)  # type: ignore[arg-type]


def _pending_payment(db: fs.Client, now: datetime):
    res = create_payment(db, make_req(), now=now, idempotency_key="k-pending")
    assert res["status"] == "PENDING_APPROVAL"
    return res


def test_scenario_2_approval_hold_then_settle(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    created = _pending_payment(db, now)
    assert created["reason_codes"] == ["APPROVAL_REQUIRED"]

    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["balance_paise"] == 200000
    assert vault["held_paise"] == 42000

    approved = approve_payment(
        db,
        payment_id=created["payment_id"],
        payload_hash=db.collection("payments").document(created["payment_id"]).get().to_dict()["payload_hash"],
        actor="owner@example.com",
        now=now + timedelta(minutes=1),
    )
    assert approved["status"] == "SETTLED"
    assert approved["utr"]

    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["balance_paise"] == 158000
    assert vault["held_paise"] == 0

    ledger_types = [d.to_dict()["type"] for d in db.collection("ledger").stream()]
    assert "HOLD" in ledger_types
    assert "DEBIT" in ledger_types


def test_reject_releases_hold(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    created = _pending_payment(db, now)
    payment_doc = db.collection("payments").document(created["payment_id"]).get().to_dict()

    rejected = reject_payment(
        db,
        payment_id=created["payment_id"],
        payload_hash=payment_doc["payload_hash"],
        actor="owner@example.com",
        now=now + timedelta(minutes=1),
    )
    assert rejected["status"] == "REJECTED"
    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["balance_paise"] == 200000
    assert vault["held_paise"] == 0
    types = [d.to_dict()["type"] for d in db.collection("ledger").stream()]
    assert "RELEASE" in types


def test_expire_releases_hold_lazy_on_read(db: fs.Client) -> None:
    seed_base(db)
    clock = FakeClock(datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc))
    created = create_payment(db, make_req(), now=clock.now(), idempotency_key="k-exp")
    assert created["status"] == "PENDING_APPROVAL"

    clock.advance(minutes=11)
    loaded = get_payment(db, created["payment_id"], now=clock.now(), audit_hmac_key="dev-audit-key")
    assert loaded["status"] == "EXPIRED"
    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["held_paise"] == 0
    types = [d.to_dict()["type"] for d in db.collection("ledger").stream()]
    assert "RELEASE" in types


def test_sweeper_expires_pending(db: fs.Client) -> None:
    seed_base(db)
    clock = FakeClock(datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc))
    created = create_payment(db, make_req(), now=clock.now(), idempotency_key="k-sweep")
    clock.advance(minutes=11)
    count = expire_pending_payments(db, now=clock.now(), audit_hmac_key="dev-audit-key")
    assert count >= 1
    doc = db.collection("payments").document(created["payment_id"]).get().to_dict()
    assert doc["status"] == "EXPIRED"


def test_double_approve_rejected(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    created = _pending_payment(db, now)
    ph = db.collection("payments").document(created["payment_id"]).get().to_dict()["payload_hash"]
    approve_payment(db, payment_id=created["payment_id"], payload_hash=ph, actor="owner@example.com", now=now)
    with pytest.raises(ApprovalError):
        approve_payment(db, payment_id=created["payment_id"], payload_hash=ph, actor="owner@example.com", now=now)


def test_wrong_payload_hash_rejected(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    created = _pending_payment(db, now)
    with pytest.raises(ApprovalError):
        approve_payment(db, payment_id=created["payment_id"], payload_hash="wrong", actor="owner@example.com", now=now)


def test_approve_while_frozen_stays_pending(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    created = _pending_payment(db, now)
    ph = db.collection("payments").document(created["payment_id"]).get().to_dict()["payload_hash"]
    freeze_vault(db, actor="owner@example.com", now=now, audit_hmac_key="dev-audit-key")
    result = approve_payment(db, payment_id=created["payment_id"], payload_hash=ph, actor="owner@example.com", now=now)
    assert result["status"] == "PENDING_APPROVAL"
    assert "VAULT_FROZEN" in result["reason_codes"]
    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["held_paise"] == 42000  # still held
    doc = db.collection("payments").document(created["payment_id"]).get().to_dict()
    assert doc["status"] == "PENDING_APPROVAL"


def test_approve_after_policy_tightened_becomes_rejected_with_new_codes(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    created = _pending_payment(db, now)
    ph = db.collection("payments").document(created["payment_id"]).get().to_dict()["payload_hash"]
    # tighten max per txn below 42000
    db.collection("policies").document("1").update({"max_per_txn_paise": 20000, "approval_above_paise": 10000})
    result = approve_payment(db, payment_id=created["payment_id"], payload_hash=ph, actor="owner@example.com", now=now)
    assert result["status"] == "REJECTED"
    assert "EXCEEDS_MAX_PER_TXN" in result["reason_codes"]
    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["held_paise"] == 0
    types = [d.to_dict()["type"] for d in db.collection("ledger").stream()]
    assert "RELEASE" in types


def test_scenario_7_daily_cap(db: fs.Client) -> None:
    # 300 INR is exactly approval threshold -> auto-approved. Four settle (1200 total); fifth blocked by daily limit.
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    for i in range(4):
        res = create_payment(
            db,
            make_req(
                amount_paise=30000,
                payee_vpa="chai.corner@oksim",
                category="food",
                intent_instruction="Pay 300 to chai.corner@oksim",
                note=f"chai-{i}",
            ),
            now=now + timedelta(seconds=i),
            idempotency_key=f"s7-{i}",
        )
        assert res["status"] == "SETTLED", res
    fifth = create_payment(
        db,
        make_req(
            amount_paise=30000,
            payee_vpa="chai.corner@oksim",
            category="food",
            intent_instruction="Pay 300 to chai.corner@oksim",
            note="chai-5",
        ),
        now=now + timedelta(seconds=10),
        idempotency_key="s7-4",
    )
    assert fifth["status"] == "BLOCKED"
    assert "EXCEEDS_DAILY_LIMIT" in fifth["reason_codes"]
    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["balance_paise"] == 80000


def test_scenario_8_freeze_blocks_then_unfreeze(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    freeze_vault(db, actor="owner@example.com", now=now, audit_hmac_key="dev-audit-key")
    res = create_payment(
        db,
        make_req(amount_paise=18000, payee_vpa="chai.corner@oksim", category="food", intent_instruction="Pay 180 to chai.corner@oksim"),
        now=now,
        idempotency_key="s8-1",
    )
    assert res["status"] == "BLOCKED"
    assert res["reason_codes"] == ["VAULT_FROZEN"]
    unfreeze_vault(db, actor="owner@example.com", now=now + timedelta(minutes=1), audit_hmac_key="dev-audit-key")
    res2 = create_payment(
        db,
        make_req(amount_paise=18000, payee_vpa="chai.corner@oksim", category="food", intent_instruction="Pay 180 to chai.corner@oksim"),
        now=now + timedelta(minutes=2),
        idempotency_key="s8-2",
    )
    assert res2["status"] == "SETTLED"
