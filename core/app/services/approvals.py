from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from google.cloud import firestore as fs

from app.policy.engine import (
    AgentState,
    PayeeState,
    PaymentRequestInput,
    PolicyState,
    VaultSnapshot,
    VaultState,
    evaluate_blocking_checks,
)
from app.services.audit import append_audit_in_tx
from app.services.payments import _as_utc, _daily_key, _seq_id, _trim_attempts


class ApprovalError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _tx_get(tx: fs.Transaction, ref: fs.DocumentReference) -> fs.DocumentSnapshot:
    # google-cloud-firestore returns generator-like in some APIs? tx.get(ref) returns DocumentSnapshot.
    snap = ref.get(transaction=tx)
    # handle generator (if query) - not expected
    if hasattr(snap, "exists"):
        return snap
    # if it's a generator, consume first
    items = list(snap)
    return items[0] if items else snap


def _require_exists(snap: fs.DocumentSnapshot, msg: str) -> dict[str, Any]:
    if not snap.exists:
        raise ApprovalError("NOT_FOUND", msg)
    return snap.to_dict() or {}


def _payment_result(payment_id: str, data: dict[str, Any]) -> dict[str, Any]:
    expires_at = data.get("expires_at")
    if hasattr(expires_at, "isoformat"):
        expires_at = _as_utc(expires_at).isoformat()
    return {
        "payment_id": payment_id,
        "status": data.get("status"),
        "reason_codes": list(data.get("reason_codes", [])),
        "explain": data.get("explain") or "",
        "utr": data.get("utr"),
        "expires_at": expires_at,
        "payload_hash": data.get("payload_hash"),
    }


def _load_reval_state(
    tx: fs.Transaction, db: fs.Client, payment: dict[str, Any], now: datetime
) -> dict[str, Any]:
    vault_ref = db.collection("vault").document("main")
    policy_version = int(payment.get("policy_version", 1))
    policy_ref = db.collection("policies").document(str(policy_version))
    agent_ref = db.collection("agents").document(str(payment["agent_id"]))
    payee_ref = db.collection("payees").document(str(payment["payee_vpa"]).lower())
    daily_ref = db.collection("daily").document(_daily_key(now))
    velocity_ref = db.collection("velocity").document(str(payment["agent_id"]))
    ledger_counter_ref = db.collection("counters").document("ledger")
    audit_head_ref = db.collection("counters").document("audit_head")

    vault_snap = _tx_get(tx, vault_ref)
    policy_snap = _tx_get(tx, policy_ref)
    agent_snap = _tx_get(tx, agent_ref)
    payee_snap = _tx_get(tx, payee_ref)
    daily_snap = _tx_get(tx, daily_ref)
    velocity_snap = _tx_get(tx, velocity_ref)
    ledger_counter_snap = _tx_get(tx, ledger_counter_ref)
    audit_head_snap = _tx_get(tx, audit_head_ref)

    return {
        "vault_ref": vault_ref,
        "vault": (vault_snap.to_dict() or {}),
        "policy": (policy_snap.to_dict() or {}) if policy_snap.exists else {},
        "agent": (agent_snap.to_dict() or {}) if agent_snap.exists else {},
        "agent_exists": agent_snap.exists,
        "payee": (payee_snap.to_dict() or {}) if payee_snap.exists else None,
        "payee_exists": payee_snap.exists,
        "daily_ref": daily_ref,
        "daily": (daily_snap.to_dict() or {}) if daily_snap.exists else {},
        "velocity": (velocity_snap.to_dict() or {}) if velocity_snap.exists else {},
        "ledger_counter_ref": ledger_counter_ref,
        "ledger_counter": (ledger_counter_snap.to_dict() or {}) if ledger_counter_snap.exists else {},
        "audit_head": (audit_head_snap.to_dict() or {}) if audit_head_snap.exists else {},
    }


