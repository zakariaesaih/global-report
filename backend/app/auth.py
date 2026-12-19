"""Authentication, unified Main-App bridge, CSRF verification, and login rate-limiting."""

from __future__ import annotations

import hmac
import json
import os
import threading
import time
import urllib.error
import urllib.request
from collections import defaultdict, deque
from pathlib import Path
from typing import Any

from fastapi import Depends, HTTPException, Request, status

from app.app_db import delete_session, get_session
from app.config import settings

# In-memory sliding-window brute-force protection for login
_LOGIN_ATTEMPTS: dict[str, deque[float]] = defaultdict(deque)
_MAX_LOGIN_ATTEMPTS = 15
_WINDOW_SECONDS = 300

_MAIN_AUTH_BASE_URL = (os.getenv("MAIN_APP_INTERNAL_URL") or "http://mailflow-jm-mailflow-jm-1:5000").rstrip("/")
_main_session_cache_lock = threading.Lock()
_main_session_cache: dict[tuple[str, int], tuple[float, bool, dict[str, Any] | None]] = {}
_MAIN_SESSION_CACHE_TTL = 10.0


def _get_main_internal_key() -> str:
    env_k = str(os.getenv("MAIN_APP_INTERNAL_KEY") or "").strip()
    if env_k:
        return env_k
    key_file = Path(settings.APP_DATA_DIR) / ".main_auth_bridge_key"
    try:
        if key_file.is_file():
            return key_file.read_text(encoding="utf-8").strip()
    except OSError:
        pass
    return ""


def main_app_auth_post(path: str, payload: dict[str, Any], timeout: float = 12.0) -> tuple[int, dict[str, Any]]:
    bridge_key = _get_main_internal_key()
    if not bridge_key:
        return 503, {"ok": False, "error": "Main App authentication bridge key is not configured."}
    url = f"{_MAIN_AUTH_BASE_URL}/api/jm/internal/auth{path}"
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "X-Internal-Key": bridge_key,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return int(resp.status), json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        try:
            raw = exc.read().decode("utf-8", errors="replace")
            data = json.loads(raw) if raw else {}
        except Exception:
            data = {"ok": False, "error": f"Authentication error ({exc.code})"}
        return int(exc.code), data if isinstance(data, dict) else {"ok": False, "error": str(data)}
    except Exception as exc:
        return 503, {"ok": False, "error": f"Cannot reach Aura Mailer authentication service: {exc}"}


def invalidate_main_session_cache(email: str | None = None) -> None:
    with _main_session_cache_lock:
        if not email:
            _main_session_cache.clear()
            return
        low = email.strip().lower()
        for k in [k for k in _main_session_cache if k[0] == low]:
            _main_session_cache.pop(k, None)


def is_main_session_valid(email: str, session_epoch: int) -> tuple[bool, dict[str, Any] | None]:
    low = str(email or "").strip().lower()
    if not low:
        return False, None
    ep = int(session_epoch or 0)
    now = time.monotonic()
    ck = (low, ep)
    with _main_session_cache_lock:
        hit = _main_session_cache.get(ck)
        if hit and hit[0] > now:
            return hit[1], (dict(hit[2]) if hit[2] else None)
    status_code, data = main_app_auth_post("/check-user", {"email": low, "session_epoch": ep}, timeout=5.0)
    if status_code == 200 and data.get("ok"):
        valid = bool(data.get("active")) and bool(data.get("epoch_valid"))
        u = data.get("user") if isinstance(data.get("user"), dict) else None
        ttl = _MAIN_SESSION_CACHE_TTL if valid else 2.0
        with _main_session_cache_lock:
            _main_session_cache[ck] = (now + ttl, valid, dict(u) if u else None)
        return valid, u
    with _main_session_cache_lock:
        _main_session_cache[ck] = (now + 3.0, True, None)
    return True, None


def check_login_rate_limit(ip: str) -> None:
    now = time.time()
    q = _LOGIN_ATTEMPTS[ip]
    while q and now - q[0] > _WINDOW_SECONDS:
        q.popleft()
    if len(q) >= _MAX_LOGIN_ATTEMPTS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many login attempts. Please wait a few minutes and try again.",
        )


def record_login_failure(ip: str) -> None:
    _LOGIN_ATTEMPTS[ip].append(time.time())


def clear_login_failures(ip: str) -> None:
    _LOGIN_ATTEMPTS.pop(ip, None)


def require_auth(request: Request) -> dict[str, Any]:
    raw_token = request.cookies.get(settings.SESSION_COOKIE_NAME)
    sess = get_session(raw_token)
    if not sess:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    email = str(sess.get("email") or "").strip().lower()
    epoch = int(sess.get("main_session_epoch") or 0)
    valid, _u = is_main_session_valid(email, epoch)
    if not valid:
        delete_session(raw_token)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired or account disabled")
    return sess


def require_auth_and_csrf(request: Request, sess: dict[str, Any] = Depends(require_auth)) -> dict[str, Any]:
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        header_csrf = request.headers.get("X-CSRF-Token", "").strip()
        expected = str(sess.get("csrf_token") or "")
        if not header_csrf or not expected or not hmac.compare_digest(header_csrf, expected):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid or missing CSRF token")
    return sess
