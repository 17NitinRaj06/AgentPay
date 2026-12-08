from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any

import ulid
from google.cloud import firestore as fs

from app.policy.engine import (
    AgentState,
    Decision,
    PayeeState,
    PaymentRequestInput,
    PolicyState,
    VaultSnapshot,
    VaultState,
    evaluate,
)
from app.services.audit import append_audit_in_tx

try:
    from zoneinfo import ZoneInfo

    IST = ZoneInfo("Asia/Kolkata")
except Exception:  # pragma: no cover - Windows env without tzdata
    IST = timezone(timedelta(hours=5, minutes=30))

MAX_LIST_LIMIT = 100


class IdempotencyConflict(Exception):
    pass


def _canonical_payload(req: PaymentRequestInput) -> str:
    payload = {
        "agent_id": req.agent_id,
        "payee_vpa": req.payee_vpa,
        "amount_paise": req.amount_paise,
        "category": req.category,
        "note": req.note,
        "intent": {"instruction": req.intent_instruction, "reason": req.intent_reason},
    }
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def payload_hash(req: PaymentRequestInput) -> str:
    return hashlib.sha256(_canonical_payload(req).encode("utf-8")).hexdigest()


def idempotency_doc_id(agent_id: str, idempotency_key: str) -> str:
    raw = f"{agent_id}|{idempotency_key}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def _daily_key(now: datetime) -> str:
    return now.astimezone(IST).date().isoformat()


def _payment_id() -> str:
    return f"pay_{ulid.new()}"


def _seq_id(seq: int) -> str:
    return f"{seq:010d}"


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _trim_attempts(attempts: list[Any], now: datetime, window_s: int) -> list[datetime]:
    cutoff = now.timestamp() - window_s
    out: list[datetime] = []
    for item in attempts:
        if isinstance(item, datetime):
            dt = _as_utc(item)
        elif hasattr(item, "timestamp"):
            dt = datetime.fromtimestamp(item.timestamp(), tz=timezone.utc)
        else:
            continue
        if dt.timestamp() >= cutoff:
            out.append(dt)
    return out


def _load_state(
    tx: fs.Transaction,
    db: fs.Client,
    req: PaymentRequestInput,
    now: datetime,
    idempotency_key: str,
) -> tuple[dict[str, Any], str]:
    # ALL READS FIRST
    vault_ref = db.collection("vault").document("main")
    agent_ref = db.collection("agents").document(req.agent_id)
    payee_ref = db.collection("payees").document(req.payee_vpa.lower())
    daily_ref = db.collection("daily").document(_daily_key(now))
    velocity_ref = db.collection("velocity").document(req.agent_id)
    idem_ref = db.collection("idempotency").document(idempotency_doc_id(req.agent_id, idempotency_key))
    ledger_counter_ref = db.collection("counters").document("ledger")
    audit_head_ref = db.collection("counters").document("audit_head")

    vault_snap = vault_ref.get(transaction=tx)
    if not vault_snap.exists:
        raise ValueError("vault not found")
    vault_data = vault_snap.to_dict() or {}
    policy_version = int(vault_data.get("policy_version", 1))
    policy_ref = db.collection("policies").document(str(policy_version))

    policy_snap = policy_ref.get(transaction=tx)
    agent_snap = agent_ref.get(transaction=tx)
    payee_snap = payee_ref.get(transaction=tx)
    daily_snap = daily_ref.get(transaction=tx)
    velocity_snap = velocity_ref.get(transaction=tx)
    idem_snap = idem_ref.get(transaction=tx)
    ledger_counter_snap = ledger_counter_ref.get(transaction=tx)
    audit_head_snap = audit_head_ref.get(transaction=tx)

    return {
        "vault_ref": vault_ref,
        "vault": vault_data,
        "policy_ref": policy_ref,
        "policy": (policy_snap.to_dict() or {}) if policy_snap.exists else None,
        "policy_version": policy_version,
        "agent_ref": agent_ref,
        "agent": (agent_snap.to_dict() or {}) if agent_snap.exists else None,
        "agent_exists": agent_snap.exists,
        "payee_ref": payee_ref,
        "payee": (payee_snap.to_dict() or {}) if payee_snap.exists else None,
        "payee_exists": payee_snap.exists,
        "daily_ref": daily_ref,
        "daily": (daily_snap.to_dict() or {}) if daily_snap.exists else None,
        "velocity_ref": velocity_ref,
        "velocity": (velocity_snap.to_dict() or {}) if velocity_snap.exists else None,
        "idem_ref": idem_ref,
        "idem": (idem_snap.to_dict() or {}) if idem_snap.exists else None,
        "idem_exists": idem_snap.exists,
        "ledger_counter_ref": ledger_counter_ref,
        "ledger_counter": (ledger_counter_snap.to_dict() or {}) if ledger_counter_snap.exists else None,
        "audit_head_ref": audit_head_ref,
        "audit_head": (audit_head_snap.to_dict() or {}) if audit_head_snap.exists else None,
    }, _daily_key(now)


