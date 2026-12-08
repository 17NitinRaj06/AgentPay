from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Any, Callable

from fastapi import HTTPException

from app.services.payments import _as_utc



class OwnerAuthError(Exception):
    def __init__(self, status_code: int, code: str, message: str):
        self.status_code = status_code
        self.code = code
        self.message = message
        super().__init__(message)


def _unauth(message: str = "Missing or invalid owner token") -> HTTPException:
    return HTTPException(status_code=401, detail={"code": "UNAUTHENTICATED", "message": message})


def _forbidden(message: str = "Owner claim required") -> HTTPException:
    return HTTPException(status_code=403, detail={"code": "NOT_OWNER", "message": message})


def _reauth(message: str = "Recent authentication required") -> HTTPException:
    return HTTPException(status_code=401, detail={"code": "REAUTH_REQUIRED", "message": message})


def _extract_bearer(authorization: str | None) -> str:
    if not authorization:
        raise _unauth()
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise _unauth()
    token = parts[1].strip()
    # Strict separation: agent tokens are never owner tokens.
    if token.startswith("agt_"):
        raise _unauth()
    return token


def _ensure_firebase_app() -> None:
    import firebase_admin

    try:
        firebase_admin.get_app()
        return
    except ValueError:
        pass

    project = (
        os.environ.get("GCLOUD_PROJECT")
        or os.environ.get("GOOGLE_CLOUD_PROJECT")
        or os.environ.get("GCP_PROJECT")
    )
    options = {"projectId": project} if project else None
    if os.environ.get("FIREBASE_AUTH_EMULATOR_HOST"):
        from google.auth.credentials import AnonymousCredentials

        firebase_admin.initialize_app(AnonymousCredentials(), options=options)
    else:
        firebase_admin.initialize_app(options=options)


def verify_firebase_id_token(token: str, *, check_revoked: bool = False) -> dict[str, Any]:
    _ensure_firebase_app()
    # Lazy import so local unit tests can inject a verifier without firebase_admin setup.
    from firebase_admin import auth as firebase_auth  # type: ignore


    decoded = firebase_auth.verify_id_token(token, check_revoked=check_revoked)
    if not isinstance(decoded, dict):
        raise _unauth()
    return decoded


def _require_owner_claims(decoded: dict[str, Any]) -> dict[str, Any]:
    if not decoded.get("email_verified"):
        raise _unauth("Email must be verified")
    if decoded.get("owner") is not True:
        raise _forbidden()
    uid = decoded.get("uid") or decoded.get("sub")
    if not isinstance(uid, str) or not uid:
        raise _unauth()
    return {
        "uid": uid,
        "email": decoded.get("email"),
        "email_verified": True,
        "owner": True,
        "auth_time": decoded.get("auth_time"),
        "claims": decoded,
    }


def require_owner_auth(
    authorization: str | None,
    *,
    verify: Callable[..., dict[str, Any]] | None = None,
    check_revoked: bool = False,
) -> dict[str, Any]:
    token = _extract_bearer(authorization)
    verifier = verify or verify_firebase_id_token
    try:
        decoded = verifier(token, check_revoked=check_revoked)
    except HTTPException:
        raise
    except Exception:
        # Do not leak token/verification details.
        raise _unauth()
    return _require_owner_claims(decoded)


def require_stepup_auth(
    authorization: str | None,
    *,
    verify: Callable[..., dict[str, Any]] | None = None,
    now: datetime,
    max_age_s: int,
    check_revoked: bool = True,
) -> dict[str, Any]:
    owner = require_owner_auth(authorization, verify=verify, check_revoked=check_revoked)
    auth_time = owner.get("auth_time")
    if not isinstance(auth_time, (int, float)):
        raise _reauth()
    now = _as_utc(now)
    age_s = int(now.timestamp()) - int(auth_time)
    if age_s < 0:
        # clock skew guard: treat future as not fresh/invalid
        age_s = 0
    if age_s > max_age_s:
        raise _reauth()
    return owner
