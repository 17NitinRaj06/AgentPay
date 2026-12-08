from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from typing import Any, Callable

from fastapi import Header, HTTPException, Request

from app.auth.agent_token import authenticate_agent_token
from app.auth.firebase_owner import require_owner_auth, require_stepup_auth


def get_db(request: Request) -> Any:
    db = getattr(request.app.state, "db", None)
    if db is None:
        from google.cloud import firestore as fs

        db = fs.Client(project=request.app.state.settings.gcp_project)
        request.app.state.db = db
    return db


def get_now(request: Request) -> datetime:
    now = getattr(request.app.state, "now", None)
    if now is not None:
        if isinstance(now, datetime):
            return now
        if callable(now):
            return now()

    clock = getattr(request.app.state, "clock", None)
    if clock is None:
        settings = getattr(request.app.state, "settings", None)
        offset = int(getattr(settings, "demo_clock_offset_s", 0) or 0)
        enabled = bool(getattr(settings, "demo_mode", False))
        from app.clock import Clock

        clock = Clock(offset_seconds=offset, enabled=enabled)
        request.app.state.clock = clock
    return clock.now()



def get_audit_key(request: Request) -> str:
    settings = getattr(request.app.state, "settings", None)
    key = getattr(settings, "audit_hmac_key", None)
    if not key:
        raise RuntimeError("AUDIT_HMAC_KEY is not configured")
    return str(key)


def get_settings(request: Request) -> Any:
    return request.app.state.settings


def get_owner_verifier(request: Request) -> Callable[..., dict[str, Any]] | None:
    return getattr(request.app.state, "owner_verify", None)


def require_agent_dep(request: Request, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    return authenticate_agent_token(get_db(request), authorization, now=get_now(request))


def require_owner_dep(request: Request, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    return require_owner_auth(authorization, verify=get_owner_verifier(request))


def require_owner_stepup_dep(request: Request, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    settings = get_settings(request)
    return require_stepup_auth(
        authorization,
        verify=get_owner_verifier(request),
        now=get_now(request),
        max_age_s=int(getattr(settings, "stepup_max_age_s", 300)),
        check_revoked=True,
    )


def error_envelope(code: str, message: str) -> dict[str, dict[str, str]]:
    return {"error": {"code": code, "message": message}}


def api_error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code, "message": message})
