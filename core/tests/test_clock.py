from datetime import datetime, timedelta, timezone

from app.clock import Clock

FIXED = datetime(2026, 12, 6, 10, 0, tzinfo=timezone.utc)


def fixed_source() -> datetime:
    return FIXED


def test_zero_offset_returns_source_time():
    assert Clock(source=fixed_source).now() == FIXED


def test_demo_offset_advances_time():
    clock = Clock(offset_seconds=90, enabled=True, source=fixed_source)
    assert clock.now() == FIXED + timedelta(seconds=90)


def test_offset_is_ignored_when_disabled():
    clock = Clock(offset_seconds=90, enabled=False, source=fixed_source)
    assert clock.now() == FIXED