def _build_reval_decision(payment: dict[str, Any], loaded: dict[str, Any], now: datetime):
    policy_data = loaded["policy"] or {}
    policy = PolicyState(
        max_per_txn_paise=int(policy_data.get("max_per_txn_paise", 0)),
        approval_above_paise=int(policy_data.get("approval_above_paise", 0)),
        daily_limit_paise=int(policy_data.get("daily_limit_paise", 0)),
        allowed_categories=tuple(policy_data.get("allowed_categories", [])),
        payee_mode=str(policy_data.get("payee_mode", "ALLOWLIST_ONLY")).lower(),
        velocity_max=int(policy_data.get("velocity_max", 0)),
        velocity_window_seconds=int(policy_data.get("velocity_window_s", 0)),
    )

    amount = int(payment["amount_paise"])
    vault_data = loaded["vault"]
    # Held already includes this payment's reservation; exclude it so balance check
    # evaluates the reservation itself, not "room for another payment".
    held = int(vault_data.get("held_paise", 0))
    effective_held = max(0, held - amount)
    vault = VaultSnapshot(
        status=str(vault_data.get("status", "FROZEN")),
        balance_paise=int(vault_data.get("balance_paise", 0)),
        held_paise=effective_held,
    )

    agent_data = loaded["agent"] or {}
    revoked_at = agent_data.get("revoked_at")
    if hasattr(revoked_at, "timestamp"):
        revoked_at = datetime.fromtimestamp(revoked_at.timestamp(), tz=timezone.utc)
    agent = AgentState(
        agent_id=str(payment["agent_id"]),
        revoked_at=revoked_at,
        budget_daily_paise=agent_data.get("budget_daily_paise"),
    )

    payee = None
    if loaded["payee_exists"]:
        p = loaded["payee"] or {}
        if p.get("listed", True):
            payee = PayeeState(
                vpa=str(payment["payee_vpa"]).lower(),
                display_name=str(p.get("display_name", "")),
                category=str(p.get("category", "")),
                active=True,
            )

    daily = loaded["daily"] or {}
    # Daily total already includes this held payment; exclude it to avoid double-count.
    vault_today_total = max(0, int(daily.get("vault_total_paise", 0)) - amount)
    agent_totals = daily.get("agent_totals", {}) or {}
    agent_today_total = max(0, int(agent_totals.get(str(payment["agent_id"]), 0)) - amount)

    recent_attempts = _trim_attempts(list((loaded.get("velocity") or {}).get("attempts", [])), now, policy.velocity_window_seconds)

    req = PaymentRequestInput(
        agent_id=str(payment["agent_id"]),
        payee_vpa=str(payment["payee_vpa"]),
        amount_paise=amount,
        category=str(payment["category"]),
        note=str(payment.get("note", "")),
        intent_instruction=str((payment.get("intent") or {}).get("instruction", "")),
        intent_reason=str((payment.get("intent") or {}).get("reason", "")),
    )
    state = VaultState(
        vault=vault,
        policy=policy,
        payee=payee,
        agent=agent,
        vault_today_total_paise=vault_today_total,
        agent_today_total_paise=agent_today_total,
        recent_attempts=tuple(recent_attempts),
    )
    return evaluate_blocking_checks(req, state, now)


def _release_hold_in_tx(
    tx: fs.Transaction,
    db: fs.Client,
    *,
    payment_id: str,
    payment: dict[str, Any],
    loaded: dict[str, Any],
    now: datetime,
    actor: str,
    event: str,
    status: str,
    reason_codes: list[str],
    audit_hmac_key: str,
) -> dict[str, Any]:
    vault_data = loaded["vault"]
    balance = int(vault_data.get("balance_paise", 0))
    held = int(vault_data.get("held_paise", 0))
    amount = int(payment["amount_paise"])
    if held < amount:
        # invariant violation; clamp to avoid negative held
        held_to_release = held
    else:
        held_to_release = amount
    new_held = held - held_to_release

    ledger_counter = loaded.get("ledger_counter") or {}
    next_seq = int(ledger_counter.get("next_seq", 0)) + 1
    ledger_ref = db.collection("ledger").document(_seq_id(next_seq))
    tx.set(
        ledger_ref,
        {
            "type": "RELEASE",
            "payment_id": payment_id,
            "amount_paise": amount,
            "balance_after_paise": balance,
            "held_after_paise": new_held,
            "utr": None,
            "created_at": now,
        },
    )

    # daily totals subtract on release
    daily = loaded.get("daily") or {}
    daily_key = _daily_key(now)
    vault_today = max(0, int(daily.get("vault_total_paise", 0)) - amount)
    agent_totals = dict(daily.get("agent_totals", {}) or {})
    agent_id = str(payment["agent_id"])
    agent_totals[agent_id] = max(0, int(agent_totals.get(agent_id, 0)) - amount)

    tx.set(loaded["vault_ref"], {"held_paise": new_held, "updated_at": now}, merge=True)
    tx.set(loaded["daily_ref"], {"vault_total_paise": vault_today, "agent_totals": agent_totals, "date": daily_key}, merge=True)
    tx.set(loaded["ledger_counter_ref"], {"next_seq": next_seq}, merge=True)

    payment_updates = {
        "status": status,
        "reason_codes": reason_codes,
        "decided_at": now,
        "resolved_at": now,
    }
    tx.set(db.collection("payments").document(payment_id), payment_updates, merge=True)

    append_audit_in_tx(
        tx,
        db,
        head=loaded.get("audit_head"),
        hmac_key=audit_hmac_key,
        actor=actor,
        event=event,
        data={"payment_id": payment_id, "status": status, "reason_codes": reason_codes},
        now=now,
    )
    result = dict(payment)
    result.update(payment_updates)
    return _payment_result(payment_id, result)


