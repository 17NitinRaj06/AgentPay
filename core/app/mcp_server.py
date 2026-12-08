from __future__ import annotations

import asyncio
import json
import math
from datetime import datetime, timezone
from decimal import Decimal
from typing import Annotated, Any, Callable

from mcp.server.fastmcp import Context, FastMCP
from mcp.types import CallToolResult, TextContent
from pydantic import Field

from app.models import (
    CATEGORY_PATTERN,
    IDEMPOTENCY_KEY_PATTERN,
    VPA_PATTERN,
    PaymentRequest,
    paise_to_inr,
)
from app.policy.engine import PaymentRequestInput
from app.services.approvals import ApprovalError, get_agent_payment
from app.services.payments import IdempotencyConflict, create_payment, list_agent_payments
from app.services.vault import get_vault_snapshot

HANDLER_TIMEOUT_SECONDS = 10.0
PAYMENT_ID_PATTERN = r"^pay_[A-Za-z0-9]+$"

PAY_TOOL_DESCRIPTION = (
    "Pay a registered UPI payee from the isolated vault. Always pass the user's "
    "original request verbatim in `instruction`. If the result is BLOCKED or "
    "PENDING_APPROVAL, tell the user the reason codes. Do not retry with a changed "
    "amount, payee or category to get around a block."
)


def _inr(paise: int) -> float:
    return float(paise_to_inr(int(paise)))


def _to_decimal_inr(value: float) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("amount_inr must be a number")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("amount_inr must be a finite number")
    return Decimal(str(value))


def _timeout_result(tool_name: str) -> CallToolResult:
    timeout = f"{HANDLER_TIMEOUT_SECONDS:g}"
    message = f"Handler timed out after {timeout}s. Retry the call."
    if tool_name == "pay":
        message = f"Handler timed out after {timeout}s. Retry with the same idempotency_key."
    error = {
        "error": {
            "code": "TIMEOUT",
            "message": message,
            "retryable": True,
            "tool": tool_name,
        }
    }
    return CallToolResult(
        content=[TextContent(type="text", text=json.dumps(error))],
        structuredContent=error,
        isError=True,
    )


async def _call_with_timeout(tool_name: str, work: Callable[[], Any]) -> Any:
    try:
        return await asyncio.wait_for(asyncio.to_thread(work), timeout=HANDLER_TIMEOUT_SECONDS)
    except asyncio.TimeoutError:
        return _timeout_result(tool_name)


def _context(ctx: Context) -> tuple[Any, datetime, dict[str, Any], str]:
    request = ctx.request_context.request
    if request is None:
        raise RuntimeError("Missing request context")
    state = request.state
    db = getattr(state, "db", None)
    agent = getattr(state, "agent", None)
    now = getattr(state, "now", None)
    audit_hmac_key = getattr(state, "audit_hmac_key", None)
    if db is None or not agent or not agent.get("agent_id"):
        raise RuntimeError("Unauthenticated")
    if not audit_hmac_key:
        raise RuntimeError("AUDIT_HMAC_KEY is not configured")
    if not isinstance(now, datetime):
        now = datetime.now(timezone.utc)
    return db, now, agent, str(audit_hmac_key)