def _decision_for(req: PaymentRequestInput, loaded: dict[str, Any], now: datetime) -> tuple[Decision, list[datetime]]:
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

    vault_data = loaded["vault"]
    vault = VaultSnapshot(
        status=str(vault_data.get("status", "FROZEN")),
        balance_paise=int(vault_data.get("balance_paise", 0)),
        held_paise=int(vault_data.get("held_paise", 0)),
    )

    agent_data = loaded["agent"] or {}
    revoked_at = agent_data.get("revoked_at")
    if hasattr(revoked_at, "timestamp"):
        revoked_at_dt = datetime.fromtimestamp(revoked_at.timestamp(), tz=timezone.utc)
    else:
        revoked_at_dt = revoked_at
    agent = AgentState(
        agent_id=req.agent_id,
        revoked_at=revoked_at_dt,
        budget_daily_paise=agent_data.get("budget_daily_paise"),
    )

    payee = None
    if loaded["payee_exists"]:
        p = loaded["payee"] or {}
        if p.get("listed", True):
            payee = PayeeState(
                vpa=req.payee_vpa.lower(),
                display_name=str(p.get("display_name", "")),
                category=str(p.get("category", "")),
                active=bool(p.get("listed", True)),
            )

    daily = loaded["daily"] or {}
    vault_today_total = int(daily.get("vault_total_paise", 0))
    agent_totals = daily.get("agent_totals", {}) or {}
    agent_today_total = int(agent_totals.get(req.agent_id, 0))

    velocity_data = loaded["velocity"] or {}
    recent_attempts = _trim_attempts(list(velocity_data.get("attempts", [])), now, policy.velocity_window_seconds)

    state = VaultState(
        vault=vault,
        policy=policy,
        payee=payee,
        agent=agent,
        vault_today_total_paise=vault_today_total,
        agent_today_total_paise=agent_today_total,
        recent_attempts=tuple(recent_attempts),
    )
    decision = evaluate(req, state, now)
    return decision, recent_attempts


