from datetime import datetime, timezone

from app.services.utr import generate_unique_utr, generate_utr

FIXED = datetime(2026, 12, 6, 10, 0, tzinfo=timezone.utc)


def test_generate_utr_uses_date_and_secret():
    assert generate_utr(FIXED, randbelow=lambda upper: 123) == "261206000123"


def test_generate_unique_utr_retries_after_collision():
    values = iter([1, 2])

    def exists(utr: str) -> bool:
        return utr.endswith("000001")

    utr = generate_unique_utr(FIXED, exists, randbelow=lambda upper: next(values))
    assert utr == "261206000002"
