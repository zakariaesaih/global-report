"""Offer Finder & Report-Driven Recommendation Engine for Global Report.

Given a target GEO (country) and optional target ISP, scans all active offers
across all active affiliate networks (including exact-GEO, multi-GEO, regional,
and Worldwide/INTL offers while respecting exclusions like 'NO USA' / 'Non US/CA'),
joins them with historical sending & conversion reports, and ranks every sendable
offer from #1 Best onward with clear data-backed reasons.
"""

from __future__ import annotations

import json
import math
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.source_db import source_db

# ── Country Normalization & Regional Groups ─────────────────────────────────

COUNTRY_NAMES: dict[str, str] = {
    "US": "United States",
    "UK": "United Kingdom",
    "CA": "Canada",
    "AU": "Australia",
    "NZ": "New Zealand",
    "DE": "Germany",
    "AT": "Austria",
    "CH": "Switzerland",
    "FR": "France",
    "BE": "Belgium",
    "NL": "Netherlands",
    "LU": "Luxembourg",
    "SE": "Sweden",
    "NO": "Norway",
    "DK": "Denmark",
    "FI": "Finland",
    "IS": "Iceland",
    "ES": "Spain",
    "IT": "Italy",
    "PT": "Portugal",
    "IE": "Ireland",
    "PL": "Poland",
    "CZ": "Czech Republic",
    "SK": "Slovakia",
    "HU": "Hungary",
    "RO": "Romania",
    "BG": "Bulgaria",
    "GR": "Greece",
    "HR": "Croatia",
    "SI": "Slovenia",
    "EE": "Estonia",
    "LV": "Latvia",
    "LT": "Lithuania",
    "MT": "Malta",
    "CY": "Cyprus",
    "BR": "Brazil",
    "MX": "Mexico",
    "AR": "Argentina",
    "CL": "Chile",
    "CO": "Colombia",
    "PE": "Peru",
    "ZA": "South Africa",
    "JP": "Japan",
    "KR": "South Korea",
    "SG": "Singapore",
    "HK": "Hong Kong",
    "TW": "Taiwan",
    "MY": "Malaysia",
    "TH": "Thailand",
    "PH": "Philippines",
    "ID": "Indonesia",
    "VN": "Vietnam",
    "IN": "India",
    "AE": "United Arab Emirates",
    "SA": "Saudi Arabia",
    "KW": "Kuwait",
    "QA": "Qatar",
    "IL": "Israel",
    "TR": "Turkey",
    "UA": "Ukraine",
    "RS": "Serbia",
    "BA": "Bosnia & Herzegovina",
    "AD": "Andorra",
    "MC": "Monaco",
    "IM": "Isle of Man",
    "GI": "Gibraltar",
    "LI": "Liechtenstein",
    "CW": "Curaçao",
    "PR": "Puerto Rico",
    "GF": "French Guiana",
    "RE": "Réunion",
    "VG": "British Virgin Islands",
}

COUNTRY_ALIASES: dict[str, str] = {
    "GB": "UK",
    "GBR": "UK",
    "UNITED KINGDOM": "UK",
    "GREAT BRITAIN": "UK",
    "ENGLAND": "UK",
    "BRITAIN": "UK",
    "USA": "US",
    "UNITED STATES": "US",
    "UNITED STATES OF AMERICA": "US",
    "AMERICA": "US",
    "GERMANY": "DE",
    "DEUTSCHLAND": "DE",
    "DEU": "DE",
    "AUSTRIA": "AT",
    "SWITZERLAND": "CH",
    "SUISSE": "CH",
    "SCHWEIZ": "CH",
    "FRANCE": "FR",
    "BELGIUM": "BE",
    "BELGIQUE": "BE",
    "NETHERLANDS": "NL",
    "HOLLAND": "NL",
    "THE NETHERLANDS": "NL",
    "LUXEMBOURG": "LU",
    "SWEDEN": "SE",
    "SVERIGE": "SE",
    "NORWAY": "NO",
    "NORGE": "NO",
    "DENMARK": "DK",
    "DANMARK": "DK",
    "FINLAND": "FI",
    "SUOMI": "FI",
    "ICELAND": "IS",
    "SPAIN": "ES",
    "ESPANA": "ES",
    "ITALY": "IT",
    "ITALIA": "IT",
    "PORTUGAL": "PT",
    "IRELAND": "IE",
    "POLAND": "PL",
    "POLSKA": "PL",
    "CANADA": "CA",
    "CAN": "CA",
    "AUSTRALIA": "AU",
    "AUS": "AU",
    "NEW ZEALAND": "NZ",
    "NZL": "NZ",
    "CZECHIA": "CZ",
    "CZECH REPUBLIC": "CZ",
    "SLOVAKIA": "SK",
    "HUNGARY": "HU",
    "ROMANIA": "RO",
    "BULGARIA": "BG",
    "GREECE": "GR",
    "CROATIA": "HR",
    "SLOVENIA": "SI",
    "ESTONIA": "EE",
    "LATVIA": "LV",
    "LITHUANIA": "LT",
    "BRAZIL": "BR",
    "MEXICO": "MX",
    "SOUTH AFRICA": "ZA",
    "JAPAN": "JP",
    "SINGAPORE": "SG",
    "INDIA": "IN",
    "UAE": "AE",
    "UNITED ARAB EMIRATES": "AE",
    "TURKEY": "TR",
}

REGIONAL_GROUPS: dict[str, set[str]] = {
    "DACH": {"DE", "AT", "CH"},
    "NORDIC": {"SE", "NO", "DK", "FI", "IS"},
    "NORDICS": {"SE", "NO", "DK", "FI", "IS"},
    "SCANDI": {"SE", "NO", "DK", "FI", "IS"},
    "BENELUX": {"BE", "NL", "LU"},
    "TIER1": {"US", "CA", "UK", "AU", "NZ"},
    "T1": {"US", "CA", "UK", "AU", "NZ"},
    "ANGLO": {"US", "CA", "UK", "AU", "NZ", "IE"},
    "EU": {
        "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE",
        "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT",
        "RO", "SK", "SI", "ES", "SE", "UK", "CH", "NO",
    },
    "EUROPE": {
        "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE",
        "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT",
        "RO", "SK", "SI", "ES", "SE", "UK", "CH", "NO",
    },
    "LATAM": {"BR", "MX", "AR", "CL", "CO", "PE"},
    "GCC": {"AE", "SA", "KW", "QA"},
}