def create_payment(
    db: fs.Client,
    req: PaymentRequestInput,
    *,
    now: datetime,
    idempotency_key: str,
    audit_hmac_key: str = "dev-audit-key",
) -> dict[str, Any]:
    now = _as_utc(now)

    @fs.transactional
    def _tx(tx: fs.Transaction) -> dict[str, Any]:
        loaded, daily_key = _load_state(tx, db, req, now, idempotency_key)
        req_hash = payload_hash(req)

        # Idempotency check (read already done; return stored result, no second debit)
        if loaded["idem_exists"]:
            existing = loaded["idem"] or {}
            if existing.get("payload_hash") != req_hash:
                raise IdempotencyConflict("same key with different payload")
            existing_payment_id = str(existing.get("payment_id", ""))
            if not existing_payment_id:
                raise IdempotencyConflict("idempotency record missing payment_id")
            payment_snap = db.collection("payments").document(existing_payment_id).get(transaction=tx)
            if not payment_snap.exists:
                raise ValueError("idempotent payment missing")
            pdata = payment_snap.to_dict() or {}
            return _payment_result_from_doc(existing_payment_id, pdata)

        decision, recent_attempts = _decision_for(req, loaded, now)

        payment_id = _payment_id()
        payment_ref = db.collection("payments").document(payment_id)
        utr: str | None = None
        expires_at = None
        if decision.outcome == "APPROVE":
            status_str = "SETTLED"
            utr = f"SIM{now.strftime('%y%m%d%H%M%S')}{payment_id[-6:].upper()}"
        elif decision.outcome == "PENDING_APPROVAL":
            status_str = "PENDING_APPROVAL"
            expires_at = now + timedelta(minutes=10)
        else:
            status_str = "BLOCKED"

        payment_doc = {
            "agent_id": req.agent_id,
            "idempotency_key": idempotency_key,
            "payload_hash": req_hash,
            "payee_vpa": req.payee_vpa.lower(),
            "category": req.category,
            "note": req.note,
            "amount_paise": int(req.amount_paise),
            "intent": {"instruction": req.intent_instruction, "reason": req.intent_reason},
            "status": status_str,
            "reason_codes": [c.value for c in decision.reason_codes],
            "utr": utr,
            "policy_version": int(loaded["policy_version"]),
            "created_at": now,
            "decided_at": now,
            "expires_at": expires_at,
        }

        # Velocity update (record attempt for every evaluated payment)
        new_attempts = [*recent_attempts, now]
        tx.set(loaded["velocity_ref"], {"attempts": new_attempts}, merge=True)

        vault_data = loaded["vault"]
        balance = int(vault_data.get("balance_paise", 0))
        held = int(vault_data.get("held_paise", 0))
        amount = int(req.amount_paise)

        daily_data = loaded["daily"] or {}
        vault_today = int(daily_data.get("vault_total_paise", 0))
        agent_totals = dict(daily_data.get("agent_totals", {}) or {})
        agent_today = int(agent_totals.get(req.agent_id, 0))

        ledger_counter = loaded["ledger_counter"] or {}
        next_seq = int(ledger_counter.get("next_seq", 0))

        # Apply money effects
        if status_str == "SETTLED":
            if balance - held < amount:
                raise ValueError("insufficient balance at commit")
            balance -= amount
            next_seq += 1
            ledger_ref = db.collection("ledger").document(_seq_id(next_seq))
            tx.set(
                ledger_ref,
                {
                    "type": "DEBIT",
                    "payment_id": payment_id,
                    "amount_paise": amount,
                    "balance_after_paise": balance,
                    "held_after_paise": held,
                    "utr": utr,
                    "created_at": now,
                },
            )
            vault_today += amount
            agent_today += amount
        elif status_str == "PENDING_APPROVAL":
            if balance - held < amount:
                raise ValueError("insufficient balance at commit")
            held += amount
            next_seq += 1
            ledger_ref = db.collection("ledger").document(_seq_id(next_seq))
            tx.set(
                ledger_ref,
                {
                    "type": "HOLD",
                    "payment_id": payment_id,
                    "amount_paise": amount,
                    "balance_after_paise": balance,
                    "held_after_paise": held,
                    "utr": None,
                    "created_at": now,
                },
            )
            vault_today += amount
            agent_today += amount
        # BLOCKED: no ledger, no balance/daily changes

        # Writes (after all reads)
        tx.set(payment_ref, payment_doc)
        tx.set(loaded["idem_ref"], {"payment_id": payment_id, "payload_hash": req_hash, "created_at": now})

        if status_str in {"SETTLED", "PENDING_APPROVAL"}:
            tx.set(loaded["vault_ref"], {"balance_paise": balance, "held_paise": held, "updated_at": now}, merge=True)
            agent_totals[req.agent_id] = agent_today
            tx.set(
                loaded["daily_ref"],
                {"vault_total_paise": vault_today, "agent_totals": agent_totals, "date": daily_key},
                merge=True,
            )
            tx.set(loaded["ledger_counter_ref"], {"next_seq": next_seq}, merge=True)

        reason_values = [c.value for c in decision.reason_codes]
        audit_head = append_audit_in_tx(
            tx,
            db,
            head=loaded.get("audit_head"),
            hmac_key=audit_hmac_key,
            actor=req.agent_id,
            event="PAYMENT_DECISION",
            data={
                "payment_id": payment_id,
                "status": status_str,
                "reason_codes": reason_values,
                "amount_paise": amount,
                "payee_vpa": req.payee_vpa.lower(),
            },
            now=now,
        )

        auto_freeze = bool((loaded.get("policy") or {}).get("auto_freeze_on_velocity", False))
        if (
            status_str == "BLOCKED"
            and auto_freeze
            and "VELOCITY_EXCEEDED" in reason_values
            and str(vault_data.get("status", "FROZEN")) != "FROZEN"
        ):
            tx.set(loaded["vault_ref"], {"status": "FROZEN", "updated_at": now}, merge=True)
            append_audit_in_tx(
                tx,
                db,
                head=audit_head,
                hmac_key=audit_hmac_key,
                actor="system:velocity",
                event="FREEZE",
                data={"reason": "VELOCITY_EXCEEDED", "payment_id": payment_id},
                now=now,
            )

        return _payment_result_from_doc(payment_id, payment_doc)

    transaction = db.transaction()
    return _tx(transaction)


def _iso(dt: Any) -> str | None:
    if dt is None:
        return None
    if hasattr(dt, "isoformat"):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    return str(dt)


def list_agent_payments(db: fs.Client, *, agent_id: str, limit: int = 10) -> list[dict[str, Any]]:
    limit = max(1, min(limit, MAX_LIST_LIMIT))
    docs = (
        db.collection("payments")
        .where("agent_id", "==", agent_id)
        .order_by("created_at", direction=fs.Query.DESCENDING)
        .limit(limit)
        .stream()
    )
    items: list[dict[str, Any]] = []
    for d in docs:
        data = d.to_dict() or {}
        items.append(
            {
                "payment_id": d.id,
                "status": data.get("status"),
                "amount_paise": int(data.get("amount_paise", 0)),
                "payee_vpa": data.get("payee_vpa"),
                "category": data.get("category"),
                "reason_codes": list(data.get("reason_codes", [])),
                "utr": data.get("utr"),
                "created_at": _iso(data.get("created_at")),
            }
        )
    return items


def _payment_result_from_doc(payment_id: str, data: dict[str, Any]) -> dict[str, Any]:
    expires_at = data.get("expires_at")
    if hasattr(expires_at, "isoformat"):
        expires_at = expires_at.isoformat()
    return {
        "payment_id": payment_id,
        "status": data.get("status"),
        "reason_codes": list(data.get("reason_codes", [])),
        "explain": _explain_for_codes(list(data.get("reason_codes", [])), str(data.get("status", ""))),
        "utr": data.get("utr"),
        "expires_at": expires_at,
    }


def _explain_for_codes(codes: list[str], status: str) -> str:
    if not codes:
        return "Payment approved by policy."
    if len(codes) == 1:
        return codes[0]
    if status == "BLOCKED":
        return "Payment blocked: " + "; ".join(codes)
    return "Approval required: " + "; ".join(codes)
