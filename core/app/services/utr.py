from __future__ import annotations

import secrets
from datetime import datetime
from typing import Callable

MAX_UTR_ATTEMPTS = 20


def generate_utr(
    now: datetime,
    *,
    randbelow: Callable[[int], int] = secrets.randbelow,
) -> str:
    return f"{now.strftime('%y%m%d')}{randbelow(1_000_000):06d}"


def generate_unique_utr(
    now: datetime,
    exists: Callable[[str], bool],
    *,
    randbelow: Callable[[int], int] = secrets.randbelow,
) -> str:
    for _ in range(MAX_UTR_ATTEMPTS):
        utr = generate_utr(now, randbelow=randbelow)
        if not exists(utr):
            return utr
    raise RuntimeError("could not allocate a unique UTR")