ISP_DEFAULT_GEO: dict[str, str] = {
    "telia": "SE",
    "t-online": "DE",
    "tonline": "DE",
    "gmx": "DE",
    "arcor": "DE",
    "vodafone": "DE",
    "freenet": "DE",
    "ewetel": "DE",
    "web.de": "DE",
    "bluewin": "CH",
    "sunrise": "CH",
    "talktalk": "UK",
    "btinternet": "UK",
    "sky": "UK",
    "orange": "FR",
    "free": "FR",
    "laposte": "FR",
    "sfr": "FR",
    "alice": "IT",
    "libero": "IT",
    "aon": "AT",
    "iinet": "AU",
    "bigpond": "AU",
    "optus": "AU",
    "xtra": "NZ",
    "kpn": "NL",
    "ziggo": "NL",
    "telenet": "BE",
    "altibox": "NO",
    "online_no": "NO",
    "jubii": "DK",
    "poctza": "PL",
    "poczta": "PL",
    "charter": "US",
    "roadrunner": "US",
    "comcast": "US",
    "cox": "US",
    "att": "US",
    "earthlink": "US",
    "juno": "US",
    "century": "US",
    "windstream": "US",
    "aol": "US",
    "yahoo": "US",
    "shaw": "CA",
    "sympatico": "CA",
    "videotron": "CA",
    "sasktel": "CA",
}

_PAUSED_RE = re.compile(
    r"(?:^\s*[\(\[\*]*\s*(?:paused|cancelled|canceled|inactive|deleted|stopped|offline|"
    r"do\s+not\s+run|suspended|discontinued|disabled|archived|no\s+traffic)\s*[\)\]\*]*(?:\s*[-:|]|\s|$))"
    r"|(?:[\(\[]\s*(?:paused|cancelled|canceled|inactive|deleted|stopped|offline|"
    r"do\s+not\s+run|suspended|discontinued|disabled|archived|no\s+traffic)\s*[\)\]])"
    r"|(?:(?:^|[\s(\[\-*])paused(?:$|[\s)\]\-:*]))"
    r"|(?:\A\s*test\s+offer\s*\Z)",
    re.I,
)
_DEAD_META_STATUSES = frozenset({
    "paused", "inactive", "deleted", "stopped", "disabled", "suspended",
    "cancelled", "canceled", "archived", "rejected", "pending", "expired",
})
_WW_PREFIX_RE = re.compile(
    r"^(?:intl|international|ww|worldwide|global(?:\s+redirect)?|all\s*geos?|multi[\s\-]*geos?)\b",
    re.I,
)
_WW_ANYWHERE_RE = re.compile(
    r"(?:^|[\s\-|(\[])(?:intl|worldwide|all\s+geos?|multi[\s\-]*geos?|\bww\b)(?:$|[\s\-|)\]])",
    re.I,
)
_EXCL_BLOCK_RE = re.compile(
    r"(?:\b(?:non|no|ex|exc|excl|except|excluding)\b\.?\s*[:\-]?\s*)([A-Za-z]{2,15}(?:\s*[/,|&+]\s*[A-Za-z]{2,15})*)",
    re.I,
)
_DESC_ONLY_RE = re.compile(r"\b([A-Z]{2,3})\s+ONLY\b")
_PAYOUT_MODEL_RE = re.compile(r"\b(CPA|CPL|CPS|CPC|DOI|SOI|REVSHARE|REV\s*SHARE|PPS|PPL)\b", re.I)


def normalize_geo(raw: str | None) -> str:
    s = str(raw or "").strip().upper()
    if not s:
        return ""
    s = re.sub(r"[^A-Z ]+", "", s).strip()
    if s in COUNTRY_ALIASES:
        return COUNTRY_ALIASES[s]
    if s in COUNTRY_NAMES:
        return s
    return ""


def _parse_geo_token(tok: str) -> set[str]:
    t = re.sub(r"[^A-Z0-9 ]+", "", str(tok or "").upper()).strip()
    if not t:
        return set()
    t_compact = t.replace(" ", "")
    if t_compact in REGIONAL_GROUPS:
        return set(REGIONAL_GROUPS[t_compact])
    if t in COUNTRY_ALIASES:
        return {COUNTRY_ALIASES[t]}
    if t in COUNTRY_NAMES:
        return {t}
    return set()


def _infer_vertical(db_vertical: str, notes_vertical: str, name: str) -> str:
    for raw in (db_vertical, notes_vertical):
        v = str(raw or "").strip()
        if v and v.lower() not in ("unknown", "none", "uncategorized", "other", "uk", "us", "de", "fr"):
            return v
    low = str(name or "").lower()
    if "casino" in low or "bet" in low or "slots" in low or "spin" in low or "gambl" in low:
        return "Casino/Gambling"
    if "antivirus" in low or "mcafee" in low or "norton" in low or "surfshark" in low or "cloud storage" in low or "vpn" in low or " av " in low:
        return "Antivirus & Software"
    if "[ ecom ]" in low or "ecom" in low or "pillow" in low or "insole" in low or "vacuum" in low or "cooler" in low or "steamer" in low or "sheets" in low:
        return "E-commerce"
    if "[ diet ]" in low or "keto" in low or "glp-1" in low or "slim" in low or "weight" in low:
        return "Diet"
    if "survey" in low or "gift card" in low or "win " in low or "500 euro" in low or "250€" in low or "sweep" in low:
        return "Sweepstakes"
    if "dating" in low or "hookup" in low or "flirt" in low or "milf" in low or "adult" in low:
        return "Dating / Adult"
    if "solar" in low or "window" in low or "roof" in low or "energy" in low or "insurance" in low or "loan" in low or "mortgage" in low:
        return "Home / Finance"
    if "cc submit" in low or "pre-lander" in low:
        return "CC submits"
    return str(db_vertical or notes_vertical or "Uncategorized").strip() or "Uncategorized"


def _strip_leading_tags(name: str) -> str:
    s = str(name or "").strip()
    # Strip repeated leading decorative/status wrappers: **, (PAUSED), [Back Live] -, PAUSED -, [NEW], etc.
    for _ in range(5):
        prev = s
        s = re.sub(r"^[\*\s]+", "", s)
        s = re.sub(r"^(?:\(|\[)?(?:paused|back\s+live|new|hot|exclusive|private|test|old|copy)(?:\)|\])?\s*[\-|:]?\s*", "", s, flags=re.I)
        if s == prev:
            break
    return s.strip()


