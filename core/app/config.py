from __future__ import annotations

from pydantic_settings import BaseSettings, SettingsConfigDict

LOCAL_DEV_AUDIT_HMAC_KEY = "dev-only-not-secret"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    gcp_project: str = "agentupi-hack"
    gcp_region: str = "asia-south1"
    owner_claim_required: bool = True
    stepup_max_age_s: int = 300
    demo_mode: bool = True
    demo_clock_offset_s: int = 0
    audit_hmac_key: str | None = None
    firestore_emulator_host: str | None = None
    firebase_auth_emulator_host: str | None = None
    dashboard_origin: str = "http://localhost:5173"


def get_settings() -> Settings:
    return Settings()


def resolve_audit_hmac_key(settings: Settings) -> str:
    key = (settings.audit_hmac_key or "").strip()
    if key:
        return key
    if settings.firestore_emulator_host:
        return LOCAL_DEV_AUDIT_HMAC_KEY
    raise RuntimeError("AUDIT_HMAC_KEY is required outside local development")
