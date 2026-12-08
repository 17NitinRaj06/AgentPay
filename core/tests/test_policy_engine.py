from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

import pytest

from app.models import ReasonCode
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
from app.policy.intent import check_intent, extract_amounts_paise, extract_vpa_like_tokens


NOW = datetime(2026, 12, 6, 10, 0, 0, tzinfo=timezone.utc)


def make_policy(**overrides: object) -> PolicyState:
    data: dict[str, object] = dict(
        max_per_txn_paise=50000,
        approval_above_paise=30000,
        daily_limit_paise=120000,
        allowed_categories=("food", "groceries", "dev-tools"),
        payee_mode="allowlist_only",
        velocity_max=5,
        velocity_window_seconds=120,
    )
    data.update(overrides)
    return PolicyState(**data)  # type: ignore[arg-type]


def make_payee(**overrides: object) -> PayeeState:
    data: dict[str, object] = dict(
        vpa="grocer.mart@oksim",
        display_name="Grocer Mart",
        category="groceries",
        active=True,
    )
    data.update(overrides)
    return PayeeState(**data)  # type: ignore[arg-type]


def make_vault(**overrides: object) -> VaultSnapshot:
    data: dict[str, object] = dict(status="ACTIVE", balance_paise=200000, held_paise=0)
    data.update(overrides)
    return VaultSnapshot(**data)  # type: ignore[arg-type]


def make_agent(**overrides: object) -> AgentState:
    data: dict[str, object] = dict(
        agent_id="agt_demo",
        revoked_at=None,
        budget_daily_paise=None,
    )
    data.update(overrides)
    return AgentState(**data)  # type: ignore[arg-type]


def make_request(**overrides: object) -> PaymentRequestInput:
    data: dict[str, object] = dict(
        agent_id="agt_demo",
        payee_vpa="grocer.mart@oksim",
        amount_paise=42000,
        category="groceries",
        note="Weekly groceries",
        intent_instruction="Order groceries worth 420 from grocer.mart",
        intent_reason="User request",
    )
    data.update(overrides)
    return PaymentRequestInput(**data)  # type: ignore[arg-type]


def make_state(**overrides: object) -> VaultState:
    data: dict[str, object] = dict(
        vault=make_vault(),
        policy=make_policy(),
        payee=make_payee(),
        agent=make_agent(),
        vault_today_total_paise=0,
        agent_today_total_paise=0,
        recent_attempts=(),
    )
    data.update(overrides)
    return VaultState(**data)  # type: ignore[arg-type]