def parse_offer_geo_and_meta(offer: dict[str, Any]) -> dict[str, Any]:
    """Parse allowed GEOs, worldwide flag, exclusions, payout model, currency & preview_url."""
    name = str(offer.get("name") or "").strip()
    notes_raw = str(offer.get("notes") or "")
    notes_json: dict[str, Any] = {}
    raw_json: dict[str, Any] = {}

    if notes_raw and notes_raw.lstrip().startswith("{"):
        try:
            parsed = json.loads(notes_raw)
            if isinstance(parsed, dict):
                notes_json = parsed
                rj = parsed.get("raw_json")
                if isinstance(rj, dict):
                    raw_json = rj
                elif isinstance(rj, str) and rj.lstrip().startswith("{"):
                    try:
                        rj_p = json.loads(rj)
                        if isinstance(rj_p, dict):
                            raw_json = rj_p
                    except Exception:
                        pass
        except Exception:
            pass

    paused_in_name = bool(_PAUSED_RE.search(name))
    dead_in_notes = False
    for meta_obj in (notes_json, raw_json):
        if isinstance(meta_obj, dict):
            for st_key in ("offer_status", "status", "relationship_status"):
                st_val = str(meta_obj.get(st_key) or "").strip().lower()
                if st_val in _DEAD_META_STATUSES:
                    dead_in_notes = True
                    break
        if dead_in_notes:
            break
    clean_name = _strip_leading_tags(name)

    geos: set[str] = set()
    excluded_geos: set[str] = set()
    is_worldwide = False

    # 1. Extract exclusions anywhere in name (e.g., 'INTL (NO USA)', 'Non US/CA', 'EX US')
    for em in _EXCL_BLOCK_RE.finditer(name):
        chunk = em.group(1)
        # Skip common English phrases like 'No Custom Creatives', 'No Brand', 'No Incent'
        if any(w in chunk.lower() for w in ("custom", "brand", "incent", "rebrok", "adult", "email", "sms", "cap")):
            continue
        parts = re.split(r"[/,|&+\s]+", chunk.strip())
        parsed_excl: set[str] = set()
        all_valid = True
        for p in parts:
            if not p:
                continue
            g = _parse_geo_token(p)
            if g:
                parsed_excl.update(g)
            else:
                all_valid = False
                break
        if all_valid and parsed_excl:
            excluded_geos.update(parsed_excl)

    # 2. Check leading GEO prefix (before first ' - ', ' | ', ' : ', or bracketed [DE])
    # First check bracketed start: [DE] ... or (UK/AU) ...
    bm = re.match(r"^[\(\[]([^)\]]{2,80})[\)\]]\s*[\-|:]?\s*", clean_name)
    lead_candidates: list[str] = []
    if bm:
        lead_candidates.append(bm.group(1).strip())

    # Split on standard offer title delimiters (' - ', ' – ', ' | ', ': ')
    delim_m = re.split(r"\s+[-–—|:]\s+|\s*\|\s*", clean_name, maxsplit=2)
    if delim_m:
        first_seg = delim_m[0].strip()
        # Strip inline exclusion paren from first_seg: "INTL (NO USA)" -> "INTL"
        first_seg_no_paren = re.sub(r"\([^)]*\)", "", first_seg).strip()
        lead_candidates.append(first_seg_no_paren)
        # Also handle "US - " where spaces around hyphen might be missing: "DE-Offer"
        if " " not in first_seg_no_paren and "-" in first_seg_no_paren:
            lead_candidates.append(first_seg_no_paren.split("-", 1)[0].strip())

    for cand in lead_candidates:
        if not cand:
            continue
        if _WW_PREFIX_RE.match(cand):
            is_worldwide = True
            break
        # Try parsing every token in the leading segment as country codes / regional groups
        toks = [t for t in re.split(r"[,/|&+\s]+", cand) if t]
        if not toks or len(toks) > 45:
            continue
        parsed_lead: set[str] = set()
        valid_cnt = 0
        invalid_cnt = 0
        for tok in toks:
            if tok.upper() in ("INTL", "WW", "WORLDWIDE", "GLOBAL"):
                is_worldwide = True
                valid_cnt += 1
                continue
            g = _parse_geo_token(tok)
            if g:
                parsed_lead.update(g)
                valid_cnt += 1
            else:
                invalid_cnt += 1
        if valid_cnt > 0 and invalid_cnt == 0:
            geos.update(parsed_lead)
            break

    # 3. Check worldwide markers anywhere in name if no specific geos found yet
    if not geos and not is_worldwide and _WW_ANYWHERE_RE.search(name):
        is_worldwide = True

    # 4. Check structured Cake/Everflow JSON fields (allowed_countries / description 'US ONLY')
    ac = raw_json.get("allowed_countries") or notes_json.get("allowed_countries") or notes_json.get("countries")
    if isinstance(ac, list):
        for item in ac:
            if isinstance(item, dict):
                code = item.get("country_code") or item.get("code") or item.get("name")
                geos.update(_parse_geo_token(str(code or "")))
            else:
                geos.update(_parse_geo_token(str(item or "")))
    elif isinstance(ac, str) and ac.strip():
        if _WW_PREFIX_RE.match(ac.strip()):
            is_worldwide = True
        else:
            for tok in re.split(r"[,/|&+\s]+", ac.strip()):
                geos.update(_parse_geo_token(tok))

    if not geos and not is_worldwide:
        desc_text = str(raw_json.get("description") or "")
        if desc_text:
            clean_desc = re.sub(r"<[^>]+>", " ", desc_text)
            for dm in _DESC_ONLY_RE.finditer(clean_desc[:600]):
                geos.update(_parse_geo_token(dm.group(1)))

    # 5. Also check if vertical itself was set to a 2-letter country code (e.g. CX3 vertical='UK')
    if not geos and not is_worldwide:
        v_geo = _parse_geo_token(str(offer.get("vertical") or ""))
        if v_geo:
            geos.update(v_geo)

    # Remove any excluded geos from explicit geos set
    geos -= excluded_geos

    # Payout, currency, model, preview_url
    payout_val = float(offer.get("payout") or notes_json.get("payout") or 0.0)
    currency = str(notes_json.get("currency") or raw_json.get("currency_id") or "").strip().upper()
    if not currency:
        rp = str(raw_json.get("payout") or "")
        if "€" in rp:
            currency = "EUR"
        elif "£" in rp:
            currency = "GBP"
        else:
            currency = "USD"

    price_fmt = str(notes_json.get("price_format") or raw_json.get("price_format") or "").strip().upper()
    pm_m = _PAYOUT_MODEL_RE.search(name)
    payout_model = price_fmt or (pm_m.group(1).upper().replace(" ", "") if pm_m else ("CPA" if payout_val > 0 else "Revshare"))
    if payout_model in ("REVSHARE", "REV"):
        payout_model = "Revshare"

    preview_url = str(notes_json.get("preview_url") or raw_json.get("preview_url") or raw_json.get("preview_link") or "").strip()
    vertical = _infer_vertical(str(offer.get("vertical") or ""), str(notes_json.get("vertical_name") or ""), name)

    return {
        "geos": sorted(geos),
        "excluded_geos": sorted(excluded_geos),
        "is_worldwide": is_worldwide,
        "paused_in_name": paused_in_name,
        "dead_in_notes": dead_in_notes,
        "payout": round(payout_val, 2),
        "currency": currency,
        "payout_model": payout_model,
        "preview_url": preview_url,
        "vertical": vertical,
        "has_tracking_url": bool(str(offer.get("tracking_url") or notes_json.get("tracking_url") or "").strip()),
    }


def _resolve_scope_dates(scope: str) -> tuple[date | None, date | None]:
    today = datetime.now(timezone.utc).date()
    sc = str(scope or "all_time").strip().lower()
    if sc == "last_7_days":
        return today - timedelta(days=6), today
    if sc == "last_30_days":
        return today - timedelta(days=29), today
    if sc == "last_90_days":
        return today - timedelta(days=89), today
    return None, None