def _settle_hold_in_tx(
    tx: fs.Transaction,
    db: fs.Client,
    *,
    payment_id: str,
    payment: dict[str, Any],
    loaded: dict[str, Any],
    now: datetime,
    actor: str,
    audit_hmac_key: str,
) -> dict[str, Any]:
    vault_data = loaded["vault"]
    balance = int(vault_data.get("balance_paise", 0))
    held = int(vault_data.get("held_paise", 0))
    amount = int(payment["amount_paise"])
    if balance < amount or held < amount:
        raise ApprovalError("INVALID_STATE", "Cannot settle: insufficient balance or hold")
    new_balance = balance - amount
    new_held = held - amount

    ledger_counter = loaded.get("ledger_counter") or {}
    next_seq = int(ledger_counter.get("next_seq", 0)) + 1
    utr = f"SIM{now.strftime('%y%m%d%H%M%S')}{payment_id[-6:].upper()}"
    ledger_ref = db.collection("ledger").document(_seq_id(next_seq))
    tx.set(
        ledger_ref,
        {
            "type": "DEBIT",
            "payment_id": payment_id,
            "amount_paise": amount,
            "balance_after_paise": new_balance,
            "held_after_paise": new_held,
            "utr": utr,
            "created_at": now,
        },
    )
    # No daily total change when hold converts to settle.
    tx.set(loaded["vault_ref"], {"balance_paise": new_balance, "held_paise": new_held, "updated_at": now}, merge=True)
    tx.set(loaded["ledger_counter_ref"], {"next_seq": next_seq}, merge=True)

    payment_updates = {
        "status": "SETTLED",
        "reason_codes": [],
        "utr": utr,
        "decided_at": now,
        "resolved_at": now,
    }
    tx.set(db.collection("payments").document(payment_id), payment_updates, merge=True)
    append_audit_in_tx(
        tx,
        db,
        head=loaded.get("audit_head"),
        hmac_key=audit_hmac_key,
        actor=actor,
        event="APPROVAL_ACTION",
        data={"payment_id": payment_id, "action": "APPROVE", "status": "SETTLED"},
        now=now,
    )
    result = dict(payment)
    result.update(payment_updates)
    result["explain"] = "Payment approved and settled."
    return _payment_result(payment_id, result)


def approve_payment(
    db: fs.Client,
    *,
    payment_id: str,
    payload_hash: str,
    actor: str,
    now: datetime,
    audit_hmac_key: str = "dev-audit-key",
) -> dict[str, Any]:
    now = _as_utc(now)

    @fs.transactional
    def _tx(tx: fs.Transaction) -> dict[str, Any]:
        payment_ref = db.collection("payments").document(payment_id)
        payment_snap = _tx_get(tx, payment_ref)
        payment = _require_exists(payment_snap, "payment not found")

        if payment.get("status") != "PENDING_APPROVAL":
            raise ApprovalError("INVALID_STATE", "Payment is not pending approval")
        if payment.get("payload_hash") != payload_hash:
            raise ApprovalError("INVALID_STATE", "payload_hash mismatch")

        loaded = _load_reval_state(tx, db, payment, now)
        decision = _build_reval_decision(payment, loaded, now)

        # Frozen: block approval action result but leave payment pending.
        if decision.reason_codes and any(c.value == "VAULT_FROZEN" for c in decision.reason_codes):
            append_audit_in_tx(
                tx,
                db,
                head=loaded.get("audit_head"),
                hmac_key=audit_hmac_key,
                actor=actor,
                event="APPROVAL_ACTION",
                data={"payment_id": payment_id, "action": "APPROVE", "status": "PENDING_APPROVAL", "reason_codes": [c.value for c in decision.reason_codes]},
                now=now,
            )
            result = dict(payment)
            result["status"] = "PENDING_APPROVAL"
            result["reason_codes"] = [c.value for c in decision.reason_codes]
            result["explain"] = "Vault is frozen; payment remains pending."
            return _payment_result(payment_id, result)

        # Any BLOCK-class code => reject and release hold.
        if decision.outcome == "BLOCK":
            codes = [c.value for c in decision.reason_codes]
            return _release_hold_in_tx(
                tx,
                db,
                payment_id=payment_id,
                payment=payment,
                loaded=loaded,
                now=now,
                actor=actor,
                event="APPROVAL_ACTION",
                status="REJECTED",
                reason_codes=codes,
                audit_hmac_key=audit_hmac_key,
            )

        # APPROVE (blocking checks passed) => settle.
        return _settle_hold_in_tx(tx, db, payment_id=payment_id, payment=payment, loaded=loaded, now=now, actor=actor, audit_hmac_key=audit_hmac_key)

    return _tx(db.transaction())


