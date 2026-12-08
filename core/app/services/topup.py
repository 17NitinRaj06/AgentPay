from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from google.cloud import firestore as fs

from app.services.audit import append_audit_in_tx
from app.services.utr import generate_unique_utr

INTENT_TTL = timedelta(minutes=10)
SINGLE_TOPUP_LIMIT_PAISE = 10_000_000
VAULT_CAP_PAISE = 50_000_000


class TopUpError(Exception):
    def __init__(self, code: str, message: str, status_code: int = 409):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


def _as_utc(value: Any) -> datetime:
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
    if hasattr(value, "timestamp"):
        return datetime.fromtimestamp(value.timestamp(), tz=timezone.utc)
    return datetime.now(timezone.utc)


def _public_intent(ref: str, data: dict[str, Any], now: datetime) -> dict[str, Any]:
    status = str(data.get("status", "PENDING"))
    expires_at = data.get("expires_at")
    if status == "PENDING" and expires_at is not None and _as_utc(expires_at) <= now:
        status = "EXPIRED"
    return {
        "ref": ref,
        "amount_paise": int(data.get("amount_paise", 0)),
        "status": status,
        "expires_at": _as_utc(expires_at).isoformat() if expires_at is not None else None,
        "utr": data.get("utr"),
        "balance_paise": data.get("balance_paise"),
        "simulated": True,
    }


def create_topup_intent(
    db: fs.Client,
    *,
    amount_paise: int,
    now: datetime,
    dashboard_origin: str,
    actor: str,
) -> dict[str, Any]:
    if amount_paise <= 0 or amount_paise > SINGLE_TOPUP_LIMIT_PAISE:
        raise TopUpError("VALIDATION_ERROR", "Top-up exceeds single top-up limit", 400)
    ref = f"sim_{secrets.token_hex(12)}"
    expires_at = now + INTENT_TTL
    db.collection("topup_intents").document(ref).set(
        {
            "amount_paise": amount_paise,
            "status": "PENDING",
            "created_at": now,
            "expires_at": expires_at,
            "utr": None,
            "balance_paise": None,
            "confirmed_at": None,
            "created_by": actor,
        }
    )
    return {
        "ref": ref,
        "amount_paise": amount_paise,
        "status": "PENDING",
        "expires_at": expires_at.isoformat(),
        "sim_pay_url": f"{dashboard_origin.rstrip('/')}/sim-pay?ref={ref}",
        "simulated": True,
    }


def get_topup_intent(db: fs.Client, *, ref: str, now: datetime) -> dict[str, Any]:
    snap = db.collection("topup_intents").document(ref).get()
    if not snap.exists:
        raise TopUpError("NOT_FOUND", "Top-up intent not found", 404)
    return _public_intent(ref, snap.to_dict() or {}, now)


def confirm_topup_intent(
    db: fs.Client,
    *,
    ref: str,
    now: datetime,
    audit_hmac_key: str,
) -> dict[str, Any]:
    @fs.transactional
    def _tx(tx: fs.Transaction) -> dict[str, Any]:
        intent_ref = db.collection("topup_intents").document(ref)
        vault_ref = db.collection("vault").document("main")
        ledger_counter_ref = db.collection("counters").document("ledger")
        audit_head_ref = db.collection("counters").document("audit_head")

        intent_snap = intent_ref.get(transaction=tx)
        if not intent_snap.exists:
            raise TopUpError("NOT_FOUND", "Top-up intent not found", 404)
        intent = intent_snap.to_dict() or {}
        if intent.get("status") == "CONFIRMED":
            return {
                "ref": ref,
                "status": "CONFIRMED",
                "utr": intent.get("utr"),
                "balance_paise": int(intent.get("balance_paise", 0)),
                "simulated": True,
            }
        if intent.get("status") != "PENDING":
            raise TopUpError("INVALID_STATE", "Top-up intent is not pending")
        expires_at = intent.get("expires_at")
        if expires_at is not None and _as_utc(expires_at) <= now:
            raise TopUpError("INVALID_STATE", "This simulated top-up expired")

        vault_snap = vault_ref.get(transaction=tx)
        counter_snap = ledger_counter_ref.get(transaction=tx)
        head_snap = audit_head_ref.get(transaction=tx)
        if not vault_snap.exists:
            raise TopUpError("INVALID_STATE", "Vault not found", 500)

        vault = vault_snap.to_dict() or {}
        amount = int(intent.get("amount_paise", 0))
        balance = int(vault.get("balance_paise", 0))
        held = int(vault.get("held_paise", 0))
        new_balance = balance + amount
        if new_balance > VAULT_CAP_PAISE:
            raise TopUpError("VALIDATION_ERROR", "Vault cap exceeded", 400)

        next_seq = int((counter_snap.to_dict() or {}).get("next_seq", 0)) + 1
        utr = generate_unique_utr(
            now,
            lambda candidate: db.collection("utrs").document(candidate).get(transaction=tx).exists,
        )

        tx.set(db.collection("utrs").document(utr), {"created_at": now, "ref": ref})
        tx.set(
            db.collection("ledger").document(f"{next_seq:010d}"),
            {
                "type": "TOPUP",
                "payment_id": None,
                "amount_paise": amount,
                "balance_after_paise": new_balance,
                "held_after_paise": held,
                "utr": utr,
                "created_at": now,
            },
        )
        tx.set(vault_ref, {"balance_paise": new_balance, "updated_at": now}, merge=True)
        tx.set(ledger_counter_ref, {"next_seq": next_seq}, merge=True)
        tx.set(
            intent_ref,
            {
                "status": "CONFIRMED",
                "utr": utr,
                "balance_paise": new_balance,
                "confirmed_at": now,
            },
            merge=True,
        )
        append_audit_in_tx(
            tx,
            db,
            head=(head_snap.to_dict() or {}) if head_snap.exists else {},
            hmac_key=audit_hmac_key,
            actor="sim-pay",
            event="TOPUP",
            data={"amount_paise": amount, "utr": utr, "ref": ref},
            now=now,
        )
        return {
            "ref": ref,
            "status": "CONFIRMED",
            "utr": utr,
            "balance_paise": new_balance,
            "simulated": True,
        }

    return _tx(db.transaction())
