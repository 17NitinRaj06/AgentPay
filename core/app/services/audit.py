from __future__ import annotations

import hashlib
import hmac
import json
import os
from datetime import datetime, timezone
from typing import Any

GENESIS_HASH = "0" * 64


def _canonical_json(data: dict[str, Any]) -> str:
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def compute_hash(hmac_key: str, prev_hash: str, entry: dict[str, Any]) -> str:
    payload = prev_hash + _canonical_json(entry)
    return hmac.new(hmac_key.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()


def build_audit_entry(
    *,
    seq: int,
    prev_hash: str,
    actor: str,
    event: str,
    data: dict[str, Any],
    created_at: str,
    hmac_key: str,
) -> dict[str, Any]:
    entry_for_hash = {
        "seq": seq,
        "actor": actor,
        "event": event,
        "data": _canonical_json(data),
        "prev_hash": prev_hash,
        "created_at": created_at,
    }
    entry_hash = compute_hash(hmac_key, prev_hash, entry_for_hash)
    entry = dict(entry_for_hash)
    entry["hash"] = entry_hash
    return entry


def genesis_entry(*, hmac_key: str, now: datetime, actor: str = "system") -> dict[str, Any]:
    created_at = now.astimezone(timezone.utc).isoformat()
    return build_audit_entry(
        seq=1,
        prev_hash=GENESIS_HASH,
        actor=actor,
        event="GENESIS",
        data={"message": "audit chain genesis"},
        created_at=created_at,
        hmac_key=hmac_key,
    )


def emit_audit_log(*, seq: int, event: str, hash: str) -> None:
    # Structured log emission: stdout JSON locally. Never include secrets.
    line = json.dumps({"severity": "INFO", "event_type": "AUDIT", "seq": seq, "event": event, "hash": hash}, separators=(",", ":"))
    print(line, flush=True)


def verify_chain(
    *,
    entries: list[dict[str, Any]],
    hmac_key: str,
    log_heads: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    prev_hash = GENESIS_HASH
    expected_seq = 1
    log_index = {int(item["seq"]): item for item in (log_heads or [])}

    for entry in entries:
        seq = int(entry["seq"])
        if seq != expected_seq:
            return {"ok": False, "brokenAtSeq": seq, "logMismatchSeq": None}
        if entry.get("prev_hash") != prev_hash:
            return {"ok": False, "brokenAtSeq": seq, "logMismatchSeq": None}

        entry_for_hash = {
            "seq": seq,
            "actor": entry.get("actor"),
            "event": entry.get("event"),
            "data": entry.get("data"),
            "prev_hash": entry.get("prev_hash"),
            "created_at": entry.get("created_at"),
        }
        expected_hash = compute_hash(hmac_key, prev_hash, entry_for_hash)
        if entry.get("hash") != expected_hash:
            return {"ok": False, "brokenAtSeq": seq, "logMismatchSeq": None}

        if log_heads is not None:
            log_item = log_index.get(seq)
            if log_item is None or log_item.get("hash") != entry.get("hash") or log_item.get("event") != entry.get("event"):
                return {"ok": False, "brokenAtSeq": None, "logMismatchSeq": seq}

        prev_hash = expected_hash
        expected_seq += 1

    if log_heads is not None:
        entry_seqs = {int(e["seq"]) for e in entries}
        for item in log_heads:
            if int(item["seq"]) not in entry_seqs:
                return {"ok": False, "brokenAtSeq": None, "logMismatchSeq": int(item["seq"])}

    return {"ok": True}


def load_audit_hmac_key(*, project: str | None = None) -> str:
    key = os.environ.get("AUDIT_HMAC_KEY")
    if key:
        return key
    # Cloud path: load from Secret Manager. Import lazily to keep local/test path light.
    project = project or os.environ.get("GCP_PROJECT")
    if not project:
        raise RuntimeError("AUDIT_HMAC_KEY is not set")
    from google.cloud import secretmanager  # type: ignore

    client = secretmanager.SecretManagerServiceClient()
    name = f"projects/{project}/secrets/audit-hmac-key/versions/latest"
    response = client.access_secret_version(request={"name": name})
    return response.payload.data.decode("utf-8")


def append_audit_in_tx(
    tx: Any,
    db: Any,
    *,
    head: dict[str, Any] | None,
    hmac_key: str,
    actor: str,
    event: str,
    data: dict[str, Any],
    now: datetime,
) -> dict[str, Any]:
    head = head or {}
    prev_seq = int(head.get("seq", 0))
    prev_hash = str(head.get("hash", GENESIS_HASH))
    seq = prev_seq + 1
    created_at = now.astimezone(timezone.utc).isoformat()
    entry = build_audit_entry(
        seq=seq,
        prev_hash=prev_hash,
        actor=actor,
        event=event,
        data=data,
        created_at=created_at,
        hmac_key=hmac_key,
    )

    audit_ref = db.collection("audit").document(f"{seq:010d}")
    head_ref = db.collection("counters").document("audit_head")
    tx.set(audit_ref, entry)
    tx.set(head_ref, {"seq": seq, "hash": entry["hash"]}, merge=True)
    emit_audit_log(seq=seq, event=event, hash=entry["hash"])
    return {"seq": seq, "hash": entry["hash"], "event": event}


# Backward-compat name (existing callers)
append_audit = append_audit_in_tx
