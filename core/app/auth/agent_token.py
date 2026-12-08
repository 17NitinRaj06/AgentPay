from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import datetime, timezone
from typing import Any

from fastapi import Header, HTTPException, Request

from app.services.payments import _as_utc


def _unauth(message: str = "Missing or invalid agent token") -> HTTPException:
    return HTTPException(status_code=401, detail={"code": "UNAUTHENTICATED", "message": message})


def _rate_limited() -> HTTPException:
    return HTTPException(status_code=429, detail={"code": "RATE_LIMITED", "message": "Too many requests"})


def _revoked() -> HTTPException:
    # Spec states revoked agent returns AGENT_REVOKED.
    return HTTPException(status_code=403, detail={"code": "AGENT_REVOKED", "message": "Agent token revoked"})


def generate_agent_token() -> str:
    raw = secrets.token_bytes(32)
    token = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    return f"agt_{token}"


def hash_agent_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _extract_bearer(authorization: str | None) -> str:
    if not authorization:
        raise _unauth()
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or not parts[0].lower() == "bearer" or not parts[1].strip():
        raise _unauth()
    return parts[1].strip()


def issue_agent_token(
    db: Any,
    *,
    agent_id: str,
    name: str,
    budget_daily_paise: int | None = None,
    now: datetime | None = None,
    actor: str = "owner",
    audit_hmac_key: str = "dev-audit-key",
) -> str:
    now = _as_utc(now or datetime.now(timezone.utc))
    token = generate_agent_token()
    token_hash = hash_agent_token(token)

    agent_ref = db.collection("agents").document(agent_id)
    token_ref = db.collection("agent_tokens").document(token_hash)
    audit_head_ref = db.collection("counters").document("audit_head")
    from google.cloud import firestore as fs
    from app.services.audit import append_audit_in_tx

    @fs.transactional
    def _tx(tx: fs.Transaction) -> None:
        agent_snap = agent_ref.get(transaction=tx)
        head_snap = audit_head_ref.get(transaction=tx)
        if not agent_snap.exists:
            tx.set(
                agent_ref,
                {
                    "name": name,
                    "budget_daily_paise": budget_daily_paise,
                    "revoked_at": None,
                    "created_at": now,
                    "last_used_at": None,
                },
            )
        tx.set(token_ref, {"agent_id": agent_id, "created_at": now})
        append_audit_in_tx(
            tx,
            db,
            head=(head_snap.to_dict() or {}) if head_snap.exists else {},
            hmac_key=audit_hmac_key,
            actor=actor,
            event="AGENT_CREATE",
            data={"agent_id": agent_id, "name": name},
            now=now,
        )

    _tx(db.transaction())
    return token


def revoke_agent(
    db: Any,
    *,
    agent_id: str,
    now: datetime | None = None,
    actor: str = "owner",
    audit_hmac_key: str = "dev-audit-key",
) -> None:
    now = _as_utc(now or datetime.now(timezone.utc))
    agent_ref = db.collection("agents").document(agent_id)
    audit_head_ref = db.collection("counters").document("audit_head")
    from google.cloud import firestore as fs
    from app.services.audit import append_audit_in_tx

    @fs.transactional
    def _tx(tx: fs.Transaction) -> None:
        agent_snap = agent_ref.get(transaction=tx)
        if not agent_snap.exists:
            raise ValueError("agent not found")
        head_snap = audit_head_ref.get(transaction=tx)
        tx.set(agent_ref, {"revoked_at": now}, merge=True)
        append_audit_in_tx(
            tx,
            db,
            head=(head_snap.to_dict() or {}) if head_snap.exists else {},
            hmac_key=audit_hmac_key,
            actor=actor,
            event="AGENT_REVOKE",
            data={"agent_id": agent_id},
            now=now,
        )

    _tx(db.transaction())


def enforce_agent_rate_limit(db: Any, *, agent_id: str, now: datetime, limit_per_minute: int = 60) -> None:
    now = _as_utc(now)
    window = now.strftime("%Y%m%d%H%M")
    ref = db.collection("rate_limits").document(f"{agent_id}:{window}")
    from google.cloud import firestore as fs

    @fs.transactional
    def _tx(tx: fs.Transaction) -> None:
        snap = ref.get(transaction=tx)
        count = int((snap.to_dict() or {}).get("count", 0)) if snap.exists else 0
        if count >= limit_per_minute:
            raise _rate_limited()
        tx.set(ref, {"agent_id": agent_id, "window": window, "count": count + 1, "updated_at": now}, merge=True)

    _tx(db.transaction())


def authenticate_agent_token(db: Any, authorization: str | None, *, now: datetime | None = None) -> dict[str, Any]:
    token = _extract_bearer(authorization)
    if not token.startswith("agt_"):
        raise _unauth()
    token_hash = hash_agent_token(token)

    token_ref = db.collection("agent_tokens").document(token_hash)
    token_snap = token_ref.get()
    if not token_snap.exists:
        raise _unauth()

    token_data = token_snap.to_dict() or {}
    agent_id = token_data.get("agent_id")
    if not isinstance(agent_id, str) or not agent_id:
        raise _unauth()
    # Constant-time compare for stored agent_id value.
    if not hmac.compare_digest(agent_id, str(token_data.get("agent_id", ""))):
        raise _unauth()

    agent_snap = db.collection("agents").document(agent_id).get()
    if not agent_snap.exists:
        raise _unauth()
    agent = agent_snap.to_dict() or {}
    if agent.get("revoked_at") is not None:
        raise _revoked()

    enforce_agent_rate_limit(db, agent_id=agent_id, now=_as_utc(now or datetime.now(timezone.utc)))
    return {"agent_id": agent_id, "agent": agent}


def require_agent(request: Request, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    db = getattr(request.app.state, "db", None)
    if db is None:
        raise RuntimeError("db is not configured")
    return authenticate_agent_token(db, authorization, now=getattr(request.app.state, "now", None) or datetime.now(timezone.utc))