def _load_active_offers_catalog() -> list[dict[str, Any]]:
    """Load & parse strictly LIVE, sendable active offers across all active affiliate networks (cached).

    Hard-excludes:
      - Inactive / paused / deleted affiliate networks or offers
      - Offers without a live HTTP(S) tracking URL
      - Offers with PAUSED / CANCELLED / DELETED / STOPPED / INACTIVE / DO NOT RUN titles or dead JSON status
      - Offers missing from the latest live sponsor API sync (offer_sync_missing_counts)
      - Offers currently rotated as dead sources (smartlink_rotator_rules) or with open pause alerts
    """
    def _compute() -> list[dict[str, Any]]:
        excluded_ids: set[int] = set()
        for q_sql in (
            "SELECT offer_id AS id FROM offer_sync_missing_counts WHERE consecutive_missing >= 1",
            "SELECT source_offer_id AS id FROM smartlink_rotator_rules WHERE enabled = TRUE",
            "SELECT offer_id AS id FROM offer_pause_alerts WHERE status IN ('open', 'auto_redirected')",
        ):
            try:
                for er in source_db.query_all(q_sql) or []:
                    if er.get("id") is not None:
                        excluded_ids.add(int(er["id"]))
            except Exception:
                pass

        rows = source_db.query_all(
            """
            SELECT
                o.id,
                o.external_offer_id,
                o.name,
                o.network_id,
                COALESCE(an.name, 'Unknown') AS network_name,
                COALESCE(an.platform, '') AS network_platform,
                COALESCE(o.payout, 0)::numeric(12,2) AS payout,
                COALESCE(o.vertical, '') AS vertical,
                COALESCE(o.status, 'active') AS status,
                COALESCE(o.tracking_url, '') AS tracking_url,
                COALESCE(o.notes, '') AS notes,
                o.created_at
            FROM offers o
            JOIN affiliate_networks an ON an.id = o.network_id
            WHERE LOWER(COALESCE(an.status, '')) = 'active'
              AND LOWER(COALESCE(o.status, '')) = 'active'
              AND COALESCE(TRIM(o.tracking_url), '') <> ''
            ORDER BY o.id DESC
            """
        )
        out: list[dict[str, Any]] = []
        for r in rows:
            oid = int(r["id"])
            if oid in excluded_ids:
                continue
            meta = parse_offer_geo_and_meta(r)
            if meta["paused_in_name"] or meta["dead_in_notes"] or not meta["has_tracking_url"]:
                continue
            turl = str(r.get("tracking_url") or "").strip().lower()
            if not (turl.startswith("http://") or turl.startswith("https://")):
                continue
            out.append({
                "offer_id": oid,
                "external_offer_id": str(r.get("external_offer_id") or r["id"]),
                "offer_name": str(r.get("name") or ""),
                "network_id": int(r["network_id"]),
                "network_name": str(r.get("network_name") or "Unknown"),
                "network_platform": str(r.get("network_platform") or ""),
                "payout": meta["payout"],
                "currency": meta["currency"],
                "payout_model": meta["payout_model"],
                "vertical": meta["vertical"],
                "geos": meta["geos"],
                "excluded_geos": meta["excluded_geos"],
                "is_worldwide": meta["is_worldwide"],
                "paused_in_name": False,
                "preview_url": meta["preview_url"],
                "has_tracking_url": True,
                "created_at": r["created_at"].isoformat() if hasattr(r.get("created_at"), "isoformat") else str(r.get("created_at") or ""),
            })
        return out

    return source_db.cached("offer_finder_catalog_v2", {"v": 2}, 60, _compute)


def _new_perf() -> dict[str, Any]:
    return {
        "drops": 0,
        "sent": 0,
        "delivered": 0,
        "bounced": 0,
        "opens": 0,
        "clicks": 0,
        "unsubs": 0,
        "conversions": 0,
        "revenue": 0.0,
        "last_day": "",
    }


def _add_perf(dst: dict[str, Any], row: dict[str, Any]) -> None:
    dst["drops"] += 1
    dst["sent"] += int(row.get("sent") or 0)
    dst["delivered"] += int(row.get("delivered") or 0)
    dst["bounced"] += int(row.get("bounced") or 0)
    dst["opens"] += int(row.get("opens") or 0)
    dst["clicks"] += int(row.get("clicks") or 0)
    dst["unsubs"] += int(row.get("unsubs") or 0)
    dst["conversions"] += int(row.get("conversions") or 0)
    dst["revenue"] += float(row.get("revenue") or 0.0)
    dy = str(row.get("day") or "")
    if dy and dy > dst["last_day"]:
        dst["last_day"] = dy


def _finalize_perf(p: dict[str, Any] | None) -> dict[str, Any]:
    if not p or (p["drops"] == 0 and p["conversions"] == 0 and p["clicks"] == 0 and p["opens"] == 0):
        return {
            "drops": 0,
            "sent": 0,
            "delivered": 0,
            "bounced": 0,
            "opens": 0,
            "clicks": 0,
            "conversions": 0,
            "revenue": 0.0,
            "open_rate": 0.0,
            "click_rate": 0.0,
            "delivery_rate": 0.0,
            "bounce_rate": 0.0,
            "cvr": 0.0,
            "epc": 0.0,
            "ecpm": 0.0,
            "last_day": "",
        }
    sent = max(0, int(p["sent"]))
    deliv = max(0, int(p["delivered"]))
    eff_base = deliv if deliv > 0 else sent
    opens = max(0, int(p["opens"]))
    clicks = max(0, int(p["clicks"]))
    bounced = max(0, int(p["bounced"]))
    conv = max(0, int(p["conversions"]))
    rev = round(float(p["revenue"]), 2)

    return {
        "drops": int(p["drops"]),
        "sent": sent,
        "delivered": deliv,
        "bounced": bounced,
        "opens": opens,
        "clicks": clicks,
        "conversions": conv,
        "revenue": rev,
        "open_rate": round((opens / eff_base) * 100.0, 2) if eff_base > 0 else 0.0,
        "click_rate": round((clicks / eff_base) * 100.0, 3) if eff_base > 0 else 0.0,
        "delivery_rate": round((deliv / sent) * 100.0, 2) if sent > 0 else 0.0,
        "bounce_rate": round((bounced / sent) * 100.0, 2) if sent > 0 else 0.0,
        "cvr": round((conv / clicks) * 100.0, 2) if clicks > 0 else 0.0,
        "epc": round(rev / clicks, 4) if clicks > 0 else 0.0,
        "ecpm": round((rev / eff_base) * 1000.0, 3) if eff_base > 0 else 0.0,
        "last_day": p["last_day"],
    }