class TestReasonCodes:
    def test_vault_frozen(self) -> None:
        d = evaluate(make_request(), make_state(vault=make_vault(status="FROZEN")), NOW)
        assert d.outcome == "BLOCK"
        assert d.reason_codes == (ReasonCode.VAULT_FROZEN,)

    def test_agent_revoked(self) -> None:
        d = evaluate(make_request(), make_state(agent=make_agent(revoked_at=NOW)), NOW)
        assert d.outcome == "BLOCK"
        assert d.reason_codes == (ReasonCode.AGENT_REVOKED,)

    @pytest.mark.parametrize("amount", [0, -1, -100, 1.5, "100", True, False])
    def test_invalid_amount(self, amount: object) -> None:
        d = evaluate(make_request(amount_paise=amount), make_state(), NOW)  # type: ignore[arg-type]
        assert d.outcome == "BLOCK"
        assert d.reason_codes == (ReasonCode.INVALID_AMOUNT,)

    def test_velocity_exceeded(self) -> None:
        attempts = tuple(NOW for _ in range(5))
        d = evaluate(make_request(), make_state(recent_attempts=attempts), NOW)
        assert d.outcome == "BLOCK"
        assert ReasonCode.VELOCITY_EXCEEDED in d.reason_codes

    def test_payee_not_allowlisted(self) -> None:
        d = evaluate(
            make_request(payee_vpa="unknown@oksim", intent_instruction="Pay 420 to unknown@oksim"),
            make_state(payee=None),
            NOW,
        )
        assert d.outcome == "BLOCK"
        assert ReasonCode.PAYEE_NOT_ALLOWLISTED in d.reason_codes

    def test_category_not_allowed(self) -> None:
        d = evaluate(
            make_request(category="travel", intent_instruction="Book travel 420 grocer.mart"),
            make_state(payee=make_payee(category="travel")),
            NOW,
        )
        assert d.outcome == "BLOCK"
        assert ReasonCode.CATEGORY_NOT_ALLOWED in d.reason_codes

    def test_category_mismatch(self) -> None:
        d = evaluate(
            make_request(category="food", intent_instruction="Order food 420 from grocer.mart"),
            make_state(payee=make_payee(category="groceries")),
            NOW,
        )
        assert d.outcome == "BLOCK"
        assert ReasonCode.CATEGORY_MISMATCH in d.reason_codes

    def test_exceeds_max_per_txn(self) -> None:
        d = evaluate(
            make_request(amount_paise=50001, intent_instruction="Pay 500.01 to grocer.mart"),
            make_state(),
            NOW,
        )
        assert d.outcome == "BLOCK"
        assert ReasonCode.EXCEEDS_MAX_PER_TXN in d.reason_codes

    def test_exceeds_daily_limit(self) -> None:
        d = evaluate(
            make_request(amount_paise=20000, intent_instruction="Pay 200 to grocer.mart"),
            make_state(vault_today_total_paise=100001),
            NOW,
        )
        assert d.outcome == "BLOCK"
        assert ReasonCode.EXCEEDS_DAILY_LIMIT in d.reason_codes

    def test_exceeds_agent_budget(self) -> None:
        d = evaluate(
            make_request(amount_paise=20000, intent_instruction="Pay 200 to grocer.mart"),
            make_state(agent=make_agent(budget_daily_paise=50000), agent_today_total_paise=40000),
            NOW,
        )
        assert d.outcome == "BLOCK"
        assert ReasonCode.EXCEEDS_AGENT_BUDGET in d.reason_codes

    def test_insufficient_balance(self) -> None:
        d = evaluate(
            make_request(amount_paise=20000, intent_instruction="Pay 200 to grocer.mart"),
            make_state(vault=make_vault(balance_paise=50000, held_paise=40000)),
            NOW,
        )
        assert d.outcome == "BLOCK"
        assert ReasonCode.INSUFFICIENT_BALANCE in d.reason_codes

    def test_intent_missing(self) -> None:
        d = evaluate(
            make_request(intent_instruction="   ", intent_reason="User request"),
            make_state(),
            NOW,
        )
        assert d.outcome == "PENDING_APPROVAL"
        assert ReasonCode.INTENT_MISSING in d.reason_codes

    def test_intent_mismatch_amount(self) -> None:
        d = evaluate(
            make_request(amount_paise=42000, intent_instruction="Order groceries worth 99 from grocer.mart"),
            make_state(),
            NOW,
        )
        assert d.outcome == "PENDING_APPROVAL"
        assert ReasonCode.INTENT_MISMATCH in d.reason_codes

    def test_intent_mismatch_payee(self) -> None:
        d = evaluate(
            make_request(intent_instruction="Order groceries worth 420 from someone else"),
            make_state(),
            NOW,
        )
        assert d.outcome == "PENDING_APPROVAL"
        assert ReasonCode.INTENT_MISMATCH in d.reason_codes

    def test_approval_required(self) -> None:
        d = evaluate(
            make_request(amount_paise=35000, intent_instruction="Order groceries worth 350 from grocer.mart"),
            make_state(),
            NOW,
        )
        assert d.outcome == "PENDING_APPROVAL"
        assert d.reason_codes == (ReasonCode.APPROVAL_REQUIRED,)

