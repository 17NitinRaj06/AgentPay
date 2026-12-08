from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from app.models import ReasonCode
from app.policy.intent import check_intent

Outcome = Literal["APPROVE", "PENDING_APPROVAL", "BLOCK"]


@dataclass(frozen=True)
class Decision:
    outcome: Outcome
    reason_codes: tuple[ReasonCode, ...]
    explain: str


@dataclass(frozen=True)
class PaymentRequestInput:
    agent_id: str
    payee_vpa: str
    amount_paise: object
    category: str
    note: str
    intent_instruction: str
    intent_reason: str


@dataclass(frozen=True)
class PolicyState:
    max_per_txn_paise: int
    approval_above_paise: int
    daily_limit_paise: int
    allowed_categories: tuple[str, ...]
    payee_mode: str
    velocity_max: int
    velocity_window_seconds: int


@dataclass(frozen=True)
class VaultSnapshot:
    status: str
    balance_paise: int
    held_paise: int


@dataclass(frozen=True)
class PayeeState:
    vpa: str
    display_name: str
    category: str
    active: bool = True


@dataclass(frozen=True)
class AgentState:
    agent_id: str
    revoked_at: datetime | None
    budget_daily_paise: int | None


@dataclass(frozen=True)
class VaultState:
    vault: VaultSnapshot
    policy: PolicyState
    payee: PayeeState | None
    agent: AgentState
    vault_today_total_paise: int
    agent_today_total_paise: int
    recent_attempts: tuple[datetime, ...]


def _block(codes: list[ReasonCode] | tuple[ReasonCode, ...]) -> Decision:
    unique = tuple(dict.fromkeys(codes))
    return Decision(outcome="BLOCK", reason_codes=unique, explain=_explain(unique, "BLOCK"))


def _pending(codes: list[ReasonCode] | tuple[ReasonCode, ...]) -> Decision:
    unique = tuple(dict.fromkeys(codes))
    return Decision(outcome="PENDING_APPROVAL", reason_codes=unique, explain=_explain(unique, "PENDING_APPROVAL"))


def _approve() -> Decision:
    return Decision(outcome="APPROVE", reason_codes=(), explain="Payment approved by policy.")


def _explain(codes: tuple[ReasonCode, ...], outcome: Outcome) -> str:
    if not codes:
        return "Payment approved by policy."
    messages = {
        ReasonCode.VAULT_FROZEN: "Vault is frozen.",
        ReasonCode.AGENT_REVOKED: "Agent is revoked.",
        ReasonCode.INVALID_AMOUNT: "Amount is invalid.",
        ReasonCode.VELOCITY_EXCEEDED: "Too many attempts in the velocity window.",
        ReasonCode.PAYEE_NOT_ALLOWLISTED: "Payee is not allowlisted.",
        ReasonCode.CATEGORY_NOT_ALLOWED: "Category is not allowed by policy.",
        ReasonCode.CATEGORY_MISMATCH: "Category does not match the registered payee category.",
        ReasonCode.EXCEEDS_MAX_PER_TXN: "Amount exceeds the per-transaction limit.",
        ReasonCode.EXCEEDS_DAILY_LIMIT: "Amount exceeds the daily limit.",
        ReasonCode.EXCEEDS_AGENT_BUDGET: "Amount exceeds the agent daily budget.",
        ReasonCode.INSUFFICIENT_BALANCE: "Insufficient available balance.",
        ReasonCode.INTENT_MISSING: "Intent instruction is missing.",
        ReasonCode.INTENT_MISMATCH: "Intent does not match the requested payee or amount.",
        ReasonCode.APPROVAL_REQUIRED: "Amount exceeds the auto-approval threshold; awaiting owner approval.",
    }
    if len(codes) == 1:
        return messages[codes[0]]
    joined = "; ".join(messages[c] for c in codes)
    prefix = "Payment blocked: " if outcome == "BLOCK" else "Approval required: "
    return prefix + joined