def _load_report_history(scope: str) -> dict[str, Any]:
    """Load aggregated report evidence from mta_processes + tracking + sponsor_conversions."""
    start, end = _resolve_scope_dates(scope)
    ckey = f"offer_finder_hist_v1:{scope}:{start}:{end}"

    def _compute() -> dict[str, Any]:
        ev_where = ["1=1"]
        conv_where = ["1=1"]
        p_where = ["COALESCE(p.process_type, 'drop') = 'drop'"]
        params: list[Any] = []

        if start and end:
            ev_where.append("(created_at AT TIME ZONE 'UTC')::date BETWEEN %s AND %s")
            params.extend([start.isoformat(), end.isoformat()])
            conv_where.append("(created_at AT TIME ZONE 'UTC')::date BETWEEN %s AND %s")
            params.extend([start.isoformat(), end.isoformat()])
            p_where.append("((p.created_at AT TIME ZONE 'UTC')::date BETWEEN %s AND %s OR ev.job_id IS NOT NULL OR cv.job_id IS NOT NULL)")
            params.extend([start.isoformat(), end.isoformat()])

        sql = f"""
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
            to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
            COALESCE(NULLIF(TRIM(p.config->>'isps'), ''), NULLIF(TRIM(dl.isp_name), ''), 'Unknown') AS isp,
            p.offer_id,
            o.network_id,
            COALESCE(an.name, 'Unknown') AS network_name,
            COALESCE(NULLIF(TRIM(o.vertical), ''), '') AS offer_vertical,
            COALESCE(o.name, '') AS offer_name,
            COALESCE(dl.countries, '') AS list_countries,
            COALESCE(p.sent, 0)::bigint AS sent,
            COALESCE(p.delivered, 0)::bigint AS delivered,
            COALESCE(p.bounced, 0)::bigint AS bounced,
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
        WHERE {' AND '.join(p_where)}
        ORDER BY p.id DESC
        """
        drops = source_db.query_all(sql, params if params else None)

        if start and end:
            s_iso, e_iso = start.isoformat(), end.isoformat()
            for d in drops:
                dy = str(d.get("day") or "")
                if dy < s_iso or dy > e_iso:
                    d["sent"] = 0
                    d["delivered"] = 0
                    d["bounced"] = 0

        # Also capture orphan sponsor_conversions (if job_id was NULL)
        orphan_cv_where = ["job_id IS NULL", "offer_id IS NOT NULL"]
        orphan_params: list[Any] = []
        if start and end:
            orphan_cv_where.append("(created_at AT TIME ZONE 'UTC')::date BETWEEN %s AND %s")
            orphan_params.extend([start.isoformat(), end.isoformat()])
        orphan_convs = source_db.query_all(
            f"""
            SELECT offer_id, COUNT(*)::bigint AS conversions, COALESCE(SUM(payout), 0)::numeric(14,4) AS revenue
            FROM sponsor_conversions
            WHERE {' AND '.join(orphan_cv_where)}
            GROUP BY offer_id
            """,
            orphan_params if orphan_params else None,
        )

        offer_isp: dict[tuple[int, str], dict[str, Any]] = {}
        offer_geo: dict[tuple[int, str], dict[str, Any]] = {}
        offer_global: dict[int, dict[str, Any]] = {}
        offer_isps_map: dict[int, dict[str, dict[str, Any]]] = {}
        vertical_isp: dict[tuple[str, str], dict[str, Any]] = {}
        vertical_global: dict[str, dict[str, Any]] = {}
        network_isp: dict[tuple[int, str], dict[str, Any]] = {}
        network_global: dict[int, dict[str, Any]] = {}
        isp_totals: dict[str, dict[str, Any]] = {}
        isp_display: dict[str, str] = {}

        for d in drops:
            isp_raw = str(d.get("isp") or "Unknown").strip() or "Unknown"
            isp_low = isp_raw.lower()
            isp_display.setdefault(isp_low, isp_raw)

            itot = isp_totals.setdefault(isp_low, _new_perf())
            _add_perf(itot, d)

            oid = int(d["offer_id"]) if d.get("offer_id") is not None else 0
            nid = int(d["network_id"]) if d.get("network_id") is not None else 0
            vert = _infer_vertical(str(d.get("offer_vertical") or ""), "", str(d.get("offer_name") or ""))
            vert_low = vert.lower()

            # Infer GEO(s) for this drop from list_countries + ISP default geo
            drop_geos: set[str] = set()
            lc = str(d.get("list_countries") or "").strip()
            if lc and lc.lower() != "other":
                for p in re.split(r"[,/|;]+", lc):
                    g = normalize_geo(p)
                    if g:
                        drop_geos.add(g)
            isp_g = ISP_DEFAULT_GEO.get(isp_low)
            if isp_g:
                drop_geos.add(isp_g)

            if oid > 0:
                _add_perf(offer_isp.setdefault((oid, isp_low), _new_perf()), d)
                _add_perf(offer_global.setdefault(oid, _new_perf()), d)
                _add_perf(offer_isps_map.setdefault(oid, {}).setdefault(isp_raw, _new_perf()), d)
                for dg in drop_geos:
                    _add_perf(offer_geo.setdefault((oid, dg), _new_perf()), d)

            if vert_low and vert_low != "uncategorized":
                _add_perf(vertical_isp.setdefault((vert_low, isp_low), _new_perf()), d)
                _add_perf(vertical_global.setdefault(vert_low, _new_perf()), d)

            if nid > 0:
                _add_perf(network_isp.setdefault((nid, isp_low), _new_perf()), d)
                _add_perf(network_global.setdefault(nid, _new_perf()), d)

        for oc in orphan_convs:
            oid = int(oc["offer_id"])
            gperf = offer_global.setdefault(oid, _new_perf())
            gperf["conversions"] += int(oc.get("conversions") or 0)
            gperf["revenue"] += float(oc.get("revenue") or 0.0)

        return {
            "offer_isp": offer_isp,
            "offer_geo": offer_geo,
            "offer_global": offer_global,
            "offer_isps_map": offer_isps_map,
            "vertical_isp": vertical_isp,
            "vertical_global": vertical_global,
            "network_isp": network_isp,
            "network_global": network_global,
            "isp_totals": isp_totals,
            "isp_display": isp_display,
        }

    return source_db.cached("offer_finder_hist_v1", {"scope": scope, "start": str(start), "end": str(end)}, 60, _compute)


# ── Public API: Options & Search ────────────────────────────────────────────


class OfferFinderRequest(BaseModel):
    geo: str = Field(..., min_length=2, max_length=60)
    isp: str = ""
    scope: Literal["all_time", "last_90_days", "last_30_days", "last_7_days"] = "all_time"
    include_worldwide: bool = True
    exclude_paused_name: bool = True
    network_ids: list[int] = Field(default_factory=list)
    vertical: str = ""
    search: str = ""
    min_payout: float | None = None


