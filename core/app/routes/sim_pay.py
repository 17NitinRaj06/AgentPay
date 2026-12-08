from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request

from app.deps import api_error, get_audit_key, get_db, get_now
from app.services.topup import TopUpError, confirm_topup_intent, get_topup_intent

router = APIRouter(prefix="/sim-pay", tags=["simulation"])


@router.get("/{ref}")
def status(ref: str, request: Request) -> dict[str, Any]:
    try:
        return get_topup_intent(get_db(request), ref=ref, now=get_now(request))
    except TopUpError as exc:
        raise api_error(exc.status_code, exc.code, exc.message)


@router.post("/{ref}/confirm")
def confirm(ref: str, request: Request) -> dict[str, Any]:
    try:
        return confirm_topup_intent(
            get_db(request),
            ref=ref,
            now=get_now(request),
            audit_hmac_key=get_audit_key(request),
        )
    except TopUpError as exc:
        raise api_error(exc.status_code, exc.code, exc.message)