def create_mcp() -> FastMCP:
    mcp = FastMCP(
        "agentupi-vault",
        stateless_http=True,
        json_response=True,
        streamable_http_path="/",
    )

    @mcp.tool(structured_output=False)
    async def get_vault_status(ctx: Context) -> dict | CallToolResult:
        """Return the simulated vault status, balance, spendable amount, daily remaining and policy limits in INR."""
        db, now, _agent, _key = _context(ctx)

        def work() -> dict:
            snapshot = get_vault_snapshot(db, now=now)
            policy = snapshot["policy"]
            return {
                "status": snapshot["status"],
                "balance": _inr(snapshot["balance_paise"]),
                "held": _inr(snapshot["held_paise"]),
                "spendable": _inr(snapshot["spendable_paise"]),
                "daily_spent": _inr(snapshot["daily_spent_paise"]),
                "daily_remaining": _inr(snapshot["daily_remaining_paise"]),
                "limits": {
                    "max_per_txn": _inr(policy["max_per_txn_paise"]),
                    "approval_above": _inr(policy["approval_above_paise"]),
                    "daily": _inr(policy["daily_limit_paise"]),
                },
                "allowed_categories": list(policy["allowed_categories"]),
                "simulated": True,
            }

        return await _call_with_timeout("get_vault_status", work)

    @mcp.tool(description=PAY_TOOL_DESCRIPTION, structured_output=False)
    async def pay(
        ctx: Context,
        payee_vpa: Annotated[str, Field(pattern=VPA_PATTERN)],
        amount_inr: Annotated[float, Field(strict=True, gt=0, le=1_000_000)],
        category: Annotated[str, Field(pattern=CATEGORY_PATTERN, max_length=32)],
        idempotency_key: Annotated[str, Field(pattern=IDEMPOTENCY_KEY_PATTERN)],
        instruction: Annotated[str, Field(min_length=1, max_length=1000)],
        reason: Annotated[str, Field(min_length=1, max_length=200)],
        note: Annotated[str, Field(max_length=200)] = "",
    ) -> dict | CallToolResult:
        db, now, agent, audit_key = _context(ctx)
        validated = PaymentRequest(
            payee_vpa=payee_vpa,
            amount_inr=_to_decimal_inr(amount_inr),
            category=category,
            note=note,
            idempotency_key=idempotency_key,
            intent={"instruction": instruction, "reason": reason},
        )
        req = PaymentRequestInput(
            agent_id=agent["agent_id"],
            payee_vpa=validated.payee_vpa,
            amount_paise=validated.amount_paise,
            category=validated.category,
            note=validated.note,
            intent_instruction=validated.intent.instruction,
            intent_reason=validated.intent.reason,
        )

        def work() -> dict:
            try:
                return create_payment(
                    db,
                    req,
                    now=now,
                    idempotency_key=validated.idempotency_key,
                    audit_hmac_key=audit_key,
                )
            except IdempotencyConflict as exc:
                raise ValueError("Idempotency key reused with a different payload") from exc

        return await _call_with_timeout("pay", work)

    @mcp.tool(structured_output=False)
    async def list_transactions(
        ctx: Context,
        limit: Annotated[int, Field(ge=1, le=50)] = 10,
    ) -> dict | CallToolResult:
        """List this agent's recent payments. Returns at most 50, newest first."""
        db, _now, agent, _key = _context(ctx)

        def work() -> dict:
            items = list_agent_payments(db, agent_id=agent["agent_id"], limit=limit)
            return {
                "payments": [
                    {
                        "payment_id": item["payment_id"],
                        "status": item["status"],
                        "amount_inr": _inr(item["amount_paise"]),
                        "payee_vpa": item["payee_vpa"],
                        "category": item["category"],
                        "reason_codes": item["reason_codes"],
                        "utr": item["utr"],
                        "created_at": item["created_at"],
                    }
                    for item in items
                ]
            }

        return await _call_with_timeout("list_transactions", work)

    @mcp.tool(structured_output=False)
    async def get_payment_status(
        ctx: Context,
        payment_id: Annotated[str, Field(pattern=PAYMENT_ID_PATTERN, min_length=5, max_length=64)],
    ) -> dict | CallToolResult:
        """Return status and reason codes for one of this agent's payments."""
        db, now, agent, audit_key = _context(ctx)

        def work() -> dict:
            try:
                result = get_agent_payment(
                    db,
                    payment_id=payment_id,
                    agent_id=agent["agent_id"],
                    now=now,
                    audit_hmac_key=audit_key,
                )
            except ApprovalError as exc:
                raise ValueError("Payment not found") from exc
            return {
                "payment_id": result["payment_id"],
                "status": result["status"],
                "reason_codes": list(result.get("reason_codes", [])),
                "explain": result.get("explain") or "",
                "amount_inr": _inr(int(result.get("amount_paise", 0))),
                "payee_vpa": result.get("payee_vpa"),
                "category": result.get("category"),
                "utr": result.get("utr"),
                "expires_at": result.get("expires_at"),
            }

        return await _call_with_timeout("get_payment_status", work)

    return mcp