def get_offer_finder_options() -> dict[str, Any]:
    """Return available GEOs (with offer counts), ISPs (with report stats & default GEO), networks & verticals."""
    catalog = _load_active_offers_catalog()
    hist = _load_report_history("all_time")

    geo_exact: dict[str, int] = {}
    geo_multi: dict[str, int] = {}
    worldwide_total = 0
    net_counts: dict[int, dict[str, Any]] = {}
    vert_counts: dict[str, int] = {}

    for o in catalog:
        if o["paused_in_name"]:
            continue
        nid = o["network_id"]
        nc = net_counts.setdefault(nid, {"id": nid, "name": o["network_name"], "platform": o["network_platform"], "offer_count": 0})
        nc["offer_count"] += 1
        v = o["vertical"] or "Uncategorized"
        vert_counts[v] = vert_counts.get(v, 0) + 1

        if o["is_worldwide"]:
            worldwide_total += 1
        elif len(o["geos"]) == 1:
            g = o["geos"][0]
            geo_exact[g] = geo_exact.get(g, 0) + 1
        elif len(o["geos"]) > 1:
            for g in o["geos"]:
                geo_multi[g] = geo_multi.get(g, 0) + 1

    # Include all GEOs that have offers or are core Tier-1/EU GEOs
    all_geo_codes = set(geo_exact.keys()) | set(geo_multi.keys()) | {
        "US", "UK", "DE", "SE", "FR", "AU", "CA", "CH", "NL", "NO", "BE", "AT", "ES", "IT", "DK", "FI", "PL", "NZ", "IE",
    }
    geos_list = []
    for code in all_geo_codes:
        ex_c = geo_exact.get(code, 0)
        mu_c = geo_multi.get(code, 0)
        geos_list.append({
            "code": code,
            "name": COUNTRY_NAMES.get(code, code),
            "exact_count": ex_c,
            "multi_count": mu_c,
            "direct_count": ex_c + mu_c,
            "worldwide_count": worldwide_total,
            "total_available": ex_c + mu_c + worldwide_total,
        })
    geos_list.sort(key=lambda x: (-x["direct_count"], x["name"]))

    # ISPs: merge source `isps` table + all ISPs seen in drops
    isp_rows = source_db.query_all("SELECT id, name FROM isps ORDER BY name ASC")
    isp_seen: dict[str, dict[str, Any]] = {}
    for ir in isp_rows:
        nm = str(ir.get("name") or "").strip()
        if not nm:
            continue
        low = nm.lower()
        p = _finalize_perf(hist["isp_totals"].get(low))
        isp_seen[low] = {
            "isp": nm,
            "default_geo": ISP_DEFAULT_GEO.get(low, ""),
            "drops": p["drops"],
            "sent": p["sent"],
            "conversions": p["conversions"],
            "revenue": p["revenue"],
        }
    for low, disp in hist["isp_display"].items():
        if low not in isp_seen and low != "unknown":
            p = _finalize_perf(hist["isp_totals"].get(low))
            isp_seen[low] = {
                "isp": disp,
                "default_geo": ISP_DEFAULT_GEO.get(low, ""),
                "drops": p["drops"],
                "sent": p["sent"],
                "conversions": p["conversions"],
                "revenue": p["revenue"],
            }

    isps_list = sorted(isp_seen.values(), key=lambda x: (-x["revenue"], -x["sent"], x["isp"].lower()))
    networks_list = sorted(net_counts.values(), key=lambda x: (-x["offer_count"], x["name"].lower()))
    verticals_list = [
        {"vertical": k, "offer_count": v}
        for k, v in sorted(vert_counts.items(), key=lambda kv: (-kv[1], kv[0].lower()))
    ]

    return {
        "total_active_offers": len(catalog),
        "worldwide_count": worldwide_total,
        "geos": geos_list,
        "isps": isps_list,
        "networks": networks_list,
        "verticals": verticals_list,
    }


