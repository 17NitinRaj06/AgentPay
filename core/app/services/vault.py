from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from google.cloud import firestore as fs

from app.services.audit import append_audit_in_tx


def _as_utc(now: datetime) -> datetime:
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def get_vault_snapshot(db: fs.Client, *, now: datetime) -> dict[str, Any]:
    """Canonical vault status (integer paise) shared by REST and MCP."""
    now = _as_utc(now)
    vault = db.collection("vault").document("main").get()
    if not vault.exists:
        raise ValueError("vault not found")
    v = vault.to_dict() or {}
    policy_version = int(v.get("policy_version", 1))
    policy = db.collection("policies").document(str(policy_version)).get().to_dict() or {}
    daily = db.collection("daily").document(now.date().isoformat()).get().to_dict() or {}
    balance = int(v.get("balance_paise", 0))
    held = int(v.get("held_paise", 0))
    daily_spent = int(daily.get("vault_total_paise", 0))
    return {
        "status": v.get("status", "FROZEN"),
        "balance_paise": balance,
        "held_paise": held,
        "spendable_paise": balance - held,
        "daily_spent_paise": daily_spent,
        "daily_remaining_paise": max(0, int(policy.get("daily_limit_paise", 0)) - daily_spent),
        "policy": {
            "max_per_txn_paise": int(policy.get("max_per_txn_paise", 0)),
            "approval_above_paise": int(policy.get("approval_above_paise", 0)),
            "daily_limit_paise": int(policy.get("daily_limit_paise", 0)),
            "allowed_categories": list(policy.get("allowed_categories", [])),
        },
    }


def _set_vault_status(
    db: fs.Client,
    *,
    status: str,
    actor: str,
    now: datetime,
    audit_hmac_key: str,
) -> dict[str, Any]:
    now = _as_utc(now)

    @fs.transactional
    def _tx(tx: fs.Transaction) -> dict[str, Any]:
        vault_ref = db.collection("vault").document("main")
        head_ref = db.collection("counters").document("audit_head")
        vault_snap = vault_ref.get(transaction=tx)
        head_snap = head_ref.get(transaction=tx)
        if not vault_snap.exists:
            raise ValueError("vault not found")
        tx.set(vault_ref, {"status": status, "updated_at": now}, merge=True)
        append_audit_in_tx(
            tx,
            db,
            head=(head_snap.to_dict() or {}),
            hmac_key=audit_hmac_key,
            actor=actor,
            event="FREEZE" if status == "FROZEN" else "UNFREEZE",
            data={"status": status},
            now=now,
        )
        return {"status": status}

    return _tx(db.transaction())


def freeze_vault(db: fs.Client, *, actor: str, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    return _set_vault_status(db, status="FROZEN", actor=actor, now=now, audit_hmac_key=audit_hmac_key)


def unfreeze_vault(db: fs.Client, *, actor: str, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    return _set_vault_status(db, status="ACTIVE", actor=actor, now=now, audit_hmac_key=audit_hmac_key)