def _is_valid_amount_paise(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def _payee_allowed(policy: PolicyState, payee: PayeeState | None, payee_vpa: str) -> bool:
    mode = policy.payee_mode.strip().lower()
    if mode not in {"allowlist_only", "allowlist"}:
        return False
    if payee is None:
        return False
    return payee.active and payee.vpa.lower() == payee_vpa.lower()


def evaluate(req: PaymentRequestInput, state: VaultState, now: datetime) -> Decision:
    # now is part of the contract and used by callers for windowing; engine remains pure.
    _ = now

    # 1-2 short-circuit
    if state.vault.status == "FROZEN":
        return _block([ReasonCode.VAULT_FROZEN])
    if state.agent.revoked_at is not None:
        return _block([ReasonCode.AGENT_REVOKED])

    # 3
    if not _is_valid_amount_paise(req.amount_paise):
        return _block([ReasonCode.INVALID_AMOUNT])
    amount = req.amount_paise

    codes: list[ReasonCode] = []

    # 4 velocity
    if len(state.recent_attempts) >= state.policy.velocity_max:
        codes.append(ReasonCode.VELOCITY_EXCEEDED)

    # 5 payee/category
    if not _payee_allowed(state.policy, state.payee, req.payee_vpa):
        codes.append(ReasonCode.PAYEE_NOT_ALLOWLISTED)
    if req.category not in state.policy.allowed_categories:
        codes.append(ReasonCode.CATEGORY_NOT_ALLOWED)
    if state.payee is not None and state.payee.category != req.category:
        codes.append(ReasonCode.CATEGORY_MISMATCH)

    # 6
    if amount > state.policy.max_per_txn_paise:
        codes.append(ReasonCode.EXCEEDS_MAX_PER_TXN)

    # 7
    if state.vault_today_total_paise + amount > state.policy.daily_limit_paise:
        codes.append(ReasonCode.EXCEEDS_DAILY_LIMIT)
    if (
        state.agent.budget_daily_paise is not None
        and state.agent_today_total_paise + amount > state.agent.budget_daily_paise
    ):
        codes.append(ReasonCode.EXCEEDS_AGENT_BUDGET)

    # 8
    if state.vault.balance_paise - state.vault.held_paise < amount:
        codes.append(ReasonCode.INSUFFICIENT_BALANCE)

    # 9
    if codes:
        return _block(codes)

    # 10 intent
    pending: list[ReasonCode] = check_intent(
        instruction=req.intent_instruction,
        payee_vpa=req.payee_vpa,
        payee_display_name=state.payee.display_name if state.payee else None,
        amount_paise=amount,
    )

    # 11 approval threshold
    if amount > state.policy.approval_above_paise:
        pending.append(ReasonCode.APPROVAL_REQUIRED)

    # 12
    if pending:
        return _pending(pending)
    return _approve()


def evaluate_blocking_checks(req: PaymentRequestInput, state: VaultState, now: datetime) -> Decision:
    """Re-evaluation for owner approval: BLOCK-class checks only (no intent, no approval threshold)."""
    _ = now

    if state.vault.status == "FROZEN":
        return _block([ReasonCode.VAULT_FROZEN])
    if state.agent.revoked_at is not None:
        return _block([ReasonCode.AGENT_REVOKED])
    if not _is_valid_amount_paise(req.amount_paise):
        return _block([ReasonCode.INVALID_AMOUNT])
    amount = req.amount_paise

    codes: list[ReasonCode] = []
    if len(state.recent_attempts) >= state.policy.velocity_max:
        codes.append(ReasonCode.VELOCITY_EXCEEDED)
    if not _payee_allowed(state.policy, state.payee, req.payee_vpa):
        codes.append(ReasonCode.PAYEE_NOT_ALLOWLISTED)
    if req.category not in state.policy.allowed_categories:
        codes.append(ReasonCode.CATEGORY_NOT_ALLOWED)
    if state.payee is not None and state.payee.category != req.category:
        codes.append(ReasonCode.CATEGORY_MISMATCH)
    if amount > state.policy.max_per_txn_paise:
        codes.append(ReasonCode.EXCEEDS_MAX_PER_TXN)
    if state.vault_today_total_paise + amount > state.policy.daily_limit_paise:
        codes.append(ReasonCode.EXCEEDS_DAILY_LIMIT)
    if (
        state.agent.budget_daily_paise is not None
        and state.agent_today_total_paise + amount > state.agent.budget_daily_paise
    ):
        codes.append(ReasonCode.EXCEEDS_AGENT_BUDGET)
    if state.vault.balance_paise - state.vault.held_paise < amount:
        codes.append(ReasonCode.INSUFFICIENT_BALANCE)
    if codes:
        return _block(codes)
    return _approve()