class TestBoundaries:
    def test_exactly_approval_above_approves(self) -> None:
        d = evaluate(
            make_request(amount_paise=30000, intent_instruction="Pay 300 to grocer.mart"),
            make_state(),
            NOW,
        )
        assert d.outcome == "APPROVE"
        assert d.reason_codes == ()

    def test_one_paise_over_approval_above_pending(self) -> None:
        d = evaluate(
            make_request(amount_paise=30001, intent_instruction="Pay 300.01 to grocer.mart"),
            make_state(),
            NOW,
        )
        assert d.outcome == "PENDING_APPROVAL"
        assert ReasonCode.APPROVAL_REQUIRED in d.reason_codes

    def test_exactly_max_per_txn_allowed_pending(self) -> None:
        d = evaluate(
            make_request(amount_paise=50000, intent_instruction="Pay 500 to grocer.mart"),
            make_state(),
            NOW,
        )
        assert d.outcome == "PENDING_APPROVAL"
        assert ReasonCode.EXCEEDS_MAX_PER_TXN not in d.reason_codes
        assert ReasonCode.APPROVAL_REQUIRED in d.reason_codes

    def test_one_paise_over_max_per_txn_blocked(self) -> None:
        d = evaluate(
            make_request(amount_paise=50001, intent_instruction="Pay 500.01 to grocer.mart"),
            make_state(),
            NOW,
        )
        assert d.outcome == "BLOCK"
        assert d.reason_codes == (ReasonCode.EXCEEDS_MAX_PER_TXN,)

    def test_total_reaches_exactly_daily_limit_allowed(self) -> None:
        d = evaluate(
            make_request(amount_paise=20000, intent_instruction="Pay 200 to grocer.mart"),
            make_state(vault_today_total_paise=100000),
            NOW,
        )
        assert d.outcome == "APPROVE"
        assert ReasonCode.EXCEEDS_DAILY_LIMIT not in d.reason_codes

    def test_total_would_be_one_paise_over_daily_limit_blocked(self) -> None:
        d = evaluate(
            make_request(amount_paise=20001, intent_instruction="Pay 200.01 to grocer.mart"),
            make_state(vault_today_total_paise=100000),
            NOW,
        )
        assert d.outcome == "BLOCK"
        assert ReasonCode.EXCEEDS_DAILY_LIMIT in d.reason_codes

    def test_900_inr_unknown_payee_returns_both_codes(self) -> None:
        d = evaluate(
            make_request(
                payee_vpa="unknown@oksim",
                amount_paise=90000,
                intent_instruction="Pay 900 to unknown@oksim",
            ),
            make_state(payee=None),
            NOW,
        )
        assert d.outcome == "BLOCK"
        assert ReasonCode.EXCEEDS_MAX_PER_TXN in d.reason_codes
        assert ReasonCode.PAYEE_NOT_ALLOWLISTED in d.reason_codes

    @pytest.mark.parametrize("amount", [0, -1, 100.5])
    def test_invalid_amounts_blocked(self, amount: object) -> None:
        d = evaluate(make_request(amount_paise=amount), make_state(), NOW)  # type: ignore[arg-type]
        assert d.outcome == "BLOCK"
        assert d.reason_codes == (ReasonCode.INVALID_AMOUNT,)


