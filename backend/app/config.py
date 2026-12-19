"""Configuration for Global Report loaded strictly from environment variables."""

from __future__ import annotations

import os
from pathlib import Path


def _bool_env(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _int_env(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)).strip())
    except (TypeError, ValueError):
        return default


class Settings:
    APP_NAME: str = os.getenv("APP_NAME", "Global Report")
    APP_PORT: int = _int_env("APP_PORT", 5001)
    APP_DATA_DIR: Path = Path(os.getenv("APP_DATA_DIR", "/app/data"))
    APP_LOG_DIR: Path = Path(os.getenv("APP_LOG_DIR", "/app/logs"))
    STATIC_DIR: Path = Path(os.getenv("STATIC_DIR", "/app/static"))

    # Read-only PostgreSQL source (existing mailflow-jm database)
    SOURCE_DB_HOST: str = os.getenv("SOURCE_DB_HOST", "postgres")
    SOURCE_DB_PORT: int = _int_env("SOURCE_DB_PORT", 5432)
    SOURCE_DB_NAME: str = os.getenv("SOURCE_DB_NAME", "mailflow_jm")
    SOURCE_DB_USER: str = os.getenv("SOURCE_DB_USER", "global_report_ro")
    SOURCE_DB_PASSWORD: str = os.getenv("SOURCE_DB_PASSWORD", "")

    # Auth & sessions
    SESSION_SECRET: str = os.getenv("SESSION_SECRET", "change-me-in-production")
    SESSION_COOKIE_NAME: str = os.getenv("SESSION_COOKIE_NAME", "gr_session")
    SESSION_COOKIE_SECURE: bool = _bool_env("SESSION_COOKIE_SECURE", False)
    SESSION_LIFETIME_HOURS: int = _int_env("SESSION_LIFETIME_HOURS", 168)

    ADMIN_USERNAME: str = os.getenv("ADMIN_USERNAME", "admin")
    ADMIN_EMAIL: str = os.getenv("ADMIN_EMAIL", "admin@global-report.local")
    ADMIN_INITIAL_PASSWORD: str = os.getenv("ADMIN_INITIAL_PASSWORD", "")

    # Cache & refresh
    CACHE_TTL_SECONDS: int = _int_env("CACHE_TTL_SECONDS", 60)
    DEFAULT_REFRESH_SECONDS: int = _int_env("DEFAULT_REFRESH_SECONDS", 60)


settings = Settings()
