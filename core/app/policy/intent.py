from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation

from app.models import ReasonCode

_VPA_RE = re.compile(r"\b[a-z0-9._-]{2,}@[a-z]{2,}\b", re.IGNORECASE)
# Amount patterns: ₹/Rs/INR prefix or bare numbers. Commas allowed as thousands separators.
_AMOUNT_RE = re.compile(
    r"(?:₹\s*|rs\.?\s*|inr\s*)?([0-9][0-9,]*(?:\.[0-9]+)?)",
    re.IGNORECASE,
)


def extract_vpa_like_tokens(instruction: str) -> tuple[str, ...]:
    return tuple(match.group(0).lower() for match in _VPA_RE.finditer(instruction))


def _parse_amount_token(raw: str) -> int | None:
    cleaned = raw.replace(",", "").strip()
    if cleaned == "" or cleaned.startswith(".") or cleaned.endswith("."):
        # reject malformed like ".50" or "1."
        # but "1.0" is fine; ".50" is not produced by our regex as a bare token except maybe not needed
        # handle explicitly
        pass
    if cleaned.startswith(".") or cleaned.endswith("."):
        return None
    try:
        value = Decimal(cleaned)
    except (InvalidOperation, ValueError):
        return None
    if not value.is_finite() or value < 0:
        return None
    # only accept up to 2 decimals (intent extraction is lenient on format but must map to paise)
    if value != value.quantize(Decimal("0.01")):
        # If more decimals, ignore as non-money token
        return None
    paise = int((value * Decimal("100")).to_integral_exact())
    return paise


def extract_amounts_paise(instruction: str) -> tuple[int, ...]:
    amounts: list[int] = []
    seen: set[int] = set()

    # First, capture explicit prefixed amounts (₹/Rs/INR) to avoid missing them.
    for match in _AMOUNT_RE.finditer(instruction):
        raw = match.group(1)
        # Skip tokens that are part of a VPA local-part/domain context in odd ways? no.
        # Avoid picking up the "2" in "@ok" etc by relying on regex shape; our regex is broad,
        # so we filter by context: ignore if immediately preceded/followed by '@'/'-'/'_' letters in a vpa-like way.
        start, end = match.span(1)
        before = instruction[start - 1] if start > 0 else ""
        after = instruction[end] if end < len(instruction) else ""
        if before in {"@", "-", "_", "."} or after in {"@", "-", "_"}:
            continue
        # also skip if this looks like part of an alnum token (e.g. "v2")
        if before.isalpha():
            continue
        if after.isalpha() and after.lower() not in {" ", ""}:
            # allow trailing currency-like words? no, amounts are numeric
            # but avoid capturing '420' in 'abc420def'
            # after is a letter; skip
            # however we do want "Rs420" (prefix handled before number) - after would be space or end
            pass
        # Better: ensure boundaries
        if start > 0 and instruction[start - 1].isalnum() and instruction[start - 1].lower() not in {"₹"}:
            # could be inside a token like grocer2; but prefix case 's420' shouldn't happen
            # skip when previous char is a letter/digit (but prefix Rs/INR was consumed by regex prefix optionally)
            # Our regex includes optional prefix, but when prefix not used, we may match inside tokens.
            # Check if the match actually used a prefix.
            prefix = instruction[match.start() : start]
            if prefix.strip() == "":
                continue
        parsed = _parse_amount_token(raw)
        if parsed is None:
            continue
        if parsed not in seen:
            seen.add(parsed)
            amounts.append(parsed)
    return tuple(amounts)


def _display_name_present(instruction_lower: str, display_name: str | None) -> bool:
    if not display_name or not display_name.strip():
        return False
    name_lower = display_name.lower().strip()
    if name_lower in instruction_lower:
        return True
    # Token-based match: all significant name tokens must appear.
    tokens = [t for t in re.split(r"[^a-z0-9]+", name_lower) if len(t) >= 2]
    if not tokens:
        return False
    return all(re.search(rf"(?<![a-z0-9]){re.escape(t)}(?![a-z0-9])", instruction_lower) for t in tokens)


def check_intent(
    instruction: str,
    payee_vpa: str,
    payee_display_name: str | None,
    amount_paise: int,
) -> list[ReasonCode]:
    if instruction.strip() == "":
        return [ReasonCode.INTENT_MISSING]

    codes: list[ReasonCode] = []
    instruction_lower = instruction.lower()
    vpa = payee_vpa.lower()
    vpa_tokens = extract_vpa_like_tokens(instruction)
    vpa_present = vpa in vpa_tokens or vpa in instruction_lower
    name_present = _display_name_present(instruction_lower, payee_display_name)

    if not (vpa_present or name_present):
        codes.append(ReasonCode.INTENT_MISMATCH)

    amounts = extract_amounts_paise(instruction)
    if amount_paise not in amounts:
        if ReasonCode.INTENT_MISMATCH not in codes:
            codes.append(ReasonCode.INTENT_MISMATCH)

    return codes
