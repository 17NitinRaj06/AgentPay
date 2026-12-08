from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.models import (
    Decision,
    PaymentRequest,
    ReasonCode,
    inr_to_paise,
    paise_to_inr,
)


class TestInrToPaise:
    @pytest.mark.parametrize(
        ("value", "expected"),
        [
            ("1", 100),
            ("1.0", 100),
            ("1.00", 100),
            ("0.01", 1),
            ("0.10", 10),
            ("420", 42000),
            ("999999.99", 99999999),
            ("1000000", 100000000),
            ("1000000.00", 100000000),
            (1, 100),
            (Decimal("12.34"), 1234),
        ],
    )
    def test_accepts_valid_amounts(self, value: object, expected: int) -> None:
        assert inr_to_paise(value) == expected

    @pytest.mark.parametrize(
        "value",
        ["0", "0.0", "0.00", "-1", "-0.01", "-1000000"],
    )
    def test_rejects_zero_and_negative(self, value: str) -> None:
        with pytest.raises(ValueError):
            inr_to_paise(value)

    @pytest.mark.parametrize("value", ["1.001", "0.999", "1.234", "0.0001"])
    def test_rejects_more_than_two_decimals(self, value: str) -> None:
        with pytest.raises(ValueError):
            inr_to_paise(value)

    @pytest.mark.parametrize("value", ["1000000.01", "1000001", "9999999"])
    def test_rejects_over_one_million_inr(self, value: str) -> None:
        with pytest.raises(ValueError):
            inr_to_paise(value)

    @pytest.mark.parametrize("value", ["NaN", "nan", "Infinity", "-Infinity", "inf", "abc", "", " "])
    def test_rejects_nan_infinity_and_non_numeric(self, value: str) -> None:
        with pytest.raises(ValueError):
            inr_to_paise(value)

    def test_rejects_float_input(self) -> None:
        with pytest.raises((TypeError, ValueError)):
            inr_to_paise(1.23)  # type: ignore[arg-type]

    def test_returns_int(self) -> None:
        result = inr_to_paise("10.50")
        assert isinstance(result, int)
        assert result == 1050


class TestPaiseToInr:
    @pytest.mark.parametrize(
        ("paise", "expected"),
        [
            (0, "0.00"),
            (1, "0.01"),
            (10, "0.10"),
            (100, "1.00"),
            (42000, "420.00"),
            (99999999, "999999.99"),
            (100000000, "1000000.00"),
        ],
    )
    def test_formats_paise(self, paise: int, expected: str) -> None:
        assert paise_to_inr(paise) == expected

    def test_rejects_negative(self) -> None:
        with pytest.raises(ValueError):
            paise_to_inr(-1)

    def test_rejects_bool(self) -> None:
        with pytest.raises(TypeError):
            paise_to_inr(True)

    def test_rejects_float(self) -> None:
        with pytest.raises(TypeError):
            paise_to_inr(1.0)  # type: ignore[arg-type]


class TestReasonCode:
    def test_has_all_codes_from_spec(self) -> None:
        expected = {
            "VAULT_FROZEN",
            "AGENT_REVOKED",
            "INVALID_AMOUNT",
            "VELOCITY_EXCEEDED",
            "PAYEE_NOT_ALLOWLISTED",
            "CATEGORY_NOT_ALLOWED",
            "CATEGORY_MISMATCH",
            "EXCEEDS_MAX_PER_TXN",
            "EXCEEDS_DAILY_LIMIT",
            "EXCEEDS_AGENT_BUDGET",
            "INSUFFICIENT_BALANCE",
            "INTENT_MISSING",
            "INTENT_MISMATCH",
            "APPROVAL_REQUIRED",
        }
        assert {code.value for code in ReasonCode} == expected


def _valid_payment_request() -> dict[str, object]:
    return {
        "payee_vpa": "grocer.mart@oksim",
        "amount_inr": "420",
        "category": "groceries",
        "note": "Weekly groceries",
        "idempotency_key": "6f1c1d1e-5d7e-4a0a-9b0e-2b3b6a4c9c11",
        "intent": {"instruction": "Order groceries worth 420 from grocer.mart", "reason": "User request"},
    }


class TestPaymentRequestModel:
    def test_accepts_valid_request(self) -> None:
        model = PaymentRequest.model_validate(_valid_payment_request())
        assert model.payee_vpa == "grocer.mart@oksim"
        assert model.amount_paise == 42000
        assert model.category == "groceries"
        assert model.intent.instruction.startswith("Order groceries")

    def test_forbids_extra_fields(self) -> None:
        payload = _valid_payment_request()
        payload["extra"] = "nope"
        with pytest.raises(ValidationError):
            PaymentRequest.model_validate(payload)

    def test_rejects_invalid_vpa(self) -> None:
        payload = _valid_payment_request()
        payload["payee_vpa"] = "not-a-vpa"
        with pytest.raises(ValidationError):
            PaymentRequest.model_validate(payload)

    def test_rejects_bad_category(self) -> None:
        payload = _valid_payment_request()
        payload["category"] = "Food"
        with pytest.raises(ValidationError):
            PaymentRequest.model_validate(payload)

    def test_rejects_bad_idempotency_key(self) -> None:
        payload = _valid_payment_request()
        payload["idempotency_key"] = "short"
        with pytest.raises(ValidationError):
            PaymentRequest.model_validate(payload)

    def test_rejects_amount_with_three_decimals(self) -> None:
        payload = _valid_payment_request()
        payload["amount_inr"] = "1.001"
        with pytest.raises(ValidationError):
            PaymentRequest.model_validate(payload)

    def test_rejects_oversized_instruction(self) -> None:
        payload = _valid_payment_request()
        payload["intent"] = {"instruction": "x" * 1001, "reason": "ok"}
        with pytest.raises(ValidationError):
            PaymentRequest.model_validate(payload)

    def test_rejects_oversized_note(self) -> None:
        payload = _valid_payment_request()
        payload["note"] = "x" * 201
        with pytest.raises(ValidationError):
            PaymentRequest.model_validate(payload)

    def test_rejects_oversized_reason(self) -> None:
        payload = _valid_payment_request()
        payload["intent"] = {"instruction": "ok", "reason": "x" * 201}
        with pytest.raises(ValidationError):
            PaymentRequest.model_validate(payload)

    def test_rejects_float_amount(self) -> None:
        payload = _valid_payment_request()
        payload["amount_inr"] = 420.5
        with pytest.raises(ValidationError):
            PaymentRequest.model_validate(payload)


class TestDecisionModel:
    def test_accepts_valid_decision(self) -> None:
        d = Decision(outcome="BLOCK", reason_codes=[ReasonCode.VAULT_FROZEN], explain="Vault is frozen.")
        assert d.outcome == "BLOCK"
        assert d.reason_codes == (ReasonCode.VAULT_FROZEN,)

    def test_forbids_extra_fields(self) -> None:
        with pytest.raises(ValidationError):
            Decision.model_validate(
                {"outcome": "APPROVE", "reason_codes": [], "explain": "ok", "extra": True}
            )