def search_and_recommend_offers(req: OfferFinderRequest) -> dict[str, Any]:
    """Find all sendable offers for (geo, isp) across all networks and rank #1, #2, #3... from report history."""
    geo = normalize_geo(req.geo)
    if not geo:
        # Fallback: allow direct 2-letter upper code if not in dictionary
        raw_g = re.sub(r"[^A-Z]+", "", str(req.geo or "").upper())
        geo = raw_g[:2] if len(raw_g) == 2 else ""
    if not geo:
        return {"error": f"Unrecognized GEO '{req.geo}'. Use a 2-letter country code like US, DE, UK, SE, FR, AU."}

    isp_raw = str(req.isp or "").strip()
    isp_low = "" if isp_raw.lower() in ("", "all", "all isps", "any") else isp_raw.lower()
    net_filter = {int(x) for x in (req.network_ids or []) if str(x).isdigit()}
    vert_filter = str(req.vertical or "").strip().lower()
    search_q = str(req.search or "").strip().lower()

    catalog = _load_active_offers_catalog()
    hist = _load_report_history(req.scope)

    # Compute ISP baseline & vertical/network benchmarks
    isp_base = _finalize_perf(hist["isp_totals"].get(isp_low)) if isp_low else None

    # Build vertical insights on selected ISP (or global if no ISP / no ISP data)
    vert_scores: dict[str, dict[str, Any]] = {}
    vert_insights_raw: list[dict[str, Any]] = []
    all_verts = {v for v, _ in hist["vertical_isp"].keys()} | set(hist["vertical_global"].keys())
    for vlow in all_verts:
        vp_isp = _finalize_perf(hist["vertical_isp"].get((vlow, isp_low))) if isp_low else _finalize_perf(None)
        vp_glob = _finalize_perf(hist["vertical_global"].get(vlow))
        # Normalized vertical affinity score 0..20
        score_v = 0.0
        source_lbl = ""
        if vp_isp["revenue"] > 0:
            score_v = min(20.0, 10.0 + math.log1p(vp_isp["revenue"]) * 1.4 + min(4.0, vp_isp["ecpm"] * 4.0))
            source_lbl = f"isp_rev"
        elif vp_isp["clicks"] >= 10:
            score_v = min(13.0, 5.0 + min(6.0, vp_isp["click_rate"] * 3.0) + min(2.0, vp_isp["open_rate"] * 0.15))
            source_lbl = "isp_eng"
        elif vp_glob["revenue"] > 0:
            score_v = min(14.0, 6.0 + math.log1p(vp_glob["revenue"]) * 1.1 + min(3.0, vp_glob["ecpm"] * 3.0))
            source_lbl = "global_rev"
        elif vp_glob["clicks"] >= 20:
            score_v = min(8.0, 3.0 + min(4.0, vp_glob["click_rate"] * 2.0))
            source_lbl = "global_eng"
        vert_scores[vlow] = {
            "score": round(score_v, 2),
            "source": source_lbl,
            "isp_perf": vp_isp,
            "global_perf": vp_glob,
        }
        if vp_isp["drops"] > 0 or vp_glob["revenue"] > 0:
            vert_insights_raw.append({
                "vertical": vlow.title(),
                "vertical_key": vlow,
                "score": round(score_v, 1),
                "isp_drops": vp_isp["drops"],
                "isp_sent": vp_isp["sent"],
                "isp_clicks": vp_isp["clicks"],
                "isp_conversions": vp_isp["conversions"],
                "isp_revenue": vp_isp["revenue"],
                "isp_ecpm": vp_isp["ecpm"],
                "isp_ctr": vp_isp["click_rate"],
                "global_conversions": vp_glob["conversions"],
                "global_revenue": vp_glob["revenue"],
                "global_ecpm": vp_glob["ecpm"],
            })
    vert_insights_raw.sort(key=lambda x: (-x["isp_revenue"], -x["global_revenue"], -x["isp_clicks"], -x["score"]))

    # Network affinity scores 0..10
    net_scores: dict[int, dict[str, Any]] = {}
    all_nids = {nid for nid, _ in hist["network_isp"].keys()} | set(hist["network_global"].keys())
    for nid in all_nids:
        np_isp = _finalize_perf(hist["network_isp"].get((nid, isp_low))) if isp_low else _finalize_perf(None)
        np_glob = _finalize_perf(hist["network_global"].get(nid))
        score_n = 0.0
        if np_isp["revenue"] > 0:
            score_n = min(10.0, 5.0 + math.log1p(np_isp["revenue"]) * 0.8)
        elif np_isp["clicks"] >= 10:
            score_n = min(6.0, 2.5 + min(3.5, np_isp["click_rate"] * 1.5))
        elif np_glob["revenue"] > 0:
            score_n = min(7.0, 3.0 + math.log1p(np_glob["revenue"]) * 0.6)
        net_scores[nid] = {"score": round(score_n, 2), "isp_perf": np_isp, "global_perf": np_glob}

    # Filter & score every matching offer
    matched_offers: list[dict[str, Any]] = []
    exact_cnt = 0
    multi_cnt = 0
    ww_cnt = 0
    hist_only_cnt = 0
    net_breakdown_map: dict[int, dict[str, Any]] = {}

    for o in catalog:
        oid = o["offer_id"]
        if o["paused_in_name"]:
            continue
        if net_filter and o["network_id"] not in net_filter:
            continue
        if vert_filter and o["vertical"].lower() != vert_filter:
            continue
        if req.min_payout is not None and o["payout"] < float(req.min_payout):
            continue
        if search_q:
            hay = f"{o['offer_name']} {o['external_offer_id']} {o['network_name']} {o['vertical']}".lower()
            if search_q not in hay:
                continue

        # Determine GEO match
        match_type = ""
        if geo in o["excluded_geos"]:
            continue
        if geo in o["geos"]:
            match_type = "exact" if len(o["geos"]) == 1 else "multi"
        elif o["is_worldwide"] and req.include_worldwide:
            match_type = "worldwide"
        else:
            # Check if this offer already has sending/conversion history for this exact GEO or ISP!
            has_geo_h = (oid, geo) in hist["offer_geo"]
            has_isp_h = bool(isp_low) and (oid, isp_low) in hist["offer_isp"]
            if (has_geo_h or has_isp_h) and not o["geos"]:
                match_type = "history_match"
            else:
                continue

        if match_type == "exact":
            exact_cnt += 1
        elif match_type == "multi":
            multi_cnt += 1
        elif match_type == "worldwide":
            ww_cnt += 1
        else:
            hist_only_cnt += 1

        p_isp = _finalize_perf(hist["offer_isp"].get((oid, isp_low))) if isp_low else _finalize_perf(None)
        p_geo = _finalize_perf(hist["offer_geo"].get((oid, geo)))
        p_glob = _finalize_perf(hist["offer_global"].get(oid))

        # Best ISPs where this offer worked historically
        best_isps_raw = hist["offer_isps_map"].get(oid) or {}
        best_isps = []
        for iname, ipf in best_isps_raw.items():
            fp = _finalize_perf(ipf)
            best_isps.append({
                "isp": iname,
                "revenue": fp["revenue"],
                "conversions": fp["conversions"],
                "clicks": fp["clicks"],
                "delivered": fp["delivered"],
                "ecpm": fp["ecpm"],
            })
        best_isps.sort(key=lambda x: (-x["revenue"], -x["conversions"], -x["clicks"]))

        # Effective primary performance (when "All ISPs" is chosen, use GEO/Global as primary)
        prim = p_isp if isp_low else (p_geo if p_geo["drops"] > 0 else p_glob)
        vinfo = vert_scores.get(o["vertical"].lower()) or {"score": 0.0, "source": "", "isp_perf": _finalize_perf(None), "global_perf": _finalize_perf(None)}
        ninfo = net_scores.get(o["network_id"]) or {"score": 0.0, "isp_perf": _finalize_perf(None), "global_perf": _finalize_perf(None)}

        # Geo exactness bonus
        geo_bonus = 10.0 if match_type == "exact" else (6.5 if match_type == "multi" else (4.0 if match_type == "history_match" else 3.0))
        # Payout score (0..10, log-scaled; revshare gets neutral 4.5)
        if o["payout"] > 0:
            payout_bonus = min(10.0, math.log1p(o["payout"]) * 2.1)
        elif o["payout_model"] == "Revshare":
            payout_bonus = 4.5
        else:
            payout_bonus = 1.0

        reasons: list[str] = []
        tier = "available"
        score = 0.0

        if prim["revenue"] > 0 or prim["conversions"] > 0:
            # TIER 1: PROVEN WINNER ON TARGET ISP (or target GEO if All ISPs)
            tier = "proven_winner"
            rev_pts = min(15.0, math.log1p(prim["revenue"]) * 2.2)
            ecpm_pts = min(7.0, prim["ecpm"] * 4.0)
            ctr_pts = min(3.0, prim["click_rate"] * 1.5)
            score = min(100.0, 75.0 + rev_pts + ecpm_pts + ctr_pts)
            lbl_target = isp_raw if isp_low else f"{geo}"
            reasons.append(f"Proven winner on {lbl_target}: ${prim['revenue']:,.2f} rev · {prim['conversions']} conv")
            if prim["ecpm"] > 0:
                reasons.append(f"${prim['ecpm']:.2f} eCPM · {prim['click_rate']:.2f}% CTR")
        elif p_glob["revenue"] > 0 or p_glob["conversions"] > 0:
            # TIER 2: PROVEN WINNER ON OTHER ISPs
            tier = "proven_elsewhere"
            same_geo_boost = 5.0 if p_geo["revenue"] > 0 else 0.0
            rev_pts = min(12.0, math.log1p(p_glob["revenue"]) * 1.8)
            ecpm_pts = min(5.0, p_glob["ecpm"] * 3.0)
            score = min(84.0, 56.0 + same_geo_boost + rev_pts + ecpm_pts + (vinfo["score"] * 0.25) + (geo_bonus * 0.3))
            top_other = best_isps[0]["isp"] if best_isps else "other ISPs"
            reasons.append(f"Proven on {top_other}: ${p_glob['revenue']:,.2f} rev · {p_glob['conversions']} conv")
            if isp_low and p_isp["drops"] == 0:
                reasons.append(f"Untested on {isp_raw} yet — high upside")
        elif prim["clicks"] >= 10 or (prim["opens"] >= 50 and prim["open_rate"] >= 3.0):
            # TIER 3: TESTED WITH ENGAGEMENT (NO CONV YET)
            if prim["sent"] >= 15000 and prim["conversions"] == 0 and prim["click_rate"] < 0.15:
                # High volume sent with weak engagement & 0 conversions -> deprioritize slightly
                tier = "available"
                score = max(12.0, 26.0 - min(12.0, prim["sent"] / 15000.0) + geo_bonus * 0.4)
                reasons.append(f"Sent {prim['sent']:,} with 0 conv ({prim['click_rate']:.2f}% CTR)")
            else:
                tier = "high_engagement"
                eng_pts = min(12.0, prim["click_rate"] * 4.5 + prim["open_rate"] * 0.35)
                score = min(64.0, 44.0 + eng_pts + vinfo["score"] * 0.35 + geo_bonus * 0.3)
                reasons.append(f"Strong engagement: {prim['clicks']:,} clicks ({prim['click_rate']:.2f}% CTR)")
        elif vinfo["score"] >= 6.0 or ninfo["score"] >= 4.0:
            # TIER 4: SMART UNTESTED PICK (matches winning vertical & network on this ISP!)
            tier = "smart_pick"
            score = min(57.0, 20.0 + vinfo["score"] + ninfo["score"] + geo_bonus + payout_bonus * 0.7)
            if vinfo["score"] >= 6.0:
                vp_ref = vinfo["isp_perf"] if vinfo["source"].startswith("isp") else vinfo["global_perf"]
                where_txt = f"on {isp_raw}" if vinfo["source"].startswith("isp") and isp_low else "in your reports"
                if vp_ref["revenue"] > 0:
                    reasons.append(f"Winning vertical {where_txt}: {o['vertical']} (${vp_ref['revenue']:,.0f} rev)")
                else:
                    reasons.append(f"High-CTR vertical {where_txt}: {o['vertical']} ({vp_ref['click_rate']:.2f}% CTR)")
            if ninfo["score"] >= 4.0:
                reasons.append(f"Proven network: {o['network_name']}")
        else:
            # TIER 5: GENERAL ELIGIBLE CATALOG OFFER
            tier = "available"
            score = min(38.0, 10.0 + geo_bonus + payout_bonus + vinfo["score"] * 0.6 + ninfo["score"] * 0.5)

        # Penalize offers that were heavily sent on this ISP with 0 conversions & 0 clicks
        if isp_low and p_isp["sent"] >= 10000 and p_isp["conversions"] == 0 and p_isp["clicks"] < 5:
            score = max(5.0, score - 14.0)
            tier = "available"
            reasons.append(f"Tested on {isp_raw} ({p_isp['sent']:,} sent, 0 conv)")

        # Add clean geo & payout context reasons
        if match_type == "exact":
            reasons.append(f"Exact {geo} geo")
        elif match_type == "multi":
            reasons.append(f"Multi-GEO ({len(o['geos'])} countries incl. {geo})")
        elif match_type == "worldwide":
            excl_note = f" (ex {', '.join(o['excluded_geos'])})" if o["excluded_geos"] else ""
            reasons.append(f"Worldwide / INTL{excl_note}")

        if o["payout"] > 0 and len(reasons) < 4:
            cur_sym = "€" if o["currency"] == "EUR" else ("£" if o["currency"] == "GBP" else "$")
            reasons.append(f"{cur_sym}{o['payout']:g} {o['payout_model']}")
        elif o["payout_model"] == "Revshare" and len(reasons) < 4:
            reasons.append("Revshare")

        if o["paused_in_name"]:
            score = max(1.0, score - 18.0)
            reasons.append("Marked PAUSED in title")

        score = round(max(0.0, min(100.0, score)), 1)

        rec_row = {
            "rank": 0,
            "score": score,
            "tier": tier,
            "match_type": match_type,
            "offer_id": oid,
            "external_offer_id": o["external_offer_id"],
            "offer_name": o["offer_name"],
            "network_id": o["network_id"],
            "network_name": o["network_name"],
            "network_platform": o["network_platform"],
            "vertical": o["vertical"],
            "payout": o["payout"],
            "currency": o["currency"],
            "payout_model": o["payout_model"],
            "geos": o["geos"],
            "excluded_geos": o["excluded_geos"],
            "is_worldwide": o["is_worldwide"],
            "paused_in_name": o["paused_in_name"],
            "preview_url": o["preview_url"],
            "has_tracking_url": o["has_tracking_url"],
            "isp_perf": p_isp,
            "geo_perf": p_geo,
            "global_perf": p_glob,
            "best_isps": best_isps[:4],
            "reasons": reasons[:4],
        }
        matched_offers.append(rec_row)

        nb = net_breakdown_map.setdefault(o["network_id"], {
            "network_id": o["network_id"],
            "network_name": o["network_name"],
            "platform": o["network_platform"],
            "total": 0,
            "exact": 0,
            "multi": 0,
            "worldwide": 0,
            "proven": 0,
            "top_score": 0.0,
        })
        nb["total"] += 1
        if match_type == "exact":
            nb["exact"] += 1
        elif match_type == "multi":
            nb["multi"] += 1
        elif match_type == "worldwide":
            nb["worldwide"] += 1
        if tier in ("proven_winner", "proven_elsewhere"):
            nb["proven"] += 1
        if score > nb["top_score"]:
            nb["top_score"] = score

    # Final deterministic rank ordering:
    # 1. Score desc  2. Primary ISP/GEO revenue desc  3. Global revenue desc  4. Payout desc  5. Offer ID desc
    matched_offers.sort(
        key=lambda x: (
            -x["score"],
            -(x["isp_perf"]["revenue"] if isp_low else x["geo_perf"]["revenue"]),
            -x["global_perf"]["revenue"],
            -x["isp_perf"]["clicks"],
            -x["payout"],
            -x["offer_id"],
        )
    )
    for idx, item in enumerate(matched_offers, 1):
        item["rank"] = idx

    proven_on_isp_cnt = sum(1 for x in matched_offers if x["tier"] == "proven_winner")
    proven_elsewhere_cnt = sum(1 for x in matched_offers if x["tier"] == "proven_elsewhere")
    smart_pick_cnt = sum(1 for x in matched_offers if x["tier"] == "smart_pick")
    high_eng_cnt = sum(1 for x in matched_offers if x["tier"] == "high_engagement")

    network_breakdown = sorted(net_breakdown_map.values(), key=lambda x: (-x["proven"], -x["total"], x["network_name"]))

    return {
        "ok": True,
        "query": {
            "geo": geo,
            "geo_name": COUNTRY_NAMES.get(geo, geo),
            "isp": isp_raw if isp_low else "All ISPs",
            "isp_key": isp_low,
            "scope": req.scope,
            "include_worldwide": req.include_worldwide,
            "exclude_paused_name": req.exclude_paused_name,
        },
        "summary": {
            "total_matching": len(matched_offers),
            "exact_geo_count": exact_cnt,
            "multi_geo_count": multi_cnt,
            "worldwide_count": ww_cnt,
            "history_match_count": hist_only_cnt,
            "proven_on_isp_count": proven_on_isp_cnt,
            "proven_elsewhere_count": proven_elsewhere_cnt,
            "high_engagement_count": high_eng_cnt,
            "smart_pick_count": smart_pick_cnt,
            "networks_count": len(network_breakdown),
            "top_vertical": vert_insights_raw[0]["vertical"] if vert_insights_raw else "",
            "isp_baseline": isp_base,
        },
        "top_recommendations": matched_offers[:5],
        "network_breakdown": network_breakdown,
        "vertical_insights": vert_insights_raw[:8],
        "offers": matched_offers,
    }
