from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Callable


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Clock:
    def __init__(
        self,
        *,
        offset_seconds: int = 0,
        enabled: bool = True,
        source: Callable[[], datetime] | None = None,
    ) -> None:
        self._offset_seconds = int(offset_seconds)
        self._enabled = enabled
        self._source = source or _utc_now

    def now(self) -> datetime:
        current = self._source()
        if current.tzinfo is None:
            current = current.replace(tzinfo=timezone.utc)
        else:
            current = current.astimezone(timezone.utc)
        if not self._enabled:
            return current
        return current + timedelta(seconds=self._offset_seconds)
