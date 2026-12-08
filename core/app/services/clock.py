from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone


class Clock:
    def now(self) -> datetime:
        return datetime.now(timezone.utc)


@dataclass
class FakeClock(Clock):
    current: datetime

    def now(self) -> datetime:
        return self.current

    def advance(self, *, seconds: int = 0, minutes: int = 0, hours: int = 0, days: int = 0) -> datetime:
        self.current = self.current + timedelta(seconds=seconds, minutes=minutes, hours=hours, days=days)
        return self.current
