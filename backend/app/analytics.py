"""Global Report analytics engine — strictly read-only, zero double-counting, weighted formulas."""

from __future__ import annotations

import html
import json
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from email.header import decode_header
from typing import Any

from pydantic import BaseModel, Field

from app.app_db import get_all_app_settings
from app.source_db import source_db

# ── Country Normalization Map ───────────────────────────────────────────────

ISO_TO_COUNTRY: dict[str, str] = {
    "US": "United States",
    "GB": "United Kingdom",
    "UK": "United Kingdom",
    "CA": "Canada",
    "AU": "Australia",
    "DE": "Germany",
    "FR": "France",
    "SE": "Sweden",
    "CH": "Switzerland",
    "AT": "Austria",
    "BE": "Belgium",
    "NL": "Netherlands",
    "NO": "Norway",
    "DK": "Denmark",
    "FI": "Finland",
    "IT": "Italy",
    "ES": "Spain",
    "PT": "Portugal",
    "PL": "Poland",
    "NZ": "New Zealand",
    "IE": "Ireland",
    "JP": "Japan",
    "BR": "Brazil",
    "MX": "Mexico",
    "ZA": "South Africa",
    "SG": "Singapore",
    "XX": "Other / Unknown",
}

# ── Pydantic Request Models ─────────────────────────────────────────────────


class FilterSpec(BaseModel):
    date_preset: str = "last_30_days"
    date_from: str | None = None
    date_to: str | None = None
    geos: list[str] = Field(default_factory=list)
    offer_ids: list[int] = Field(default_factory=list)
    list_ids: list[int] = Field(default_factory=list)
    sub_lists: list[str] = Field(default_factory=list)
    mailer_ids: list[str] = Field(default_factory=list)  # int string or 'unassigned'
    creative_keys: list[str] = Field(default_factory=list)
    server_ids: list[str] = Field(default_factory=list)  # int string or 'unknown'
    ip_blocks: list[str] = Field(default_factory=list)
    isps: list[str] = Field(default_factory=list)
    network_ids: list[int] = Field(default_factory=list)
    vmta_types: list[str] = Field(default_factory=list)
    link_types: list[str] = Field(default_factory=list)
    statuses: list[str] = Field(default_factory=list)
    include_tests: bool = False
    search: str = ""


