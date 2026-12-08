from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query, Request

from app.deps import api_error, get_audit_key, get_db, get_now, require_agent_dep
from app.models import PaymentRequest
from app.policy.engine import PaymentRequestInput
from app.services.approvals import ApprovalError, get_agent_payment
from app.services.payments import IdempotencyConflict, create_payment, list_agent_payments
from app.services.vault import get_vault_snapshot

router = APIRouter(prefix="/v1", tags=["agent"])


@router.get("/vault")
def get_vault(request: Request, _agent: dict[str, Any] = Depends(require_agent_dep)) -> dict[str, Any]:
    db = get_db(request)
    try:
        snapshot = get_vault_snapshot(db, now=get_now(request))
    except ValueError:
        raise api_error(500, "INTERNAL", "Vault not found")
    snapshot["simulated"] = True
    return snapshot


@router.post("/payments")
def post_payment(payload: PaymentRequest, request: Request, agent: dict[str, Any] = Depends(require_agent_dep)) -> dict[str, Any]:
    db = get_db(request)
    req = PaymentRequestInput(
        agent_id=agent["agent_id"],
        payee_vpa=payload.payee_vpa,
        amount_paise=payload.amount_paise,
        category=payload.category,
        note=payload.note,
        intent_instruction=payload.intent.instruction,
        intent_reason=payload.intent.reason,
    )
    try:
        result = create_payment(db, req, now=get_now(request), idempotency_key=payload.idempotency_key, audit_hmac_key=get_audit_key(request))
    except IdempotencyConflict:
        raise api_error(409, "IDEMPOTENCY_CONFLICT", "Same idempotency key used with different payload")
    return result


@router.get("/payments")
def list_payments(
    request: Request,
    limit: int = Query(default=10, ge=1, le=50),
    agent: dict[str, Any] = Depends(require_agent_dep),
) -> list[dict[str, Any]]:
    db = get_db(request)
    return list_agent_payments(db, agent_id=agent["agent_id"], limit=limit)


@router.get("/payments/{payment_id}")
def get_payment_route(payment_id: str, request: Request, agent: dict[str, Any] = Depends(require_agent_dep)) -> dict[str, Any]:
    db = get_db(request)
    try:
        return get_agent_payment(
            db,
            payment_id=payment_id,
            agent_id=agent["agent_id"],
            now=get_now(request),
            audit_hmac_key=get_audit_key(request),
        )
    except ApprovalError:
        raise api_error(404, "NOT_FOUND", "Not found")
