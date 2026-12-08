from __future__ import annotations

import secrets

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Request

from app.auth.agent_token import issue_agent_token, revoke_agent
from app.deps import api_error, get_audit_key, get_db, get_now, get_settings, require_owner_dep, require_owner_stepup_dep
from app.models import ApprovalActionRequest, CreateAgentRequest, PolicyUpdateRequest, TopUpRequest
from app.services.approvals import ApprovalError, approve_payment, reject_payment
from app.services.audit import append_audit_in_tx, verify_chain
from app.services.demo import reset_demo_data
from app.services.scenarios import run_preset
from app.services.topup import TopUpError, create_topup_intent
from app.services.vault import freeze_vault, unfreeze_vault


router = APIRouter(prefix="/owner", tags=["owner"])


def _now(request: Request) -> datetime:
    now = get_now(request)
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def _actor(owner: dict[str, Any]) -> str:
    return str(owner.get("email") or owner.get("uid") or "owner")


@router.get("/me")
def me(owner: dict[str, Any] = Depends(require_owner_dep)) -> dict[str, Any]:
    return {"uid": owner.get("uid"), "email": owner.get("email"), "owner": True}


@router.get("/overview")
def overview(request: Request, _owner: dict[str, Any] = Depends(require_owner_dep)) -> dict[str, Any]:
    db = get_db(request)
    now = _now(request)
    vault = (db.collection("vault").document("main").get().to_dict() or {})
    daily = (db.collection("daily").document(now.date().isoformat()).get().to_dict() or {})
    pending = list(db.collection("payments").where("status", "==", "PENDING_APPROVAL").stream())
    balance = int(vault.get("balance_paise", 0))
    held = int(vault.get("held_paise", 0))
    return {
        "status": vault.get("status", "FROZEN"),
        "balance_paise": balance,
        "held_paise": held,
        "spendable_paise": balance - held,
        "daily_spent_paise": int(daily.get("vault_total_paise", 0)),
        "pending_count": len(pending),
    }


@router.post("/topup")
def topup(payload: TopUpRequest, request: Request, owner: dict[str, Any] = Depends(require_owner_dep)) -> dict[str, Any]:
    try:
        return create_topup_intent(
            get_db(request),
            amount_paise=payload.amount_paise,
            now=_now(request),
            dashboard_origin=get_settings(request).dashboard_origin,
            actor=_actor(owner),
        )
    except TopUpError as exc:
        raise api_error(exc.status_code, exc.code, exc.message)



@router.get("/policy")
def get_policy(request: Request, _owner: dict[str, Any] = Depends(require_owner_dep)) -> dict[str, Any]:
    db = get_db(request)
    vault = (db.collection("vault").document("main").get().to_dict() or {})
    version = int(vault.get("policy_version", 1))
    policy = (db.collection("policies").document(str(version)).get().to_dict() or {})
    history = []
    for d in db.collection("policies").stream():
        p = d.to_dict() or {}
        history.append({"version": int(d.id) if d.id.isdigit() else d.id, **p})
    history.sort(key=lambda x: int(x.get("version", 0)))
    return {"active_version": version, "policy": policy, "history": history}


