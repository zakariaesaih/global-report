"""Read-only PostgreSQL pool and watermark-invalidated reporting cache."""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Callable, Iterator

import psycopg2
import psycopg2.extras
from psycopg2.pool import ThreadedConnectionPool

from app.config import settings

log = logging.getLogger("global_report.source_db")


class SourceDBUnavailableError(RuntimeError):
    """Raised when the source email marketing database cannot be reached."""


class SourceDBManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pool: ThreadedConnectionPool | None = None
        self._last_sync_at: str | None = None
        self._last_error: str | None = None
        self._last_watermark: str = ""
        self._last_hist_watermark: str = ""
        self._last_watermark_ts: float = 0.0
        self._cache: dict[str, tuple[float, str, Any]] = {}
        self._cache_hits: int = 0
        self._cache_misses: int = 0

    def _ensure_pool(self) -> ThreadedConnectionPool:
        if self._pool is not None:
            return self._pool
        with self._lock:
            if self._pool is not None:
                return self._pool
            try:
                self._pool = ThreadedConnectionPool(
                    minconn=1,
                    maxconn=12,
                    host=settings.SOURCE_DB_HOST,
                    port=settings.SOURCE_DB_PORT,
                    dbname=settings.SOURCE_DB_NAME,
                    user=settings.SOURCE_DB_USER,
                    password=settings.SOURCE_DB_PASSWORD,
                    connect_timeout=5,
                    options="-c default_transaction_read_only=on -c statement_timeout=15000",
                )
                return self._pool
            except Exception as exc:
                self._last_error = str(exc)
                log.error("Failed to initialize read-only PostgreSQL pool: %s", exc)
                raise SourceDBUnavailableError(f"Source database unavailable: {exc}") from exc

    @contextmanager
    def connection(self) -> Iterator[Any]:
        pool = self._ensure_pool()
        conn = None
        try:
            conn = pool.getconn()
            conn.set_session(readonly=True, autocommit=True)
            yield conn
            self._last_sync_at = datetime.now(timezone.utc).isoformat()
            self._last_error = None
        except psycopg2.OperationalError as exc:
            self._last_error = str(exc)
            if conn is not None:
                try:
                    pool.putconn(conn, close=True)
                except Exception:
                    pass
                conn = None
            raise SourceDBUnavailableError(f"Source database connection error: {exc}") from exc
        except Exception as exc:
            self._last_error = str(exc)
            raise
        finally:
            if conn is not None:
                try:
                    pool.putconn(conn)
                except Exception:
                    pass

    def query_all(self, sql: str, params: tuple[Any, ...] | list[Any] | None = None) -> list[dict[str, Any]]:
        with self.connection() as conn:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                if params:
                    cur.execute(sql, params)
                else:
                    cur.execute(sql)
                return [dict(r) for r in cur.fetchall() or []]

    def query_one(self, sql: str, params: tuple[Any, ...] | list[Any] | None = None) -> dict[str, Any] | None:
        with self.connection() as conn:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                if params:
                    cur.execute(sql, params)
                else:
                    cur.execute(sql)
                row = cur.fetchone()
                return dict(row) if row else None

    @staticmethod
    def _is_historical_payload(key_payload: Any) -> bool:
        """Return True if query is strictly bounded to dates prior to today UTC."""
        if not isinstance(key_payload, dict):
            return False
        today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        for k in ("date_to", "end_date", "to_date", "to"):
            v = key_payload.get(k)
            if isinstance(v, str) and len(v) >= 10:
                ds = v[:10]
                if ds[4:5] == "-" and ds[7:8] == "-":
                    return ds < today_str
        filters = key_payload.get("filters")
        if isinstance(filters, dict):
            for k in ("date_to", "end_date", "to_date", "to"):
                v = filters.get(k)
                if isinstance(v, str) and len(v) >= 10 and v[4:5] == "-" and v[7:8] == "-":
                    return v[:10] < today_str
        return False

    def _refresh_watermarks(self, force: bool = False) -> tuple[str, str]:
        """Split historical vs live watermarks; debounce 25s and never nuke the whole cache on live opens/clicks."""
        now = time.time()
        if not force and self._last_watermark and self._last_hist_watermark and (now - self._last_watermark_ts) < 25.0:
            return self._last_watermark, self._last_hist_watermark
        row = self.query_one(
            """
            SELECT
              COUNT(*) AS proc_cnt,
              COALESCE(MAX(id), 0) AS max_proc_id,
              COALESCE(SUM(delivered), 0) AS sum_deliv,
              COALESCE(SUM(opened), 0) AS sum_open,
              COALESCE(SUM(clicked), 0) AS sum_click,
              COALESCE(SUM(leads), 0) AS sum_leads,
              COALESCE(SUM(earnings), 0)::text AS sum_earn,
              (SELECT COUNT(*) FROM sponsor_conversions) AS conv_cnt,
              (SELECT COUNT(*) FROM tracking_unique_events) AS tue_cnt,
              (SELECT MAX(updated_at)::text FROM settings WHERE key = 'sponsor_conversions_sync') AS conv_sync
            FROM mta_processes
            """
        ) or {}
        hist_slice = {
            "proc_cnt": row.get("proc_cnt"),
            "max_proc_id": row.get("max_proc_id"),
            "sum_leads": row.get("sum_leads"),
            "sum_earn": row.get("sum_earn"),
            "conv_cnt": row.get("conv_cnt"),
            "conv_sync": row.get("conv_sync"),
        }
        hist_wm = hashlib.sha1(json.dumps(hist_slice, sort_keys=True, default=str).encode("utf-8")).hexdigest()[:16]
        live_wm = hashlib.sha1(json.dumps(row, sort_keys=True, default=str).encode("utf-8")).hexdigest()[:16]
        with self._lock:
            self._last_hist_watermark = hist_wm
            self._last_watermark = live_wm
            self._last_watermark_ts = now
        return live_wm, hist_wm

    def get_watermark(self, force: bool = False) -> str:
        live_wm, _ = self._refresh_watermarks(force=force)
        return live_wm

    def cached(self, namespace: str, key_payload: Any, ttl_seconds: int, fn: Callable[[], Any]) -> Any:
        live_wm, hist_wm = self._refresh_watermarks()
        is_hist = self._is_historical_payload(key_payload)
        wm = hist_wm if is_hist else live_wm
        eff_ttl = max(600, ttl_seconds) if is_hist else max(30, ttl_seconds)
        raw_key = f"{namespace}:{json.dumps(key_payload, sort_keys=True, default=str)}"
        cache_key = hashlib.sha256(raw_key.encode("utf-8")).hexdigest()
        now = time.time()

        with self._lock:
            entry = self._cache.get(cache_key)
            if entry is not None:
                exp, entry_wm, val = entry
                if entry_wm == wm and now < exp:
                    self._cache_hits += 1
                    return val

        result = fn()
        with self._lock:
            self._cache_misses += 1
            if len(self._cache) > 512:
                # Evict expired entries first, then oldest
                expired = [k for k, v in self._cache.items() if now >= v[0]]
                for k in expired:
                    self._cache.pop(k, None)
                if len(self._cache) > 512:
                    oldest = sorted(self._cache.items(), key=lambda kv: kv[1][0])[:256]
                    for k, _ in oldest:
                        self._cache.pop(k, None)
            self._cache[cache_key] = (now + eff_ttl, wm, result)
        return result

    def clear_cache(self) -> str:
        with self._lock:
            self._cache.clear()
        return self.get_watermark(force=True)

    def health_check(self) -> dict[str, Any]:
        t0 = time.perf_counter()
        try:
            row = self.query_one(
                """
                SELECT
                  1 AS ok,
                  current_user AS db_user,
                  current_database() AS db_name,
                  current_setting('transaction_read_only') AS read_only,
                  (SELECT COUNT(*) FROM mta_processes WHERE process_type = 'drop') AS total_drops,
                  (SELECT COUNT(*) FROM sponsor_conversions) AS total_conversions,
                  (SELECT value FROM settings WHERE key = 'timezone') AS source_timezone,
                  (SELECT updated_at FROM settings WHERE key = 'sponsor_conversions_sync') AS sponsor_sync_at
                """
            )
            ms = round((time.perf_counter() - t0) * 1000, 2)
            return {
                "connected": True,
                "latency_ms": ms,
                "db_user": row["db_user"] if row else settings.SOURCE_DB_USER,
                "db_name": row["db_name"] if row else settings.SOURCE_DB_NAME,
                "read_only": (row["read_only"] == "on") if row else True,
                "total_drops": int(row["total_drops"]) if row else 0,
                "total_conversions": int(row["total_conversions"]) if row else 0,
                "source_timezone": (row["source_timezone"] or "UTC") if row else "UTC",
                "sponsor_sync_at": row["sponsor_sync_at"].isoformat() if row and row["sponsor_sync_at"] else None,
                "last_sync_at": self._last_sync_at,
                "last_error": None,
                "cache": {
                    "entries": len(self._cache),
                    "hits": self._cache_hits,
                    "misses": self._cache_misses,
                    "watermark": self._last_watermark,
                },
            }
        except Exception as exc:
            ms = round((time.perf_counter() - t0) * 1000, 2)
            return {
                "connected": False,
                "latency_ms": ms,
                "db_user": settings.SOURCE_DB_USER,
                "db_name": settings.SOURCE_DB_NAME,
                "read_only": True,
                "total_drops": 0,
                "total_conversions": 0,
                "source_timezone": "UTC",
                "sponsor_sync_at": None,
                "last_sync_at": self._last_sync_at,
                "last_error": str(exc),
                "cache": {
                    "entries": len(self._cache),
                    "hits": self._cache_hits,
                    "misses": self._cache_misses,
                    "watermark": self._last_watermark,
                },
            }


source_db = SourceDBManager()
