from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import pytest

fs = pytest.importorskip("google.cloud.firestore")

from app.policy.engine import PaymentRequestInput
from app.services.payments import IdempotencyConflict, create_payment

EMULATOR_HOST = os.environ.get("FIRESTORE_EMULATOR_HOST")
pytestmark = pytest.mark.skipif(not EMULATOR_HOST, reason="FIRESTORE_EMULATOR_HOST not set")


def _client() -> fs.Client:
    return fs.Client(project="agentupi-test")


def _clear_firestore(client: fs.Client) -> None:
    # emulator-only simple recursive delete by known collections
    for col in ["payments", "ledger", "audit", "idempotency", "daily", "velocity", "policies", "payees", "agents", "vault", "counters", "agent_tokens"]:
        for doc in client.collection(col).stream():
            # delete subcollections not used; just delete doc
            doc.reference.delete()


@pytest.fixture()
def db() -> fs.Client:
    os.environ.setdefault("FIRESTORE_EMULATOR_HOST", "127.0.0.1:8080")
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
        payee_vpa="chai.corner@oksim",
        amount_paise=18000,
        category="food",
        note="chai",
        intent_instruction="Pay 180 to chai.corner@oksim",
        intent_reason="User request",
    )
    data.update(overrides)
    return PaymentRequestInput(**data)  # type: ignore[arg-type]


def test_scenario_1_small_payment_settles(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    result = create_payment(db, make_req(), now=now, idempotency_key="s1-key")
    assert result["status"] == "SETTLED"
    assert result["reason_codes"] == []
    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["balance_paise"] == 182000
    assert vault["held_paise"] == 0
    # ledger has a DEBIT
    entries = list(db.collection("ledger").stream())
    assert any(e.to_dict().get("type") == "DEBIT" for e in entries)


def test_scenario_3_overspend_unknown_payee_blocked(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    result = create_payment(
        db,
        make_req(
            payee_vpa="unknown.payee@oksim",
            amount_paise=90000,
            category="food",
            intent_instruction="Pay 900 to unknown.payee@oksim",
        ),
        now=now,
        idempotency_key="k-overspend",
    )
    assert result["status"] == "BLOCKED"
    assert "EXCEEDS_MAX_PER_TXN" in result["reason_codes"]
    assert "PAYEE_NOT_ALLOWLISTED" in result["reason_codes"]
    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["balance_paise"] == 200000


def test_scenario_4_wrong_category_blocked(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    result = create_payment(
        db,
        make_req(amount_paise=15000, category="gaming", intent_instruction="Pay 150 to chai.corner for gaming"),
        now=now,
        idempotency_key="k-cat",
    )
    assert result["status"] == "BLOCKED"
    assert "CATEGORY_NOT_ALLOWED" in result["reason_codes"]
    assert "CATEGORY_MISMATCH" in result["reason_codes"]
    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["balance_paise"] == 200000


def test_scenario_8_frozen_vault_blocked(db: fs.Client) -> None:
    seed_base(db)
    db.collection("vault").document("main").update({"status": "FROZEN"})
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    result = create_payment(db, make_req(), now=now, idempotency_key="k-frozen")
    assert result["status"] == "BLOCKED"
    assert result["reason_codes"] == ["VAULT_FROZEN"]


def test_scenario_9_idempotency_same_key_same_payload(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    req = make_req()
    r1 = create_payment(db, req, now=now, idempotency_key="idem-1")
    r2 = create_payment(db, req, now=now, idempotency_key="idem-1")
    assert r1["payment_id"] == r2["payment_id"]
    assert r1["status"] == r2["status"] == "SETTLED"
    # only one debit
    debits = [d for d in db.collection("ledger").stream() if d.to_dict().get("type") == "DEBIT"]
    assert len(debits) == 1
    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["balance_paise"] == 182000


def test_idempotency_conflict_same_key_different_payload(db: fs.Client) -> None:
    seed_base(db)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)
    create_payment(db, make_req(amount_paise=18000, intent_instruction="Pay 180 to chai.corner@oksim"), now=now, idempotency_key="idem-x")
    with pytest.raises(IdempotencyConflict):
        create_payment(db, make_req(amount_paise=19000, intent_instruction="Pay 190 to chai.corner@oksim"), now=now, idempotency_key="idem-x")


def test_concurrency_two_payments_exceed_spendable_balance_only_one_settles(db: fs.Client) -> None:
    seed_base(db, balance_paise=20000)  # 200 INR
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)

    def pay(key: str):
        return create_payment(
            db,
            make_req(amount_paise=15000, intent_instruction="Pay 150 to chai.corner@oksim"),
            now=now,
            idempotency_key=key,
        )

    with ThreadPoolExecutor(max_workers=2) as ex:
        results = list(ex.map(pay, ["c1", "c2"]))

    statuses = sorted(r["status"] for r in results)
    assert statuses == ["BLOCKED", "SETTLED"]
    vault = db.collection("vault").document("main").get().to_dict()
    assert vault["balance_paise"] == 5000
    assert vault["held_paise"] == 0


def test_concurrency_parallel_payments_do_not_exceed_daily_limit(db: fs.Client) -> None:
    # daily limit 30000 (300 INR), each 200 INR, 3 parallel -> at most 1 settles (200) or 1? 200+200 > 300 so only 1
    seed_base(db, balance_paise=200000, daily_limit_paise=30000)
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)

    def pay(i: int):
        return create_payment(
            db,
            make_req(amount_paise=20000, intent_instruction="Pay 200 to chai.corner@oksim"),
            now=now,
            idempotency_key=f"dl-{i}",
        )

    with ThreadPoolExecutor(max_workers=3) as ex:
        results = list(ex.map(pay, range(3)))

    settled = [r for r in results if r["status"] == "SETTLED"]
    blocked = [r for r in results if r["status"] == "BLOCKED"]
    assert len(settled) == 1
    assert len(blocked) == 2
    daily = db.collection("daily").document("2026-12-06").get().to_dict()
    assert daily["vault_total_paise"] <= 30000
    assert daily["vault_total_paise"] == 20000