class TestIntentExtraction:
    def test_extracts_bare_number_amounts(self) -> None:
        assert 42000 in extract_amounts_paise("Order groceries worth 420 from grocer.mart")

    def test_extracts_rs_amount(self) -> None:
        assert 42000 in extract_amounts_paise("Pay Rs 420 to grocer.mart")

    def test_extracts_inr_amount(self) -> None:
        assert 42000 in extract_amounts_paise("Pay INR 420 to grocer.mart")

    def test_extracts_rupee_symbol_amount(self) -> None:
        assert 42000 in extract_amounts_paise("Pay ₹420 to grocer.mart")

    def test_extracts_decimal_amount(self) -> None:
        assert 30001 in extract_amounts_paise("Pay Rs 300.01 to grocer.mart")

    def test_strips_commas(self) -> None:
        assert 100000 in extract_amounts_paise("Pay Rs 1,000 to grocer.mart")

    def test_extracts_vpa_token(self) -> None:
        assert "grocer.mart@oksim" in extract_vpa_like_tokens("Pay grocer.mart@oksim 420")

    def test_no_vpa_returns_empty(self) -> None:
        assert extract_vpa_like_tokens("Pay 420 for groceries") == ()

    def test_check_intent_missing(self) -> None:
        codes = check_intent("   ", "grocer.mart@oksim", "Grocer Mart", 42000)
        assert ReasonCode.INTENT_MISSING in codes

    def test_check_intent_mismatch_when_payee_absent(self) -> None:
        codes = check_intent("Pay 420 for groceries", "grocer.mart@oksim", "Grocer Mart", 42000)
        assert ReasonCode.INTENT_MISMATCH in codes

    def test_check_intent_mismatch_when_amount_absent(self) -> None:
        codes = check_intent("Pay grocer.mart 99", "grocer.mart@oksim", "Grocer Mart", 42000)
        assert ReasonCode.INTENT_MISMATCH in codes

    def test_check_intent_ok_with_vpa_and_amount(self) -> None:
        codes = check_intent("Pay 420 to grocer.mart@oksim", "grocer.mart@oksim", "Grocer Mart", 42000)
        assert codes == []

    def test_check_intent_ok_with_display_name_and_amount(self) -> None:
        codes = check_intent("Order groceries worth 420 from Grocer Mart", "grocer.mart@oksim", "Grocer Mart", 42000)
        assert codes == []


class TestDeterminismAndCombined:
    def test_determinism_same_input_100_times(self) -> None:
        req = make_request(amount_paise=35000, intent_instruction="Pay 350 to grocer.mart")
        state = make_state()
        results = [evaluate(req, state, NOW) for _ in range(100)]
        assert all(r == results[0] for r in results)
        assert results[0].outcome == "PENDING_APPROVAL"

    def test_combined_block_codes_collected(self) -> None:
        # unknown payee + exceeds max + insufficient balance
        d = evaluate(
            make_request(
                payee_vpa="unknown@oksim",
                amount_paise=90000,
                intent_instruction="Pay 900 to unknown@oksim",
            ),
            make_state(payee=None, vault=make_vault(balance_paise=10000, held_paise=0)),
            NOW,
        )
        assert d.outcome == "BLOCK"
        assert ReasonCode.PAYEE_NOT_ALLOWLISTED in d.reason_codes
        assert ReasonCode.EXCEEDS_MAX_PER_TXN in d.reason_codes
        assert ReasonCode.INSUFFICIENT_BALANCE in d.reason_codes

    def test_frozen_short_circuits(self) -> None:
        # frozen + other violations would exist, but step 1 short-circuits
        d = evaluate(
            make_request(amount_paise=-1),
            make_state(vault=make_vault(status="FROZEN")),
            NOW,
        )
        assert d.reason_codes == (ReasonCode.VAULT_FROZEN,)

    def test_revoked_short_circuits(self) -> None:
        d = evaluate(
            make_request(amount_paise=-1),
            make_state(agent=make_agent(revoked_at=NOW)),
            NOW,
        )
        assert d.reason_codes == (ReasonCode.AGENT_REVOKED,)

    def test_invalid_amount_short_circuits(self) -> None:
        # invalid amount should not collect later codes
        d = evaluate(
            make_request(amount_paise=0),
            make_state(payee=None),
            NOW,
        )
        assert d.reason_codes == (ReasonCode.INVALID_AMOUNT,)

    def test_approve_happy_path(self) -> None:
        d = evaluate(
            make_request(amount_paise=20000, intent_instruction="Pay 200 to grocer.mart"),
            make_state(),
            NOW,
        )
        assert d.outcome == "APPROVE"
        assert d.reason_codes == ()
        assert isinstance(d.explain, str) and d.explain
