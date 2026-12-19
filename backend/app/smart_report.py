"""Smart ISP Intelligence & Vertical Playbook Engine for Global Report.

Strictly read-only, zero double-counting, dynamically learned from ALL past & future drops,
unique engagement events, sponsor conversions, header fingerprints, and list health metrics.
"""

from __future__ import annotations

import hashlib
import re
from collections import defaultdict
from datetime import date, timedelta
from typing import Any

from pydantic import BaseModel, Field

from app.analytics import (
    FilterSpec,
    _VMTA_TYPE_SQL,
    _f,
    _i,
    _normalize_domain_tokens,
    _parse_config_header_fields,
    _strip_html_preview,
    compute_metrics,
    resolve_date_range,
)
from app.app_db import get_all_app_settings
from app.source_db import source_db


class SmartIspReportRequest(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    isp: str = ""
    vmta_type: str = ""  # "" or "__ALL__" = all VMTA types on selected ISP
    scope: str = "all_time"  # all_time | last_30_days | last_7_days | global_filter
    vertical_scope: str = "all_isps"  # all_isps | selected_isp


_RELAY_HOSTS = frozenset({
    "graph.microsoft.com",
    "smtp.office365.com",
    "smtp.gmail.com",
    "smtp-relay.gmail.com",
    "localhost",
    "127.0.0.1",
})

_DOMAIN_RE = re.compile(r"\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,15}\b", re.I)
_EMAIL_DOM_RE = re.compile(r"@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]+)+)", re.I)
_TAG_RE = re.compile(r"\[[a-zA-Z0-9_:-]+\]")
_HDR_KEY_RE = re.compile(r"^([A-Za-z][A-Za-z0-9-]*)\s*:", re.M)
_COMMON_TLDS = (
    "com", "net", "org", "info", "mom", "pro", "de", "nl", "eu", "uk", "se", "no",
    "digital", "space", "best", "cam", "fun", "lat", "biz", "online", "site", "shop",
    "store", "top", "xyz", "club", "icu", "asia", "forum", "click", "life", "world",
    "co", "io", "me", "us", "ca", "fr", "ch", "be", "dk", "fi", "it", "es", "au",
)
_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]


def _norm_vertical(raw: str | None) -> str:
    s = re.sub(r"\s+", " ", str(raw or "")).strip()
    if not s:
        return "Uncategorized"
    low = s.lower()
    if low == "e-commerce":
        return "E-Commerce"
    if low == "health & beauty":
        return "Health & Beauty"
    return s


def _clean_domain(raw: str | None) -> str:
    s = str(raw or "").strip().lower().rstrip(".")
    if not s or "[" in s or "]" in s or " " in s:
        return ""
    if "@" in s:
        s = s.split("@", 1)[1].strip()
    if s in _RELAY_HOSTS:
        return ""
    if not _DOMAIN_RE.fullmatch(s):
        return ""
    return s


def _reconstruct_domain_from_slug(slug_raw: str, known_by_slug: dict[str, str]) -> str:
    """Decode PMTA VMTA names like oauth2-graph-amanda-baker-agecalculatorin-com-1 or vmta-..._route_foo_com."""
    s = str(slug_raw or "").strip().lower()
    if not s:
        return ""

    # 1. Route VMTA slug: ..._route_<domain_underscored>
    m_route = re.search(r"_route_([a-z0-9_]+)$", s)
    if m_route:
        raw_part = m_route.group(1)
        if raw_part in known_by_slug:
            return known_by_slug[raw_part]
        parts = [p for p in raw_part.split("_") if p]
        if len(parts) >= 2 and parts[-1] in _COMMON_TLDS:
            cand = ".".join(parts)
            if _clean_domain(cand):
                return cand

    # 2. Match against known domain slug dictionary (handles truncated VMTA names cleanly!)
    clean_s = re.sub(r"-\d+$", "", s)
    for prefix in ("oauth2-graph-", "pmtatest-o365-g-", "smtp-", "o365-", "gmail-"):
        if clean_s.startswith(prefix):
            body = clean_s[len(prefix):]
            # Strip first-last user name prefix (first 2 hyphen segments)
            toks = body.split("-")
            tail = "-".join(toks[2:]) if len(toks) > 2 else body
            if tail:
                if tail in known_by_slug:
                    return known_by_slug[tail]
                # Prefix match for truncated Graph/SMTP VMTA slugs (min 10 chars)
                if len(tail) >= 10:
                    for kslug, full_dom in known_by_slug.items():
                        if kslug.startswith(tail):
                            return full_dom
                # Fallback reconstruction: if last segment is a known TLD
                t_parts = [p for p in tail.split("-") if p]
                if len(t_parts) >= 2 and t_parts[-1] in _COMMON_TLDS:
                    # Handle subdomain prefix like w3xns7v-agecalculatorin-com
                    if len(t_parts) == 3 and len(t_parts[0]) <= 10:
                        cand = f"{t_parts[0]}.{t_parts[1]}.{t_parts[2]}"
                    else:
                        cand = f"{'-'.join(t_parts[:-1])}.{t_parts[-1]}"
                    if _clean_domain(cand):
                        return cand
    return ""


def _extract_from_domains(
    drop: dict[str, Any],
    sv_map: dict[int, dict[str, str]],
    pr_map: dict[int, str],
    known_by_slug: dict[str, str],
) -> list[str]:
    found: list[str] = []
    seen: set[str] = set()

    def _add(dom: str) -> None:
        d = _clean_domain(dom)
        if d and d not in seen:
            seen.add(d)
            found.append(d)

    # 1. Explicit route / server_vmta domains from p.vmtas
    vmtas = drop.get("vmtas")
    if isinstance(vmtas, list):
        for el in vmtas[:60]:
            es = str(el or "").strip()
            if es.lower().startswith("route:"):
                try:
                    rid = int(es[6:])
                    if rid in pr_map:
                        _add(pr_map[rid])
                except ValueError:
                    pass
            elif es.isdigit():
                sv = sv_map.get(int(es))
                if sv:
                    _add(sv.get("domain", ""))
                    if not found:
                        _add(sv.get("rdns", ""))
                        if not found and sv.get("rdns"):
                            _add(_reconstruct_domain_from_slug(sv["rdns"], known_by_slug))

    # 2. filter_values / filter_query (frequently stores exact Office/SMTP sending domain(s))
    fvals = drop.get("filter_values")
    if isinstance(fvals, list):
        for fv in fvals[:20]:
            s = str(fv or "").strip()
            if "@" in s:
                for m in _EMAIL_DOM_RE.findall(s):
                    _add(m)
            else:
                for m in _DOMAIN_RE.findall(s):
                    _add(m)
    fq = str(drop.get("filter_query") or "").strip()
    if fq:
        if "@" in fq:
            for m in _EMAIL_DOM_RE.findall(fq):
                _add(m)
        else:
            for m in _DOMAIN_RE.findall(fq):
                _add(m)

    # 3. _acct_vmtas slugs (Graph / SMTP / Route VMTA names)
    acct_v = drop.get("acct_vmtas")
    if isinstance(acct_v, list) and not found:
        for av in acct_v[:25]:
            _add(_reconstruct_domain_from_slug(str(av or ""), known_by_slug))

    # 4. Literal from_domain (when not a template placeholder like [static_domain])
    _add(str(drop.get("from_domain") or ""))

    # 5. Literal domain in From: line of custom_headers
    raw_hdr = str(drop.get("custom_headers") or "")
    if raw_hdr and not found:
        m_from = re.search(r"^From\s*:\s*([^\r\n]+)", raw_hdr, re.I | re.M)
        if m_from:
            for m in _EMAIL_DOM_RE.findall(m_from.group(1)):
                _add(m)

    return found


def _new_bucket(key: str, label: str, **extra: Any) -> dict[str, Any]:
    return {
        "key": key,
        "label": label,
        "drops_count": 0,
        "received": 0,
        "delivered": 0,
        "bounced": 0,
        "soft_bounced": 0,
        "opens": 0,
        "clicks": 0,
        "unsubs": 0,
        "conversions": 0,
        "revenue": 0.0,
        "last_day": "",
        "first_day": "",
        "sample_drop_id": 0,
        "vmta_types": set(),
        "servers": set(),
        "offers": set(),
        "networks": set(),
        **extra,
    }