@router.put("/policy")
def put_policy(payload: PolicyUpdateRequest, request: Request, owner: dict[str, Any] = Depends(require_owner_stepup_dep)) -> dict[str, Any]:
    db = get_db(request)
    now = _now(request)
    if payload.approval_above_paise > payload.max_per_txn_paise or payload.max_per_txn_paise > payload.daily_limit_paise:
        raise api_error(400, "VALIDATION_ERROR", "Invalid policy limits")
    if payload.payee_mode != "allowlist_only":
        raise api_error(400, "VALIDATION_ERROR", "Unsupported payee_mode")
    from google.cloud import firestore as fs

    @fs.transactional
    def _tx(tx: fs.Transaction) -> dict[str, Any]:
        vault_ref = db.collection("vault").document("main")
        head_ref = db.collection("counters").document("audit_head")
        vault_snap = vault_ref.get(transaction=tx)
        head_snap = head_ref.get(transaction=tx)
        vault = vault_snap.to_dict() or {}
        current = int(vault.get("policy_version", 1))
        new_version = current + 1
        policy_ref = db.collection("policies").document(str(new_version))
        policy_doc = {
            "max_per_txn_paise": payload.max_per_txn_paise,
            "approval_above_paise": payload.approval_above_paise,
            "daily_limit_paise": payload.daily_limit_paise,
            "allowed_categories": list(payload.allowed_categories),
            "payee_mode": "ALLOWLIST",
            "velocity_max": payload.velocity_max_attempts,
            "velocity_window_s": payload.velocity_window_seconds,
            "auto_freeze_on_velocity": True,
            "created_at": now,
            "created_by": _actor(owner),
        }
        tx.set(policy_ref, policy_doc)
        tx.set(vault_ref, {"policy_version": new_version, "updated_at": now}, merge=True)
        append_audit_in_tx(tx, db, head=(head_snap.to_dict() or {}) if head_snap.exists else {}, hmac_key=get_audit_key(request), actor=_actor(owner), event="POLICY_CHANGE", data={"version": new_version}, now=now)
        return {"version": new_version, "policy": policy_doc}

    return _tx(db.transaction())


@router.get("/payees")
def list_payees(request: Request, _owner: dict[str, Any] = Depends(require_owner_dep)) -> list[dict[str, Any]]:
    db = get_db(request)
    out = []
    for d in db.collection("payees").stream():
        item = d.to_dict() or {}
        item["vpa"] = d.id
        out.append(item)
    out.sort(key=lambda x: x["vpa"])
    return out


@router.post("/payees")
def add_payee(payload: dict[str, Any], request: Request, _owner: dict[str, Any] = Depends(require_owner_dep)) -> dict[str, Any]:
    db = get_db(request)
    vpa = str(payload.get("vpa", "")).lower()
    display_name = str(payload.get("display_name", ""))
    category = str(payload.get("category", ""))
    if not vpa or "@" not in vpa or not display_name or not category:
        raise api_error(400, "VALIDATION_ERROR", "Invalid payee")
    doc = {"display_name": display_name, "category": category, "listed": True}
    db.collection("payees").document(vpa).set(doc, merge=True)
    return {"vpa": vpa, **doc}


@router.delete("/payees/{vpa}")
def delete_payee(vpa: str, request: Request, _owner: dict[str, Any] = Depends(require_owner_dep)) -> dict[str, Any]:
    db = get_db(request)
    db.collection("payees").document(vpa.lower()).delete()
    return {"deleted": True, "vpa": vpa.lower()}


@router.get("/agents")
def list_agents(request: Request, _owner: dict[str, Any] = Depends(require_owner_dep)) -> list[dict[str, Any]]:
    db = get_db(request)
    out = []
    for d in db.collection("agents").stream():
        item = d.to_dict() or {}
        item["agent_id"] = d.id
        out.append(item)
    out.sort(key=lambda x: x["agent_id"])
    return out


@router.post("/agents")
def create_agent(payload: CreateAgentRequest, request: Request, owner: dict[str, Any] = Depends(require_owner_stepup_dep)) -> dict[str, Any]:
    db = get_db(request)
    agent_id = f"agt_{secrets.token_hex(4)}"
    token = issue_agent_token(db, agent_id=agent_id, name=payload.name, budget_daily_paise=payload.budget_daily_paise, now=_now(request), actor=_actor(owner), audit_hmac_key=get_audit_key(request))
    return {"agent_id": agent_id, "name": payload.name, "budget_daily_paise": payload.budget_daily_paise, "token": token}


@router.post("/agents/{agent_id}/revoke")
def revoke_agent_route(agent_id: str, request: Request, owner: dict[str, Any] = Depends(require_owner_stepup_dep)) -> dict[str, Any]:
    db = get_db(request)
    try:
        revoke_agent(db, agent_id=agent_id, now=_now(request), actor=_actor(owner), audit_hmac_key=get_audit_key(request))
    except ValueError:
        raise api_error(404, "NOT_FOUND", "Agent not found")
    return {"agent_id": agent_id, "revoked": True}


