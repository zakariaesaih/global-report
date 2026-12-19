"""Dedicated local SQLite store for Global Report auth, presets, and settings.

Never writes to the source mailflow-jm PostgreSQL database.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from app.config import settings

_PBKDF2_ITERATIONS = 310_000


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), _PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${_PBKDF2_ITERATIONS}${salt}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iter_str, salt, expected_hex = stored.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        iters = int(iter_str)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iters)
        return hmac.compare_digest(dk.hex(), expected_hex)
    except Exception:
        return False


def _db_path() -> Path:
    settings.APP_DATA_DIR.mkdir(parents=True, exist_ok=True)
    return settings.APP_DATA_DIR / "global_report.db"


@contextmanager
def get_app_db() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(str(_db_path()), timeout=10.0)
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=5000;")
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_app_db() -> None:
    with get_app_db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS admin_users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL,
                last_login_at TEXT
            );

            CREATE TABLE IF NOT EXISTS sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                token_hash TEXT NOT NULL UNIQUE,
                csrf_token TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL,
                ip TEXT NOT NULL DEFAULT '',
                user_agent TEXT NOT NULL DEFAULT '',
                FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);
            CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

            CREATE TABLE IF NOT EXISTS saved_views (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                page TEXT NOT NULL,
                config_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                user_id INTEGER,
                username TEXT NOT NULL DEFAULT '',
                action TEXT NOT NULL,
                target TEXT NOT NULL DEFAULT '',
                ip TEXT NOT NULL DEFAULT '',
                user_agent TEXT NOT NULL DEFAULT '',
                detail_json TEXT NOT NULL DEFAULT '{}'
            );

            CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
            """
        )

        # Ensure unified main_session_epoch column exists on sessions
        try:
            conn.execute("ALTER TABLE sessions ADD COLUMN main_session_epoch INTEGER NOT NULL DEFAULT 1")
        except sqlite3.OperationalError:
            pass

        # Seed initial admin user if none exists
        cur = conn.execute("SELECT COUNT(*) AS c FROM admin_users")
        if int(cur.fetchone()["c"]) == 0:
            initial_pw = settings.ADMIN_INITIAL_PASSWORD or "ChangeMeNow123!"
            now = datetime.now(timezone.utc).isoformat()
            conn.execute(
                """
                INSERT INTO admin_users (username, email, password_hash, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (
                    settings.ADMIN_USERNAME.strip(),
                    settings.ADMIN_EMAIL.strip().lower(),
                    hash_password(initial_pw),
                    now,
                ),
            )

        # Default app settings
        defaults = {
            "auto_refresh_seconds": str(settings.DEFAULT_REFRESH_SECONDS),
            "default_date_preset": "last_30_days",
            "cache_ttl_seconds": str(settings.CACHE_TTL_SECONDS),
            "anomaly_bounce_threshold_pct": "15",
            "anomaly_delivery_floor_pct": "70",
            "anomaly_epc_drop_pct": "35",
            "include_tests_default": "false",
        }
        now = datetime.now(timezone.utc).isoformat()
        for k, v in defaults.items():
            conn.execute(
                "INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)",
                (k, v, now),
            )


def get_all_app_settings() -> dict[str, Any]:
    with get_app_db() as conn:
        rows = conn.execute("SELECT key, value, updated_at FROM app_settings").fetchall()
        data = {r["key"]: r["value"] for r in rows}
    return {
        "auto_refresh_seconds": int(data.get("auto_refresh_seconds", settings.DEFAULT_REFRESH_SECONDS)),
        "default_date_preset": data.get("default_date_preset", "last_30_days"),
        "cache_ttl_seconds": int(data.get("cache_ttl_seconds", settings.CACHE_TTL_SECONDS)),
        "anomaly_bounce_threshold_pct": float(data.get("anomaly_bounce_threshold_pct", 15)),
        "anomaly_delivery_floor_pct": float(data.get("anomaly_delivery_floor_pct", 70)),
        "anomaly_epc_drop_pct": float(data.get("anomaly_epc_drop_pct", 35)),
        "include_tests_default": data.get("include_tests_default", "false").lower() == "true",
    }


def update_app_settings(updates: dict[str, Any]) -> dict[str, Any]:
    allowed = {
        "auto_refresh_seconds",
        "default_date_preset",
        "cache_ttl_seconds",
        "anomaly_bounce_threshold_pct",
        "anomaly_delivery_floor_pct",
        "anomaly_epc_drop_pct",
        "include_tests_default",
    }
    now = datetime.now(timezone.utc).isoformat()
    with get_app_db() as conn:
        for k, v in updates.items():
            if k not in allowed:
                continue
            val_str = "true" if v is True else ("false" if v is False else str(v))
            conn.execute(
                """
                INSERT INTO app_settings (key, value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (k, val_str, now),
            )
    return get_all_app_settings()


def upsert_unified_user(email: str, name: str = "") -> dict[str, Any]:
    """Ensure a local SQLite shadow user exists for a Main App user (FK continuity for sessions & presets)."""
    email_norm = str(email or "").strip().lower()
    if not email_norm:
        raise ValueError("Email is required")
    now = datetime.now(timezone.utc).isoformat()
    with get_app_db() as conn:
        row = conn.execute(
            "SELECT * FROM admin_users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?) LIMIT 1",
            (email_norm, email_norm),
        ).fetchone()
        if row:
            conn.execute(
                "UPDATE admin_users SET email = ?, last_login_at = ? WHERE id = ?",
                (email_norm, now, row["id"]),
            )
            fresh = conn.execute("SELECT * FROM admin_users WHERE id = ?", (row["id"],)).fetchone()
            return dict(fresh)
        random_pw_hash = hash_password(secrets.token_urlsafe(32))
        cur = conn.execute(
            """
            INSERT INTO admin_users (username, email, password_hash, created_at, last_login_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (email_norm, email_norm, random_pw_hash, now, now),
        )
        fresh = conn.execute("SELECT * FROM admin_users WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(fresh)


def create_session(user_id: int, ip: str = "", user_agent: str = "", main_session_epoch: int = 1) -> tuple[str, str, datetime]:
    raw_token = secrets.token_urlsafe(48)
    token_hash = hashlib.sha256(f"{raw_token}:{settings.SESSION_SECRET}".encode("utf-8")).hexdigest()
    csrf_token = secrets.token_hex(24)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(hours=settings.SESSION_LIFETIME_HOURS)
    with get_app_db() as conn:
        conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now.isoformat(),))
        conn.execute(
            """
            INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at, created_at, ip, user_agent, main_session_epoch)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, token_hash, csrf_token, expires.isoformat(), now.isoformat(), ip[:64], user_agent[:250], int(main_session_epoch or 1)),
        )
        conn.execute("UPDATE admin_users SET last_login_at = ? WHERE id = ?", (now.isoformat(), user_id))
    return raw_token, csrf_token, expires


