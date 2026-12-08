from __future__ import annotations

import pytest

from app.config import LOCAL_DEV_AUDIT_HMAC_KEY, Settings, resolve_audit_hmac_key


def _settings(**overrides: object) -> Settings:
    return Settings(_env_file=None, **overrides)  # type: ignore[arg-type]


def test_audit_hmac_key_is_required_outside_local_dev() -> None:
    settings = _settings(audit_hmac_key=None, firestore_emulator_host=None)

    with pytest.raises(RuntimeError, match="AUDIT_HMAC_KEY"):
        resolve_audit_hmac_key(settings)


def test_local_dev_gets_explicit_fallback_key() -> None:
    settings = _settings(audit_hmac_key=None, firestore_emulator_host="127.0.0.1:8085")

    assert resolve_audit_hmac_key(settings) == LOCAL_DEV_AUDIT_HMAC_KEY


def test_configured_audit_hmac_key_wins_over_local_dev() -> None:
    settings = _settings(audit_hmac_key="configured-key", firestore_emulator_host="127.0.0.1:8085")

    assert resolve_audit_hmac_key(settings) == "configured-key"


def test_create_app_fails_without_audit_key_outside_local_dev(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:8085")
    monkeypatch.delenv("AUDIT_HMAC_KEY", raising=False)
    import app.main as main

    bad = _settings(audit_hmac_key=None, firestore_emulator_host=None)
    monkeypatch.setattr(main, "get_settings", lambda: bad)

    with pytest.raises(RuntimeError, match="AUDIT_HMAC_KEY"):
        main.create_app()


def test_create_app_allows_local_dev_without_audit_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:8085")
    monkeypatch.delenv("AUDIT_HMAC_KEY", raising=False)
    import app.main as main

    local = _settings(audit_hmac_key=None, firestore_emulator_host="127.0.0.1:8085")
    monkeypatch.setattr(main, "get_settings", lambda: local)

    app = main.create_app()

    assert app.state.settings.audit_hmac_key == LOCAL_DEV_AUDIT_HMAC_KEY