def _add_drop_to_bucket(b: dict[str, Any], d: dict[str, Any], weight: float = 1.0) -> None:
    b["drops_count"] += 1
    b["received"] += int(round(_i(d.get("received")) * weight))
    b["delivered"] += int(round(_i(d.get("delivered")) * weight))
    b["bounced"] += int(round(_i(d.get("bounced")) * weight))
    b["opens"] += int(round(_i(d.get("opens")) * weight))
    b["clicks"] += int(round(_i(d.get("clicks")) * weight))
    b["unsubs"] += int(round(_i(d.get("unsubs")) * weight))
    b["conversions"] += int(round(_i(d.get("conversions")) * weight))
    b["revenue"] += _f(d.get("revenue")) * weight
    day = str(d.get("day") or "")
    if day:
        if not b["last_day"] or day > b["last_day"]:
            b["last_day"] = day
            b["sample_drop_id"] = _i(d.get("drop_id"))
        if not b["first_day"] or day < b["first_day"]:
            b["first_day"] = day
    vt = str(d.get("vmta_type") or "")
    if vt:
        b["vmta_types"].add(vt)
    sn = str(d.get("server_name") or "")
    if sn:
        b["servers"].add(sn)
    on = str(d.get("offer_name") or "")
    if on:
        b["offers"].add(on)
    nn = str(d.get("network_name") or "")
    if nn:
        b["networks"].add(nn)


def _score_bucket(b: dict[str, Any], base_open_rate: float, base_click_rate: float, base_ecpm: float) -> dict[str, Any]:
    m = compute_metrics(b)
    deliv = _i(m.get("delivered"))
    sent = _i(m.get("received"))
    opens = _i(m.get("opens"))
    clicks = _i(m.get("clicks"))
    conv = _i(m.get("conversions"))
    rev = _f(m.get("revenue_exact", m.get("revenue", 0)))
    drops = _i(b.get("drops_count"))

    # Smoothed open rate (Bayesian prior prevents 1-email flukes from dominating)
    prior_or = max(base_open_rate, 1.5) / 100.0
    smooth_or = ((opens + prior_or * 60.0) / (deliv + 60.0)) * 100.0 if deliv > 0 else (min(opens * 0.6, 5.0))
    or_ratio = smooth_or / max(base_open_rate, 2.0)
    open_pts = min(40.0, max(0.0, or_ratio * 22.0))
    if opens == 0 and clicks == 0 and rev <= 0:
        open_pts = 0.0

    # Click engagement component (0..20)
    cr = _f(m.get("click_rate"))
    ctor = _f(m.get("ctor"))
    cr_ratio = cr / max(base_click_rate, 0.15)
    click_pts = min(14.0, cr_ratio * 7.5) + min(6.0, (ctor / 10.0) * 6.0)
    if clicks == 0:
        click_pts = 0.0

    # Delivery health component (0..18)
    dr = _f(m.get("delivery_rate"))
    br = min(100.0, _f(m.get("bounce_rate")))
    if sent > 0:
        deliv_pts = min(18.0, max(0.0, (dr / 100.0) * 18.0 - (br / 100.0) * 6.0))
    else:
        deliv_pts = 8.0 if (opens > 0 or clicks > 0) else 0.0

    # Profit / monetization component (0..22)
    ecpm = _f(m.get("ecpm"))
    if rev > 0:
        rev_pts = min(22.0, 10.0 + min(12.0, (ecpm / max(base_ecpm, 0.5)) * 6.0 + min(conv, 6) * 1.0))
    elif clicks > 0:
        rev_pts = min(6.0, clicks * 0.25)
    else:
        rev_pts = 0.0

    # Sample confidence damping for very tiny samples
    conf_mult = 1.0
    if deliv >= 2000 or drops >= 4 or conv >= 2:
        confidence = "High"
    elif deliv >= 300 or drops >= 2 or clicks >= 5 or opens >= 25:
        confidence = "Medium"
        conf_mult = 0.94
    else:
        confidence = "Early"
        conf_mult = 0.82

    inbox_score = int(round(min(100.0, max(0.0, (open_pts + click_pts + deliv_pts + rev_pts) * conf_mult))))

    if rev > 0 and inbox_score >= 62:
        verdict = "Top Winner"
    elif inbox_score >= 60:
        verdict = "Strong Inboxer"
    elif rev > 0:
        verdict = "Profitable"
    elif opens > 0 or clicks > 0:
        verdict = "Promising"
    else:
        verdict = "Low Signal"

    out = {
        "key": b["key"],
        "label": b["label"],
        "inbox_score": inbox_score,
        "confidence": confidence,
        "verdict": verdict,
        "first_day": b.get("first_day") or None,
        "last_day": b.get("last_day") or None,
        "sample_drop_id": _i(b.get("sample_drop_id")),
        "vmta_types": sorted(b.get("vmta_types") or []),
        "servers": sorted(b.get("servers") or [])[:6],
        "offers": sorted(b.get("offers") or [])[:6],
        "networks": sorted(b.get("networks") or [])[:6],
        **m,
    }
    return out


def _extract_header_features(drop: dict[str, Any]) -> tuple[set[str], set[str]]:
    """Return (structural_feature_labels, dynamic_tags) for a drop's headers & config."""
    raw_hdr = str(drop.get("custom_headers") or "")
    rp = str(drop.get("return_path") or "").strip()
    body = str(drop.get("body_html") or "")
    te = str(drop.get("transfer_encoding") or "").strip().lower()
    lt = str(drop.get("link_type") or "").strip().lower()

    feats: set[str] = set()
    hdr_keys_low = {k.lower() for k in _HDR_KEY_RE.findall(raw_hdr)}

    for nice, key_low in (
        ("Header: Message-ID", "message-id"),
        ("Header: Reply-To", "reply-to"),
        ("Header: X-Mailer", "x-mailer"),
        ("Header: List-Unsubscribe", "list-unsubscribe"),
        ("Header: List-Unsubscribe-Post", "list-unsubscribe-post"),
        ("Header: MIME-Version", "mime-version"),
        ("Header: Content-Transfer-Encoding", "content-transfer-encoding"),
        ("Header: Feedback-ID", "feedback-id"),
        ("Header: DKIM-Signature", "dkim-signature"),
        ("Header: Bounces-to", "bounces-to"),
    ):
        if key_low in hdr_keys_low:
            feats.add(nice)

    if not rp:
        feats.add("Return-Path: Null / Empty")
    elif "[custom_domain]" in rp.lower():
        feats.add("Return-Path: Uses [custom_domain]")
    elif "@" in rp:
        feats.add("Return-Path: Custom User@Domain")

    if "=?utf-8?" in raw_hdr.lower() or "=?iso-" in raw_hdr.lower():
        feats.add("Subject: MIME Encoded (=?UTF-8?...)")
    if "javamail" in raw_hdr.lower():
        feats.add("Message-ID: JavaMail Pattern")
    if re.search(r"^From\s*:.*\[custom_domain\]", raw_hdr, re.I | re.M):
        feats.add("From: Uses [custom_domain]")
    if re.search(r"^From\s*:.*\[(?:al|a|an|anl|un)_[0-9_]+\]", raw_hdr, re.I | re.M):
        feats.add("From: Dynamic Random Display Name")
    if re.search(r"^Subject\s*:.*\[(?:n|un|a|al|an|anl)_[0-9_]+\]", raw_hdr, re.I | re.M):
        feats.add("Subject: Random Token Tag ([n_8]/[un_8])")
    if lt == "encrypted_routing":
        feats.add("Links: Encrypted Routing")
    if "8bit" in raw_hdr.lower() or te == "8bit":
        feats.add("Encoding: 8bit Transfer")
    elif "quoted-printable" in raw_hdr.lower() or te == "quoted-printable":
        feats.add("Encoding: Quoted-Printable")
    elif "base64" in raw_hdr.lower() or te == "base64":
        feats.add("Encoding: Base64")
    if len(body) > 0:
        if len(body) < 4500:
            feats.add("Body Size: Compact (< 4.5 KB)")
        elif len(body) <= 12000:
            feats.add("Body Size: Medium (4.5–12 KB)")
        else:
            feats.add("Body Size: Large (> 12 KB)")

    tags = {t for t in _TAG_RE.findall(raw_hdr)}
    return feats, tags


def _resolve_smart_dates(scope: str, filters: FilterSpec) -> tuple[date | None, date | None]:
    sc = (scope or "all_time").strip().lower()
    today = date.today()
    if sc == "all_time":
        return None, None
    if sc == "last_7_days":
        return today - timedelta(days=6), today
    if sc == "last_30_days":
        return today - timedelta(days=29), today
    start, end, _, _ = resolve_date_range(filters)
    return start, end


