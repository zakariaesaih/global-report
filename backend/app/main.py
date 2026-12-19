"""Global Report — FastAPI application entrypoint."""

from __future__ import annotations

import logging
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.analytics import (
    ConfigsFeedbackRequest,
    DetailRequest,
    KpiBreakdownRequest,
    OverviewRequest,
    RankingsRequest,
    ReportRequest,
    ServerCompareRequest,
    compare_servers,
    get_configs_feedback,
    get_dashboard_overview,
    get_entity_detail,
    get_filter_options,
    get_kpi_breakdown,
    get_rankings,
    run_grouped_report,
)
from app.smart_report import SmartIspReportRequest, get_smart_isp_report
from app.offer_finder import (
    OfferFinderRequest,
    get_offer_finder_options,
    search_and_recommend_offers,
)
from app.app_db import (
    create_saved_view,
    create_session,
    delete_saved_view,
    delete_session,
    get_all_app_settings,
    get_app_db,
    hash_password,
    init_app_db,
    list_audit_logs,
    list_saved_views,
    record_audit_log,
    update_app_settings,
    upsert_unified_user,
    verify_password,
)
from app.auth import (
    check_login_rate_limit,
    clear_login_failures,
    invalidate_main_session_cache,
    main_app_auth_post,
    record_login_failure,
    require_auth,
    require_auth_and_csrf,
)
from app.app_firewall import firewall_middleware
from app.config import settings
from app.exporter import generate_csv_bytes, generate_xlsx_bytes
from app.source_db import SourceDBUnavailableError, source_db

# ── Logging Setup ───────────────────────────────────────────────────────────

settings.APP_LOG_DIR.mkdir(parents=True, exist_ok=True)
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[
        logging.StreamHandler(),
        logging.FileHandler(settings.APP_LOG_DIR / "global-report.log", encoding="utf-8"),
    ],
)
log = logging.getLogger("global_report")

_STARTED_AT = time.time()

app = FastAPI(
    title=settings.APP_NAME,
    version="1.0.0",
    docs_url=None,
    redoc_url=None,
)


def _is_https_request(request: Request) -> bool:
    proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    return proto == "https" or request.url.scheme == "https"


def _req_ip(request: Request) -> str:
    xff = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    return xff or (request.client.host if request.client else "unknown")


# Compress JSON/JS/CSS/HTML payloads >= 500 bytes (cuts initial SPA bundle ~75%)
app.add_middleware(GZipMiddleware, minimum_size=500)


@app.middleware("http")
async def _security_and_cache_headers_mw(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path or ""
    ctype = (response.headers.get("content-type") or "").split(";")[0].strip().lower()

    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob: https: http:; "
        "font-src 'self' data:; "
        "connect-src 'self'; "
        "frame-src 'self' data: blob:; "
        "base-uri 'self'; "
        "form-action 'self'; "
        "frame-ancestors 'none'"
    )
    if _is_https_request(request):
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"

    if path.startswith("/assets/"):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    elif ctype == "text/html":
        response.headers["Cache-Control"] = "no-cache"

    return response


@app.middleware("http")
async def _ip_allowlist_mw(request: Request, call_next):
    return await firewall_middleware(request, call_next)


@app.on_event("startup")
def on_startup() -> None:
    init_app_db()
    log.info("Global Report started on port %s (read-only source DB: %s@%s/%s)",
             settings.APP_PORT, settings.SOURCE_DB_USER, settings.SOURCE_DB_HOST, settings.SOURCE_DB_NAME)


@app.exception_handler(SourceDBUnavailableError)
async def handle_db_unavailable(_request: Request, exc: SourceDBUnavailableError) -> JSONResponse:
    health = source_db.health_check()
    return JSONResponse(
        status_code=503,
        content={
            "detail": str(exc),
            "db_status": health,
        },
    )


# ── Auth Request Models ─────────────────────────────────────────────────────


class LoginPayload(BaseModel):
    username: str = Field(default="", max_length=255)
    email: str = Field(default="", max_length=255)
    password: str = Field(..., min_length=1, max_length=256)


