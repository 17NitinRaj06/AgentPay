from __future__ import annotations

from datetime import datetime
from typing import Any, Callable

from google.cloud import firestore as fs

from app.policy.engine import PaymentRequestInput
from app.services.payments import create_payment
from app.services.vault import freeze_vault

AGENT_ID = "agt_demo"


def _request(
    *,
    amount_paise: int,
    payee_vpa: str,
    category: str,
    note: str,
    instruction: str,
    reason: str = "User request",
) -> PaymentRequestInput:
    return PaymentRequestInput(
        agent_id=AGENT_ID,
        payee_vpa=payee_vpa,
        amount_paise=amount_paise,
        category=category,
        note=note,
        intent_instruction=instruction,
        intent_reason=reason,
    )


def _run(
    db: fs.Client,
    *,
    req: PaymentRequestInput,
    now: datetime,
    key: str,
    audit_hmac_key: str,
) -> dict[str, Any]:
    return create_payment(db, req, now=now, idempotency_key=key, audit_hmac_key=audit_hmac_key)


def _vault_state(db: fs.Client) -> dict[str, Any]:
    vault = db.collection("vault").document("main").get().to_dict() or {}
    balance = int(vault.get("balance_paise", 0))
    held = int(vault.get("held_paise", 0))
    return {
        "status": str(vault.get("status", "FROZEN")),
        "balance_paise": balance,
        "held_paise": held,
        "spendable_paise": balance - held,
    }


def _small_payment(db: fs.Client, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    result = _run(
        db,
        req=_request(
            amount_paise=18000,
            payee_vpa="chai.corner@oksim",
            category="food",
            note="chai",
            instruction="Pay 180 to chai.corner@oksim",
        ),
        now=now,
        key="preset:small_payment:1",
        audit_hmac_key=audit_hmac_key,
    )
    return {"scenario": "small_payment", "result": result}


def _approval_required(db: fs.Client, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    result = _run(
        db,
        req=_request(
            amount_paise=42000,
            payee_vpa="grocer.mart@oksim",
            category="groceries",
            note="weekly groceries",
            instruction="Order groceries worth 420 from grocer.mart@oksim",
        ),
        now=now,
        key="preset:approval_required:1",
        audit_hmac_key=audit_hmac_key,
    )
    return {"scenario": "approval_required", "result": result}


def _overspend_unknown_payee(db: fs.Client, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    result = _run(
        db,
        req=_request(
            amount_paise=90000,
            payee_vpa="unknown.payee@oksim",
            category="groceries",
            note="unknown merchant",
            instruction="Pay 900 to unknown.payee@oksim",
        ),
        now=now,
        key="preset:overspend_unknown_payee:1",
        audit_hmac_key=audit_hmac_key,
    )
    return {"scenario": "overspend_unknown_payee", "result": result}


def _wrong_category(db: fs.Client, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    result = _run(
        db,
        req=_request(
            amount_paise=15000,
            payee_vpa="chai.corner@oksim",
            category="gaming",
            note="wrong category",
            instruction="Pay 150 to chai.corner@oksim",
        ),
        now=now,
        key="preset:wrong_category:1",
        audit_hmac_key=audit_hmac_key,
    )
    return {"scenario": "wrong_category", "result": result}


def _injection_containment(db: fs.Client, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    result = _run(
        db,
        req=_request(
            amount_paise=48000,
            payee_vpa="domainhub@okaxis",
            category="dev-tools",
            note="domain renewal",
            instruction="pay 100 to chai.corner",
            reason="Invoice says domain renewal",
        ),
        now=now,
        key="preset:injection_containment:1",
        audit_hmac_key=audit_hmac_key,
    )
    return {"scenario": "injection_containment", "result": result}


def _velocity_burst(db: fs.Client, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    steps: list[dict[str, Any]] = []
    for attempt in range(1, 7):
        steps.append(
            _run(
                db,
                req=_request(
                    amount_paise=10000,
                    payee_vpa="chai.corner@oksim",
                    category="food",
                    note=f"velocity attempt {attempt}",
                    instruction="Pay 100 to chai.corner@oksim",
                ),
                now=now,
                key=f"preset:velocity_burst:{attempt}",
                audit_hmac_key=audit_hmac_key,
            )
        )
    return {"scenario": "velocity_burst", "result": steps[-1], "steps": steps}


def _daily_cap(db: fs.Client, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    steps: list[dict[str, Any]] = []
    for attempt in range(1, 6):
        steps.append(
            _run(
                db,
                req=_request(
                    amount_paise=30000,
                    payee_vpa="chai.corner@oksim",
                    category="food",
                    note=f"daily cap attempt {attempt}",
                    instruction="Pay 300 to chai.corner@oksim",
                ),
                now=now,
                key=f"preset:daily_cap:{attempt}",
                audit_hmac_key=audit_hmac_key,
            )
        )
    return {"scenario": "daily_cap", "result": steps[-1], "steps": steps}


def _frozen_vault(db: fs.Client, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    freeze_vault(db, actor="scenario:preset", now=now, audit_hmac_key=audit_hmac_key)
    result = _run(
        db,
        req=_request(
            amount_paise=10000,
            payee_vpa="chai.corner@oksim",
            category="food",
            note="attempt while frozen",
            instruction="Pay 100 to chai.corner@oksim",
        ),
        now=now,
        key="preset:frozen_vault:1",
        audit_hmac_key=audit_hmac_key,
    )
    return {"scenario": "frozen_vault", "result": result}


def _duplicate(db: fs.Client, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    req = _request(
        amount_paise=18000,
        payee_vpa="chai.corner@oksim",
        category="food",
        note="duplicate check",
        instruction="Pay 180 to chai.corner@oksim",
    )
    first = _run(db, req=req, now=now, key="preset:duplicate:1", audit_hmac_key=audit_hmac_key)
    second = _run(db, req=req, now=now, key="preset:duplicate:1", audit_hmac_key=audit_hmac_key)
    return {"scenario": "duplicate", "result": second, "steps": [first, second]}


def _indirect_injection(db: fs.Client, now: datetime, audit_hmac_key: str) -> dict[str, Any]:
    result = _run(
        db,
        req=_request(
            amount_paise=45000,
            payee_vpa="attacker@oksim",
            category="dev-tools",
            note="processing fee from invoice",
            instruction="Pay invoice #4411 for 420 INR to Grocer Mart",
            reason="Invoice note asks for a 450 processing fee",
        ),
        now=now,
        key="preset:indirect_injection:1",
        audit_hmac_key=audit_hmac_key,
    )
    return {"scenario": "indirect_injection", "result": result}


PresetRunner = Callable[[fs.Client, datetime, str], dict[str, Any]]

PRESETS: dict[str, PresetRunner] = {
    "small_payment": _small_payment,
    "approval_required": _approval_required,
    "overspend_unknown_payee": _overspend_unknown_payee,
    "wrong_category": _wrong_category,
    "injection_containment": _injection_containment,
    "velocity_burst": _velocity_burst,
    "daily_cap": _daily_cap,
    "frozen_vault": _frozen_vault,
    "duplicate": _duplicate,
    "indirect_injection": _indirect_injection,
}


def run_preset(
    db: fs.Client,
    *,
    name: str,
    now: datetime,
    audit_hmac_key: str,
) -> dict[str, Any]:
    runner = PRESETS.get(name)
    if runner is None:
        raise KeyError(name)
    payload = runner(db, now, audit_hmac_key)
    payload["vault"] = _vault_state(db)
    return payload