def get_smart_isp_report(req: SmartIspReportRequest) -> dict[str, Any]:
    """Compute full Smart ISP Playbook + Best Converting Email Lists by Vertical."""
    app_cfg = get_all_app_settings()
    ttl = app_cfg["cache_ttl_seconds"]

    def _compute() -> dict[str, Any]:
        start, end = _resolve_smart_dates(req.scope, req.filters)
        include_tests = bool(req.filters.include_tests)

        # Build date conditions cleanly (zero double-counting: aggregate events & conversions per job_id first!)
        p_where = ["1=1"] if include_tests else ["p.process_type = 'drop'"]
        ev_where = ["event_type IN ('open', 'click', 'unsubscribe', 'optout')"]
        conv_where = ["1=1"]
        params: list[Any] = []

        if start and end:
            ev_where.append("(created_at AT TIME ZONE 'UTC')::date BETWEEN %s AND %s")
            params.extend([start.isoformat(), end.isoformat()])
            conv_where.append("(created_at AT TIME ZONE 'UTC')::date BETWEEN %s AND %s")
            params.extend([start.isoformat(), end.isoformat()])
            p_where.append("((p.created_at AT TIME ZONE 'UTC')::date BETWEEN %s AND %s OR ev.job_id IS NOT NULL OR cv.job_id IS NOT NULL)")
            params.extend([start.isoformat(), end.isoformat()])

        # Optional global filter scoping (network / server / vmta_type)
        if req.filters.network_ids:
            p_where.append("o.network_id = ANY(%s)")
            params.append([int(x) for x in req.filters.network_ids])
        if req.filters.offer_ids:
            p_where.append("p.offer_id = ANY(%s)")
            params.append([int(x) for x in req.filters.offer_ids])

        drops_sql = f"""
        WITH ev AS (
            SELECT
                job_id,
                COUNT(*) FILTER (WHERE event_type = 'open')::bigint AS opens,
                COUNT(*) FILTER (WHERE event_type = 'click')::bigint AS clicks,
                COUNT(*) FILTER (WHERE event_type IN ('unsubscribe', 'optout'))::bigint AS unsubs
            FROM tracking_unique_events
            WHERE {' AND '.join(ev_where)}
            GROUP BY job_id
        ),
        cv AS (
            SELECT
                job_id,
                COUNT(*)::bigint AS conversions,
                COALESCE(SUM(payout), 0)::numeric(14,4) AS revenue
            FROM sponsor_conversions
            WHERE job_id IS NOT NULL AND {' AND '.join(conv_where)}
            GROUP BY job_id
        )
        SELECT
            p.id AS drop_id,
            p.name AS drop_name,
            p.created_at,
            to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
            EXTRACT(HOUR FROM (p.created_at AT TIME ZONE 'UTC'))::int AS hour_utc,
            EXTRACT(DOW FROM (p.created_at AT TIME ZONE 'UTC'))::int AS dow_utc,
            COALESCE(NULLIF(p.config->>'isps', ''), NULLIF(dl.isp_name, ''), 'Unknown') AS isp,
            {_VMTA_TYPE_SQL} AS vmta_type,
            COALESCE(NULLIF(p.config->>'link_type', ''), 'unknown') AS link_type,
            COALESCE(NULLIF(p.config->>'process_mode', ''), 'unknown') AS process_mode,
            COALESCE(TRIM(COALESCE(p.config->>'from_header', '')), '') AS return_path,
            COALESCE(TRIM(COALESCE(p.config->>'from_domain', '')), '') AS from_domain,
            COALESCE(TRIM(COALESCE(p.config->>'redirect_domains', '')), '') AS redirect_domains_raw,
            COALESCE(TRIM(COALESCE(p.config->>'placeholders', '')), '') AS placeholders_raw,
            COALESCE(TRIM(COALESCE(p.config->>'tracking_domain', '')), '') AS tracking_domain,
            COALESCE(TRIM(COALESCE(p.config->>'content_type', '')), '') AS content_type,
            COALESCE(TRIM(COALESCE(p.config->>'charset', '')), '') AS charset,
            COALESCE(TRIM(COALESCE(p.config->>'transfer_encoding', '')), '') AS transfer_encoding,
            COALESCE(TRIM(COALESCE(p.config->>'creative', '')), '') AS creative,
            COALESCE(p.config->>'filter_query', '') AS filter_query,
            p.config->'filter_values' AS filter_values,
            p.config->'_acct_vmtas' AS acct_vmtas,
            p.vmtas AS vmtas,
            COALESCE(p.config->>'custom_headers', '') AS custom_headers,
            COALESCE(p.subject, '') AS subject,
            COALESCE(p.from_name, '') AS from_name,
            COALESCE(p.body_html, '') AS body_html,
            COALESCE(
                NULLIF(
                    (SELECT string_agg(val, ' + ' ORDER BY val)
                     FROM jsonb_array_elements_text(
                         CASE WHEN jsonb_typeof(p.config->'email_type_filters') = 'array'
                              THEN p.config->'email_type_filters'
                              ELSE '[]'::jsonb END
                     ) AS val),
                    ''
                ),
                'All / Unfiltered'
            ) AS sub_list,
            p.offer_id,
            COALESCE(o.external_offer_id, '') AS external_offer_id,
            COALESCE(o.name, 'Unassigned Offer') AS offer_name,
            COALESCE(NULLIF(TRIM(o.vertical), ''), 'Uncategorized') AS vertical,
            o.network_id,
            COALESCE(an.name, 'Direct / Unknown') AS network_name,
            p.list_id,
            COALESCE(dl.name, CASE WHEN p.list_id IS NOT NULL THEN 'List #' || p.list_id::text ELSE 'Unassigned List' END) AS list_name,
            COALESCE(dl.countries, '') AS list_countries,
            COALESCE(dl.total_count, 0)::bigint AS list_total_count,
            COALESCE(dl.bounce_count, 0)::bigint AS list_bounce_count,
            COALESCE(s.name, CASE WHEN p.server_id IS NOT NULL THEN 'Server #' || p.server_id::text ELSE 'Unknown' END) AS server_name,
            COALESCE(p.sent, 0)::bigint AS received,
            COALESCE(p.delivered, 0)::bigint AS delivered,
            COALESCE(p.bounced, 0)::bigint AS bounced,
            COALESCE(p.soft_bounced, 0)::bigint AS soft_bounced,
            COALESCE(ev.opens, 0)::bigint AS opens,
            COALESCE(ev.clicks, 0)::bigint AS clicks,
            COALESCE(ev.unsubs, 0)::bigint AS unsubs,
            COALESCE(cv.conversions, 0)::bigint AS conversions,
            COALESCE(cv.revenue, 0)::numeric(14,4) AS revenue
        FROM mta_processes p
        LEFT JOIN ev ON ev.job_id = p.id
        LEFT JOIN cv ON cv.job_id = p.id
        LEFT JOIN offers o ON o.id = p.offer_id
        LEFT JOIN affiliate_networks an ON an.id = o.network_id
        LEFT JOIN data_lists dl ON dl.id = p.list_id
        LEFT JOIN mta_servers s ON s.id = COALESCE(
            p.server_id,
            CASE
                WHEN jsonb_typeof(p.config->'server_ids') = 'array'
                     AND (p.config->'server_ids'->>0) ~ '^[0-9]+$'
                THEN (p.config->'server_ids'->>0)::int
                ELSE NULL
            END
        )
        WHERE {' AND '.join(p_where)}
        ORDER BY p.id DESC
        """
        all_drops = source_db.query_all(drops_sql, params if params else None)

        # Normalize dates on sent/delivered when scoped to a narrow window (so delayed clicks don't inflate sent outside window)
        if start and end:
            s_iso, e_iso = start.isoformat(), end.isoformat()
            for d in all_drops:
                dy = str(d.get("day") or "")
                if dy < s_iso or dy > e_iso:
                    d["received"] = 0
                    d["delivered"] = 0
                    d["bounced"] = 0

        # Build ISP catalog across all drops
        isp_acc: dict[str, dict[str, Any]] = {}
        for d in all_drops:
            iname = str(d.get("isp") or "Unknown")
            b = isp_acc.get(iname)
            if not b:
                b = _new_bucket(iname, iname)
                isp_acc[iname] = b
            _add_drop_to_bucket(b, d)

        available_isps = []
        for iname, b in isp_acc.items():
            m = compute_metrics(b)
            available_isps.append({
                "isp": iname,
                "drops_count": _i(b["drops_count"]),
                "received": _i(m["received"]),
                "delivered": _i(m["delivered"]),
                "opens": _i(m["opens"]),
                "clicks": _i(m["clicks"]),
                "conversions": _i(m["conversions"]),
                "revenue": _f(m["revenue"]),
                "open_rate": _f(m["open_rate"]),
                "click_rate": _f(m["click_rate"]),
                "delivery_rate": _f(m["delivery_rate"]),
                "epc": _f(m["epc"]),
                "last_day": b["last_day"],
            })
        available_isps.sort(key=lambda x: (x["revenue"], x["clicks"], x["opens"], x["drops_count"]), reverse=True)

        # Pick selected ISP (default to #1 ISP by revenue/activity if none specified)
        req_isp = (req.isp or "").strip()
        if req_isp == "__ALL__":
            selected_isp = "__ALL__"
            isp_drops = list(all_drops)
        elif req_isp:
            selected_isp = req_isp
            isp_drops = [d for d in all_drops if str(d.get("isp") or "").lower() == req_isp.lower()]
            if isp_drops:
                selected_isp = str(isp_drops[0].get("isp") or req_isp)
        elif available_isps:
            selected_isp = available_isps[0]["isp"]
            isp_drops = [d for d in all_drops if str(d.get("isp") or "") == selected_isp]
        else:
            selected_isp = "__ALL__"
            isp_drops = []

        # Collect referenced server_vmtas & pmta_routes + known domain vocabulary across all drops of this ISP
        sv_ids: set[int] = set()
        pr_ids: set[int] = set()
        known_by_slug: dict[str, str] = {}

        def _reg_known(dom: str) -> None:
            cd = _clean_domain(dom)
            if not cd:
                return
            known_by_slug[cd.replace(".", "-")] = cd
            known_by_slug[cd.replace(".", "_")] = cd

        for d in all_drops:
            _reg_known(str(d.get("from_domain") or ""))
            fq = str(d.get("filter_query") or "")
            for m in _DOMAIN_RE.findall(fq):
                _reg_known(m)
            if isinstance(d.get("filter_values"), list):
                for fv in d["filter_values"][:20]:
                    for m in _DOMAIN_RE.findall(str(fv or "")):
                        _reg_known(m)

        for d in isp_drops:
            vlist = d.get("vmtas")
            if isinstance(vlist, list):
                for el in vlist[:60]:
                    es = str(el or "").strip()
                    if es.lower().startswith("route:"):
                        try:
                            pr_ids.add(int(es[6:]))
                        except ValueError:
                            pass
                    elif es.isdigit():
                        sv_ids.add(int(es))

        sv_map: dict[int, dict[str, str]] = {}
        if sv_ids:
            sv_rows = source_db.query_all(
                "SELECT id, COALESCE(domain, '') AS domain, COALESCE(rdns, '') AS rdns FROM server_vmtas WHERE id = ANY(%s)",
                [sorted(sv_ids)],
            )
            for r in sv_rows:
                sv_map[_i(r["id"])] = {"domain": str(r.get("domain") or ""), "rdns": str(r.get("rdns") or "")}
                _reg_known(str(r.get("domain") or ""))
                _reg_known(str(r.get("rdns") or ""))

        pr_map: dict[int, str] = {}
        if pr_ids:
            pr_rows = source_db.query_all(
                "SELECT id, COALESCE(domain, '') AS domain FROM pmta_routes WHERE id = ANY(%s)",
                [sorted(pr_ids)],
            )
            for r in pr_rows:
                pr_map[_i(r["id"])] = str(r.get("domain") or "")
                _reg_known(str(r.get("domain") or ""))

        # Build available_vmta_types & per-VMTA-type sub-reports for the selected ISP
        isp_all_b = _new_bucket(selected_isp, selected_isp)
        by_vt_drops: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for d in isp_drops:
            _add_drop_to_bucket(isp_all_b, d)
            vt = str(d.get("vmta_type") or "Other / Unset")
            by_vt_drops[vt].append(d)
        isp_all_kpis = compute_metrics(isp_all_b)
        isp_base_or = _f(isp_all_kpis.get("open_rate")) or 3.0
        isp_base_cr = _f(isp_all_kpis.get("click_rate")) or 0.2
        isp_base_ecpm = _f(isp_all_kpis.get("ecpm")) or 1.0

        def _build_vmta_sub_report(vt_name: str, drops_list: list[dict[str, Any]]) -> dict[str, Any]:
            tot_b = _new_bucket(vt_name, vt_name)
            f_acc: dict[str, dict[str, Any]] = {}
            r_acc: dict[str, dict[str, Any]] = {}
            rd_acc: dict[str, dict[str, Any]] = {}
            td_acc: dict[str, dict[str, Any]] = {}
            hc_acc: dict[str, dict[str, Any]] = {}
            hr_acc: dict[int, dict[str, Any]] = {}
            dw_acc: dict[int, dict[str, Any]] = {}
            for d in drops_list:
                _add_drop_to_bucket(tot_b, d)
                fdoms = _extract_from_domains(d, sv_map, pr_map, known_by_slug)
                if fdoms:
                    w = 1.0 / len(fdoms)
                    for fd in fdoms:
                        fb = f_acc.get(fd) or _new_bucket(fd, fd)
                        f_acc[fd] = fb
                        _add_drop_to_bucket(fb, d, weight=w)
                rp_r = str(d.get("return_path") or "").strip()
                rp_k = rp_r if rp_r else "__NULL__"
                rp_l = rp_r if rp_r else "(Null / Empty Return-Path)"
                rb = r_acc.get(rp_k) or _new_bucket(rp_k, rp_l)
                r_acc[rp_k] = rb
                _add_drop_to_bucket(rb, d)

                rdir_direct = str(d.get("redirect_domains_raw") or "").strip()
                rdir_src = rdir_direct or str(d.get("placeholders_raw") or "").strip()
                r_toks = []
                for tok in re.split(r"[\r\n,;]+", rdir_src):
                    t = tok.strip().lower().rstrip(".")
                    if t and t != "---" and (rdir_direct or _DOMAIN_RE.fullmatch(t)):
                        r_toks.append(t)
                r_uniq = list(dict.fromkeys(r_toks))
                if r_uniq:
                    w = 1.0 / len(r_uniq)
                    for rdom in r_uniq:
                        rdb = rd_acc.get(rdom) or _new_bucket(rdom, rdom)
                        rd_acc[rdom] = rdb
                        _add_drop_to_bucket(rdb, d, weight=w)

                tdom = str(d.get("tracking_domain") or "").strip().lower()
                if tdom:
                    tdb = td_acc.get(tdom) or _new_bucket(tdom, tdom)
                    td_acc[tdom] = tdb
                    _add_drop_to_bucket(tdb, d)

                rh = str(d.get("custom_headers") or "").strip()
                rbd = str(d.get("body_html") or "")
                bmd5 = hashlib.md5(rbd.encode("utf-8", errors="ignore")).hexdigest()
                ch = hashlib.md5(f"{rh or (d.get('from_name', '') + '|' + d.get('subject', ''))}|{rp_r}|{bmd5}|{','.join(r_uniq)}".encode("utf-8", errors="ignore")).hexdigest()
                if ch not in hc_acc:
                    p_hdr = _parse_config_header_fields(rh, str(d.get("from_name") or ""), str(d.get("subject") or ""))
                    hc_acc[ch] = _new_bucket(ch, p_hdr["from_line"][:120], subject_line=p_hdr["subject_line"][:140])
                _add_drop_to_bucket(hc_acc[ch], d)

                h_u = _i(d.get("hour_utc"))
                if 0 <= h_u <= 23:
                    hb = hr_acc.get(h_u) or _new_bucket(f"{h_u:02d}:00", f"{h_u:02d}:00 UTC")
                    hr_acc[h_u] = hb
                    _add_drop_to_bucket(hb, d)
                d_u = _i(d.get("dow_utc"))
                if 0 <= d_u <= 6:
                    dwb = dw_acc.get(d_u) or _new_bucket(str(d_u), _WEEKDAYS[d_u])
                    dw_acc[d_u] = dwb
                    _add_drop_to_bucket(dwb, d)

            scored_tot = _score_bucket(tot_b, isp_base_or, isp_base_cr, isp_base_ecpm)
            vt_or = _f(scored_tot.get("open_rate")) or isp_base_or
            vt_cr = _f(scored_tot.get("click_rate")) or isp_base_cr
            vt_ecpm = _f(scored_tot.get("ecpm")) or isp_base_ecpm

            def _top1(acc_d: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
                if not acc_d:
                    return None
                arr = [_score_bucket(x, vt_or, vt_cr, vt_ecpm) for x in acc_d.values()]
                arr.sort(key=lambda x: (x["inbox_score"], _f(x.get("revenue_exact", x.get("revenue"))), _i(x.get("clicks")), _i(x.get("opens")), _i(x.get("delivered"))), reverse=True)
                return arr[0]

            top_hc = _top1(hc_acc)
            if top_hc and top_hc["key"] in hc_acc:
                top_hc["subject_line"] = hc_acc[top_hc["key"]].get("subject_line", "")

            best_hr = None
            if hr_acc:
                h_list = [{**compute_metrics(hb), "label": hb["label"], "drops_count": hb["drops_count"]} for hb in hr_acc.values()]
                h_list.sort(key=lambda x: (_f(x.get("revenue")), _f(x.get("open_rate")), _i(x.get("clicks")), _i(x.get("opens"))), reverse=True)
                best_hr = h_list[0]["label"]
            best_dw = None
            if dw_acc:
                d_list = [{**compute_metrics(db_), "label": db_["label"], "drops_count": db_["drops_count"]} for db_ in dw_acc.values()]
                d_list.sort(key=lambda x: (_f(x.get("revenue")), _f(x.get("open_rate")), _i(x.get("clicks")), _i(x.get("opens"))), reverse=True)
                best_dw = d_list[0]["label"]

            return {
                "vmta_type": vt_name,
                **scored_tot,
                "unique_from_domains": len(f_acc),
                "unique_return_paths": len(r_acc),
                "unique_redirect_domains": len(rd_acc),
                "unique_headers": len(hc_acc),
                "best_from_domain": _top1(f_acc),
                "best_return_path": _top1(r_acc),
                "best_redirect_domain": _top1(rd_acc),
                "best_tracking_domain": _top1(td_acc),
                "best_header": top_hc,
                "best_timing": f"{best_dw} · {best_hr}" if (best_dw and best_hr) else (best_hr or best_dw or "—"),
            }

        vmta_sub_reports = [_build_vmta_sub_report(vt, dl) for vt, dl in by_vt_drops.items()]
        vmta_sub_reports.sort(
            key=lambda x: (_f(x.get("revenue")), x["inbox_score"], _i(x.get("clicks")), _i(x.get("opens")), _i(x.get("drops_count"))),
            reverse=True,
        )
        available_vmta_types = [
            {
                "vmta_type": r["vmta_type"],
                "drops_count": _i(r["drops_count"]),
                "delivered": _i(r["delivered"]),
                "opens": _i(r["opens"]),
                "clicks": _i(r["clicks"]),
                "conversions": _i(r["conversions"]),
                "revenue": _f(r["revenue"]),
                "open_rate": _f(r["open_rate"]),
                "click_rate": _f(r["click_rate"]),
                "epc": _f(r["epc"]),
                "inbox_score": _i(r["inbox_score"]),
                "verdict": r["verdict"],
            }
            for r in vmta_sub_reports
        ]

        # Apply optional VMTA Type sub-report filter
        req_vt = (req.vmta_type or "").strip()
        if req_vt and req_vt != "__ALL__":
            matched_vt = next((k for k in by_vt_drops.keys() if k.lower() == req_vt.lower()), "")
            if matched_vt:
                selected_vmta_type = matched_vt
                scoped_drops = list(by_vt_drops[matched_vt])
            else:
                selected_vmta_type = "__ALL__"
                scoped_drops = list(isp_drops)
        else:
            selected_vmta_type = "__ALL__"
            scoped_drops = list(isp_drops)

        # Scoped ISP (x VMTA Type) Baseline KPIs
        isp_tot_b = _new_bucket(selected_isp, selected_isp)
        for d in scoped_drops:
            _add_drop_to_bucket(isp_tot_b, d)
        isp_kpis = compute_metrics(isp_tot_b)
        base_or = _f(isp_kpis.get("open_rate")) or 3.0
        base_cr = _f(isp_kpis.get("click_rate")) or 0.2
        base_ecpm = _f(isp_kpis.get("ecpm")) or 1.0

        # Multi-dimensional accumulators for the selected ISP
        from_dom_acc: dict[str, dict[str, Any]] = {}
        rp_acc: dict[str, dict[str, Any]] = {}
        redir_acc: dict[str, dict[str, Any]] = {}
        track_acc: dict[str, dict[str, Any]] = {}
        hdr_cfg_acc: dict[str, dict[str, Any]] = {}
        vmta_acc: dict[str, dict[str, Any]] = {}
        link_acc: dict[str, dict[str, Any]] = {}
        enc_acc: dict[str, dict[str, Any]] = {}
        pmode_acc: dict[str, dict[str, Any]] = {}
        bsize_acc: dict[str, dict[str, Any]] = {}
        srv_acc: dict[str, dict[str, Any]] = {}
        seg_acc: dict[str, dict[str, Any]] = {}
        offer_acc: dict[str, dict[str, Any]] = {}
        offer_list_scores: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        offer_vmta_scores: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        offer_subj_scores: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        offer_from_scores: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        hour_acc: dict[int, dict[str, Any]] = {h: _new_bucket(f"{h:02d}:00", f"{h:02d}:00 UTC") for h in range(24)}
        dow_acc: dict[int, dict[str, Any]] = {i: _new_bucket(str(i), _WEEKDAYS[i]) for i in range(7)}

        # Header feature & dynamic tag lift accumulators
        feat_with: dict[str, dict[str, Any]] = {}
        tag_acc: dict[str, dict[str, Any]] = {}
        drop_feat_rows: list[tuple[dict[str, Any], set[str]]] = []

        for d in scoped_drops:
            # 1. From Domains
            fdoms = _extract_from_domains(d, sv_map, pr_map, known_by_slug)
            if fdoms:
                w = 1.0 / len(fdoms)
                for fd in fdoms:
                    b = from_dom_acc.get(fd)
                    if not b:
                        b = _new_bucket(fd, fd)
                        from_dom_acc[fd] = b
                    _add_drop_to_bucket(b, d, weight=w)

            # 2. Return Path
            rp_raw = str(d.get("return_path") or "").strip()
            rp_key = rp_raw if rp_raw else "__NULL__"
            rp_lbl = rp_raw if rp_raw else "(Null / Empty Return-Path)"
            rb = rp_acc.get(rp_key)
            if not rb:
                rb = _new_bucket(rp_key, rp_lbl)
                rp_acc[rp_key] = rb
            _add_drop_to_bucket(rb, d)

            # 3. Redirect Domains (direct redirect_domains, fallback to valid domains in legacy placeholders)
            redir_direct = str(d.get("redirect_domains_raw") or "").strip()
            redir_src = redir_direct or str(d.get("placeholders_raw") or "").strip()
            redir_tokens = []
            for tok in re.split(r"[\r\n,;]+", redir_src):
                t = tok.strip().lower().rstrip(".")
                if not t or t == "---":
                    continue
                if redir_direct or _DOMAIN_RE.fullmatch(t):
                    redir_tokens.append(t)
            redir_uniq = list(dict.fromkeys(redir_tokens))
            if redir_uniq:
                w = 1.0 / len(redir_uniq)
                for rd in redir_uniq:
                    b = redir_acc.get(rd)
                    if not b:
                        b = _new_bucket(rd, rd)
                        redir_acc[rd] = b
                    _add_drop_to_bucket(b, d, weight=w)

            # 4. Tracking Domains
            td = str(d.get("tracking_domain") or "").strip().lower()
            if td:
                tb = track_acc.get(td)
                if not tb:
                    tb = _new_bucket(td, td)
                    track_acc[td] = tb
                _add_drop_to_bucket(tb, d)

            # 5. Full Header Configs (Header + Return Path + Body + Redirect)
            raw_hdr = str(d.get("custom_headers") or "").strip()
            raw_body = str(d.get("body_html") or "")
            body_md5 = hashlib.md5(raw_body.encode("utf-8", errors="ignore")).hexdigest()
            cfg_sig = f"{raw_hdr or (d.get('from_name', '') + '|' + d.get('subject', ''))}|{rp_raw}|{body_md5}|{','.join(redir_uniq)}"
            chash = hashlib.md5(cfg_sig.encode("utf-8", errors="ignore")).hexdigest()
            cb = hdr_cfg_acc.get(chash)
            if not cb:
                parsed = _parse_config_header_fields(raw_hdr, str(d.get("from_name") or ""), str(d.get("subject") or ""))
                cb = _new_bucket(
                    chash,
                    parsed["from_line"][:140],
                    from_line=parsed["from_line"][:160],
                    subject_line=parsed["subject_line"][:160],
                    return_path=rp_raw[:200],
                    redirect_domains=_normalize_domain_tokens(redir_src)[:400],
                    tracking_domains=td[:200],
                    from_domains=fdoms[:5],
                    custom_headers=raw_hdr[:32000],
                    body_html=raw_body[:100000],
                    body_preview=_strip_html_preview(raw_body, 160),
                    body_length=len(raw_body),
                    content_type=str(d.get("content_type") or ""),
                    charset=str(d.get("charset") or ""),
                    transfer_encoding=str(d.get("transfer_encoding") or ""),
                    link_type=str(d.get("link_type") or ""),
                )
                hdr_cfg_acc[chash] = cb
            _add_drop_to_bucket(cb, d)

            # 6. Technical Sending Matrix (VMTA Type, Link Type, Encoding, Process Mode, Body Size, Server, Segment)
            for acc, k in (
                (vmta_acc, str(d.get("vmta_type") or "Other / Unset")),
                (link_acc, str(d.get("link_type") or "unknown")),
                (enc_acc, f"{d.get('content_type') or 'text/html'} · {d.get('transfer_encoding') or '7bit'} · {d.get('charset') or 'UTF-8'}"),
                (pmode_acc, str(d.get("process_mode") or "unknown")),
                (srv_acc, str(d.get("server_name") or "Unknown")),
                (seg_acc, str(d.get("sub_list") or "All / Unfiltered")),
            ):
                b = acc.get(k)
                if not b:
                    b = _new_bucket(k, k)
                    acc[k] = b
                _add_drop_to_bucket(b, d)

            blen = len(raw_body)
            bs_lbl = "Empty" if blen == 0 else ("Compact (< 4.5 KB)" if blen < 4500 else ("Medium (4.5–12 KB)" if blen <= 12000 else "Large (> 12 KB)"))
            bsb = bsize_acc.get(bs_lbl)
            if not bsb:
                bsb = _new_bucket(bs_lbl, bs_lbl)
                bsize_acc[bs_lbl] = bsb
            _add_drop_to_bucket(bsb, d)

            # 7. Timing (UTC Hour & Day of Week)
            hr = _i(d.get("hour_utc"))
            if 0 <= hr <= 23:
                _add_drop_to_bucket(hour_acc[hr], d)
            dw = _i(d.get("dow_utc"))
            if 0 <= dw <= 6:
                _add_drop_to_bucket(dow_acc[dw], d)

            # 8. Header features & dynamic tags
            feats, tags = _extract_header_features(d)
            drop_feat_rows.append((d, feats))
            for f in feats:
                fb = feat_with.get(f)
                if not fb:
                    fb = _new_bucket(f, f)
                    feat_with[f] = fb
                _add_drop_to_bucket(fb, d)
            for t in tags:
                tb = tag_acc.get(t)
                if not tb:
                    tb = _new_bucket(t, t)
                    tag_acc[t] = tb
                _add_drop_to_bucket(tb, d)

            # 9. Top Offers on selected ISP (x VMTA Type)
            oid_int = _i(d.get("offer_id"))
            oname_raw = str(d.get("offer_name") or "").strip()
            if oid_int > 0 or (oname_raw and oname_raw != "Unassigned Offer"):
                okey = str(oid_int) if oid_int > 0 else f"name:{oname_raw.lower()}"
                ob = offer_acc.get(okey)
                if not ob:
                    ob = _new_bucket(
                        okey,
                        oname_raw or f"Offer #{oid_int}",
                        offer_id=oid_int,
                        external_offer_id=str(d.get("external_offer_id") or "").strip(),
                        offer_name=oname_raw or f"Offer #{oid_int}",
                        network_id=_i(d.get("network_id")) or None,
                        network_name=str(d.get("network_name") or "Direct / Unknown"),
                        vertical=_norm_vertical(d.get("vertical")),
                        isps=set(),
                        countries_set=set(),
                    )
                    offer_acc[okey] = ob
                _add_drop_to_bucket(ob, d)
                disp_isp = str(d.get("isp") or "").strip()
                if disp_isp:
                    ob["isps"].add(disp_isp)
                lctry = str(d.get("list_countries") or "").strip()
                if lctry:
                    for cp in re.split(r"[,;/\s-]+", lctry):
                        cp_u = cp.strip().upper()
                        if len(cp_u) == 2 and cp_u.isalpha():
                            ob["countries_set"].add(cp_u)
                perf_w = _f(d.get("revenue")) * 100.0 + _i(d.get("conversions")) * 20.0 + _i(d.get("clicks")) * 0.5 + _i(d.get("opens")) * 0.02 + 0.001
                lname = str(d.get("list_name") or "").strip()
                if lname and lname != "Unassigned List":
                    offer_list_scores[okey][lname] += perf_w
                vtype = str(d.get("vmta_type") or "").strip()
                if vtype:
                    offer_vmta_scores[okey][vtype] += perf_w
                subj = str(d.get("subject") or "").strip()
                if subj:
                    offer_subj_scores[okey][subj[:140]] += perf_w
                fn = str(d.get("from_name") or "").strip()
                if fn:
                    offer_from_scores[okey][fn[:100]] += perf_w

        def _rank_acc(acc: dict[str, dict[str, Any]], limit: int = 25) -> list[dict[str, Any]]:
            scored = [_score_bucket(b, base_or, base_cr, base_ecpm) for b in acc.values()]
            scored.sort(
                key=lambda x: (
                    x["inbox_score"],
                    _f(x.get("revenue_exact", x.get("revenue", 0))),
                    _i(x.get("clicks")),
                    _i(x.get("opens")),
                    _i(x.get("delivered")),
                ),
                reverse=True,
            )
            return scored[:limit]

        best_from_domains = _rank_acc(from_dom_acc, 30)
        best_return_paths = _rank_acc(rp_acc, 20)
        best_redirect_domains = _rank_acc(redir_acc, 30)
        best_tracking_domains = _rank_acc(track_acc, 20)
        best_vmta_types = _rank_acc(vmta_acc, 10)
        best_link_types = _rank_acc(link_acc, 10)
        best_encodings = _rank_acc(enc_acc, 12)
        best_process_modes = _rank_acc(pmode_acc, 10)
        best_body_sizes = _rank_acc(bsize_acc, 10)
        best_servers = _rank_acc(srv_acc, 15)
        best_segments = _rank_acc(seg_acc, 15)
        best_dynamic_tags = _rank_acc(tag_acc, 25)

        # Score Top Offers on selected ISP (x VMTA Type)
        tot_isp_rev = _f(isp_kpis.get("revenue_exact", isp_kpis.get("revenue", 0)))
        top_offers: list[dict[str, Any]] = []
        for okey, ob in offer_acc.items():
            s = _score_bucket(ob, base_or, base_cr, base_ecpm)
            o_rev = _f(s.get("revenue_exact", s.get("revenue", 0)))
            ls_map = offer_list_scores.get(okey) or {}
            vs_map = offer_vmta_scores.get(okey) or {}
            ss_map = offer_subj_scores.get(okey) or {}
            fs_map = offer_from_scores.get(okey) or {}
            s.update({
                "offer_id": ob["offer_id"],
                "external_offer_id": ob["external_offer_id"],
                "offer_name": ob["offer_name"],
                "network_id": ob["network_id"],
                "network_name": ob["network_name"],
                "vertical": ob["vertical"],
                "countries": ", ".join(sorted(ob["countries_set"])[:6]),
                "isps": sorted(ob["isps"])[:8],
                "best_list": max(ls_map.items(), key=lambda kv: kv[1])[0] if ls_map else "",
                "best_vmta_type": max(vs_map.items(), key=lambda kv: kv[1])[0] if vs_map else "",
                "best_subject": max(ss_map.items(), key=lambda kv: kv[1])[0] if ss_map else "",
                "best_from_name": max(fs_map.items(), key=lambda kv: kv[1])[0] if fs_map else "",
                "revenue_share_pct": round((o_rev / tot_isp_rev) * 100.0, 1) if tot_isp_rev > 0 else 0.0,
            })
            top_offers.append(s)
        top_offers.sort(
            key=lambda x: (
                _f(x.get("revenue_exact", x.get("revenue", 0))),
                _i(x.get("conversions")),
                _f(x.get("epc")),
                _i(x.get("clicks")),
                _i(x.get("inbox_score")),
                _i(x.get("opens")),
                _i(x.get("delivered")),
            ),
            reverse=True,
        )
        top_offers = top_offers[:50]

        # Score Full Header Configs (preserving full payload fields!)
        best_headers: list[dict[str, Any]] = []
        for b in hdr_cfg_acc.values():
            s = _score_bucket(b, base_or, base_cr, base_ecpm)
            s.update({
                "from_line": b["from_line"],
                "subject_line": b["subject_line"],
                "return_path": b["return_path"],
                "redirect_domains": b["redirect_domains"],
                "tracking_domains": b["tracking_domains"],
                "from_domains": b["from_domains"],
                "custom_headers": b["custom_headers"],
                "body_html": b["body_html"],
                "body_preview": b["body_preview"],
                "body_length": b["body_length"],
                "content_type": b["content_type"],
                "charset": b["charset"],
                "transfer_encoding": b["transfer_encoding"],
                "link_type": b["link_type"],
            })
            best_headers.append(s)
        best_headers.sort(
            key=lambda x: (
                x["inbox_score"],
                _f(x.get("revenue_exact", x.get("revenue", 0))),
                _i(x.get("clicks")),
                _i(x.get("opens")),
            ),
            reverse=True,
        )
        best_headers = best_headers[:20]

        # Header Feature Lift Analysis (WITH vs WITHOUT each header/pattern!)
        header_tag_lifts: list[dict[str, Any]] = []
        total_deliv_all = _i(isp_tot_b["delivered"])
        total_opens_all = _i(isp_tot_b["opens"])
        total_clicks_all = _i(isp_tot_b["clicks"])
        total_drops_all = len(scoped_drops)

        for feat_name, wb in feat_with.items():
            wm = compute_metrics(wb)
            w_deliv = _i(wm["delivered"])
            w_opens = _i(wm["opens"])
            w_clicks = _i(wm["clicks"])
            w_drops = _i(wb["drops_count"])
            wo_drops = max(0, total_drops_all - w_drops)
            wo_deliv = max(0, total_deliv_all - w_deliv)
            wo_opens = max(0, total_opens_all - w_opens)
            wo_clicks = max(0, total_clicks_all - w_clicks)

            w_or = _f(wm["open_rate"])
            w_cr = _f(wm["click_rate"])
            wo_or = round((wo_opens / wo_deliv) * 100.0, 2) if wo_deliv > 0 else 0.0
            wo_cr = round((wo_clicks / wo_deliv) * 100.0, 2) if wo_deliv > 0 else 0.0
            open_lift = round(w_or - wo_or, 2) if wo_drops > 0 else 0.0
            click_lift = round(w_cr - wo_cr, 3) if wo_drops > 0 else 0.0

            if wo_drops == 0:
                rec = "Standard (100%)"
            elif open_lift >= 0.5 or (click_lift >= 0.05 and open_lift >= 0):
                rec = "Recommended"
            elif open_lift <= -0.8:
                rec = "Caution"
            else:
                rec = "Neutral"

            header_tag_lifts.append({
                "feature": feat_name,
                "category": feat_name.split(":", 1)[0].strip() if ":" in feat_name else "Header",
                "with_drops": w_drops,
                "without_drops": wo_drops,
                "usage_pct": round((w_drops / total_drops_all) * 100.0, 1) if total_drops_all > 0 else 0.0,
                "delivered": w_deliv,
                "opens": w_opens,
                "clicks": w_clicks,
                "revenue": _f(wm["revenue"]),
                "epc": _f(wm["epc"]),
                "open_rate": w_or,
                "without_open_rate": wo_or,
                "open_lift_pct": open_lift,
                "click_rate": w_cr,
                "without_click_rate": wo_cr,
                "click_lift_pct": click_lift,
                "recommendation": rec,
            })
        header_tag_lifts.sort(
            key=lambda x: (
                1 if x["recommendation"] == "Recommended" else (0 if x["recommendation"] == "Neutral" else -1),
                x["open_lift_pct"],
                x["revenue"],
                x["opens"],
            ),
            reverse=True,
        )

        # Timing breakdown (24 UTC hours + 7 weekdays)
        timing_hours = []
        for h in range(24):
            hb = hour_acc[h]
            hm = compute_metrics(hb)
            timing_hours.append({
                "hour": h,
                "label": f"{h:02d}:00",
                "drops_count": _i(hb["drops_count"]),
                "delivered": _i(hm["delivered"]),
                "opens": _i(hm["opens"]),
                "clicks": _i(hm["clicks"]),
                "conversions": _i(hm["conversions"]),
                "revenue": _f(hm["revenue"]),
                "open_rate": _f(hm["open_rate"]),
                "click_rate": _f(hm["click_rate"]),
                "epc": _f(hm["epc"]),
            })
        timing_weekdays = []
        for i in [1, 2, 3, 4, 5, 6, 0]:  # Mon -> Sun
            db_ = dow_acc[i]
            dm = compute_metrics(db_)
            timing_weekdays.append({
                "dow": i,
                "label": _WEEKDAYS[i],
                "drops_count": _i(db_["drops_count"]),
                "delivered": _i(dm["delivered"]),
                "opens": _i(dm["opens"]),
                "clicks": _i(dm["clicks"]),
                "conversions": _i(dm["conversions"]),
                "revenue": _f(dm["revenue"]),
                "open_rate": _f(dm["open_rate"]),
                "click_rate": _f(dm["click_rate"]),
                "epc": _f(dm["epc"]),
            })

        active_hours = [x for x in timing_hours if x["drops_count"] > 0]
        active_hours.sort(key=lambda x: (x["revenue"], x["open_rate"], x["clicks"], x["opens"]), reverse=True)
        active_days = [x for x in timing_weekdays if x["drops_count"] > 0]
        active_days.sort(key=lambda x: (x["revenue"], x["open_rate"], x["clicks"], x["opens"]), reverse=True)

        # ── Best Converting Email Lists by Vertical ─────────────────────────
        # Fetch list health telemetry from data_report_state
        list_health_map: dict[int, dict[str, Any]] = {}
        try:
            lh_rows = source_db.query_all(
                """
                SELECT list_id,
                       COALESCE(total, 0)::bigint AS total,
                       COALESCE(active, 0)::bigint AS active,
                       COALESCE(fresh, 0)::bigint AS fresh,
                       COALESCE(openers, 0)::bigint AS openers,
                       COALESCE(clickers, 0)::bigint AS clickers,
                       COALESCE(leads, 0)::bigint AS leads,
                       COALESCE(bounced, 0)::bigint AS bounced,
                       COALESCE(optout, 0)::bigint AS optout
                FROM data_report_state
                """
            )
            for lr in lh_rows:
                list_health_map[_i(lr["list_id"])] = lr
        except Exception:
            list_health_map = {}

        v_source_drops = (
            scoped_drops if (req.vertical_scope == "selected_isp" and selected_isp != "__ALL__") else all_drops
        )
        vert_list_acc: dict[str, dict[int, dict[str, Any]]] = defaultdict(dict)
        vert_offer_rev: dict[tuple[str, int], dict[str, float]] = defaultdict(lambda: defaultdict(float))

        for d in v_source_drops:
            lid = _i(d.get("list_id"))
            if lid <= 0:
                continue
            vname = _norm_vertical(d.get("vertical"))
            lb = vert_list_acc[vname].get(lid)
            if not lb:
                lh = list_health_map.get(lid) or {}
                ltot = _i(lh.get("total")) or _i(d.get("list_total_count"))
                lbnc = _i(lh.get("bounced")) or _i(d.get("list_bounce_count"))
                lb = _new_bucket(
                    str(lid),
                    str(d.get("list_name") or f"List #{lid}"),
                    list_id=lid,
                    list_name=str(d.get("list_name") or f"List #{lid}"),
                    isp=str(d.get("isp") or "Unknown"),
                    countries=str(d.get("list_countries") or ""),
                    list_total=ltot,
                    list_active=_i(lh.get("active")),
                    list_fresh=_i(lh.get("fresh")),
                    list_openers=_i(lh.get("openers")),
                    list_clickers=_i(lh.get("clickers")),
                    list_leads=_i(lh.get("leads")),
                    list_bounced=lbnc,
                    list_bounce_pct=round((lbnc / ltot) * 100.0, 1) if ltot > 0 else 0.0,
                )
                vert_list_acc[vname][lid] = lb
            _add_drop_to_bucket(lb, d)
            oname = str(d.get("offer_name") or "")
            if oname:
                vert_offer_rev[(vname, lid)][oname] += _f(d.get("revenue")) + _i(d.get("clicks")) * 0.01

        verticals_best_lists: list[dict[str, Any]] = []
        for vname, lmap in vert_list_acc.items():
            v_lists: list[dict[str, Any]] = []
            v_tot_rev = 0.0
            v_tot_conv = 0
            v_tot_clicks = 0
            v_tot_opens = 0
            v_tot_deliv = 0
            for lid, lb in lmap.items():
                m = compute_metrics(lb)
                v_tot_rev += _f(m.get("revenue_exact", m.get("revenue", 0)))
                v_tot_conv += _i(m["conversions"])
                v_tot_clicks += _i(m["clicks"])
                v_tot_opens += _i(m["opens"])
                v_tot_deliv += _i(m["delivered"])
                offer_scores = vert_offer_rev.get((vname, lid)) or {}
                top_offer = max(offer_scores.items(), key=lambda kv: kv[1])[0] if offer_scores else ""
                v_lists.append({
                    "list_id": lid,
                    "list_name": lb["list_name"],
                    "isp": lb["isp"],
                    "countries": lb["countries"],
                    "top_offer": top_offer,
                    "list_total": lb["list_total"],
                    "list_active": lb["list_active"],
                    "list_openers": lb["list_openers"],
                    "list_clickers": lb["list_clickers"],
                    "list_leads": lb["list_leads"],
                    "list_bounce_pct": lb["list_bounce_pct"],
                    "last_day": lb["last_day"] or None,
                    **m,
                })
            v_lists.sort(
                key=lambda x: (
                    _f(x.get("revenue_exact", x.get("revenue", 0))),
                    _i(x.get("conversions")),
                    _i(x.get("clicks")),
                    _f(x.get("open_rate")),
                    _i(x.get("opens")),
                ),
                reverse=True,
            )
            if not v_lists:
                continue
            verticals_best_lists.append({
                "vertical": vname,
                "lists_count": len(v_lists),
                "total_revenue": round(v_tot_rev, 2),
                "total_conversions": v_tot_conv,
                "total_clicks": v_tot_clicks,
                "total_opens": v_tot_opens,
                "total_delivered": v_tot_deliv,
                "epc": round(v_tot_rev / v_tot_clicks, 4) if v_tot_clicks > 0 else 0.0,
                "best_list": v_lists[0],
                "lists": v_lists[:12],
            })
        verticals_best_lists.sort(
            key=lambda x: (x["total_revenue"], x["total_conversions"], x["total_clicks"], x["total_opens"]),
            reverse=True,
        )

        # ── Auto-Synthesized Smart Blueprint & Data-Backed Insights ─────────
        top_from = best_from_domains[0] if best_from_domains else None
        top_rp = best_return_paths[0] if best_return_paths else None
        top_redir = best_redirect_domains[0] if best_redirect_domains else None
        top_track = best_tracking_domains[0] if best_tracking_domains else None
        top_vmta = best_vmta_types[0] if best_vmta_types else None
        top_link = best_link_types[0] if best_link_types else None
        top_enc = best_encodings[0] if best_encodings else None
        top_hdr = best_headers[0] if best_headers else None
        top_srv = best_servers[0] if best_servers else None
        top_seg = best_segments[0] if best_segments else None
        top_hour = active_hours[0] if active_hours else None
        top_day = active_days[0] if active_days else None
        top_offer = top_offers[0] if top_offers else None

        rec_tags = [t for t in header_tag_lifts if t["recommendation"] == "Recommended"][:4]
        avoid_tags = [t for t in header_tag_lifts if t["recommendation"] == "Caution"][:3]

        insights: list[dict[str, str]] = []
        base_isp_lbl = "All ISPs" if selected_isp == "__ALL__" else selected_isp
        isp_lbl = f"{base_isp_lbl} · {selected_vmta_type}" if selected_vmta_type != "__ALL__" else base_isp_lbl
        if top_vmta:
            insights.append({
                "kind": "good",
                "title": f"Top Sending Channel on {isp_lbl}: {top_vmta['label']}",
                "detail": f"Achieved {_f(top_vmta.get('open_rate')):.2f}% open rate, {_f(top_vmta.get('click_rate')):.2f}% CTR, and ${_f(top_vmta.get('revenue')):.2f} revenue across {_i(top_vmta.get('drops_count'))} drop(s) (Inbox Score {_i(top_vmta.get('inbox_score'))}/100).",
            })
        if top_rp:
            insights.append({
                "kind": "good",
                "title": f"Winning Return-Path: {top_rp['label']}",
                "detail": f"{_f(top_rp.get('open_rate')):.2f}% open rate · {_f(top_rp.get('delivery_rate')):.2f}% delivery rate · ${_f(top_rp.get('revenue')):.2f} revenue ({_i(top_rp.get('drops_count'))} drops).",
            })
        if top_redir:
            insights.append({
                "kind": "info",
                "title": f"Top Redirect Domain: {top_redir['label']}",
                "detail": f"{_i(top_redir.get('clicks'))} clicks ({_f(top_redir.get('ctor')):.2f}% CTOR), {_i(top_redir.get('opens'))} opens, and ${_f(top_redir.get('revenue')):.2f} revenue (${_f(top_redir.get('epc')):.4f} EPC).",
            })
        if rec_tags:
            t0 = rec_tags[0]
            insights.append({
                "kind": "good",
                "title": f"Strongest Positive Header Signal: {t0['feature']}",
                "detail": f"Drops using this tag averaged {_f(t0.get('open_rate')):.2f}% open rate vs {_f(t0.get('without_open_rate')):.2f}% without (+{_f(t0.get('open_lift_pct')):.2f}% lift across {_i(t0.get('with_drops'))} drops).",
            })
        if avoid_tags:
            a0 = avoid_tags[0]
            insights.append({
                "kind": "warn",
                "title": f"Underperforming Header Signal on {isp_lbl}: {a0['feature']}",
                "detail": f"Drops with this tag averaged {_f(a0.get('open_rate')):.2f}% open rate vs {_f(a0.get('without_open_rate')):.2f}% without ({_f(a0.get('open_lift_pct')):.2f}% drop).",
            })
        if top_offer and (_f(top_offer.get("revenue")) > 0 or _i(top_offer.get("clicks")) > 0):
            insights.append({
                "kind": "good",
                "title": f"Top Offer on {isp_lbl}: {top_offer['offer_name']}",
                "detail": f"${_f(top_offer.get('revenue')):.2f} revenue ({_i(top_offer.get('conversions'))} conv · ${_f(top_offer.get('epc')):.4f} EPC · {_f(top_offer.get('open_rate')):.2f}% OR across {_i(top_offer.get('drops_count'))} drop(s)).",
            })
        if top_hour and top_day:
            insights.append({
                "kind": "info",
                "title": f"Best Send Timing on {isp_lbl}: {top_day['label']} around {top_hour['label']} UTC",
                "detail": f"Peak hour {top_hour['label']} UTC delivered {_f(top_hour.get('open_rate')):.2f}% open rate & ${_f(top_hour.get('revenue')):.2f} revenue; best weekday {top_day['label']} delivered ${_f(top_day.get('revenue')):.2f}.",
            })

        return {
            "selected_isp": selected_isp,
            "selected_vmta_type": selected_vmta_type,
            "scope": req.scope,
            "vertical_scope": req.vertical_scope,
            "period": {
                "from": start.isoformat() if start else None,
                "to": end.isoformat() if end else None,
            },
            "available_isps": available_isps,
            "available_vmta_types": available_vmta_types,
            "vmta_sub_reports": vmta_sub_reports,
            "isp_summary": {
                **isp_kpis,
                "unique_from_domains": len(from_dom_acc),
                "unique_return_paths": len(rp_acc),
                "unique_redirect_domains": len(redir_acc),
                "unique_headers": len(hdr_cfg_acc),
                "unique_offers": len(offer_acc),
            },
            "blueprint": {
                "from_domain": top_from,
                "return_path": top_rp,
                "redirect_domain": top_redir,
                "tracking_domain": top_track,
                "vmta_type": top_vmta,
                "link_type": top_link,
                "encoding": top_enc,
                "header_config": top_hdr,
                "server": top_srv,
                "segment": top_seg,
                "best_hour": top_hour,
                "best_weekday": top_day,
                "top_offer": top_offer,
                "recommended_tags": rec_tags,
                "avoid_tags": avoid_tags,
            },
            "insights": insights,
            "best_from_domains": best_from_domains,
            "best_return_paths": best_return_paths,
            "best_redirect_domains": best_redirect_domains,
            "best_tracking_domains": best_tracking_domains,
            "best_headers": best_headers,
            "header_tag_lifts": header_tag_lifts,
            "best_dynamic_tags": best_dynamic_tags,
            "top_offers": top_offers,
            "sending_matrix": {
                "vmta_types": best_vmta_types,
                "link_types": best_link_types,
                "encodings": best_encodings,
                "process_modes": best_process_modes,
                "body_sizes": best_body_sizes,
                "servers": best_servers,
                "segments": best_segments,
            },
            "timing": {
                "hours_utc": timing_hours,
                "weekdays": timing_weekdays,
            },
            "verticals_best_lists": verticals_best_lists,
        }

    return source_db.cached("smart_isp_report", req.model_dump(), ttl, _compute)