@router.get("/approvals")
def approvals(request: Request, _owner: dict[str, Any] = Depends(require_owner_dep)) -> list[dict[str, Any]]:
    db = get_db(request)
    out = []
    for d in db.collection("payments").where("status", "==", "PENDING_APPROVAL").stream():
        item = d.to_dict() or {}
        item["payment_id"] = d.id
        out.append(item)
    return out


@router.post("/approvals/{payment_id}/approve")
def approve(payment_id: str, payload: ApprovalActionRequest, request: Request, owner: dict[str, Any] = Depends(require_owner_stepup_dep)) -> dict[str, Any]:
    db = get_db(request)
    try:
        return approve_payment(db, payment_id=payment_id, payload_hash=payload.payload_hash, actor=_actor(owner), now=_now(request), audit_hmac_key=get_audit_key(request))
    except ApprovalError as e:
        code = "NOT_FOUND" if e.code == "NOT_FOUND" else "INVALID_STATE"
        status = 404 if code == "NOT_FOUND" else 409
        raise api_error(status, code, e.message)


@router.post("/approvals/{payment_id}/reject")
def reject(payment_id: str, payload: ApprovalActionRequest, request: Request, owner: dict[str, Any] = Depends(require_owner_dep)) -> dict[str, Any]:
    db = get_db(request)
    try:
        return reject_payment(db, payment_id=payment_id, payload_hash=payload.payload_hash, actor=_actor(owner), now=_now(request), audit_hmac_key=get_audit_key(request))
    except ApprovalError as e:
        code = "NOT_FOUND" if e.code == "NOT_FOUND" else "INVALID_STATE"
        status = 404 if code == "NOT_FOUND" else 409
        raise api_error(status, code, e.message)


@router.post("/freeze")
def freeze(request: Request, owner: dict[str, Any] = Depends(require_owner_dep)) -> dict[str, Any]:
    db = get_db(request)
    return freeze_vault(db, actor=_actor(owner), now=_now(request), audit_hmac_key=get_audit_key(request))


@router.post("/unfreeze")
def unfreeze(request: Request, owner: dict[str, Any] = Depends(require_owner_stepup_dep)) -> dict[str, Any]:
    db = get_db(request)
    return unfreeze_vault(db, actor=_actor(owner), now=_now(request), audit_hmac_key=get_audit_key(request))


@router.get("/audit/verify")
def audit_verify(request: Request, _owner: dict[str, Any] = Depends(require_owner_dep)) -> dict[str, Any]:
    db = get_db(request)
    entries = []
    for d in db.collection("audit").stream():
        e = d.to_dict() or {}
        entries.append(e)
    entries.sort(key=lambda x: int(x.get("seq", 0)))
    log_heads = [{"seq": int(e.get("seq", 0)), "event": e.get("event"), "hash": e.get("hash")} for e in entries]
    return verify_chain(entries=entries, hmac_key=get_audit_key(request), log_heads=log_heads)


@router.post("/scenarios/{name}/run")
def run_scenario(name: str, request: Request, _owner: dict[str, Any] = Depends(require_owner_dep)) -> dict[str, Any]:
    settings = get_settings(request)
    if not settings.demo_mode:
        raise api_error(503, "DEMO_ONLY", "Scenario runner disabled")
    db = get_db(request)
    try:
        return run_preset(db, name=name, now=_now(request), audit_hmac_key=get_audit_key(request))
    except KeyError:
        raise api_error(404, "NOT_FOUND", "Unknown scenario")


@router.post("/reset")
def reset(request: Request, owner: dict[str, Any] = Depends(require_owner_stepup_dep)) -> dict[str, Any]:
    settings = get_settings(request)
    if not settings.demo_mode:
        raise api_error(503, "DEMO_ONLY", "Reset disabled")
    return reset_demo_data(
        get_db(request),
        now=_now(request),
        actor=_actor(owner),
        audit_hmac_key=get_audit_key(request),
    )

