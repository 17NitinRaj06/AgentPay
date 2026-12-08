from __future__ import annotations

from datetime import datetime
from typing import Any

from google.cloud import firestore as fs

from app.services.audit import genesis_entry
from app.services.utr import generate_unique_utr

RESET_COLLECTIONS = [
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
    "rate_limits",
    "topup_intents",
    "utrs",
]

SEED_PAYEES = [
    ("chai.corner@oksim", "Chai Corner", "food"),
    ("grocer.mart@oksim", "Grocer Mart", "groceries"),
    ("domainhub@okaxis", "DomainHub", "dev-tools"),
]

BATCH_LIMIT = 400


def _batch_delete_all(db: fs.Client) -> None:
    batch = db.batch()
    pending = 0
    for name in RESET_COLLECTIONS:
        for document in db.collection(name).stream():
            batch.delete(document.reference)
            pending += 1
            if pending >= BATCH_LIMIT:
                batch.commit()
                batch = db.batch()
                pending = 0
    if pending:
        batch.commit()


def reset_demo_data(
    db: fs.Client,
    *,
    now: datetime,
    actor: str,
    audit_hmac_key: str,
) -> dict[str, Any]:
    _batch_delete_all(db)

    @fs.transactional
    def _seed(tx: fs.Transaction) -> None:
        utr = generate_unique_utr(
            now,
            lambda candidate: db.collection("utrs").document(candidate).get(transaction=tx).exists,
        )
        genesis = genesis_entry(hmac_key=audit_hmac_key, now=now, actor=actor)

        tx.set(
            db.collection("vault").document("main"),
            {
                "status": "ACTIVE",
                "balance_paise": 200000,
                "held_paise": 0,
                "policy_version": 1,
                "updated_at": now,
            },
        )
        tx.set(
            db.collection("policies").document("1"),
            {
                "max_per_txn_paise": 50000,
                "approval_above_paise": 30000,
                "daily_limit_paise": 120000,
                "allowed_categories": ["food", "groceries", "dev-tools"],
                "payee_mode": "ALLOWLIST",
                "velocity_max": 5,
                "velocity_window_s": 120,
                "auto_freeze_on_velocity": True,
                "created_at": now,
                "created_by": actor,
            },
        )
        for vpa, display_name, category in SEED_PAYEES:
            tx.set(
                db.collection("payees").document(vpa),
                {"display_name": display_name, "category": category, "listed": True},
            )
        for agent_id, name in (("agt_demo", "Demo Agent"), ("agt_claude_desktop", "Claude Desktop")):
            tx.set(
                db.collection("agents").document(agent_id),
                {
                    "name": name,
                    "budget_daily_paise": None,
                    "revoked_at": None,
                    "created_at": now,
                    "last_used_at": None,
                },
            )
        tx.set(
            db.collection("ledger").document("0000000001"),
            {
                "type": "TOPUP",
                "payment_id": None,
                "amount_paise": 200000,
                "balance_after_paise": 200000,
                "held_after_paise": 0,
                "utr": utr,
                "created_at": now,
            },
        )
        tx.set(db.collection("utrs").document(utr), {"created_at": now})
        tx.set(db.collection("counters").document("ledger"), {"next_seq": 1})
        tx.set(db.collection("audit").document(f"{genesis['seq']:010d}"), genesis)
        tx.set(
            db.collection("counters").document("audit_head"),
            {"seq": genesis["seq"], "hash": genesis["hash"]},
        )

    _seed(db.transaction())
    return {"ok": True, "reset": True}
