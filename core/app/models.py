from __future__ import annotations

from decimal import Decimal, InvalidOperation, ROUND_DOWN
from enum import Enum
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

VPA_PATTERN = r"^[a-zA-Z0-9._-]{2,40}@[a-zA-Z]{2,20}$"
CATEGORY_PATTERN = r"^[a-z][a-z0-9-]{0,31}$"
IDEMPOTENCY_KEY_PATTERN = (
    r"^(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
    r"|[A-Za-z0-9_-]{16,64})$"
)

MAX_INR = Decimal("1000000")
ONE_HUNDRED = Decimal("100")


class ReasonCode(str, Enum):
    VAULT_FROZEN = "VAULT_FROZEN"
    AGENT_REVOKED = "AGENT_REVOKED"
    INVALID_AMOUNT = "INVALID_AMOUNT"
    VELOCITY_EXCEEDED = "VELOCITY_EXCEEDED"
    PAYEE_NOT_ALLOWLISTED = "PAYEE_NOT_ALLOWLISTED"
    CATEGORY_NOT_ALLOWED = "CATEGORY_NOT_ALLOWED"
    CATEGORY_MISMATCH = "CATEGORY_MISMATCH"
    EXCEEDS_MAX_PER_TXN = "EXCEEDS_MAX_PER_TXN"
    EXCEEDS_DAILY_LIMIT = "EXCEEDS_DAILY_LIMIT"
    EXCEEDS_AGENT_BUDGET = "EXCEEDS_AGENT_BUDGET"
    INSUFFICIENT_BALANCE = "INSUFFICIENT_BALANCE"
    INTENT_MISSING = "INTENT_MISSING"
    INTENT_MISMATCH = "INTENT_MISMATCH"
    APPROVAL_REQUIRED = "APPROVAL_REQUIRED"


Outcome = Literal["APPROVE", "PENDING_APPROVAL", "BLOCK"]


def _to_decimal(value: object) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (str, int, Decimal)):
        raise ValueError("amount must be a string, int, or Decimal")
    if isinstance(value, float):
        # unreachable due to type check, but guard explicitly
        raise ValueError("float amounts are not allowed")
    try:
        if isinstance(value, str):
            if value.strip() == "":
                raise ValueError("amount is required")
            decimal_value = Decimal(value)
        elif isinstance(value, int):
            decimal_value = Decimal(value)
        else:
            decimal_value = Decimal(str(value)) if not isinstance(value, Decimal) else value
    except (InvalidOperation, ValueError) as exc:
        raise ValueError("invalid amount") from exc

    if not decimal_value.is_finite():
        raise ValueError("amount must be finite")
    return decimal_value


def inr_to_paise(value: object) -> int:
    amount = _to_decimal(value)
    if amount <= 0:
        raise ValueError("amount must be greater than zero")
    if amount > MAX_INR:
        raise ValueError("amount exceeds maximum")
    # reject more than 2 decimal places
    if amount != amount.quantize(Decimal("0.01")):
        raise ValueError("amount must have at most 2 decimal places")
    paise = (amount * ONE_HUNDRED).to_integral_exact()
    return int(paise)


def paise_to_inr(paise: object) -> str:
    if isinstance(paise, bool) or not isinstance(paise, int):
        raise TypeError("paise must be an int")
    if paise < 0:
        raise ValueError("paise must not be negative")
    amount = (Decimal(paise) / ONE_HUNDRED).quantize(Decimal("0.01"))
    return format(amount, "f")


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=False, str_strip_whitespace=False)


class Intent(StrictModel):
    instruction: str = Field(min_length=1, max_length=1000)
    reason: str = Field(min_length=1, max_length=200)


class PaymentRequest(StrictModel):
    payee_vpa: str = Field(pattern=VPA_PATTERN)
    amount_inr: object
    category: str = Field(pattern=CATEGORY_PATTERN, max_length=32)
    note: str = Field(default="", max_length=200)
    idempotency_key: str = Field(pattern=IDEMPOTENCY_KEY_PATTERN)
    intent: Intent
    amount_paise: int = Field(init=False, exclude=True)

    @model_validator(mode="before")
    @classmethod
    def _convert_amount(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        if "amount_inr" not in data:
            raise ValueError("amount_inr is required")
        raw = data["amount_inr"]
        # Reject floats (JSON numbers may arrive as float/int; we reject float explicitly)
        if isinstance(raw, bool) or isinstance(raw, float):
            raise ValueError("amount_inr must not be a float")
        paise = inr_to_paise(raw)
        out = dict(data)
        out["amount_paise"] = paise
        return out

    @field_validator("amount_inr")
    @classmethod
    def _validate_amount_inr_format(cls, value: object) -> object:
        # Keep original for traceability; actual numeric validation done in model_validator.
        if isinstance(value, bool) or isinstance(value, float):
            raise ValueError("amount_inr must not be a float")
        if isinstance(value, (str, int, Decimal)):
            # ensure it is representable as strict INR
            inr_to_paise(value)
            return value
        raise ValueError("invalid amount_inr")


class PaymentResponse(StrictModel):
    payment_id: str
    status: Literal["SETTLED", "BLOCKED", "PENDING_APPROVAL"]
    reason_codes: list[ReasonCode]
    explain: str
    utr: str | None = None
    expires_at: str | None = None


class Decision(StrictModel):
    outcome: Outcome
    reason_codes: tuple[ReasonCode, ...]
    explain: str

    @field_validator("reason_codes", mode="before")
    @classmethod
    def _coerce_reason_codes(cls, value: Any) -> tuple[ReasonCode, ...]:
        if isinstance(value, list):
            return tuple(value)
        if isinstance(value, tuple):
            return value
        raise TypeError("reason_codes must be a list or tuple")


class TopUpRequest(StrictModel):
    amount_paise: int = Field(gt=0)


class TopUpResponse(StrictModel):
    utr: str
    sim_pay_url: str
    balance_paise: int
    simulated: bool


class PolicyUpdateRequest(StrictModel):
    max_per_txn_paise: int = Field(gt=0)
    approval_above_paise: int = Field(ge=0)
    daily_limit_paise: int = Field(gt=0)
    allowed_categories: list[str]
    payee_mode: Literal["allowlist_only"]
    velocity_max_attempts: int = Field(gt=0)
    velocity_window_seconds: int = Field(gt=0)

    @field_validator("allowed_categories")
    @classmethod
    def _validate_categories(cls, value: list[str]) -> list[str]:
        import re

        pattern = re.compile(CATEGORY_PATTERN)
        for item in value:
            if not pattern.fullmatch(item):
                raise ValueError("invalid category")
        return value


class CreateAgentRequest(StrictModel):
    name: str = Field(min_length=1, max_length=100)
    budget_daily_paise: int | None = Field(default=None, gt=0)


class CreateAgentResponse(StrictModel):
    agent_id: str
    name: str
    budget_daily_paise: int | None = None
    token: str


class ApprovalActionRequest(StrictModel):
    payload_hash: str = Field(min_length=1, max_length=128)


class ErrorDetail(StrictModel):
    code: str
    message: str


class ErrorResponse(StrictModel):
    error: ErrorDetail