class OverviewRequest(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    granularity: str = "daily"  # daily | weekly | monthly


class ReportRequest(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    group_by: list[str] = Field(default_factory=lambda: ["offer"])
    sort_by: str = "revenue"
    sort_dir: str = "desc"
    page: int = 1
    page_size: int = 25
    column_filters: dict[str, str] = Field(default_factory=dict)


class RankingsRequest(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    dimension: str = "offer"
    limit: int = 10


class DetailRequest(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    dimension: str
    value: str


class ServerCompareRequest(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    server_ids: list[str] = Field(default_factory=list)


class KpiBreakdownRequest(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    metric: str = "clicks"  # clicks | opens | conversions


class ConfigsFeedbackRequest(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    isp: str = ""
    vmta_type: str = ""
    link_type: str = ""
    server_id: str = ""
    network_id: int | None = None
    feedback_mode: str = "positive"  # positive | revenue | all
    sort_by: str = "revenue"
    sort_dir: str = "desc"
    search: str = ""
    limit: int = 200


# ── Safe Date Range Resolution ──────────────────────────────────────────────


def resolve_date_range(filters: FilterSpec) -> tuple[date | None, date | None, date | None, date | None]:
    """Return (start_date, end_date, prev_start_date, prev_end_date) in UTC."""
    today = datetime.now(timezone.utc).date()
    preset = (filters.date_preset or "last_30_days").strip().lower()

    if preset == "today":
        start = end = today
    elif preset == "yesterday":
        start = end = today - timedelta(days=1)
    elif preset == "last_7_days":
        end = today
        start = today - timedelta(days=6)
    elif preset == "last_30_days":
        end = today
        start = today - timedelta(days=29)
    elif preset == "this_month":
        start = today.replace(day=1)
        end = today
    elif preset == "last_month":
        first_this = today.replace(day=1)
        end = first_this - timedelta(days=1)
        start = end.replace(day=1)
    elif preset == "all_time":
        return None, None, None, None
    elif preset == "custom":
        start = _parse_date(filters.date_from) or (today - timedelta(days=29))
        end = _parse_date(filters.date_to) or today
        if start > end:
            start, end = end, start
    else:
        end = today
        start = today - timedelta(days=29)

    span_days = (end - start).days + 1
    prev_end = start - timedelta(days=1)
    prev_start = prev_end - timedelta(days=span_days - 1)
    return start, end, prev_start, prev_end


def _parse_date(val: str | None) -> date | None:
    if not val:
        return None
    try:
        return date.fromisoformat(val.strip()[:10])
    except ValueError:
        return None


# ── Unified Normalized Drops CTE (Single Source of Truth) ───────────────────

_VMTA_TYPE_SQL = """
CASE
    WHEN LOWER(COALESCE(p.config->>'default_vmta', '')) IN ('oath2-graph-vmtas', 'oauth2-graph-vmtas')
      OR starts_with(LOWER(COALESCE(p.config->'_acct_vmtas'->>0, '')), 'oauth2-graph-')
      OR starts_with(LOWER(COALESCE(p.config->'_acct_vmtas'->>0, '')), 'pmtatest-o365-g-')
        THEN 'OAuth2 Graph'
    WHEN LOWER(COALESCE(p.config->>'default_vmta', '')) = 'smtp-vmtas'
      OR starts_with(LOWER(COALESCE(p.config->'_acct_vmtas'->>0, '')), 'smtp-')
      OR starts_with(LOWER(COALESCE(p.config->'_acct_vmtas'->>0, '')), 'o365-')
      OR starts_with(LOWER(COALESCE(p.config->'_acct_vmtas'->>0, '')), 'gmail-')
        THEN 'SMTP VMTAs'
    WHEN LOWER(COALESCE(p.config->>'default_vmta', '')) = 'routes'
      OR starts_with(LOWER(COALESCE(p.config->'_acct_vmtas'->>0, '')), 'route-')
        THEN 'Routes'
    WHEN LOWER(COALESCE(p.config->>'default_vmta', '')) = 'default-vmtas'
      OR starts_with(LOWER(COALESCE(p.config->'_acct_vmtas'->>0, '')), 'vmta-')
        THEN 'Default IP VMTAs'
    WHEN COALESCE(NULLIF(p.config->>'default_vmta', ''), '') <> ''
        THEN p.config->>'default_vmta'
    ELSE 'Other / Unset'
END
""".strip()

_CONFIG_COLS_SQL = f"""
        {_VMTA_TYPE_SQL} AS vmta_type,
        COALESCE(NULLIF(p.config->>'link_type', ''), 'unknown') AS link_type,
        COALESCE(NULLIF(p.config->>'process_mode', ''), 'unknown') AS process_mode,
        COALESCE(TRIM(COALESCE(p.config->>'from_header', '')), '') AS return_path,
        COALESCE(
            NULLIF(TRIM(COALESCE(p.config->>'redirect_domains', '')), ''),
            NULLIF(TRIM(COALESCE(p.config->>'placeholders', '')), ''),
            ''
        ) AS redirect_domains,
        COALESCE(p.config->>'tracking_domain', '') AS tracking_domain,
        md5(
            COALESCE(NULLIF(TRIM(COALESCE(p.config->>'custom_headers', '')), ''), COALESCE(p.from_name, '') || '|' || COALESCE(p.subject, ''))
            || '|' || COALESCE(TRIM(COALESCE(p.config->>'from_header', '')), '')
            || '|' || md5(COALESCE(p.body_html, ''))
            || '|' || COALESCE(
                NULLIF(TRIM(COALESCE(p.config->>'redirect_domains', '')), ''),
                NULLIF(TRIM(COALESCE(p.config->>'placeholders', '')), ''),
                ''
            )
        ) AS config_hash
""".strip()

_NORMALIZED_CTE = f"""
WITH base_raw AS (
    -- 1. Drop sending & engagement rows (dated by mta_processes.created_at; conversions=0/revenue=0 to avoid double-counting)
    SELECT
        1::int AS is_drop_row,
        p.id AS drop_id,
        p.name AS drop_name,
        p.process_type,
        p.status,
        p.created_at,
        to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
        p.offer_id,
        COALESCE(o.name, 'Unassigned Offer') AS offer_name,
        COALESCE(o.external_offer_id, '') AS external_offer_id,
        COALESCE(NULLIF(o.vertical, ''), 'Uncategorized') AS vertical,
        COALESCE(o.payout, 0)::numeric(12,4) AS offer_payout,
        o.network_id,
        COALESCE(an.name, 'Direct / Unknown') AS network_name,
        p.list_id,
        COALESCE(dl.name, CASE WHEN p.list_id IS NOT NULL THEN 'List #' || p.list_id::text ELSE 'Unassigned List' END) AS list_name,
        COALESCE(dl.bounce_count, 0) AS list_bounce_count,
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
        COALESCE(NULLIF(p.config->>'isps', ''), NULLIF(dl.isp_name, ''), 'Unknown') AS isp,
        p.created_by AS mailer_id,
        COALESCE(p.created_by::text, 'unassigned') AS mailer_key,
        COALESCE(NULLIF(u.name, ''), NULLIF(u.email, ''), 'Unassigned (Legacy)') AS mailer_name,
        CASE
            WHEN COALESCE(p.config->>'creative', '') <> ''
                THEN COALESCE(p.offer_id::text, '0') || ':' || (p.config->>'creative')
            ELSE 'drop:' || p.id::text
        END AS creative_key,
        NULLIF(p.config->>'creative', '') AS creative_id,
        CASE
            WHEN COALESCE(p.config->>'creative', '') <> ''
                THEN 'Creative #' || (p.config->>'creative')
            ELSE 'Inline HTML (Drop #' || p.id::text || ')'
        END AS creative_name,
        COALESCE(
            p.server_id,
            CASE
                WHEN jsonb_typeof(p.config->'server_ids') = 'array'
                     AND (p.config->'server_ids'->>0) ~ '^[0-9]+$'
                THEN (p.config->'server_ids'->>0)::int
                ELSE NULL
            END
        ) AS resolved_server_id,
        p.server_id AS active_server_id,
        s.name AS active_server_name,
        NULLIF(s.main_ip, '') AS server_ip,
        COALESCE(p.sent, 0)::bigint AS received,
        COALESCE(p.delivered, 0)::bigint AS delivered,
        COALESCE(p.bounced, 0)::bigint AS bounced,
        p.soft_bounced::bigint AS soft_bounced,
        0::bigint AS unsubs,
        0::bigint AS opens,
        0::bigint AS clicks,
        0::bigint AS conversions,
        0::numeric(14,4) AS revenue,
        dl.countries AS list_country_raw,
        COALESCE(p.config->>'countries', '') AS cfg_country_raw,
        {_CONFIG_COLS_SQL}
    FROM mta_processes p
    LEFT JOIN offers o ON o.id = p.offer_id
    LEFT JOIN affiliate_networks an ON an.id = o.network_id
    LEFT JOIN data_lists dl ON dl.id = p.list_id
    LEFT JOIN users u ON u.id = p.created_by
    LEFT JOIN mta_servers s ON s.id = COALESCE(
        p.server_id,
        CASE
            WHEN jsonb_typeof(p.config->'server_ids') = 'array'
                 AND (p.config->'server_ids'->>0) ~ '^[0-9]+$'
            THEN (p.config->'server_ids'->>0)::int
            ELSE NULL
        END
    )

    UNION ALL

    -- 2. Conversion & revenue rows (dated by sponsor_conversions.created_at so delayed conversions appear on conversion day!)
    SELECT
        0::int AS is_drop_row,
        COALESCE(p.id, sc.job_id) AS drop_id,
        COALESCE(p.name, 'Conversion #' || sc.id::text) AS drop_name,
        COALESCE(p.process_type, 'drop') AS process_type,
        COALESCE(p.status, 'completed') AS status,
        sc.created_at AS created_at,
        to_char(sc.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
        COALESCE(p.offer_id, sc.offer_id) AS offer_id,
        COALESCE(o.name, 'Unassigned Offer') AS offer_name,
        COALESCE(o.external_offer_id, '') AS external_offer_id,
        COALESCE(NULLIF(o.vertical, ''), 'Uncategorized') AS vertical,
        COALESCE(o.payout, 0)::numeric(12,4) AS offer_payout,
        o.network_id,
        COALESCE(an.name, 'Direct / Unknown') AS network_name,
        p.list_id,
        COALESCE(dl.name, CASE WHEN p.list_id IS NOT NULL THEN 'List #' || p.list_id::text ELSE 'Unassigned List' END) AS list_name,
        COALESCE(dl.bounce_count, 0) AS list_bounce_count,
        COALESCE(
            NULLIF(
                (SELECT string_agg(val, ' + ' ORDER BY val)
                 FROM jsonb_array_elements_text(
                     CASE WHEN p.id IS NOT NULL AND jsonb_typeof(p.config->'email_type_filters') = 'array'
                          THEN p.config->'email_type_filters'
                          ELSE '[]'::jsonb END
                 ) AS val),
                ''
            ),
            'All / Unfiltered'
        ) AS sub_list,
        COALESCE(NULLIF(p.config->>'isps', ''), NULLIF(dl.isp_name, ''), 'Unknown') AS isp,
        p.created_by AS mailer_id,
        COALESCE(p.created_by::text, 'unassigned') AS mailer_key,
        COALESCE(NULLIF(u.name, ''), NULLIF(u.email, ''), 'Unassigned (Legacy)') AS mailer_name,
        CASE
            WHEN COALESCE(p.config->>'creative', '') <> ''
                THEN COALESCE(COALESCE(p.offer_id, sc.offer_id)::text, '0') || ':' || (p.config->>'creative')
            ELSE 'drop:' || COALESCE(p.id, sc.job_id, 0)::text
        END AS creative_key,
        NULLIF(p.config->>'creative', '') AS creative_id,
        CASE
            WHEN COALESCE(p.config->>'creative', '') <> ''
                THEN 'Creative #' || (p.config->>'creative')
            ELSE 'Inline HTML (Drop #' || COALESCE(p.id, sc.job_id, 0)::text || ')'
        END AS creative_name,
        COALESCE(
            p.server_id,
            CASE
                WHEN p.id IS NOT NULL
                     AND jsonb_typeof(p.config->'server_ids') = 'array'
                     AND (p.config->'server_ids'->>0) ~ '^[0-9]+$'
                THEN (p.config->'server_ids'->>0)::int
                ELSE NULL
            END
        ) AS resolved_server_id,
        p.server_id AS active_server_id,
        s.name AS active_server_name,
        NULLIF(s.main_ip, '') AS server_ip,
        0::bigint AS received,
        0::bigint AS delivered,
        0::bigint AS bounced,
        NULL::bigint AS soft_bounced,
        0::bigint AS unsubs,
        0::bigint AS opens,
        0::bigint AS clicks,
        1::bigint AS conversions,
        COALESCE(sc.payout, 0)::numeric(14,4) AS revenue,
        dl.countries AS list_country_raw,
        COALESCE(p.config->>'countries', '') AS cfg_country_raw,
        {_CONFIG_COLS_SQL}
    FROM sponsor_conversions sc
    LEFT JOIN mta_processes p ON p.id = sc.job_id
    LEFT JOIN offers o ON o.id = COALESCE(p.offer_id, sc.offer_id)
    LEFT JOIN affiliate_networks an ON an.id = o.network_id
    LEFT JOIN data_lists dl ON dl.id = p.list_id
    LEFT JOIN users u ON u.id = p.created_by
    LEFT JOIN mta_servers s ON s.id = COALESCE(
        p.server_id,
        CASE
            WHEN p.id IS NOT NULL
                 AND jsonb_typeof(p.config->'server_ids') = 'array'
                 AND (p.config->'server_ids'->>0) ~ '^[0-9]+$'
            THEN (p.config->'server_ids'->>0)::int
            ELSE NULL
        END
    )
    WHERE COALESCE(LOWER(sc.status), 'approved') NOT IN ('rejected', 'cancelled', 'canceled', 'void', 'invalid')

    UNION ALL

    -- 3. Open, click & unsubscribe rows (dated by tracking_unique_events.created_at so today's events appear on event day!)
    SELECT
        0::int AS is_drop_row,
        COALESCE(p.id, ev.job_id::int) AS drop_id,
        COALESCE(p.name, 'Drop #' || ev.job_id::text) AS drop_name,
        COALESCE(p.process_type, 'drop') AS process_type,
        COALESCE(p.status, 'completed') AS status,
        ev.event_ts AS created_at,
        ev.event_day AS day,
        p.offer_id AS offer_id,
        COALESCE(o.name, 'Unassigned Offer') AS offer_name,
        COALESCE(o.external_offer_id, '') AS external_offer_id,
        COALESCE(NULLIF(o.vertical, ''), 'Uncategorized') AS vertical,
        COALESCE(o.payout, 0)::numeric(12,4) AS offer_payout,
        o.network_id,
        COALESCE(an.name, 'Direct / Unknown') AS network_name,
        p.list_id,
        COALESCE(dl.name, CASE WHEN p.list_id IS NOT NULL THEN 'List #' || p.list_id::text ELSE 'Unassigned List' END) AS list_name,
        COALESCE(dl.bounce_count, 0) AS list_bounce_count,
        COALESCE(
            NULLIF(
                (SELECT string_agg(val, ' + ' ORDER BY val)
                 FROM jsonb_array_elements_text(
                     CASE WHEN p.id IS NOT NULL AND jsonb_typeof(p.config->'email_type_filters') = 'array'
                          THEN p.config->'email_type_filters'
                          ELSE '[]'::jsonb END
                 ) AS val),
                ''
            ),
            'All / Unfiltered'
        ) AS sub_list,
        COALESCE(NULLIF(p.config->>'isps', ''), NULLIF(dl.isp_name, ''), 'Unknown') AS isp,
        p.created_by AS mailer_id,
        COALESCE(p.created_by::text, 'unassigned') AS mailer_key,
        COALESCE(NULLIF(u.name, ''), NULLIF(u.email, ''), 'Unassigned (Legacy)') AS mailer_name,
        CASE
            WHEN COALESCE(p.config->>'creative', '') <> ''
                THEN COALESCE(p.offer_id::text, '0') || ':' || (p.config->>'creative')
            ELSE 'drop:' || COALESCE(p.id, ev.job_id::int, 0)::text
        END AS creative_key,
        NULLIF(p.config->>'creative', '') AS creative_id,
        CASE
            WHEN COALESCE(p.config->>'creative', '') <> ''
                THEN 'Creative #' || (p.config->>'creative')
            ELSE 'Inline HTML (Drop #' || COALESCE(p.id, ev.job_id::int, 0)::text || ')'
        END AS creative_name,
        COALESCE(
            p.server_id,
            CASE
                WHEN p.id IS NOT NULL
                     AND jsonb_typeof(p.config->'server_ids') = 'array'
                     AND (p.config->'server_ids'->>0) ~ '^[0-9]+$'
                THEN (p.config->'server_ids'->>0)::int
                ELSE NULL
            END
        ) AS resolved_server_id,
        p.server_id AS active_server_id,
        s.name AS active_server_name,
        NULLIF(s.main_ip, '') AS server_ip,
        0::bigint AS received,
        0::bigint AS delivered,
        0::bigint AS bounced,
        NULL::bigint AS soft_bounced,
        ev.unsubs::bigint AS unsubs,
        ev.opens::bigint AS opens,
        ev.clicks::bigint AS clicks,
        0::bigint AS conversions,
        0::numeric(14,4) AS revenue,
        dl.countries AS list_country_raw,
        COALESCE(p.config->>'countries', '') AS cfg_country_raw,
        {_CONFIG_COLS_SQL}
    FROM (
        SELECT
            COALESCE(u.job_id, c.job_id) AS job_id,
            COALESCE(u.event_day, c.event_day) AS event_day,
            COALESCE(u.event_ts, c.event_ts) AS event_ts,
            COALESCE(u.opens, 0) AS opens,
            CASE
                WHEN c.daily_unique_clicks IS NOT NULL THEN c.daily_unique_clicks
                ELSE COALESCE(u.clicks, 0)
            END AS clicks,
            COALESCE(u.unsubs, 0) AS unsubs
        FROM (
            SELECT
                job_id,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS event_day,
                date_trunc('day', created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS event_ts,
                COUNT(*) FILTER (WHERE event_type = 'open') AS opens,
                COUNT(*) FILTER (WHERE event_type = 'click') AS clicks,
                COUNT(*) FILTER (WHERE event_type IN ('unsubscribe', 'optout')) AS unsubs
            FROM tracking_unique_events
            WHERE event_type IN ('open', 'click', 'unsubscribe', 'optout')
            GROUP BY 1, 2, 3
        ) u
        FULL OUTER JOIN (
            SELECT
                t.job_id,
                to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS event_day,
                date_trunc('day', t.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS event_ts,
                COUNT(DISTINCT t.ip) AS daily_unique_clicks
            FROM tracking_ip_activity t
            WHERE t.event_type = 'click'
              AND NOT EXISTS (
                  SELECT 1 FROM tracking_ip_activity sf
                  WHERE sf.ip = t.ip
                    AND sf.event_type = 'scanner_flag'
                    AND (sf.created_at AT TIME ZONE 'UTC')::date = (t.created_at AT TIME ZONE 'UTC')::date
              )
            GROUP BY 1, 2, 3
        ) c ON c.job_id = u.job_id AND c.event_day = u.event_day
    ) ev
    LEFT JOIN mta_processes p ON p.id = ev.job_id
    LEFT JOIN offers o ON o.id = p.offer_id
    LEFT JOIN affiliate_networks an ON an.id = o.network_id
    LEFT JOIN data_lists dl ON dl.id = p.list_id
    LEFT JOIN users u ON u.id = p.created_by
    LEFT JOIN mta_servers s ON s.id = COALESCE(
        p.server_id,
        CASE
            WHEN p.id IS NOT NULL
                 AND jsonb_typeof(p.config->'server_ids') = 'array'
                 AND (p.config->'server_ids'->>0) ~ '^[0-9]+$'
            THEN (p.config->'server_ids'->>0)::int
            ELSE NULL
        END
    )
),
normalized_drops AS (
    SELECT
        b.*,
        COALESCE(b.resolved_server_id::text, 'unknown') AS server_key,
        COALESCE(
            b.active_server_name,
            CASE WHEN b.resolved_server_id IS NOT NULL
                 THEN 'Archived Server #' || b.resolved_server_id::text
                 ELSE 'Unknown Server' END
        ) AS server_name,
        CASE
            WHEN b.server_ip ~ '^[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+$'
                THEN split_part(b.server_ip, '.', 1) || '.' ||
                     split_part(b.server_ip, '.', 2) || '.' ||
                     split_part(b.server_ip, '.', 3) || '.0/24'
            ELSE 'Archived / Unresolved'
        END AS ip_block,
        CASE
            -- 1. Explicit drop config country
            WHEN b.cfg_country_raw <> '' AND LOWER(b.cfg_country_raw) <> 'other' THEN
                CASE LOWER(b.cfg_country_raw)
                    WHEN 'united states' THEN 'US'
                    WHEN 'germany' THEN 'DE'
                    WHEN 'united kingdom' THEN 'GB'
                    WHEN 'france' THEN 'FR'
                    WHEN 'canada' THEN 'CA'
                    WHEN 'australia' THEN 'AU'
                    WHEN 'sweden' THEN 'SE'
                    WHEN 'switzerland' THEN 'CH'
                    WHEN 'belgium' THEN 'BE'
                    WHEN 'netherlands' THEN 'NL'
                    WHEN 'norway' THEN 'NO'
                    WHEN 'austria' THEN 'AT'
                    ELSE UPPER(LEFT(b.cfg_country_raw, 2))
                END
            -- 2. Data list country when specific (not Other)
            WHEN COALESCE(b.list_country_raw, '') <> '' AND LOWER(b.list_country_raw) <> 'other' THEN
                CASE LOWER(b.list_country_raw)
                    WHEN 'united states' THEN 'US'
                    WHEN 'germany' THEN 'DE'
                    WHEN 'united kingdom' THEN 'GB'
                    WHEN 'france' THEN 'FR'
                    WHEN 'canada' THEN 'CA'
                    WHEN 'australia' THEN 'AU'
                    WHEN 'sweden' THEN 'SE'
                    WHEN 'switzerland' THEN 'CH'
                    WHEN 'belgium' THEN 'BE'
                    WHEN 'netherlands' THEN 'NL'
                    WHEN 'norway' THEN 'NO'
                    WHEN 'austria' THEN 'AT'
                    ELSE UPPER(LEFT(b.list_country_raw, 2))
                END
            -- 3. Multi-country DACH offers disambiguated by ISP
            WHEN b.offer_name ~* '^(DE/AT/CH|DACH)' AND LOWER(b.isp) IN ('bluewin', 'sunrise') THEN 'CH'
            WHEN b.offer_name ~* '^(DE/AT/CH|DACH)' AND LOWER(b.isp) IN ('aon') THEN 'AT'
            WHEN b.offer_name ~* '^(DE/AT/CH|DACH)' THEN 'DE'
            -- 4. Offer name ISO prefix (e.g. "SE - ...", "(PAUSED) SE - ...", "BE(nl) - ...")
            WHEN b.offer_name ~ '^(\\([A-Z]+\\)\\s+)?(US|UK|GB|CA|AU|DE|FR|SE|CH|AT|BE|NL|NO|DK|FI|IT|ES|PT|PL|NZ|IE)([\\s\\(\\-/,|]|$)' THEN
                REPLACE(
                    (regexp_match(b.offer_name, '^(\\([A-Z]+\\)\\s+)?(US|UK|GB|CA|AU|DE|FR|SE|CH|AT|BE|NL|NO|DK|FI|IT|ES|PT|PL|NZ|IE)'))[2],
                    'UK', 'GB'
                )
            -- 5. Unambiguous national ISP fallback
            WHEN LOWER(b.isp) IN ('telia') THEN 'SE'
            WHEN LOWER(b.isp) IN ('bluewin', 'sunrise') THEN 'CH'
            WHEN LOWER(b.isp) IN ('t-online', 'gmx', 'freenet', 'arcor', 'ewetel') THEN 'DE'
            WHEN LOWER(b.isp) IN ('telenet', 'proximus') THEN 'BE'
            WHEN LOWER(b.isp) IN ('kpn', 'ziggo') THEN 'NL'
            WHEN LOWER(b.isp) IN ('bigpond', 'iinet') THEN 'AU'
            WHEN LOWER(b.isp) IN ('talktalk', 'btinternet', 'virginmedia') THEN 'GB'
            WHEN LOWER(b.isp) IN ('orange', 'free', 'sfr', 'laposte') THEN 'FR'
            WHEN LOWER(b.isp) IN ('online_no', 'altibox') THEN 'NO'
            ELSE 'XX'
        END AS geo_code,
        CASE
            WHEN b.cfg_country_raw <> '' AND LOWER(b.cfg_country_raw) <> 'other' THEN 'drop_config'
            WHEN COALESCE(b.list_country_raw, '') <> '' AND LOWER(b.list_country_raw) <> 'other' THEN 'data_list'
            WHEN b.offer_name ~ '^(\\([A-Z]+\\)\\s+)?(US|UK|GB|CA|AU|DE|FR|SE|CH|AT|BE|NL|NO|DK|FI|IT|ES|PT|PL|NZ|IE)([\\s\\(\\-/,|]|$)' THEN 'offer_geo'
            ELSE 'isp_inferred'
        END AS geo_source
    FROM base_raw b
)
"""

# ── Allowlisted Dimension Definitions ───────────────────────────────────────

DIMENSIONS: dict[str, dict[str, Any]] = {
    "day": {
        "key_expr": "day",
        "label_expr": "day",
        "extra_cols": {},
        "display": "Day",
    },
    "offer": {
        "key_expr": "COALESCE(offer_id::text, '0')",
        "label_expr": "offer_name",
        "extra_cols": {
            "offer_id": "MIN(offer_id)",
            "external_offer_id": "MIN(external_offer_id)",
            "geo_code": "MIN(geo_code)",
            "vertical": "MIN(vertical)",
            "network_name": "MIN(network_name)",
        },
        "display": "Offer",
    },
    "geo": {
        "key_expr": "geo_code",
        "label_expr": "geo_code",
        "extra_cols": {
            "geo_code": "geo_code",
            "geo_source": "MIN(geo_source)",
        },
        "display": "GEO",
    },
    "list": {
        "key_expr": "COALESCE(list_id::text, '0')",
        "label_expr": "list_name",
        "extra_cols": {
            "list_id": "MIN(list_id)",
            "geo_code": "MIN(geo_code)",
            "isp": "MIN(isp)",
            "list_hard_bounces": "MAX(list_bounce_count)",
        },
        "display": "List",
    },
    "sub_list": {
        "key_expr": "sub_list",
        "label_expr": "sub_list",
        "extra_cols": {},
        "display": "Sub-List / Segment",
    },
    "creative": {
        "key_expr": "creative_key",
        "label_expr": "creative_name",
        "extra_cols": {
            "creative_id": "MIN(creative_id)",
            "offer_id": "MIN(offer_id)",
            "offer_name": "MIN(offer_name)",
            "geo_code": "MIN(geo_code)",
            "list_name": "MIN(list_name)",
            "sample_drop_id": "MAX(drop_id)",
        },
        "display": "Creative",
    },
    "mailer": {
        "key_expr": "mailer_key",
        "label_expr": "mailer_name",
        "extra_cols": {
            "mailer_id": "MIN(mailer_id)",
            "isp": "string_agg(DISTINCT isp, ', ' ORDER BY isp)",
        },
        "display": "Mailer",
    },
    "server": {
        "key_expr": "server_key",
        "label_expr": "server_name",
        "extra_cols": {
            "server_id": "MIN(resolved_server_id)",
            "server_ip": "MIN(server_ip)",
            "ip_block": "MIN(ip_block)",
            "is_archived": "BOOL_AND(active_server_id IS NULL)",
        },
        "display": "Server",
    },
    "ip_block": {
        "key_expr": "ip_block",
        "label_expr": "ip_block",
        "extra_cols": {
            "servers_count": "COUNT(DISTINCT server_key)",
            "servers_list": "string_agg(DISTINCT server_name, ', ' ORDER BY server_name)",
        },
        "display": "IP Block",
    },
    "isp": {
        "key_expr": "isp",
        "label_expr": "isp",
        "extra_cols": {
            "geo_code": "MIN(geo_code)",
        },
        "display": "ISP",
    },
    "network": {
        "key_expr": "COALESCE(network_id::text, '0')",
        "label_expr": "network_name",
        "extra_cols": {
            "network_id": "MIN(network_id)",
        },
        "display": "Network",
    },
    "drop": {
        "key_expr": "drop_id::text",
        "label_expr": "drop_id::text",
        "extra_cols": {
            "drop_id": "drop_id",
            "drop_name": "MIN(drop_name)",
            "day": "MIN(day)",
            "status": "MIN(status)",
            "list_name": "MIN(list_name)",
            "offer_name": "MIN(offer_name)",
            "geo_code": "MIN(geo_code)",
            "isp": "MIN(isp)",
            "server_name": "MIN(server_name)",
            "creative_name": "MIN(creative_name)",
            "mailer_name": "MIN(mailer_name)",
        },
        "display": "Drop ID",
    },
}


# ── Where Clause Builder (Strictly Parameterized) ───────────────────────────


def build_where_clause(
    filters: FilterSpec,
    start_date: date | None,
    end_date: date | None,
) -> tuple[str, list[Any]]:
    clauses: list[str] = []
    params: list[Any] = []

    if not filters.include_tests:
        clauses.append("process_type = 'drop'")

    if start_date is not None:
        clauses.append("created_at >= %s::timestamptz")
        params.append(f"{start_date.isoformat()}T00:00:00+00:00")
    if end_date is not None:
        next_day = end_date + timedelta(days=1)
        clauses.append("created_at < %s::timestamptz")
        params.append(f"{next_day.isoformat()}T00:00:00+00:00")

    if filters.geos:
        geos_clean = [g.strip().upper() for g in filters.geos if g.strip()]
        if geos_clean:
            clauses.append("geo_code = ANY(%s)")
            params.append(geos_clean)

    if filters.offer_ids:
        clauses.append("offer_id = ANY(%s)")
        params.append([int(x) for x in filters.offer_ids])

    if filters.list_ids:
        clauses.append("list_id = ANY(%s)")
        params.append([int(x) for x in filters.list_ids])

    if filters.sub_lists:
        clauses.append("sub_list = ANY(%s)")
        params.append(filters.sub_lists)

    if filters.mailer_ids:
        clauses.append("mailer_key = ANY(%s)")
        params.append([str(x) for x in filters.mailer_ids])

    if filters.creative_keys:
        clauses.append("creative_key = ANY(%s)")
        params.append(filters.creative_keys)

    if filters.server_ids:
        clauses.append("server_key = ANY(%s)")
        params.append([str(x) for x in filters.server_ids])

    if filters.ip_blocks:
        clauses.append("ip_block = ANY(%s)")
        params.append(filters.ip_blocks)

    if filters.isps:
        clauses.append("isp = ANY(%s)")
        params.append(filters.isps)

    if filters.network_ids:
        clauses.append("network_id = ANY(%s)")
        params.append([int(x) for x in filters.network_ids])

    if filters.vmta_types:
        clauses.append("vmta_type = ANY(%s)")
        params.append([str(x).strip() for x in filters.vmta_types if str(x).strip()])

    if filters.link_types:
        clauses.append("link_type = ANY(%s)")
        params.append([str(x).strip() for x in filters.link_types if str(x).strip()])

    if filters.statuses:
        clauses.append("status = ANY(%s)")
        params.append([s.strip().lower() for s in filters.statuses if s.strip()])

    if filters.search and filters.search.strip():
        q = f"%{filters.search.strip()}%"
        clauses.append(
            "(offer_name ILIKE %s OR list_name ILIKE %s OR server_name ILIKE %s OR isp ILIKE %s "
            "OR creative_name ILIKE %s OR mailer_name ILIKE %s OR drop_id::text ILIKE %s OR geo_code ILIKE %s)"
        )
        params.extend([q] * 8)

    where_sql = "WHERE " + " AND ".join(clauses) if clauses else ""
    return where_sql, params


# ── Weighted Metrics Computation (Section 14 Strict Rules) ──────────────────


def _f(v: Any) -> float:
    if v is None:
        return 0.0
    if isinstance(v, Decimal):
        return float(v)
    return float(v)


def _i(v: Any) -> int:
    if v is None:
        return 0
    return int(v)


def compute_metrics(row: dict[str, Any]) -> dict[str, Any]:
    received = _i(row.get("received"))
    delivered = _i(row.get("delivered"))
    bounced = _i(row.get("bounced"))
    soft_bounced_raw = row.get("soft_bounced")
    soft_bounced = int(soft_bounced_raw) if soft_bounced_raw is not None else None
    unsubs = _i(row.get("unsubs"))
    opens = _i(row.get("opens"))
    clicks = _i(row.get("clicks"))
    conversions = _i(row.get("conversions"))
    revenue = round(_f(row.get("revenue")), 4)
    drops_count = _i(row.get("drops_count"))

    # Strict division-by-zero safety -> None (rendered as N/A)
    epc = round(revenue / clicks, 4) if clicks > 0 else None
    ecpm = round((revenue / delivered) * 1000.0, 4) if delivered > 0 else None
    delivery_rate = round((delivered / received) * 100.0, 2) if received > 0 else None
    open_rate = round((opens / delivered) * 100.0, 2) if delivered > 0 else None
    click_rate = round((clicks / delivered) * 100.0, 2) if delivered > 0 else None
    ctor = round((clicks / opens) * 100.0, 2) if opens > 0 else None
    conversion_rate = round((conversions / clicks) * 100.0, 2) if clicks > 0 else None
    bounce_rate = round((bounced / received) * 100.0, 2) if received > 0 else None
    unsub_rate = round((unsubs / delivered) * 100.0, 2) if delivered > 0 else None

    return {
        "drops_count": drops_count,
        "received": received,
        "delivered": delivered,
        "hard_bounces": None,  # Explicitly N/A per drop (not tracked separately per drop in mailflow-jm)
        "bounced": bounced,
        "soft_bounced": soft_bounced,
        "unsubs": unsubs,
        "opens": opens,
        "clicks": clicks,
        "conversions": conversions,
        "revenue": round(revenue, 2),
        "revenue_exact": revenue,
        "epc": epc,
        "ecpm": ecpm,
        "rev_per_1k_delivered": ecpm,
        "delivery_rate": delivery_rate,
        "open_rate": open_rate,
        "click_rate": click_rate,
        "ctor": ctor,
        "conversion_rate": conversion_rate,
        "bounce_rate": bounce_rate,
        "unsub_rate": unsub_rate,
    }


def _pct_delta(curr: float | None, prev: float | None) -> float | None:
    if curr is None or prev is None:
        return None
    if prev == 0:
        return 100.0 if curr > 0 else 0.0
    return round(((curr - prev) / abs(prev)) * 100.0, 2)


def compute_deltas(curr: dict[str, Any], prev: dict[str, Any] | None) -> dict[str, float | None]:
    if not prev:
        return {}
    keys = [
        "received", "delivered", "bounced", "unsubs", "opens", "clicks",
        "conversions", "revenue", "epc", "ecpm", "delivery_rate",
        "open_rate", "click_rate", "ctor", "conversion_rate", "bounce_rate",
    ]
    return {k: _pct_delta(curr.get(k), prev.get(k)) for k in keys}


def _aggregate_rows_totals(rows: list[dict[str, Any]]) -> dict[str, Any]:
    if not rows:
        return compute_metrics({})
    soft_vals = [r["soft_bounced"] for r in rows if r.get("soft_bounced") is not None]
    agg = {
        "drops_count": sum(r.get("drops_count", 0) for r in rows),
        "received": sum(r.get("received", 0) for r in rows),
        "delivered": sum(r.get("delivered", 0) for r in rows),
        "bounced": sum(r.get("bounced", 0) for r in rows),
        "soft_bounced": sum(soft_vals) if soft_vals else None,
        "unsubs": sum(r.get("unsubs", 0) for r in rows),
        "opens": sum(r.get("opens", 0) for r in rows),
        "clicks": sum(r.get("clicks", 0) for r in rows),
        "conversions": sum(r.get("conversions", 0) for r in rows),
        "revenue": sum(r.get("revenue_exact", r.get("revenue", 0)) for r in rows),
    }
    return compute_metrics(agg)


def _aggregate_rows_avg(rows: list[dict[str, Any]]) -> dict[str, Any]:
    n = len(rows)
    if n == 0:
        return compute_metrics({})
    tot = _aggregate_rows_totals(rows)
    def avg_opt(field: str, decimals: int = 2) -> float | None:
        vals = [r[field] for r in rows if r.get(field) is not None]
        return round(sum(vals) / len(vals), decimals) if vals else None
    return {
        "drops_count": round(tot["drops_count"] / n, 1),
        "received": round(tot["received"] / n, 1),
        "delivered": round(tot["delivered"] / n, 1),
        "hard_bounces": None,
        "bounced": round(tot["bounced"] / n, 1),
        "soft_bounced": round(tot["soft_bounced"] / n, 1) if tot["soft_bounced"] is not None else None,
        "unsubs": round(tot["unsubs"] / n, 1),
        "opens": round(tot["opens"] / n, 1),
        "clicks": round(tot["clicks"] / n, 1),
        "conversions": round(tot["conversions"] / n, 2),
        "revenue": round(tot["revenue_exact"] / n, 2),
        "epc": tot["epc"],  # Weighted EPC per Section 14
        "ecpm": tot["ecpm"],  # Weighted eCPM per Section 14
        "delivery_rate": tot["delivery_rate"],
        "open_rate": tot["open_rate"],
        "click_rate": tot["click_rate"],
        "ctor": tot["ctor"],
        "conversion_rate": tot["conversion_rate"],
        "bounce_rate": tot["bounce_rate"],
        "unsub_rate": tot["unsub_rate"],
        "row_avg_epc": avg_opt("epc", 4),
    }


def _aggregate_rows_max(rows: list[dict[str, Any]]) -> dict[str, Any]:
    if not rows:
        return compute_metrics({})
    def max_opt(field: str) -> Any:
        vals = [r[field] for r in rows if r.get(field) is not None]
        return max(vals) if vals else None
    return {
        "drops_count": max_opt("drops_count") or 0,
        "received": max_opt("received") or 0,
        "delivered": max_opt("delivered") or 0,
        "hard_bounces": None,
        "bounced": max_opt("bounced") or 0,
        "soft_bounced": max_opt("soft_bounced"),
        "unsubs": max_opt("unsubs") or 0,
        "opens": max_opt("opens") or 0,
        "clicks": max_opt("clicks") or 0,
        "conversions": max_opt("conversions") or 0,
        "revenue": max_opt("revenue") or 0,
        "epc": max_opt("epc"),
        "ecpm": max_opt("ecpm"),
        "delivery_rate": max_opt("delivery_rate"),
        "open_rate": max_opt("open_rate"),
        "click_rate": max_opt("click_rate"),
        "ctor": max_opt("ctor"),
        "conversion_rate": max_opt("conversion_rate"),
        "bounce_rate": max_opt("bounce_rate"),
        "unsub_rate": max_opt("unsub_rate"),
    }


# ── Inline Column Filter Evaluator ──────────────────────────────────────────

_NUM_OP_RE = re.compile(r"^\s*(>=|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)\s*$")


def _matches_column_filter(val: Any, expr: str) -> bool:
    expr = (expr or "").strip()
    if not expr:
        return True
    m = _NUM_OP_RE.match(expr)
    if m:
        if val is None:
            return False
        op, num_str = m.group(1), m.group(2)
        try:
            v = float(val)
            t = float(num_str)
        except (TypeError, ValueError):
            return False
        if op == ">":
            return v > t
        if op == ">=":
            return v >= t
        if op == "<":
            return v < t
        if op == "<=":
            return v <= t
        return abs(v - t) < 1e-9
    return expr.lower() in str(val or "").lower()


# ── Filter Options Endpoint Logic ───────────────────────────────────────────


def get_filter_options(include_tests: bool = False) -> dict[str, Any]:
    app_cfg = get_all_app_settings()
    ttl = app_cfg["cache_ttl_seconds"]

    def _compute() -> dict[str, Any]:
        scope = "" if include_tests else "WHERE process_type = 'drop'"
        sql = f"""
        {_NORMALIZED_CTE}
        SELECT
            MIN(day) AS min_date,
            MAX(day) AS max_date,
            COUNT(*) AS total_rows
        FROM normalized_drops
        {scope}
        """
        meta = source_db.query_one(sql) or {}

        geos = source_db.query_all(
            f"{_NORMALIZED_CTE} SELECT geo_code AS value, COUNT(*) AS cnt FROM normalized_drops {scope} GROUP BY geo_code ORDER BY cnt DESC"
        )
        offers = source_db.query_all(
            f"""{_NORMALIZED_CTE}
            SELECT offer_id AS value, MIN(offer_name) AS label, MIN(geo_code) AS geo, MIN(network_name) AS network, COUNT(*) AS cnt
            FROM normalized_drops {scope}
            GROUP BY offer_id
            HAVING offer_id IS NOT NULL
            ORDER BY SUM(revenue) DESC, COUNT(*) DESC"""
        )
        lists = source_db.query_all(
            f"""{_NORMALIZED_CTE}
            SELECT list_id AS value, MIN(list_name) AS label, MIN(isp) AS isp, MIN(geo_code) AS geo, COUNT(*) AS cnt
            FROM normalized_drops {scope}
            GROUP BY list_id
            HAVING list_id IS NOT NULL
            ORDER BY SUM(revenue) DESC, COUNT(*) DESC"""
        )
        sub_lists = source_db.query_all(
            f"{_NORMALIZED_CTE} SELECT sub_list AS value, COUNT(*) AS cnt FROM normalized_drops {scope} GROUP BY sub_list ORDER BY cnt DESC"
        )
        mailers = source_db.query_all(
            f"{_NORMALIZED_CTE} SELECT mailer_key AS value, MIN(mailer_name) AS label, COUNT(*) AS cnt FROM normalized_drops {scope} GROUP BY mailer_key ORDER BY cnt DESC"
        )
        creatives = source_db.query_all(
            f"""{_NORMALIZED_CTE}
            SELECT creative_key AS value, MIN(creative_name) || ' (' || LEFT(MIN(offer_name), 36) || ')' AS label, COUNT(*) AS cnt
            FROM normalized_drops {scope}
            GROUP BY creative_key
            ORDER BY SUM(revenue) DESC, COUNT(*) DESC
            LIMIT 250"""
        )
        servers = source_db.query_all(
            f"""{_NORMALIZED_CTE}
            SELECT server_key AS value, MIN(server_name) AS label, MIN(server_ip) AS ip, MIN(ip_block) AS ip_block,
                   BOOL_AND(active_server_id IS NULL) AS is_archived, COUNT(*) AS cnt
            FROM normalized_drops {scope}
            GROUP BY server_key
            ORDER BY is_archived ASC, SUM(revenue) DESC, cnt DESC"""
        )
        ip_blocks = source_db.query_all(
            f"{_NORMALIZED_CTE} SELECT ip_block AS value, COUNT(DISTINCT server_key) AS servers, COUNT(*) AS cnt FROM normalized_drops {scope} GROUP BY ip_block ORDER BY cnt DESC"
        )
        isps = source_db.query_all(
            f"{_NORMALIZED_CTE} SELECT isp AS value, COUNT(*) AS cnt FROM normalized_drops {scope} GROUP BY isp ORDER BY cnt DESC"
        )
        networks = source_db.query_all(
            f"""{_NORMALIZED_CTE}
            SELECT network_id AS value, MIN(network_name) AS label, COUNT(*) AS cnt
            FROM normalized_drops {scope}
            GROUP BY network_id
            HAVING network_id IS NOT NULL
            ORDER BY SUM(revenue) DESC, cnt DESC"""
        )
        statuses = source_db.query_all(
            f"{_NORMALIZED_CTE} SELECT status AS value, COUNT(*) AS cnt FROM normalized_drops {scope} GROUP BY status ORDER BY cnt DESC"
        )
        vmta_types = source_db.query_all(
            f"{_NORMALIZED_CTE} SELECT vmta_type AS value, COUNT(*) AS cnt FROM normalized_drops {scope} GROUP BY vmta_type ORDER BY cnt DESC"
        )
        link_types = source_db.query_all(
            f"{_NORMALIZED_CTE} SELECT link_type AS value, COUNT(*) AS cnt FROM normalized_drops {scope} GROUP BY link_type ORDER BY cnt DESC"
        )

        return {
            "date_bounds": {"min": meta.get("min_date"), "max": meta.get("max_date"), "total_rows": _i(meta.get("total_rows"))},
            "geos": [{"value": r["value"], "label": f"{r['value']} — {ISO_TO_COUNTRY.get(r['value'], r['value'])}", "count": r["cnt"]} for r in geos],
            "offers": [{"value": r["value"], "label": r["label"], "geo": r["geo"], "network": r["network"], "count": r["cnt"]} for r in offers],
            "lists": [{"value": r["value"], "label": r["label"], "isp": r["isp"], "geo": r["geo"], "count": r["cnt"]} for r in lists],
            "sub_lists": [{"value": r["value"], "label": r["value"], "count": r["cnt"]} for r in sub_lists],
            "mailers": [{"value": r["value"], "label": r["label"], "count": r["cnt"]} for r in mailers],
            "creatives": [{"value": r["value"], "label": r["label"], "count": r["cnt"]} for r in creatives],
            "servers": [{"value": r["value"], "label": r["label"], "ip": r["ip"], "ip_block": r["ip_block"], "is_archived": r["is_archived"], "count": r["cnt"]} for r in servers],
            "ip_blocks": [{"value": r["value"], "label": f"{r['value']} ({r['servers']} srv)", "count": r["cnt"]} for r in ip_blocks],
            "isps": [{"value": r["value"], "label": r["value"], "count": r["cnt"]} for r in isps],
            "networks": [{"value": r["value"], "label": r["label"], "count": r["cnt"]} for r in networks],
            "vmta_types": [{"value": r["value"], "label": r["value"], "count": r["cnt"]} for r in vmta_types],
            "link_types": [{"value": r["value"], "label": r["value"], "count": r["cnt"]} for r in link_types],
            "statuses": [{"value": r["value"], "label": r["value"].title(), "count": r["cnt"]} for r in statuses],
        }

    return source_db.cached("filter_options", {"include_tests": include_tests}, ttl, _compute)


# ── Dashboard Overview Endpoint Logic ───────────────────────────────────────


def _query_kpis_for_range(filters: FilterSpec, start: date | None, end: date | None) -> dict[str, Any]:
    where_sql, params = build_where_clause(filters, start, end)
    sql = f"""
    {_NORMALIZED_CTE}
    SELECT
        COALESCE(SUM(is_drop_row), 0)::bigint AS drops_count,
        COALESCE(SUM(received), 0) AS received,
        COALESCE(SUM(delivered), 0) AS delivered,
        COALESCE(SUM(bounced), 0) AS bounced,
        SUM(soft_bounced) AS soft_bounced,
        COALESCE(SUM(unsubs), 0) AS unsubs,
        COALESCE(SUM(opens), 0) AS opens,
        COALESCE(SUM(clicks), 0) AS clicks,
        COALESCE(SUM(conversions), 0) AS conversions,
        COALESCE(SUM(revenue), 0) AS revenue
    FROM normalized_drops
    {where_sql}
    """
    row = source_db.query_one(sql, params) or {}
    return compute_metrics(row)


def _get_sponsor_reconciliation() -> dict[str, Any]:
    """Read cached network-wide sponsor totals from settings (never mixed with drop totals)."""
    rows = source_db.query_all(
        "SELECT key, value, updated_at FROM settings WHERE key LIKE %s ORDER BY key",
        ("ss:dashboard_%",),
    )
    items = []
    for r in rows:
        try:
            payload = json.loads(r["value"])
            data = payload.get("data") or {}
            totals = data.get("totals") or {}
            items.append({
                "key": r["key"],
                "from": data.get("from"),
                "to": data.get("to"),
                "clicks": _i(totals.get("clicks")),
                "leads": _i(totals.get("leads")),
                "revenue": round(_f(totals.get("revenue")), 2),
                "updated_at": r["updated_at"].isoformat() if r.get("updated_at") else None,
            })
        except Exception:
            continue
    return {"snapshots": items}


def get_dashboard_overview(req: OverviewRequest) -> dict[str, Any]:
    app_cfg = get_all_app_settings()
    ttl = app_cfg["cache_ttl_seconds"]

    def _compute() -> dict[str, Any]:
        start, end, prev_start, prev_end = resolve_date_range(req.filters)
        curr_kpis = _query_kpis_for_range(req.filters, start, end)
        prev_kpis = _query_kpis_for_range(req.filters, prev_start, prev_end) if prev_start and prev_end else None
        deltas = compute_deltas(curr_kpis, prev_kpis)

        # Time series (daily / weekly / monthly)
        gran = req.granularity if req.granularity in ("daily", "weekly", "monthly") else "daily"
        if gran == "weekly":
            bucket_expr = "to_char(date_trunc('week', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD')"
        elif gran == "monthly":
            bucket_expr = "to_char(date_trunc('month', created_at AT TIME ZONE 'UTC'), 'YYYY-MM')"
        else:
            bucket_expr = "day"

        where_sql, params = build_where_clause(req.filters, start, end)
        ts_sql = f"""
        {_NORMALIZED_CTE}
        SELECT
            {bucket_expr} AS period,
            COALESCE(SUM(is_drop_row), 0)::bigint AS drops_count,
            COALESCE(SUM(received), 0) AS received,
            COALESCE(SUM(delivered), 0) AS delivered,
            COALESCE(SUM(bounced), 0) AS bounced,
            SUM(soft_bounced) AS soft_bounced,
            COALESCE(SUM(unsubs), 0) AS unsubs,
            COALESCE(SUM(opens), 0) AS opens,
            COALESCE(SUM(clicks), 0) AS clicks,
            COALESCE(SUM(conversions), 0) AS conversions,
            COALESCE(SUM(revenue), 0) AS revenue
        FROM normalized_drops
        {where_sql}
        GROUP BY 1
        ORDER BY 1 ASC
        """
        ts_rows = source_db.query_all(ts_sql, params)
        timeseries = [{"period": r["period"], **compute_metrics(r)} for r in ts_rows]

        # Top highlights across key dimensions
        def _top_one(dim: str, metric_order: str = "revenue") -> list[dict[str, Any]]:
            d = DIMENSIONS[dim]
            q = f"""
            {_NORMALIZED_CTE}
            SELECT
                {d['key_expr']} AS key,
                MIN({d['label_expr']}) AS label,
                COALESCE(SUM(is_drop_row), 0)::bigint AS drops_count,
                COALESCE(SUM(received), 0) AS received,
                COALESCE(SUM(delivered), 0) AS delivered,
                COALESCE(SUM(bounced), 0) AS bounced,
                COALESCE(SUM(unsubs), 0) AS unsubs,
                COALESCE(SUM(opens), 0) AS opens,
                COALESCE(SUM(clicks), 0) AS clicks,
                COALESCE(SUM(conversions), 0) AS conversions,
                COALESCE(SUM(revenue), 0) AS revenue
            FROM normalized_drops
            {where_sql}
            GROUP BY {d['key_expr']}
            ORDER BY {metric_order} DESC, clicks DESC
            LIMIT 5
            """
            res = []
            for r in source_db.query_all(q, params):
                lbl = ISO_TO_COUNTRY.get(r["label"], r["label"]) if dim == "geo" else r["label"]
                res.append({"key": str(r["key"]), "label": lbl, **compute_metrics(r)})
            return res

        highlights = {
            "top_offers": _top_one("offer"),
            "top_geos": _top_one("geo"),
            "top_lists": _top_one("list"),
            "top_creatives": _top_one("creative"),
            "top_servers": _top_one("server"),
            "top_isps": _top_one("isp"),
        }

        # Today vs Yesterday quick block (respecting non-date filters)
        today = datetime.now(timezone.utc).date()
        yesterday = today - timedelta(days=1)
        today_kpis = _query_kpis_for_range(req.filters, today, today)
        yday_kpis = _query_kpis_for_range(req.filters, yesterday, yesterday)
        today_vs_yesterday = {
            "today_date": today.isoformat(),
            "yesterday_date": yesterday.isoformat(),
            "today": today_kpis,
            "yesterday": yday_kpis,
            "deltas": compute_deltas(today_kpis, yday_kpis),
        }

        # Bot / Proxy / Human traffic quality from tracking_unique_events scoped to selected event date range
        tq_where = []
        tq_params = list(params)
        if start is not None:
            tq_where.append("e.created_at >= %s::timestamptz")
            tq_params.append(f"{start.isoformat()}T00:00:00+00:00")
        if end is not None:
            tq_where.append("e.created_at < %s::timestamptz")
            tq_params.append(f"{(end + timedelta(days=1)).isoformat()}T00:00:00+00:00")
        tq_where_sql = ("WHERE " + " AND ".join(tq_where)) if tq_where else ""
        tq_sql = f"""
        {_NORMALIZED_CTE},
        filtered_ids AS (
            SELECT DISTINCT drop_id FROM normalized_drops {where_sql}
        )
        SELECT e.event_type, COUNT(*) AS cnt
        FROM tracking_unique_events e
        JOIN filtered_ids f ON f.drop_id = e.job_id
        {tq_where_sql}
        GROUP BY e.event_type
        """
        tq_raw = {r["event_type"]: _i(r["cnt"]) for r in source_db.query_all(tq_sql, tq_params)}
        traffic_quality = {
            "human_opens": tq_raw.get("open", 0),
            "proxy_opens": tq_raw.get("open_proxy", 0),
            "bot_opens": tq_raw.get("open_bot", 0),
            "human_clicks": tq_raw.get("click", 0),
            "proxy_clicks": tq_raw.get("click_proxy", 0),
            "bot_clicks": tq_raw.get("click_bot", 0),
            "unsubscribes": tq_raw.get("unsubscribe", 0),
            "optouts": tq_raw.get("optout", 0),
        }

        # Anomaly Radar (strictly real-data signals)
        anomalies = _compute_anomalies(where_sql, params, app_cfg)

        # Data completeness / missing-metric disclosures
        disclosures = [
            {
                "metric": "Hard Bounces (Per Drop)",
                "status": "unavailable",
                "detail": "mailflow-jm records aggregate PMTA bounces per drop (mta_processes.bounced) and per-list hard bounces (data_lists.bounce_count / list_hard_bounces), not per-drop hard bounces. Shown as N/A at drop level and surfaced accurately at List level.",
            },
            {
                "metric": "Mailer Attribution (Historical Drops)",
                "status": "partial",
                "detail": "Only newer drops populate mta_processes.created_by; legacy drops are grouped transparently as 'Unassigned (Legacy)'.",
            },
            {
                "metric": "Archived Sending Servers",
                "status": "preserved",
                "detail": "Drops referencing removed mta_servers are preserved via config.server_ids as 'Archived Server #<id>' so zero historical revenue is lost.",
            },
        ]

        return {
            "period": {
                "preset": req.filters.date_preset,
                "from": start.isoformat() if start else None,
                "to": end.isoformat() if end else None,
                "prev_from": prev_start.isoformat() if prev_start else None,
                "prev_to": prev_end.isoformat() if prev_end else None,
            },
            "kpis": curr_kpis,
            "previous_kpis": prev_kpis,
            "deltas": deltas,
            "granularity": gran,
            "timeseries": timeseries,
            "highlights": highlights,
            "today_vs_yesterday": today_vs_yesterday,
            "traffic_quality": traffic_quality,
            "anomalies": anomalies,
            "sponsor_reconciliation": _get_sponsor_reconciliation(),
            "disclosures": disclosures,
        }

    return source_db.cached("overview", req.model_dump(), ttl, _compute)


def _compute_anomalies(where_sql: str, params: list[Any], app_cfg: dict[str, Any]) -> list[dict[str, Any]]:
    alerts: list[dict[str, Any]] = []
    bounce_thresh = float(app_cfg.get("anomaly_bounce_threshold_pct", 15))
    deliv_floor = float(app_cfg.get("anomaly_delivery_floor_pct", 70))

    # 1. High bounce or anomaly drops (e.g., bounce rate > threshold or bounced > sent)
    bad_drops = source_db.query_all(
        f"""
        {_NORMALIZED_CTE}
        SELECT drop_id, day, status, server_name, offer_name, isp, received, delivered, bounced, clicks, revenue
        FROM normalized_drops
        {where_sql}
        ORDER BY bounced DESC, created_at DESC
        LIMIT 50
        """,
        params,
    )
    for d in bad_drops:
        rec = _i(d["received"])
        deliv = _i(d["delivered"])
        bnc = _i(d["bounced"])
        if bnc > 0 and rec == 0:
            alerts.append({
                "severity": "critical",
                "category": "Data Integrity",
                "title": f"Drop #{d['drop_id']} ({d['status']}) recorded {bnc:,} bounces with 0 sent",
                "detail": f"{d['day']} · {d['server_name']} · {d['isp']} — likely un-capped PMTA log scan on failed drop.",
                "dimension": "drop",
                "value": str(d["drop_id"]),
            })
        elif rec >= 500 and (bnc / rec * 100.0) >= bounce_thresh:
            br = round(bnc / rec * 100.0, 1)
            alerts.append({
                "severity": "warning",
                "category": "High Bounce Rate",
                "title": f"Drop #{d['drop_id']} bounce rate hit {br}% ({bnc:,} / {rec:,})",
                "detail": f"{d['day']} · {d['server_name']} · {d['isp']} · {d['offer_name'][:48]}",
                "dimension": "drop",
                "value": str(d["drop_id"]),
            })
        elif rec >= 5000 and deliv > 0 and (deliv / rec * 100.0) < deliv_floor:
            dr = round(deliv / rec * 100.0, 1)
            alerts.append({
                "severity": "warning",
                "category": "Low Delivery",
                "title": f"Drop #{d['drop_id']} delivered only {dr}% ({deliv:,} / {rec:,})",
                "detail": f"{d['day']} · {d['server_name']} · {d['isp']} · {d['offer_name'][:48]}",
                "dimension": "drop",
                "value": str(d["drop_id"]),
            })
        if len(alerts) >= 6:
            break

    # 2. High-click / zero-revenue offers (opportunity / leak alert)
    leaks = source_db.query_all(
        f"""
        {_NORMALIZED_CTE}
        SELECT offer_id, MIN(offer_name) AS offer_name, SUM(clicks) AS clicks, SUM(delivered) AS delivered, SUM(revenue) AS revenue
        FROM normalized_drops
        {where_sql}
        GROUP BY offer_id
        HAVING offer_id IS NOT NULL AND SUM(clicks) >= 40 AND SUM(revenue) = 0
        ORDER BY SUM(clicks) DESC
        LIMIT 3
        """,
        params,
    )
    for lk in leaks:
        alerts.append({
            "severity": "info",
            "category": "Zero-Conversion Leak",
            "title": f"{lk['offer_name'][:52]} has {_i(lk['clicks']):,} clicks with $0.00 revenue",
            "detail": f"{_i(lk['delivered']):,} delivered — check offer tracking link, postback sync, or GEO match.",
            "dimension": "offer",
            "value": str(lk["offer_id"]),
        })

    return alerts[:8]


# ── Universal Grouped Report & Cross-Analysis Engine ────────────────────────


def run_grouped_report(req: ReportRequest, *, ignore_pagination: bool = False) -> dict[str, Any]:
    app_cfg = get_all_app_settings()
    ttl = app_cfg["cache_ttl_seconds"]

    # Sanitize dimensions against strict allowlist
    dims = [d for d in req.group_by if d in DIMENSIONS]
    if not dims:
        dims = ["offer"]
    dims = list(dict.fromkeys(dims))[:5]  # unique, max 5 dimensions

    def _compute() -> dict[str, Any]:
        start, end, _, _ = resolve_date_range(req.filters)
        where_sql, params = build_where_clause(req.filters, start, end)

        select_parts: list[str] = []
        group_parts: list[str] = []

        for idx, dim in enumerate(dims):
            d = DIMENSIONS[dim]
            select_parts.append(f"{d['key_expr']} AS dim_{idx}_key")
            select_parts.append(f"MIN({d['label_expr']}) AS dim_{idx}_label")
            group_parts.append(d["key_expr"])
            if len(dims) == 1:
                for col_name, col_expr in d["extra_cols"].items():
                    select_parts.append(f"{col_expr} AS {col_name}")

        sql = f"""
        {_NORMALIZED_CTE}
        SELECT
            {', '.join(select_parts)},
            COALESCE(SUM(is_drop_row), 0)::bigint AS drops_count,
            COALESCE(SUM(received), 0) AS received,
            COALESCE(SUM(delivered), 0) AS delivered,
            COALESCE(SUM(bounced), 0) AS bounced,
            SUM(soft_bounced) AS soft_bounced,
            COALESCE(SUM(unsubs), 0) AS unsubs,
            COALESCE(SUM(opens), 0) AS opens,
            COALESCE(SUM(clicks), 0) AS clicks,
            COALESCE(SUM(conversions), 0) AS conversions,
            COALESCE(SUM(revenue), 0) AS revenue
        FROM normalized_drops
        {where_sql}
        GROUP BY {', '.join(group_parts)}
        """
        raw_rows = source_db.query_all(sql, params)

        formatted: list[dict[str, Any]] = []
        for r in raw_rows:
            item: dict[str, Any] = {}
            dim_values: list[dict[str, str]] = []
            for idx, dim in enumerate(dims):
                k = str(r.get(f"dim_{idx}_key") or "")
                lbl = str(r.get(f"dim_{idx}_label") or "")
                if dim == "geo":
                    lbl = ISO_TO_COUNTRY.get(k, lbl)
                item[dim] = lbl
                item[f"{dim}_key"] = k
                dim_values.append({"dimension": dim, "key": k, "label": lbl})
            item["dimensions"] = dim_values
            item["primary_key"] = dim_values[0]["key"]
            item["primary_label"] = dim_values[0]["label"]

            if len(dims) == 1:
                for col_name in DIMENSIONS[dims[0]]["extra_cols"]:
                    v = r.get(col_name)
                    if col_name == "geo_code" and v:
                        item["geo_name"] = ISO_TO_COUNTRY.get(str(v), str(v))
                    item[col_name] = v

            item.update(compute_metrics(r))
            formatted.append(item)

        # Apply inline per-column filters (supports >100, <=5, substring)
        if req.column_filters:
            filtered = []
            for row in formatted:
                ok = True
                for col, expr in req.column_filters.items():
                    if not expr or not expr.strip():
                        continue
                    val = row.get(col)
                    if not _matches_column_filter(val, expr):
                        ok = False
                        break
                if ok:
                    filtered.append(row)
            formatted = filtered

        # Sort safely
        sort_by = req.sort_by or "revenue"
        reverse = (req.sort_dir or "desc").lower() != "asc"

        def _sort_key(row: dict[str, Any]) -> tuple[int, Any]:
            val = row.get(sort_by)
            if val is None:
                return (1, 0) if not reverse else (0, -1e18)
            if isinstance(val, (int, float)):
                return (0, val)
            return (0, str(val).lower())

        formatted.sort(key=_sort_key, reverse=reverse)

        # Compute full filtered totals (SUM, AVG, MAX)
        sum_totals = _aggregate_rows_totals(formatted)
        avg_totals = _aggregate_rows_avg(formatted)
        max_totals = _aggregate_rows_max(formatted)

        total_rows = len(formatted)
        if ignore_pagination:
            page_rows = formatted
            page = 1
            page_size = total_rows or 1
            total_pages = 1
        else:
            page_size = max(5, min(500, int(req.page_size or 25)))
            total_pages = max(1, (total_rows + page_size - 1) // page_size)
            page = max(1, min(int(req.page or 1), total_pages))
            offset = (page - 1) * page_size
            page_rows = formatted[offset : offset + page_size]

        page_totals = _aggregate_rows_totals(page_rows)

        return {
            "group_by": dims,
            "period": {
                "preset": req.filters.date_preset,
                "from": start.isoformat() if start else None,
                "to": end.isoformat() if end else None,
            },
            "rows": page_rows,
            "pagination": {
                "page": page,
                "page_size": page_size,
                "total_rows": total_rows,
                "total_pages": total_pages,
            },
            "totals": {
                "page": page_totals,
                "sum": sum_totals,
                "avg": avg_totals,
                "max": max_totals,
            },
        }

    cache_key = {**req.model_dump(), "ignore_pagination": ignore_pagination}
    return source_db.cached("report", cache_key, ttl, _compute)


# ── Rankings Endpoint Logic ─────────────────────────────────────────────────


def get_rankings(req: RankingsRequest) -> dict[str, Any]:
    dim = req.dimension if req.dimension in DIMENSIONS else "offer"
    lim = max(3, min(25, int(req.limit or 10)))
    rep = run_grouped_report(
        ReportRequest(filters=req.filters, group_by=[dim], sort_by="revenue", sort_dir="desc"),
        ignore_pagination=True,
    )
    rows = rep["rows"]

    def top_by(field: str, min_clicks: int = 0, min_delivered: int = 0) -> list[dict[str, Any]]:
        eligible = [
            r for r in rows
            if r.get(field) is not None
            and r.get("clicks", 0) >= min_clicks
            and r.get("delivered", 0) >= min_delivered
        ]
        eligible.sort(key=lambda r: (r[field], r.get("revenue", 0), r.get("clicks", 0)), reverse=True)
        return eligible[:lim]

    return {
        "dimension": dim,
        "by_revenue": top_by("revenue"),
        "by_epc": top_by("epc", min_clicks=1),
        "by_ecpm": top_by("ecpm", min_delivered=1),
        "by_clicks": top_by("clicks"),
        "by_conversions": top_by("conversions"),
        "by_conversion_rate": top_by("conversion_rate", min_clicks=1),
        "by_delivery_rate": top_by("delivery_rate", min_delivered=1),
        "by_rev_per_1k": top_by("rev_per_1k_delivered", min_delivered=1),
    }


# ── Entity Detail & Drill-Down Inspector ────────────────────────────────────


def _extract_email_headers(custom_headers: str, fallback_subject: str, fallback_from: str) -> dict[str, str]:
    subj = fallback_subject or ""
    frm = fallback_from or ""
    for line in (custom_headers or "").splitlines():
        low = line.lower()
        if not subj and low.startswith("subject:"):
            subj = line.split(":", 1)[1].strip()
        elif not frm and low.startswith("from:"):
            frm = line.split(":", 1)[1].strip()
    return {"subject": subj or "(Dynamic / Not Set)", "from": frm or "(Not Set)"}


def get_entity_detail(req: DetailRequest) -> dict[str, Any]:
    dim = req.dimension if req.dimension in DIMENSIONS else "offer"
    val = str(req.value or "").strip()
    app_cfg = get_all_app_settings()
    ttl = app_cfg["cache_ttl_seconds"]

    def _compute() -> dict[str, Any]:
        # Clone filters and lock onto the clicked entity
        scoped = req.filters.model_copy(deep=True)
        if dim == "geo":
            scoped.geos = [val.upper()]
        elif dim == "offer" and val.isdigit():
            scoped.offer_ids = [int(val)]
        elif dim == "list" and val.isdigit():
            scoped.list_ids = [int(val)]
        elif dim == "sub_list":
            scoped.sub_lists = [val]
        elif dim == "mailer":
            scoped.mailer_ids = [val]
        elif dim == "creative":
            scoped.creative_keys = [val]
        elif dim == "server":
            scoped.server_ids = [val]
        elif dim == "ip_block":
            scoped.ip_blocks = [val]
        elif dim == "isp":
            scoped.isps = [val]
        elif dim == "network" and val.isdigit():
            scoped.network_ids = [int(val)]

        start, end, _, _ = resolve_date_range(scoped)
        where_sql, params = build_where_clause(scoped, start, end)
        if dim == "drop" and val.isdigit():
            where_sql = f"{where_sql} AND drop_id = %s" if where_sql else "WHERE drop_id = %s"
            params.append(int(val))

        summary_row = source_db.query_one(
            f"""
            {_NORMALIZED_CTE}
            SELECT
                COALESCE(SUM(is_drop_row), 0)::bigint AS drops_count,
                COALESCE(SUM(received), 0) AS received,
                COALESCE(SUM(delivered), 0) AS delivered,
                COALESCE(SUM(bounced), 0) AS bounced,
                SUM(soft_bounced) AS soft_bounced,
                COALESCE(SUM(unsubs), 0) AS unsubs,
                COALESCE(SUM(opens), 0) AS opens,
                COALESCE(SUM(clicks), 0) AS clicks,
                COALESCE(SUM(conversions), 0) AS conversions,
                COALESCE(SUM(revenue), 0) AS revenue
            FROM normalized_drops
            {where_sql}
            """,
            params,
        ) or {}
        summary = compute_metrics(summary_row)

        # Daily trend for this entity
        ts_rows = source_db.query_all(
            f"""
            {_NORMALIZED_CTE}
            SELECT day AS period, COALESCE(SUM(is_drop_row), 0)::bigint AS drops_count,
                   COALESCE(SUM(received),0) AS received, COALESCE(SUM(delivered),0) AS delivered,
                   COALESCE(SUM(bounced),0) AS bounced, COALESCE(SUM(unsubs),0) AS unsubs,
                   COALESCE(SUM(opens),0) AS opens, COALESCE(SUM(clicks),0) AS clicks,
                   COALESCE(SUM(conversions),0) AS conversions, COALESCE(SUM(revenue),0) AS revenue
            FROM normalized_drops {where_sql}
            GROUP BY day ORDER BY day ASC
            """,
            params,
        )
        timeseries = [{"period": r["period"], **compute_metrics(r)} for r in ts_rows]

        # Breakdowns across complementary dimensions
        breakdown_dims = [d for d in ("geo", "offer", "list", "sub_list", "creative", "isp", "mailer", "server") if d != dim]
        breakdowns: dict[str, list[dict[str, Any]]] = {}
        for bd in breakdown_dims:
            d = DIMENSIONS[bd]
            b_rows = source_db.query_all(
                f"""
                {_NORMALIZED_CTE}
                SELECT {d['key_expr']} AS key, MIN({d['label_expr']}) AS label,
                       COALESCE(SUM(is_drop_row), 0)::bigint AS drops_count,
                       COALESCE(SUM(received),0) AS received, COALESCE(SUM(delivered),0) AS delivered,
                       COALESCE(SUM(bounced),0) AS bounced, COALESCE(SUM(unsubs),0) AS unsubs,
                       COALESCE(SUM(opens),0) AS opens, COALESCE(SUM(clicks),0) AS clicks,
                       COALESCE(SUM(conversions),0) AS conversions, COALESCE(SUM(revenue),0) AS revenue
                FROM normalized_drops {where_sql}
                GROUP BY {d['key_expr']}
                ORDER BY revenue DESC, clicks DESC, delivered DESC
                LIMIT 25
                """,
                params,
            )
            breakdowns[bd] = [
                {
                    "key": str(r["key"]),
                    "label": ISO_TO_COUNTRY.get(str(r["label"]), str(r["label"])) if bd == "geo" else str(r["label"]),
                    **compute_metrics(r),
                }
                for r in b_rows
            ]

        # Recent drops belonging to this entity
        drops_rows = source_db.query_all(
            f"""
            {_NORMALIZED_CTE}
            SELECT drop_id, day, status, offer_name, list_name, sub_list, isp, geo_code, server_name, creative_name, mailer_name,
                   received, delivered, bounced, soft_bounced, unsubs, opens, clicks, conversions, revenue
            FROM normalized_drops {where_sql}
            ORDER BY created_at DESC
            LIMIT 50
            """,
            params,
        )
        recent_drops = [
            {
                "drop_id": r["drop_id"],
                "day": r["day"],
                "status": r["status"],
                "offer_name": r["offer_name"],
                "list_name": r["list_name"],
                "sub_list": r["sub_list"],
                "isp": r["isp"],
                "geo_code": r["geo_code"],
                "server_name": r["server_name"],
                "creative_name": r["creative_name"],
                "mailer_name": r["mailer_name"],
                **compute_metrics({**r, "drops_count": 1}),
            }
            for r in drops_rows
        ]

        # Conversions ledger linked to these drops
        conv_rows = source_db.query_all(
            f"""
            {_NORMALIZED_CTE},
            filtered_ids AS (SELECT DISTINCT drop_id FROM normalized_drops {where_sql})
            SELECT c.id, c.conversion_id, c.job_id, c.offer_id, o.name AS offer_name,
                   c.payout, c.currency, c.status, c.created_at
            FROM sponsor_conversions c
            JOIN filtered_ids f ON f.drop_id = c.job_id
            LEFT JOIN offers o ON o.id = c.offer_id
            ORDER BY c.created_at DESC
            LIMIT 50
            """,
            params,
        )
        conversions = [
            {
                "id": r["id"],
                "conversion_id": r["conversion_id"],
                "job_id": r["job_id"],
                "offer_id": r["offer_id"],
                "offer_name": r["offer_name"],
                "payout": round(_f(r["payout"]), 4),
                "currency": r["currency"],
                "status": r["status"],
                "created_at": r["created_at"].isoformat() if r.get("created_at") else None,
            }
            for r in conv_rows
        ]

        # Entity-specific enriched metadata
        metadata: dict[str, Any] = {"dimension": dim, "value": val}
        preview: dict[str, Any] | None = None

        if dim == "offer" and val.isdigit():
            o = source_db.query_one(
                """
                SELECT o.id, o.name, o.external_offer_id, o.vertical, o.payout, o.status, o.is_manual,
                       an.name AS network_name, an.platform
                FROM offers o LEFT JOIN affiliate_networks an ON an.id = o.network_id
                WHERE o.id = %s
                """,
                (int(val),),
            )
            if o:
                metadata.update({**o, "payout": _f(o["payout"])})

        elif dim == "geo":
            metadata["country_code"] = val.upper()
            metadata["country_name"] = ISO_TO_COUNTRY.get(val.upper(), val.upper())

        elif dim == "list" and val.isdigit():
            dl = source_db.query_one(
                """
                SELECT dl.id, dl.name, dl.isp_name, dl.countries, dl.verticals, dl.email_type,
                       dl.total_count, dl.active_count, dl.bounce_count, dl.status,
                       dp.name AS provider_name,
                       drs.active AS state_active, drs.fresh, drs.cleaned, drs.openers,
                       drs.clickers, drs.leads AS state_leads, drs.open_bot, drs.click_bot,
                       drs.bounced AS state_bounced, drs.optout AS state_optout, drs.refreshed_at
                FROM data_lists dl
                LEFT JOIN data_providers dp ON dp.id = dl.data_provider_id
                LEFT JOIN data_report_state drs ON drs.list_id = dl.id
                WHERE dl.id = %s
                """,
                (int(val),),
            )
            if dl:
                metadata.update(
                    {
                        **dl,
                        "refreshed_at": dl["refreshed_at"].isoformat() if dl.get("refreshed_at") else None,
                    }
                )
            # Count secondary multi-list inclusions (informational, NOT double-counted)
            sec = source_db.query_one(
                """
                SELECT COUNT(*) AS secondary_drops
                FROM mta_processes
                WHERE process_type = 'drop' AND list_id <> %s
                  AND config->'list_ids' @> to_jsonb(%s::int)
                """,
                (int(val), int(val)),
            )
            metadata["secondary_multi_list_drops"] = _i(sec["secondary_drops"]) if sec else 0

        elif dim in ("creative", "drop"):
            if dim == "drop" and val.isdigit():
                p = source_db.query_one(
                    "SELECT id, name, subject, from_name, body_html, config->>'custom_headers' AS custom_headers, config->>'creative' AS creative_id FROM mta_processes WHERE id = %s",
                    (int(val),),
                )
            else:
                p = source_db.query_one(
                    f"""
                    {_NORMALIZED_CTE},
                    filtered_ids AS (SELECT DISTINCT drop_id FROM normalized_drops {where_sql})
                    SELECT mp.id, mp.name, mp.subject, mp.from_name, mp.body_html,
                           mp.config->>'custom_headers' AS custom_headers, mp.config->>'creative' AS creative_id
                    FROM filtered_ids f
                    JOIN mta_processes mp ON mp.id = f.drop_id
                    ORDER BY mp.id DESC LIMIT 1
                    """,
                    params,
                )
            if p:
                hdrs = _extract_email_headers(p.get("custom_headers") or "", p.get("subject") or "", p.get("from_name") or "")
                preview = {
                    "drop_id": p["id"],
                    "creative_id": p.get("creative_id") or None,
                    "subject": hdrs["subject"],
                    "from_header": hdrs["from"],
                    "body_html": (p.get("body_html") or "")[:150_000],
                    "has_html": bool((p.get("body_html") or "").strip()),
                }

        elif dim == "server" and val.isdigit():
            srv = source_db.query_one(
                "SELECT id, name, host, main_ip, ips, pmta_version, status, max_hourly, provider_name, country, os FROM mta_servers WHERE id = %s",
                (int(val),),
            )
            if srv:
                vmtas = source_db.query_all(
                    "SELECT vmta_type, COUNT(*) AS cnt, COUNT(DISTINCT ip) AS ips FROM server_vmtas WHERE server_id = %s GROUP BY vmta_type",
                    (int(val),),
                )
                routes = source_db.query_one("SELECT COUNT(*) AS cnt FROM pmta_routes WHERE server_id = %s", (int(val),))
                metadata.update({**srv, "is_archived": False, "vmtas_summary": vmtas, "routes_count": _i(routes["cnt"]) if routes else 0})
            else:
                metadata.update({"id": int(val), "name": f"Archived Server #{val}", "is_archived": True})

        elif dim == "ip_block":
            # List servers in this IP block
            srvs = source_db.query_all(
                """
                SELECT id, name, main_ip, status, provider_name,
                       (SELECT COUNT(*) FROM server_vmtas v WHERE v.server_id = s.id) AS vmta_count
                FROM mta_servers s
                WHERE CASE
                    WHEN s.main_ip ~ '^[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+$'
                        THEN split_part(s.main_ip, '.', 1) || '.' || split_part(s.main_ip, '.', 2) || '.' || split_part(s.main_ip, '.', 3) || '.0/24'
                    ELSE 'Archived / Unresolved'
                END = %s
                """,
                (val,),
            )
            metadata["associated_servers"] = srvs

        return {
            "metadata": metadata,
            "summary": summary,
            "timeseries": timeseries,
            "breakdowns": breakdowns,
            "recent_drops": recent_drops,
            "conversions": conversions,
            "preview": preview,
        }

    return source_db.cached("detail", req.model_dump(), ttl, _compute)


# ── Side-by-Side Server Comparison ──────────────────────────────────────────


def compare_servers(req: ServerCompareRequest) -> dict[str, Any]:
    app_cfg = get_all_app_settings()
    ttl = app_cfg["cache_ttl_seconds"]

    def _compute() -> dict[str, Any]:
        sids = [str(x).strip() for x in req.server_ids if str(x).strip()][:8]
        start, end, _, _ = resolve_date_range(req.filters)
        scoped = req.filters.model_copy(deep=True)
        if sids:
            scoped.server_ids = sids
        where_sql, params = build_where_clause(scoped, start, end)

        rows = source_db.query_all(
            f"""
            {_NORMALIZED_CTE}
            SELECT
                server_key,
                MIN(server_name) AS server_name,
                MIN(server_ip) AS server_ip,
                MIN(ip_block) AS ip_block,
                BOOL_AND(active_server_id IS NULL) AS is_archived,
                COALESCE(SUM(is_drop_row), 0)::bigint AS drops_count,
                COALESCE(SUM(received), 0) AS received,
                COALESCE(SUM(delivered), 0) AS delivered,
                COALESCE(SUM(bounced), 0) AS bounced,
                SUM(soft_bounced) AS soft_bounced,
                COALESCE(SUM(unsubs), 0) AS unsubs,
                COALESCE(SUM(opens), 0) AS opens,
                COALESCE(SUM(clicks), 0) AS clicks,
                COALESCE(SUM(conversions), 0) AS conversions,
                COALESCE(SUM(revenue), 0) AS revenue
            FROM normalized_drops
            {where_sql}
            GROUP BY server_key
            ORDER BY revenue DESC, delivered DESC
            LIMIT 8
            """,
            params,
        )

        # Daily comparison series
        ts_rows = source_db.query_all(
            f"""
            {_NORMALIZED_CTE}
            SELECT day, server_key, MIN(server_name) AS server_name,
                   COALESCE(SUM(delivered),0) AS delivered,
                   COALESCE(SUM(clicks),0) AS clicks,
                   COALESCE(SUM(revenue),0) AS revenue
            FROM normalized_drops
            {where_sql}
            GROUP BY day, server_key
            ORDER BY day ASC
            """,
            params,
        )

        servers = [
            {
                "server_key": r["server_key"],
                "server_name": r["server_name"],
                "server_ip": r["server_ip"],
                "ip_block": r["ip_block"],
                "is_archived": r["is_archived"],
                **compute_metrics(r),
            }
            for r in rows
        ]
        by_day: dict[str, dict[str, Any]] = {}
        for tr in ts_rows:
            d = tr["day"]
            if d not in by_day:
                by_day[d] = {"day": d}
            by_day[d][tr["server_name"]] = round(_f(tr["revenue"]), 2)
            by_day[d][f"{tr['server_name']}__delivered"] = _i(tr["delivered"])

        return {
            "servers": servers,
            "daily_comparison": list(by_day.values()),
        }

    return source_db.cached("server_compare", req.model_dump(), ttl, _compute)


# ── KPI Drilldown Popup (Clicks / Opens / Conversions by Network & Offer) ───


def get_kpi_breakdown(req: KpiBreakdownRequest) -> dict[str, Any]:
    app_cfg = get_all_app_settings()
    ttl = app_cfg["cache_ttl_seconds"]
    metric = (req.metric or "clicks").strip().lower()
    if metric not in ("clicks", "opens", "conversions"):
        metric = "clicks"

    def _compute() -> dict[str, Any]:
        start, end, _, _ = resolve_date_range(req.filters)
        where_sql, params = build_where_clause(req.filters, start, end)

        sql = f"""
        {_NORMALIZED_CTE}
        SELECT
            COALESCE(network_id, 0) AS network_id,
            MIN(network_name) AS network_name,
            COALESCE(offer_id, 0) AS offer_id,
            MIN(offer_name) AS offer_name,
            MIN(external_offer_id) AS external_offer_id,
            MIN(geo_code) AS geo_code,
            COALESCE(SUM(is_drop_row), 0)::bigint AS drops_count,
            COALESCE(SUM(received), 0) AS received,
            COALESCE(SUM(delivered), 0) AS delivered,
            COALESCE(SUM(bounced), 0) AS bounced,
            COALESCE(SUM(unsubs), 0) AS unsubs,
            COALESCE(SUM(opens), 0) AS opens,
            COALESCE(SUM(clicks), 0) AS clicks,
            COALESCE(SUM(conversions), 0) AS conversions,
            COALESCE(SUM(revenue), 0) AS revenue
        FROM normalized_drops
        {where_sql}
        GROUP BY COALESCE(network_id, 0), COALESCE(offer_id, 0)
        """
        raw_rows = source_db.query_all(sql, params)

        all_formatted = []
        for r in raw_rows:
            m = compute_metrics(r)
            all_formatted.append({
                "network_id": _i(r.get("network_id")),
                "network_name": str(r.get("network_name") or "Direct / Unknown"),
                "offer_id": _i(r.get("offer_id")),
                "offer_name": str(r.get("offer_name") or "Unassigned Offer"),
                "external_offer_id": str(r.get("external_offer_id") or ""),
                "geo_code": str(r.get("geo_code") or "XX"),
                **m,
            })

        totals = _aggregate_rows_totals(all_formatted)
        total_metric = _i(totals.get(metric))

        rows = [r for r in all_formatted if _i(r.get(metric)) > 0]
        rows.sort(
            key=lambda r: (_i(r.get(metric)), _f(r.get("revenue_exact", r.get("revenue", 0))), _i(r.get("clicks"))),
            reverse=True,
        )
        for r in rows:
            r["share_pct"] = round((_i(r.get(metric)) / total_metric) * 100.0, 1) if total_metric > 0 else 0.0

        # Group by affiliate network for top summary strip
        net_buckets: dict[int, dict[str, Any]] = {}
        for r in rows:
            nid = r["network_id"]
            b = net_buckets.get(nid)
            if not b:
                b = {
                    "network_id": nid,
                    "network_name": r["network_name"],
                    "offers_count": 0,
                    "drops_count": 0,
                    "received": 0,
                    "delivered": 0,
                    "bounced": 0,
                    "unsubs": 0,
                    "opens": 0,
                    "clicks": 0,
                    "conversions": 0,
                    "revenue": 0.0,
                }
                net_buckets[nid] = b
            b["offers_count"] += 1
            b["drops_count"] += r["drops_count"]
            b["received"] += r["received"]
            b["delivered"] += r["delivered"]
            b["bounced"] += r["bounced"]
            b["unsubs"] += r["unsubs"]
            b["opens"] += r["opens"]
            b["clicks"] += r["clicks"]
            b["conversions"] += r["conversions"]
            b["revenue"] += _f(r.get("revenue_exact", r.get("revenue", 0)))

        by_network: list[dict[str, Any]] = []
        for b in net_buckets.values():
            m = compute_metrics(b)
            by_network.append({
                "network_id": b["network_id"],
                "network_name": b["network_name"],
                "offers_count": b["offers_count"],
                "share_pct": round((_i(m.get(metric)) / total_metric) * 100.0, 1) if total_metric > 0 else 0.0,
                **m,
            })
        by_network.sort(
            key=lambda n: (_i(n.get(metric)), _f(n.get("revenue_exact", n.get("revenue", 0)))),
            reverse=True,
        )

        # Same-Day Duplicated Real Clicks (only when metric == 'clicks'):
        # Uses tracking_ip_activity (real non-bot, non-proxy, non-geo-blocked clicks only).
        # An IP clicking yesterday and today is NOT a duplicate; only extra clicks by the same IP on the SAME UTC day count!
        duplicate_clicks_payload: dict[str, Any] | None = None
        if metric == "clicks":
            try:
                drop_where_sql, drop_params = build_where_clause(req.filters, None, None)
                if drop_where_sql:
                    drop_where_sql = f"{drop_where_sql} AND is_drop_row = 1"
                else:
                    drop_where_sql = "WHERE is_drop_row = 1"

                click_date_clauses: list[str] = ["t.event_type = 'click'"]
                click_date_params: list[Any] = []
                if start is not None:
                    click_date_clauses.append("t.created_at >= %s::timestamptz")
                    click_date_params.append(f"{start.isoformat()}T00:00:00+00:00")
                if end is not None:
                    next_d = end + timedelta(days=1)
                    click_date_clauses.append("t.created_at < %s::timestamptz")
                    click_date_params.append(f"{next_d.isoformat()}T00:00:00+00:00")
                click_where_sql = " AND ".join(click_date_clauses)

                dup_sql = f"""
                {_NORMALIZED_CTE},
                filtered_drop_meta AS (
                    SELECT
                        drop_id,
                        COALESCE(network_id, 0) AS network_id,
                        network_name,
                        COALESCE(offer_id, 0) AS offer_id,
                        offer_name,
                        external_offer_id,
                        geo_code,
                        isp
                    FROM normalized_drops
                    {drop_where_sql}
                ),
                real_clicks_raw AS (
                    SELECT
                        to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
                        t.ip,
                        t.job_id,
                        t.created_at,
                        dm.network_id,
                        dm.network_name,
                        dm.offer_id,
                        dm.offer_name,
                        dm.external_offer_id,
                        dm.geo_code,
                        dm.isp
                    FROM tracking_ip_activity t
                    JOIN filtered_drop_meta dm ON dm.drop_id = t.job_id
                    WHERE {click_where_sql}
                      AND NOT EXISTS (
                          SELECT 1 FROM tracking_ip_activity sf
                          WHERE sf.ip = t.ip
                            AND sf.event_type = 'scanner_flag'
                            AND (sf.created_at AT TIME ZONE 'UTC')::date = (t.created_at AT TIME ZONE 'UTC')::date
                      )
                ),
                per_day_ip AS (
                    SELECT
                        day,
                        ip,
                        job_id,
                        COUNT(*)::int AS total_clicks,
                        GREATEST(COUNT(*) - 1, 0)::int AS duplicate_clicks,
                        1::int AS offers_count,
                        MIN(network_id) AS network_id,
                        MIN(network_name) AS network_name,
                        MIN(offer_id) AS offer_id,
                        MIN(offer_name) AS offer_name,
                        MIN(external_offer_id) AS external_offer_id,
                        MIN(geo_code) AS geo_code,
                        MIN(isp) AS isp,
                        MIN(created_at) AS first_click_at,
                        MAX(created_at) AS last_click_at
                    FROM real_clicks_raw
                    GROUP BY day, ip, job_id
                )
                SELECT
                    day,
                    ip,
                    total_clicks,
                    duplicate_clicks,
                    offers_count,
                    network_id,
                    network_name,
                    offer_id,
                    offer_name,
                    external_offer_id,
                    geo_code,
                    isp,
                    first_click_at,
                    last_click_at
                FROM per_day_ip
                ORDER BY duplicate_clicks DESC, total_clicks DESC, day DESC, last_click_at DESC
                """
                day_ip_rows = source_db.query_all(dup_sql, drop_params + click_date_params)

                # Per-offer same-day real & duplicated click counts
                per_offer_sql = f"""
                {_NORMALIZED_CTE},
                filtered_drop_meta AS (
                    SELECT
                        drop_id,
                        COALESCE(network_id, 0) AS network_id,
                        COALESCE(offer_id, 0) AS offer_id
                    FROM normalized_drops
                    {drop_where_sql}
                ),
                real_clicks_raw AS (
                    SELECT
                        to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
                        t.ip,
                        t.job_id,
                        dm.network_id,
                        dm.offer_id
                    FROM tracking_ip_activity t
                    JOIN filtered_drop_meta dm ON dm.drop_id = t.job_id
                    WHERE {click_where_sql}
                      AND NOT EXISTS (
                          SELECT 1 FROM tracking_ip_activity sf
                          WHERE sf.ip = t.ip
                            AND sf.event_type = 'scanner_flag'
                            AND (sf.created_at AT TIME ZONE 'UTC')::date = (t.created_at AT TIME ZONE 'UTC')::date
                      )
                ),
                per_day_ip_offer AS (
                    SELECT day, ip, job_id, network_id, offer_id, COUNT(*)::int AS hits
                    FROM real_clicks_raw
                    GROUP BY day, ip, job_id, network_id, offer_id
                )
                SELECT
                    network_id,
                    offer_id,
                    COALESCE(SUM(hits), 0)::int AS real_clicks,
                    COUNT(*)::int AS daily_unique_clicks,
                    COALESCE(SUM(GREATEST(hits - 1, 0)), 0)::int AS duplicate_clicks
                FROM per_day_ip_offer
                GROUP BY network_id, offer_id
                """
                offer_dup_rows = source_db.query_all(per_offer_sql, drop_params + click_date_params)
                offer_dup_map = {
                    (_i(r.get("network_id")), _i(r.get("offer_id"))): {
                        "real_clicks": _i(r.get("real_clicks")),
                        "daily_unique_clicks": _i(r.get("daily_unique_clicks")),
                        "duplicate_clicks": _i(r.get("duplicate_clicks")),
                    }
                    for r in offer_dup_rows
                }
                for r in rows:
                    dm = offer_dup_map.get((r["network_id"], r["offer_id"]))
                    r["real_clicks"] = dm["real_clicks"] if dm else r["clicks"]
                    r["daily_unique_clicks"] = dm["daily_unique_clicks"] if dm else r["clicks"]
                    r["duplicate_clicks"] = dm["duplicate_clicks"] if dm else 0

                total_real_clicks = sum(_i(x.get("total_clicks")) for x in day_ip_rows)
                daily_unique_ips = len(day_ip_rows)
                same_day_dups = sum(_i(x.get("duplicate_clicks")) for x in day_ip_rows)
                dup_detail_rows = []
                for x in day_ip_rows:
                    dc = _i(x.get("duplicate_clicks"))
                    if dc <= 0:
                        continue
                    fa = x.get("first_click_at")
                    la = x.get("last_click_at")
                    dup_detail_rows.append({
                        "day": str(x.get("day") or ""),
                        "ip": str(x.get("ip") or ""),
                        "network_id": _i(x.get("network_id")),
                        "network_name": str(x.get("network_name") or "Direct / Unknown"),
                        "offer_id": _i(x.get("offer_id")),
                        "offer_name": str(x.get("offer_name") or "Unassigned Offer"),
                        "external_offer_id": str(x.get("external_offer_id") or ""),
                        "geo_code": str(x.get("geo_code") or "XX"),
                        "isp": str(x.get("isp") or "Unknown"),
                        "offers_count": _i(x.get("offers_count")),
                        "total_clicks": _i(x.get("total_clicks")),
                        "duplicate_clicks": dc,
                        "first_click_at": fa.isoformat() if hasattr(fa, "isoformat") else str(fa or ""),
                        "last_click_at": la.isoformat() if hasattr(la, "isoformat") else str(la or ""),
                    })
                duplicate_clicks_payload = {
                    "total_real_clicks": total_real_clicks,
                    "daily_unique_ips": daily_unique_ips,
                    "same_day_duplicates": same_day_dups,
                    "duplicate_ips_count": len(dup_detail_rows),
                    "rows": dup_detail_rows[:250],
                }
            except Exception:
                duplicate_clicks_payload = {
                    "total_real_clicks": 0,
                    "daily_unique_ips": 0,
                    "same_day_duplicates": 0,
                    "duplicate_ips_count": 0,
                    "rows": [],
                }

        return {
            "metric": metric,
            "period": {
                "preset": req.filters.date_preset,
                "from": start.isoformat() if start else None,
                "to": end.isoformat() if end else None,
            },
            "totals": totals,
            "networks_count": len(by_network),
            "offers_count": len(rows),
            "by_network": by_network,
            "rows": rows,
            "duplicate_clicks": duplicate_clicks_payload,
        }

    return source_db.cached("kpi_breakdown_v3", {**req.model_dump(), "metric": metric}, ttl, _compute)


# ── Configs Positive Feedback Analytics ─────────────────────────────────────


def _decode_mime_header(raw: str) -> str:
    txt = str(raw or "").strip()
    if not txt or "=?" not in txt:
        return txt
    parts: list[str] = []
    try:
        for chunk, enc in decode_header(txt):
            if isinstance(chunk, bytes):
                cs = (enc or "utf-8").strip().lower()
                if cs in ("", "unknown-8bit", "x-unknown", "default", "none"):
                    cs = "utf-8"
                try:
                    parts.append(chunk.decode(cs, errors="replace"))
                except (LookupError, UnicodeDecodeError):
                    parts.append(chunk.decode("utf-8", errors="replace"))
            else:
                parts.append(str(chunk))
        return "".join(parts).strip()
    except Exception:
        return txt


def _parse_config_header_fields(raw_headers: str, fallback_from: str, fallback_subject: str) -> dict[str, str]:
    unfolded_lines: list[str] = []
    for ln in str(raw_headers or "").replace("\r\n", "\n").split("\n"):
        if ln and ln[0] in (" ", "\t") and unfolded_lines:
            unfolded_lines[-1] = unfolded_lines[-1] + " " + ln.strip()
        elif ln.strip():
            unfolded_lines.append(ln.strip())

    frm = ""
    subj = ""
    reply_to = ""
    msg_id_pat = ""
    for ln in unfolded_lines:
        low = ln.lower()
        if low.startswith("from:") and not frm:
            frm = _decode_mime_header(ln.split(":", 1)[1].strip())
        elif low.startswith("subject:") and not subj:
            subj = _decode_mime_header(ln.split(":", 1)[1].strip())
        elif low.startswith("reply-to:") and not reply_to:
            reply_to = _decode_mime_header(ln.split(":", 1)[1].strip())
        elif low.startswith("message-id:") and not msg_id_pat:
            msg_id_pat = ln.split(":", 1)[1].strip()

    return {
        "from_line": frm or _decode_mime_header(fallback_from) or "(Dynamic From)",
        "subject_line": subj or _decode_mime_header(fallback_subject) or "(Dynamic Subject)",
        "reply_to": reply_to,
        "message_id_pattern": msg_id_pat,
        "header_line_count": str(len(unfolded_lines)),
    }


def _strip_html_preview(raw_body: str, max_len: int = 200) -> str:
    txt = str(raw_body or "")
    if not txt:
        return ""
    cleaned = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", txt)
    cleaned = re.sub(r"(?s)<[^>]+>", " ", cleaned)
    cleaned = html.unescape(cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) > max_len:
        return cleaned[: max_len - 1].rstrip() + "…"
    return cleaned


def _normalize_domain_tokens(*values: str) -> str:
    seen: set[str] = set()
    out: list[str] = []
    for val in values:
        for part in re.split(r"[\r\n,;]+", str(val or "")):
            tok = part.strip()
            if not tok or tok == "---":
                continue
            low = tok.lower()
            if low not in seen:
                seen.add(low)
                out.append(tok)
    return ", ".join(out)


def get_configs_feedback(req: ConfigsFeedbackRequest) -> dict[str, Any]:
    """Positive feedback analytics grouped by Full Sending Config (Header + Return Path + Body + Redirect Domain) x ISP x VMTA Type."""
    app_cfg = get_all_app_settings()
    ttl = app_cfg["cache_ttl_seconds"]

    def _compute() -> dict[str, Any]:
        start, end, _, _ = resolve_date_range(req.filters)
        # Base scope (global filters + date range) for facet options
        base_where, base_params = build_where_clause(req.filters, start, end)

        # Facets so ISP / VMTA Type / Link Type / Server / Network dropdowns stay populated
        facet_sql = f"""
        {_NORMALIZED_CTE}
        SELECT
            isp,
            vmta_type,
            link_type,
            server_key,
            MIN(server_name) AS server_name,
            COALESCE(network_id, 0) AS network_id,
            MIN(network_name) AS network_name,
            COALESCE(SUM(is_drop_row), 0)::bigint AS drops_count,
            COALESCE(SUM(clicks), 0)::bigint AS clicks,
            COALESCE(SUM(opens), 0)::bigint AS opens,
            COALESCE(SUM(revenue), 0) AS revenue
        FROM normalized_drops
        {base_where}
        GROUP BY isp, vmta_type, link_type, server_key, COALESCE(network_id, 0)
        """
        facet_raw = source_db.query_all(facet_sql, base_params)

        def _rollup_facet(key_field: str, label_field: str | None = None) -> list[dict[str, Any]]:
            acc: dict[str, dict[str, Any]] = {}
            for r in facet_raw:
                k = str(r.get(key_field) or "")
                if not k:
                    continue
                lbl = str(r.get(label_field) or k) if label_field else k
                b = acc.get(k)
                if not b:
                    b = {"value": k, "label": lbl, "drops": 0, "clicks": 0, "opens": 0, "revenue": 0.0}
                    acc[k] = b
                b["drops"] += _i(r.get("drops_count"))
                b["clicks"] += _i(r.get("clicks"))
                b["opens"] += _i(r.get("opens"))
                b["revenue"] += _f(r.get("revenue"))
            out = list(acc.values())
            for x in out:
                x["revenue"] = round(x["revenue"], 2)
            out.sort(key=lambda x: (x["revenue"], x["clicks"], x["opens"], x["drops"]), reverse=True)
            return out

        facets = {
            "isps": _rollup_facet("isp"),
            "vmta_types": _rollup_facet("vmta_type"),
            "link_types": _rollup_facet("link_type"),
            "servers": _rollup_facet("server_key", "server_name"),
            "networks": _rollup_facet("network_id", "network_name"),
        }

        # Apply local Configs Feedback filters on top of global filters
        scoped = req.filters.model_copy(deep=True)
        if req.isp and req.isp.strip():
            scoped.isps = [req.isp.strip()]
        if req.vmta_type and req.vmta_type.strip():
            scoped.vmta_types = [req.vmta_type.strip()]
        if req.link_type and req.link_type.strip():
            scoped.link_types = [req.link_type.strip()]
        if req.server_id and req.server_id.strip():
            scoped.server_ids = [req.server_id.strip()]
        if req.network_id is not None and int(req.network_id) > 0:
            scoped.network_ids = [int(req.network_id)]

        where_sql, params = build_where_clause(scoped, start, end)

        sql = f"""
        {_NORMALIZED_CTE}
        SELECT
            config_hash,
            isp,
            vmta_type,
            link_type,
            MAX(process_mode) AS process_mode,
            MAX(return_path) AS return_path,
            MAX(day) AS last_day,
            MIN(day) AS first_day,
            MAX(drop_id) AS sample_drop_id,
            string_agg(DISTINCT offer_name, ' | ' ORDER BY offer_name) AS offers_list,
            COUNT(DISTINCT offer_id) AS offers_count,
            string_agg(DISTINCT network_name, ', ' ORDER BY network_name) AS networks_list,
            string_agg(DISTINCT server_name, ', ' ORDER BY server_name) AS servers_list,
            string_agg(DISTINCT NULLIF(tracking_domain, ''), ', ') AS tracking_domains,
            string_agg(DISTINCT NULLIF(redirect_domains, ''), chr(10)) AS redirect_domains,
            COALESCE(SUM(is_drop_row), 0)::bigint AS drops_count,
            COALESCE(SUM(received), 0) AS received,
            COALESCE(SUM(delivered), 0) AS delivered,
            COALESCE(SUM(bounced), 0) AS bounced,
            SUM(soft_bounced) AS soft_bounced,
            COALESCE(SUM(unsubs), 0) AS unsubs,
            COALESCE(SUM(opens), 0) AS opens,
            COALESCE(SUM(clicks), 0) AS clicks,
            COALESCE(SUM(conversions), 0) AS conversions,
            COALESCE(SUM(revenue), 0) AS revenue
        FROM normalized_drops
        {where_sql}
        GROUP BY config_hash, isp, vmta_type, link_type
        """
        raw_rows = source_db.query_all(sql, params)

        # Fetch full config payloads (Header + Return Path + Body + Redirect Domain) in one batched lookup
        sample_ids = sorted({_i(r.get("sample_drop_id")) for r in raw_rows if _i(r.get("sample_drop_id")) > 0})
        drop_details: dict[int, dict[str, Any]] = {}
        if sample_ids:
            detail_rows = source_db.query_all(
                """
                SELECT
                    id,
                    COALESCE(subject, '') AS subject,
                    COALESCE(from_name, '') AS from_name,
                    COALESCE(body_html, '') AS body_html,
                    COALESCE(config->>'custom_headers', '') AS custom_headers,
                    COALESCE(TRIM(COALESCE(config->>'from_header', '')), '') AS return_path,
                    COALESCE(TRIM(COALESCE(config->>'redirect_domains', '')), '') AS redirect_domains_raw,
                    COALESCE(TRIM(COALESCE(config->>'placeholders', '')), '') AS placeholders_raw,
                    COALESCE(TRIM(COALESCE(config->>'tracking_domain', '')), '') AS tracking_domain,
                    COALESCE(TRIM(COALESCE(config->>'from_domain', '')), '') AS from_domain,
                    COALESCE(TRIM(COALESCE(config->>'content_type', '')), '') AS content_type,
                    COALESCE(TRIM(COALESCE(config->>'charset', '')), '') AS charset,
                    COALESCE(TRIM(COALESCE(config->>'transfer_encoding', '')), '') AS transfer_encoding,
                    COALESCE(TRIM(COALESCE(config->>'creative', '')), '') AS creative
                FROM mta_processes
                WHERE id = ANY(%s)
                """,
                [sample_ids],
            )
            for dr in detail_rows:
                drop_details[_i(dr.get("id"))] = dr

        mode = (req.feedback_mode or "positive").strip().lower()
        q_search = (req.search or "").strip().lower()

        rows: list[dict[str, Any]] = []
        positive_configs = 0
        revenue_configs = 0
        for r in raw_rows:
            m = compute_metrics(r)
            has_rev = _f(m.get("revenue_exact", 0)) > 0
            has_pos = has_rev or _i(m.get("clicks")) > 0 or _i(m.get("opens")) > 0
            if has_pos:
                positive_configs += 1
            if has_rev:
                revenue_configs += 1

            if mode == "revenue" and not has_rev:
                continue
            if mode == "positive" and not has_pos:
                continue

            sid = _i(r.get("sample_drop_id"))
            dd = drop_details.get(sid) or {}

            raw_hdr = str(dd.get("custom_headers") or "")
            raw_body = str(dd.get("body_html") or "")
            ret_path = str(dd.get("return_path") or r.get("return_path") or "").strip()
            redir_direct = str(dd.get("redirect_domains_raw") or "").strip()
            ph_raw = str(dd.get("placeholders_raw") or "").strip()

            if redir_direct:
                redirect_source = "redirect_domains"
                redir_clean = _normalize_domain_tokens(redir_direct, str(r.get("redirect_domains") or ""))
            elif ph_raw or str(r.get("redirect_domains") or "").strip():
                redirect_source = "placeholders"
                redir_clean = _normalize_domain_tokens(ph_raw, str(r.get("redirect_domains") or ""))
            else:
                redirect_source = "none"
                redir_clean = ""

            track_doms = _normalize_domain_tokens(str(r.get("tracking_domains") or ""), str(dd.get("tracking_domain") or ""))
            ph_clean = _normalize_domain_tokens(ph_raw)

            parsed = _parse_config_header_fields(
                raw_hdr,
                str(dd.get("from_name") or ""),
                str(dd.get("subject") or ""),
            )
            offers_str = str(r.get("offers_list") or "")
            servers_str = str(r.get("servers_list") or "")
            networks_str = str(r.get("networks_list") or "")

            if q_search:
                hay = " ".join([
                    parsed["from_line"],
                    parsed["subject_line"],
                    raw_hdr,
                    ret_path,
                    redir_clean,
                    ph_clean,
                    track_doms,
                    raw_body[:8000],
                    str(r.get("isp") or ""),
                    str(r.get("vmta_type") or ""),
                    str(r.get("link_type") or ""),
                    offers_str,
                    servers_str,
                    networks_str,
                ]).lower()
                if q_search not in hay:
                    continue

            rows.append({
                "config_id": f"{r['config_hash']}:{r['isp']}:{r['vmta_type']}:{r['link_type']}",
                "config_hash": str(r["config_hash"]),
                "isp": str(r.get("isp") or "Unknown"),
                "vmta_type": str(r.get("vmta_type") or "Other / Unset"),
                "link_type": str(r.get("link_type") or "unknown"),
                "process_mode": str(r.get("process_mode") or "unknown"),
                "from_line": parsed["from_line"][:180],
                "subject_line": parsed["subject_line"][:180],
                "reply_to": parsed["reply_to"][:160],
                "message_id_pattern": parsed["message_id_pattern"][:160],
                "return_path": ret_path[:240],
                "content_type": str(dd.get("content_type") or ""),
                "charset": str(dd.get("charset") or ""),
                "transfer_encoding": str(dd.get("transfer_encoding") or ""),
                "creative": str(dd.get("creative") or ""),
                "custom_headers": raw_hdr[:32000],
                "body_html": raw_body[:120000],
                "body_preview": _strip_html_preview(raw_body, 180),
                "body_length": len(raw_body),
                "offers_count": _i(r.get("offers_count")),
                "offers_list": offers_str[:320],
                "networks_list": networks_str[:220],
                "servers_list": servers_str[:220],
                "tracking_domains": track_doms[:400],
                "redirect_domains": redir_clean[:600],
                "placeholders": ph_clean[:400],
                "redirect_source": redirect_source,
                "first_day": r.get("first_day"),
                "last_day": r.get("last_day"),
                "sample_drop_id": sid,
                "has_positive_feedback": has_pos,
                "has_revenue": has_rev,
                **m,
            })

        sort_by = (req.sort_by or "revenue").strip().lower()
        reverse = (req.sort_dir or "desc").strip().lower() != "asc"

        def _skey(item: dict[str, Any]) -> tuple[int, Any]:
            val = item.get(sort_by)
            if val is None:
                return (1, 0) if not reverse else (0, -1e18)
            if isinstance(val, (int, float)):
                return (0, val)
            return (0, str(val).lower())

        rows.sort(key=_skey, reverse=reverse)
        summary = _aggregate_rows_totals(rows)
        cap = max(10, min(int(req.limit or 200), 500))

        return {
            "period": {
                "preset": req.filters.date_preset,
                "from": start.isoformat() if start else None,
                "to": end.isoformat() if end else None,
            },
            "summary": {
                **summary,
                "total_configs": len(raw_rows),
                "positive_configs": positive_configs,
                "revenue_configs": revenue_configs,
                "matched_configs": len(rows),
            },
            "facets": facets,
            "rows": rows[:cap],
        }

    return source_db.cached("configs_feedback", req.model_dump(), ttl, _compute)