def get_session(raw_token: str | None) -> dict[str, Any] | None:
    if not raw_token:
        return None
    token_hash = hashlib.sha256(f"{raw_token}:{settings.SESSION_SECRET}".encode("utf-8")).hexdigest()
    now = datetime.now(timezone.utc).isoformat()
    with get_app_db() as conn:
        row = conn.execute(
            """
            SELECT s.id AS session_id, s.user_id, s.csrf_token, s.expires_at,
                   COALESCE(s.main_session_epoch, 1) AS main_session_epoch,
                   u.username, u.email, u.last_login_at
            FROM sessions s
            JOIN admin_users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.expires_at > ?
            """,
            (token_hash, now),
        ).fetchone()
    return dict(row) if row else None


def delete_session(raw_token: str | None) -> None:
    if not raw_token:
        return
    token_hash = hashlib.sha256(f"{raw_token}:{settings.SESSION_SECRET}".encode("utf-8")).hexdigest()
    with get_app_db() as conn:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))


def list_saved_views(user_id: int) -> list[dict[str, Any]]:
    with get_app_db() as conn:
        rows = conn.execute(
            "SELECT id, name, page, config_json, created_at FROM saved_views WHERE user_id = ? ORDER BY id DESC",
            (user_id,),
        ).fetchall()
    out = []
    for r in rows:
        try:
            cfg = json.loads(r["config_json"])
        except Exception:
            cfg = {}
        out.append({"id": r["id"], "name": r["name"], "page": r["page"], "config": cfg, "created_at": r["created_at"]})
    return out


def create_saved_view(user_id: int, name: str, page: str, config: dict[str, Any]) -> dict[str, Any]:
    now = datetime.now(timezone.utc).isoformat()
    cfg_json = json.dumps(config, separators=(",", ":"))
    with get_app_db() as conn:
        cur = conn.execute(
            "INSERT INTO saved_views (user_id, name, page, config_json, created_at) VALUES (?, ?, ?, ?, ?)",
            (user_id, name.strip()[:120], page.strip()[:60], cfg_json, now),
        )
        vid = cur.lastrowid
    return {"id": vid, "name": name.strip()[:120], "page": page.strip()[:60], "config": config, "created_at": now}


def delete_saved_view(user_id: int, view_id: int) -> bool:
    with get_app_db() as conn:
        cur = conn.execute("DELETE FROM saved_views WHERE id = ? AND user_id = ?", (view_id, user_id))
        return cur.rowcount > 0


def record_audit_log(
    action: str,
    username: str = "",
    user_id: int | None = None,
    target: str = "",
    ip: str = "",
    user_agent: str = "",
    detail: dict[str, Any] | None = None,
) -> None:
    try:
        now = datetime.now(timezone.utc).isoformat()
        detail_json = json.dumps(detail or {}, separators=(",", ":"), default=str)[:2000]
        with get_app_db() as conn:
            conn.execute(
                """
                INSERT INTO audit_logs (created_at, user_id, username, action, target, ip, user_agent, detail_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    now,
                    user_id,
                    (username or "")[:120],
                    (action or "")[:80],
                    (target or "")[:160],
                    (ip or "")[:64],
                    (user_agent or "")[:250],
                    detail_json,
                ),
            )
            # Keep audit table compact (retain newest 5,000 events)
            conn.execute(
                """
                DELETE FROM audit_logs
                WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT 5000)
                """
            )
    except Exception:
        pass


def list_audit_logs(limit: int = 100) -> list[dict[str, Any]]:
    safe_limit = max(1, min(int(limit or 100), 500))
    with get_app_db() as conn:
        rows = conn.execute(
            """
            SELECT id, created_at, user_id, username, action, target, ip, user_agent, detail_json
            FROM audit_logs
            ORDER BY id DESC
            LIMIT ?
            """,
            (safe_limit,),
        ).fetchall()
    out: list[dict[str, Any]] = []
    for r in rows:
        try:
            det = json.loads(r["detail_json"] or "{}")
        except Exception:
            det = {}
        out.append(
            {
                "id": r["id"],
                "created_at": r["created_at"],
                "user_id": r["user_id"],
                "username": r["username"],
                "action": r["action"],
                "target": r["target"],
                "ip": r["ip"],
                "user_agent": r["user_agent"],
                "detail": det,
            }
        )
    return out