def reject_payment(
    db: fs.Client,
    *,
    payment_id: str,
    payload_hash: str,
    actor: str,
    now: datetime,
    audit_hmac_key: str = "dev-audit-key",
) -> dict[str, Any]:
    now = _as_utc(now)

    @fs.transactional
    def _tx(tx: fs.Transaction) -> dict[str, Any]:
        payment_ref = db.collection("payments").document(payment_id)
        payment = _require_exists(_tx_get(tx, payment_ref), "payment not found")
        if payment.get("status") != "PENDING_APPROVAL":
            raise ApprovalError("INVALID_STATE", "Payment is not pending approval")
        if payment.get("payload_hash") != payload_hash:
            raise ApprovalError("INVALID_STATE", "payload_hash mismatch")
        loaded = _load_reval_state(tx, db, payment, now)
        return _release_hold_in_tx(
            tx,
            db,
            payment_id=payment_id,
            payment=payment,
            loaded=loaded,
            now=now,
            actor=actor,
            event="APPROVAL_ACTION",
            status="REJECTED",
            reason_codes=list(payment.get("reason_codes") or []),
            audit_hmac_key=audit_hmac_key,
        )

    return _tx(db.transaction())


def _expire_one(
    db: fs.Client,
    *,
    payment_id: str,
    now: datetime,
    audit_hmac_key: str,
    actor: str = "system:expiry",
) -> bool:
    now = _as_utc(now)

    @fs.transactional
    def _tx(tx: fs.Transaction) -> bool:
        payment_ref = db.collection("payments").document(payment_id)
        snap = _tx_get(tx, payment_ref)
        if not snap.exists:
            return False
        payment = snap.to_dict() or {}
        if payment.get("status") != "PENDING_APPROVAL":
            return False
        expires_at = payment.get("expires_at")
        if expires_at is None:
            return False
        if hasattr(expires_at, "timestamp"):
            exp_dt = datetime.fromtimestamp(expires_at.timestamp(), tz=timezone.utc)
        else:
            exp_dt = _as_utc(expires_at)
        if exp_dt > now:
            return False
        loaded = _load_reval_state(tx, db, payment, now)
        _release_hold_in_tx(
            tx,
            db,
            payment_id=payment_id,
            payment=payment,
            loaded=loaded,
            now=now,
            actor=actor,
            event="APPROVAL_ACTION",
            status="EXPIRED",
            reason_codes=list(payment.get("reason_codes") or []),
            audit_hmac_key=audit_hmac_key,
        )
        return True

    return _tx(db.transaction())


def expire_pending_payments(db: fs.Client, *, now: datetime, audit_hmac_key: str = "dev-audit-key") -> int:
    now = _as_utc(now)
    # sweeper: find pending payments whose expires_at <= now
    # simple scan (demo scale). Index exists per docs.
    query = db.collection("payments").where("status", "==", "PENDING_APPROVAL").where("expires_at", "<=", now)
    count = 0
    for doc in query.stream():
        if _expire_one(db, payment_id=doc.id, now=now, audit_hmac_key=audit_hmac_key):
            count += 1
    return count


def get_payment(
    db: fs.Client,
    payment_id: str,
    *,
    now: datetime | None = None,
    audit_hmac_key: str = "dev-audit-key",
) -> dict[str, Any]:
    snap = db.collection("payments").document(payment_id).get()
    if not snap.exists:
        raise ApprovalError("NOT_FOUND", "payment not found")
    data = snap.to_dict() or {}
    if now is not None and data.get("status") == "PENDING_APPROVAL":
        expires_at = data.get("expires_at")
        if expires_at is not None:
            exp_dt = datetime.fromtimestamp(expires_at.timestamp(), tz=timezone.utc) if hasattr(expires_at, "timestamp") else _as_utc(expires_at)
            if exp_dt <= _as_utc(now):
                _expire_one(db, payment_id=payment_id, now=now, audit_hmac_key=audit_hmac_key)
                snap = db.collection("payments").document(payment_id).get()
                data = snap.to_dict() or {}
    return _payment_result(payment_id, data)


def get_agent_payment(
    db: fs.Client,
    *,
    payment_id: str,
    agent_id: str,
    now: datetime | None = None,
    audit_hmac_key: str = "dev-audit-key",
) -> dict[str, Any]:
    """Fetch one payment and enforce agent ownership (foreign ids are not found)."""
    snap = db.collection("payments").document(payment_id).get()
    data = snap.to_dict() or {}
    if not snap.exists or data.get("agent_id") != agent_id:
        raise ApprovalError("NOT_FOUND", "payment not found")
    result = get_payment(db, payment_id, now=now, audit_hmac_key=audit_hmac_key)
    result["agent_id"] = data.get("agent_id")
    result["payee_vpa"] = data.get("payee_vpa")
    result["amount_paise"] = int(data.get("amount_paise", 0))
    result["category"] = data.get("category")
    return result