class TwoFAVerifyPayload(BaseModel):
    challenge_token: str = Field(..., min_length=1, max_length=256)
    code: str = Field(..., min_length=1, max_length=64)


class TwoFATokenPayload(BaseModel):
    challenge_token: str = Field(..., min_length=1, max_length=256)


class ChangePasswordPayload(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=256)
    new_password: str = Field(..., min_length=8, max_length=256)


class PresetCreatePayload(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    page: str = Field(..., min_length=1, max_length=60)
    config: dict[str, Any] = Field(default_factory=dict)


class SettingsUpdatePayload(BaseModel):
    auto_refresh_seconds: int | None = None
    default_date_preset: str | None = None
    cache_ttl_seconds: int | None = None
    anomaly_bounce_threshold_pct: float | None = None
    anomaly_delivery_floor_pct: float | None = None
    anomaly_epc_drop_pct: float | None = None
    include_tests_default: bool | None = None


# ── Public Health Endpoint ──────────────────────────────────────────────────


@app.get("/api/health")
def health_endpoint() -> dict[str, Any]:
    db_health = source_db.health_check()
    return {
        "status": "ok" if db_health["connected"] else "degraded",
        "app": settings.APP_NAME,
        "uptime_seconds": round(time.time() - _STARTED_AT),
        "db_connected": db_health["connected"],
        "db_read_only": db_health["read_only"],
        "db_latency_ms": db_health["latency_ms"],
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


# ── Authentication Endpoints (Unified with Aura Mailer) ─────────────────────


def _open_report_session(
    main_user: dict[str, Any],
    session_epoch: int,
    request: Request,
    response: Response,
) -> dict[str, Any]:
    email = str(main_user.get("email") or "").strip().lower()
    name = str(main_user.get("name") or email)
    user = upsert_unified_user(email=email, name=name)
    client_ip = _req_ip(request)
    ua = request.headers.get("user-agent", "")
    raw_token, csrf_token, expires = create_session(
        user_id=user["id"],
        ip=client_ip,
        user_agent=ua,
        main_session_epoch=int(session_epoch or 1),
    )
    invalidate_main_session_cache(email)
    response.set_cookie(
        key=settings.SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=bool(settings.SESSION_COOKIE_SECURE or _is_https_request(request)),
        expires=expires,
        path="/",
    )
    log.info("Successful unified login for '%s' from %s", user["email"], client_ip)
    record_audit_log(
        action="login_success",
        username=user["email"],
        user_id=user["id"],
        ip=client_ip,
        user_agent=ua,
    )
    return {
        "ok": True,
        "status": "logged_in",
        "user": {
            "id": user["id"],
            "username": user["username"],
            "email": user["email"],
            "name": name,
            "last_login_at": user["last_login_at"],
        },
        "csrf_token": csrf_token,
    }


@app.post("/api/auth/login")
def login(payload: LoginPayload, request: Request, response: Response) -> dict[str, Any]:
    client_ip = _req_ip(request)
    check_login_rate_limit(client_ip)

    email = (payload.email or payload.username or "").strip().lower()
    if not email:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email and password are required")

    status_code, res = main_app_auth_post(
        "/login",
        {
            "email": email,
            "password": payload.password,
            "ip": client_ip,
            "user_agent": request.headers.get("user-agent", "")[:300],
            "app_name": "Global Report",
        },
    )
    if status_code != 200 or not res.get("ok"):
        if status_code == 401:
            record_login_failure(client_ip)
        log.warning("Failed unified login attempt for '%s' from %s (status=%s)", email, client_ip, status_code)
        record_audit_log(
            action="login_failed",
            username=email,
            ip=client_ip,
            user_agent=request.headers.get("user-agent", ""),
        )
        raise HTTPException(
            status_code=(status_code if status_code >= 400 else status.HTTP_401_UNAUTHORIZED),
            detail=str(res.get("error") or "Invalid email or password"),
        )

    clear_login_failures(client_ip)
    if res.get("requires_2fa") or res.get("requires_2fa_setup"):
        return res

    main_user = res.get("user")
    if not isinstance(main_user, dict):
        raise HTTPException(status_code=502, detail="Invalid authentication response from Aura Mailer")
    return _open_report_session(main_user, int(res.get("session_epoch") or 1), request, response)


@app.post("/api/auth/2fa/verify")
def auth_2fa_verify(payload: TwoFAVerifyPayload, request: Request, response: Response) -> dict[str, Any]:
    client_ip = _req_ip(request)
    status_code, res = main_app_auth_post(
        "/2fa/verify",
        {
            "challenge_token": payload.challenge_token.strip(),
            "code": payload.code.strip(),
            "ip": client_ip,
            "app_name": "Global Report",
        },
    )
    if status_code != 200 or not res.get("ok") or res.get("status") != "logged_in":
        raise HTTPException(
            status_code=(status_code if status_code >= 400 else status.HTTP_401_UNAUTHORIZED),
            detail=str(res.get("error") or "Invalid or expired verification code"),
        )
    return _open_report_session(res["user"], int(res.get("session_epoch") or 1), request, response)


@app.post("/api/auth/2fa/poll")
def auth_2fa_poll(payload: TwoFATokenPayload, request: Request, response: Response) -> dict[str, Any]:
    client_ip = _req_ip(request)
    status_code, res = main_app_auth_post(
        "/2fa/poll",
        {
            "challenge_token": payload.challenge_token.strip(),
            "ip": client_ip,
            "app_name": "Global Report",
        },
    )
    if status_code == 200 and res.get("ok") and res.get("status") == "logged_in" and isinstance(res.get("user"), dict):
        return _open_report_session(res["user"], int(res.get("session_epoch") or 1), request, response)
    return res


@app.post("/api/auth/2fa/resend")
def auth_2fa_resend(payload: TwoFATokenPayload, request: Request) -> dict[str, Any]:
    client_ip = _req_ip(request)
    status_code, res = main_app_auth_post(
        "/2fa/resend",
        {
            "challenge_token": payload.challenge_token.strip(),
            "ip": client_ip,
            "user_agent": request.headers.get("user-agent", "")[:300],
            "app_name": "Global Report",
        },
    )
    if status_code >= 400:
        raise HTTPException(status_code=status_code, detail=str(res.get("error") or "Could not resend code"))
    return res


class TwoFASetupSendPayload(BaseModel):
    setup_token: str = Field(..., min_length=8, max_length=256)
    tg_handle: str = Field("", max_length=120)
    tg_chat_id: str = Field("", max_length=120)


class TwoFASetupConfirmPayload(BaseModel):
    setup_token: str = Field(..., min_length=8, max_length=256)
    code: str = Field(..., min_length=4, max_length=32)


@app.post("/api/auth/2fa/setup-login/send")
def auth_2fa_setup_login_send(payload: TwoFASetupSendPayload, request: Request) -> dict[str, Any]:
    client_ip = _req_ip(request)
    status_code, res = main_app_auth_post(
        "/2fa/setup-login/send",
        {
            "setup_token": payload.setup_token.strip(),
            "tg_handle": (payload.tg_handle or payload.tg_chat_id).strip(),
            "tg_chat_id": (payload.tg_handle or payload.tg_chat_id).strip(),
            "ip": client_ip,
        },
    )
    if status_code >= 400 or not res.get("ok"):
        raise HTTPException(
            status_code=(status_code if status_code >= 400 else status.HTTP_400_BAD_REQUEST),
            detail=str(res.get("error") or "Could not send verification code"),
        )
    return res


@app.post("/api/auth/2fa/setup-login/confirm")
def auth_2fa_setup_login_confirm(payload: TwoFASetupConfirmPayload, request: Request, response: Response) -> dict[str, Any]:
    client_ip = _req_ip(request)
    status_code, res = main_app_auth_post(
        "/2fa/setup-login/confirm",
        {
            "setup_token": payload.setup_token.strip(),
            "code": payload.code.strip(),
            "ip": client_ip,
            "app_name": "Global Report",
        },
    )
    if status_code != 200 or not res.get("ok") or res.get("status") != "logged_in":
        raise HTTPException(
            status_code=(status_code if status_code >= 400 else status.HTTP_400_BAD_REQUEST),
            detail=str(res.get("error") or "Verification failed"),
        )
    out = _open_report_session(res["user"], int(res.get("session_epoch") or 1), request, response)
    out["backup_codes"] = res.get("backup_codes") or []
    out["setup_completed"] = True
    return out


@app.post("/api/auth/logout")
def logout(request: Request, response: Response, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    record_audit_log(
        action="logout",
        username=_sess.get("username", ""),
        user_id=_sess.get("user_id"),
        ip=_req_ip(request),
        user_agent=request.headers.get("user-agent", ""),
    )
    invalidate_main_session_cache(_sess.get("email"))
    delete_session(request.cookies.get(settings.SESSION_COOKIE_NAME))
    response.delete_cookie(settings.SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


@app.get("/api/auth/me")
def me(sess: dict[str, Any] = Depends(require_auth)) -> dict[str, Any]:
    return {
        "user": {
            "id": sess["user_id"],
            "username": sess["username"],
            "email": sess["email"],
            "last_login_at": sess["last_login_at"],
        },
        "csrf_token": sess["csrf_token"],
        "app_settings": get_all_app_settings(),
    }


@app.post("/api/auth/change-password")
def change_password(
    payload: ChangePasswordPayload,
    request: Request,
    sess: dict[str, Any] = Depends(require_auth_and_csrf),
) -> dict[str, Any]:
    raise HTTPException(
        status_code=400,
        detail="Passwords are managed centrally in Aura Mailer (Main App). Change your password there and it will apply everywhere automatically.",
    )


# ── Status, Refresh & Filter Options ────────────────────────────────────────


@app.get("/api/status")
def status_endpoint(_sess: dict[str, Any] = Depends(require_auth)) -> dict[str, Any]:
    return {
        "db": source_db.health_check(),
        "app_settings": get_all_app_settings(),
        "server_time_utc": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/api/refresh")
def manual_refresh(_sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    wm = source_db.clear_cache()
    return {
        "ok": True,
        "watermark": wm,
        "db": source_db.health_check(),
    }


@app.get("/api/filters/options")
def filters_options(include_tests: bool = False, _sess: dict[str, Any] = Depends(require_auth)) -> dict[str, Any]:
    return get_filter_options(include_tests=include_tests)


# ── Analytics Endpoints ─────────────────────────────────────────────────────


@app.post("/api/dashboard/overview")
def dashboard_overview(req: OverviewRequest, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    return get_dashboard_overview(req)


@app.post("/api/analytics/report")
def analytics_report(req: ReportRequest, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    return run_grouped_report(req)


@app.post("/api/analytics/rankings")
def analytics_rankings(req: RankingsRequest, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    return get_rankings(req)


@app.post("/api/analytics/detail")
def analytics_detail(req: DetailRequest, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    return get_entity_detail(req)


@app.post("/api/analytics/servers/compare")
def analytics_servers_compare(req: ServerCompareRequest, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    return compare_servers(req)


@app.post("/api/analytics/kpi-breakdown")
def analytics_kpi_breakdown(req: KpiBreakdownRequest, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    return get_kpi_breakdown(req)


@app.post("/api/analytics/configs-feedback")
def analytics_configs_feedback(req: ConfigsFeedbackRequest, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    return get_configs_feedback(req)


@app.post("/api/analytics/smart-isp-report")
def analytics_smart_isp_report(req: SmartIspReportRequest, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    return get_smart_isp_report(req)


@app.get("/api/analytics/offer-finder/options")
def analytics_offer_finder_options(_sess: dict[str, Any] = Depends(require_auth)) -> dict[str, Any]:
    return get_offer_finder_options()


@app.post("/api/analytics/offer-finder/search")
def analytics_offer_finder_search(req: OfferFinderRequest, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    res = search_and_recommend_offers(req)
    if res.get("error"):
        raise HTTPException(status_code=400, detail=res["error"])
    return res


# ── Exports (CSV & Excel .xlsx) ─────────────────────────────────────────────


@app.post("/api/export/csv")
def export_csv(req: ReportRequest, request: Request, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> Response:
    report = run_grouped_report(req, ignore_pagination=True)
    data = generate_csv_bytes(report)
    fname = f"global-report-{'_'.join(report['group_by'])}-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M')}.csv"
    record_audit_log(
        action="export_csv",
        username=_sess.get("username", ""),
        user_id=_sess.get("user_id"),
        target=fname,
        ip=_req_ip(request),
        user_agent=request.headers.get("user-agent", ""),
        detail={"group_by": report.get("group_by", []), "rows": len(report.get("rows", []))},
    )
    return Response(
        content=data,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.post("/api/export/xlsx")
def export_xlsx(req: ReportRequest, request: Request, _sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> Response:
    report = run_grouped_report(req, ignore_pagination=True)
    data = generate_xlsx_bytes(report, filters_summary=req.filters.model_dump())
    fname = f"global-report-{'_'.join(report['group_by'])}-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M')}.xlsx"
    record_audit_log(
        action="export_xlsx",
        username=_sess.get("username", ""),
        user_id=_sess.get("user_id"),
        target=fname,
        ip=_req_ip(request),
        user_agent=request.headers.get("user-agent", ""),
        detail={"group_by": report.get("group_by", []), "rows": len(report.get("rows", []))},
    )
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


# ── Saved Views / Presets & App Settings ────────────────────────────────────


@app.get("/api/presets")
def get_presets(sess: dict[str, Any] = Depends(require_auth)) -> dict[str, Any]:
    return {"presets": list_saved_views(sess["user_id"])}


@app.post("/api/presets")
def add_preset(payload: PresetCreatePayload, sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    return {"preset": create_saved_view(sess["user_id"], payload.name, payload.page, payload.config)}


@app.delete("/api/presets/{preset_id}")
def remove_preset(preset_id: int, sess: dict[str, Any] = Depends(require_auth_and_csrf)) -> dict[str, Any]:
    if not delete_saved_view(sess["user_id"], preset_id):
        raise HTTPException(status_code=404, detail="Preset not found")
    return {"ok": True}


@app.get("/api/settings")
def get_settings_ep(_sess: dict[str, Any] = Depends(require_auth)) -> dict[str, Any]:
    return {"settings": get_all_app_settings()}


@app.put("/api/settings")
def put_settings_ep(
    payload: SettingsUpdatePayload,
    request: Request,
    _sess: dict[str, Any] = Depends(require_auth_and_csrf),
) -> dict[str, Any]:
    updates = {k: v for k, v in payload.model_dump().items() if v is not None}
    res = update_app_settings(updates)
    record_audit_log(
        action="settings_update",
        username=_sess.get("username", ""),
        user_id=_sess.get("user_id"),
        ip=_req_ip(request),
        user_agent=request.headers.get("user-agent", ""),
        detail={"updated_keys": sorted(updates.keys())},
    )
    return {"settings": res}


@app.get("/api/audit-logs")
def get_audit_logs_ep(limit: int = 100, _sess: dict[str, Any] = Depends(require_auth)) -> dict[str, Any]:
    return {"logs": list_audit_logs(limit=limit)}


# ── Serve Built React SPA ───────────────────────────────────────────────────

if settings.STATIC_DIR.exists():
    assets_dir = settings.STATIC_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")


@app.get("/{full_path:path}")
def serve_spa(full_path: str) -> Response:
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API endpoint not found")
    index_file = settings.STATIC_DIR / "index.html"
    if not index_file.exists():
        return JSONResponse({"app": settings.APP_NAME, "status": "Frontend bundle not built yet"})
    candidate = (settings.STATIC_DIR / full_path).resolve()
    if full_path and candidate.is_file() and str(candidate).startswith(str(settings.STATIC_DIR.resolve())):
        return FileResponse(str(candidate))
    return FileResponse(str(index_file))
