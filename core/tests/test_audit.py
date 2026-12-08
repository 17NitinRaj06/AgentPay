from __future__ import annotations

import json
from pathlib import Path

from app.services.audit import (
    GENESIS_HASH,
    build_audit_entry,
    verify_chain,
)


def test_clean_chain_verifies() -> None:
    key = "test-key"
    now = "2026-12-06T10:00:00+00:00"
    e1 = build_audit_entry(seq=1, prev_hash=GENESIS_HASH, actor="system", event="GENESIS", data={"seed": True}, created_at=now, hmac_key=key)
    e2 = build_audit_entry(seq=2, prev_hash=e1["hash"], actor="owner", event="FREEZE", data={"x": 1}, created_at=now, hmac_key=key)
    e3 = build_audit_entry(seq=3, prev_hash=e2["hash"], actor="owner", event="UNFREEZE", data={}, created_at=now, hmac_key=key)
    entries = [e1, e2, e3]
    log_heads = [{"seq": e["seq"], "event": e["event"], "hash": e["hash"]} for e in entries]
    result = verify_chain(entries=entries, hmac_key=key, log_heads=log_heads)
    assert result == {"ok": True}


def test_mutated_doc_detected_at_right_seq() -> None:
    key = "test-key"
    now = "2026-12-06T10:00:00+00:00"
    e1 = build_audit_entry(seq=1, prev_hash=GENESIS_HASH, actor="s", event="GENESIS", data={}, created_at=now, hmac_key=key)
    e2 = build_audit_entry(seq=2, prev_hash=e1["hash"], actor="s", event="FREEZE", data={"x": 1}, created_at=now, hmac_key=key)
    e3 = build_audit_entry(seq=3, prev_hash=e2["hash"], actor="s", event="UNFREEZE", data={}, created_at=now, hmac_key=key)
    mutated = dict(e2)
    mutated["data"] = json.dumps({"x": 999}, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    result = verify_chain(entries=[e1, mutated, e3], hmac_key=key, log_heads=[{"seq": e["seq"], "event": e["event"], "hash": e["hash"]} for e in [e1, e2, e3]])
    assert result["ok"] is False
    assert result["brokenAtSeq"] == 2


def test_missing_log_entry_flagged() -> None:
    key = "test-key"
    now = "2026-12-06T10:00:00+00:00"
    e1 = build_audit_entry(seq=1, prev_hash=GENESIS_HASH, actor="s", event="GENESIS", data={}, created_at=now, hmac_key=key)
    e2 = build_audit_entry(seq=2, prev_hash=e1["hash"], actor="s", event="FREEZE", data={}, created_at=now, hmac_key=key)
    result = verify_chain(entries=[e1, e2], hmac_key=key, log_heads=[{"seq": 1, "event": "GENESIS", "hash": e1["hash"]}])
    assert result["ok"] is False
    assert result["logMismatchSeq"] == 2


def test_no_service_code_updates_or_deletes_ledger_or_audit_docs() -> None:
    root = Path(__file__).resolve().parents[1] / "app" / "services"
    bad: list[str] = []
    for path in root.glob("*.py"):
        for line_no, line in enumerate(path.read_text().splitlines(), start=1):
            stripped = line.strip()
            if ("collection(\"audit\")" in stripped or "collection('audit')" in stripped or "collection(\"ledger\")" in stripped or "collection('ledger')" in stripped):
                if ".update(" in stripped or ".delete(" in stripped:
                    bad.append(f"{path.name}:{line_no}:{stripped}")
    assert bad == []
