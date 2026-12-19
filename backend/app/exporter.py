"""CSV and formatted Excel (.xlsx) export generators respecting active filters and grouping."""

from __future__ import annotations

import csv
import io
from datetime import datetime, timezone
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from app.analytics import DIMENSIONS

_METRIC_COLUMNS = [
    ("drops_count", "Drops"),
    ("received", "Received"),
    ("delivered", "Delivered"),
    ("hard_bounces", "Hard Bounces"),
    ("bounced", "Bounced"),
    ("unsubs", "Unsubscribes"),
    ("opens", "Opens"),
    ("clicks", "Clicks"),
    ("conversions", "Conversions"),
    ("revenue", "Revenue ($)"),
    ("epc", "EPC ($)"),
    ("ecpm", "eCPM ($)"),
    ("delivery_rate", "Delivery Rate (%)"),
    ("open_rate", "Open Rate (%)"),
    ("click_rate", "Click Rate (%)"),
    ("ctor", "CTOR (%)"),
    ("conversion_rate", "Conv Rate (%)"),
    ("bounce_rate", "Bounce Rate (%)"),
]


def _fmt_val(v: Any) -> Any:
    return "N/A" if v is None else v


def generate_csv_bytes(report: dict[str, Any]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    dims = report["group_by"]
    headers = [DIMENSIONS[d]["display"] for d in dims] + [label for _, label in _METRIC_COLUMNS]
    writer.writerow(headers)

    for row in report["rows"]:
        vals = [row.get(d, "") for d in dims] + [_fmt_val(row.get(k)) for k, _ in _METRIC_COLUMNS]
        writer.writerow(vals)

    # Summary footer rows (SUM, AVG, MAX)
    totals = report.get("totals") or {}
    for label, key in (("SUM TOTAL", "sum"), ("AVG TOTAL", "avg"), ("MAX TOTAL", "max")):
        t = totals.get(key) or {}
        dim_cells = [label] + [""] * (len(dims) - 1)
        writer.writerow(dim_cells + [_fmt_val(t.get(k)) for k, _ in _METRIC_COLUMNS])

    return buf.getvalue().encode("utf-8-sig")


def generate_xlsx_bytes(report: dict[str, Any], filters_summary: dict[str, Any] | None = None) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Report Data"

    dims = report["group_by"]
    headers = [DIMENSIONS[d]["display"] for d in dims] + [label for _, label in _METRIC_COLUMNS]

    # Styles
    header_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    sum_fill = PatternFill(start_color="DCFCE7", end_color="DCFCE7", fill_type="solid")
    sum_font = Font(name="Calibri", size=10, bold=True, color="166534")
    avg_fill = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
    avg_font = Font(name="Calibri", size=10, bold=True, color="334155")
    thin_border = Border(
        bottom=Side(style="thin", color="E2E8F0"),
        right=Side(style="thin", color="F1F5F9"),
    )

    # Title banner
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=len(headers))
    title_cell = ws.cell(row=1, column=1, value=f"Global Report — Grouped by {' → '.join(DIMENSIONS[d]['display'] for d in dims)}")
    title_cell.font = Font(name="Calibri", size=14, bold=True, color="0F172A")

    period = report.get("period") or {}
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=len(headers))
    sub_cell = ws.cell(
        row=2,
        column=1,
        value=f"Date Range: {period.get('from') or 'All Time'} to {period.get('to') or 'Present'} | Generated UTC: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S')}",
    )
    sub_cell.font = Font(name="Calibri", size=10, italic=True, color="475569")

    # Header row
    header_row_idx = 4
    for col_idx, h in enumerate(headers, start=1):
        c = ws.cell(row=header_row_idx, column=col_idx, value=h)
        c.fill = header_fill
        c.font = header_font
        c.alignment = Alignment(horizontal="center" if col_idx > len(dims) else "left", vertical="center")
    ws.row_dimensions[header_row_idx].height = 24
    ws.freeze_panes = f"A{header_row_idx + 1}"

    # Data rows
    r_idx = header_row_idx + 1
    for row in report["rows"]:
        vals = [row.get(d, "") for d in dims] + [_fmt_val(row.get(k)) for k, _ in _METRIC_COLUMNS]
        for c_idx, v in enumerate(vals, start=1):
            cell = ws.cell(row=r_idx, column=c_idx, value=v)
            cell.border = thin_border
            if c_idx > len(dims) and isinstance(v, (int, float)):
                col_key = _METRIC_COLUMNS[c_idx - len(dims) - 1][0]
                if col_key in ("revenue", "ecpm"):
                    cell.number_format = "$#,##0.00"
                elif col_key == "epc":
                    cell.number_format = "$#,##0.0000"
                elif col_key.endswith("_rate") or col_key == "ctor":
                    cell.number_format = "0.00"
                else:
                    cell.number_format = "#,##0"
        r_idx += 1

    # Footer totals (SUM, AVG, MAX)
    totals = report.get("totals") or {}
    for label, tkey, fill, font in (
        ("SUM TOTAL", "sum", sum_fill, sum_font),
        ("AVG TOTAL", "avg", avg_fill, avg_font),
        ("MAX TOTAL", "max", avg_fill, avg_font),
    ):
        t = totals.get(tkey) or {}
        vals = [label] + [""] * (len(dims) - 1) + [_fmt_val(t.get(k)) for k, _ in _METRIC_COLUMNS]
        for c_idx, v in enumerate(vals, start=1):
            cell = ws.cell(row=r_idx, column=c_idx, value=v)
            cell.fill = fill
            cell.font = font
        r_idx += 1

    # Auto-fit column widths
    for col_idx in range(1, len(headers) + 1):
        col_letter = get_column_letter(col_idx)
        max_len = max(
            len(str(ws.cell(row=row_i, column=col_idx).value or ""))
            for row_i in range(header_row_idx, min(r_idx, header_row_idx + 120))
        )
        ws.column_dimensions[col_letter].width = min(max(max_len + 4, 12), 48)

    # Summary & Metadata sheet
    ms = wb.create_sheet("Summary & Filters")
    ms.append(["Global Report Export Summary"])
    ms["A1"].font = Font(size=13, bold=True)
    ms.append(["Generated At (UTC)", datetime.now(timezone.utc).isoformat()])
    ms.append(["Grouping", " -> ".join(DIMENSIONS[d]["display"] for d in dims)])
    ms.append(["Date From", period.get("from") or "All Time"])
    ms.append(["Date To", period.get("to") or "Present"])
    ms.append(["Total Groups Exported", len(report["rows"])])
    if filters_summary:
        ms.append([])
        ms.append(["Active Filters"])
        for k, v in filters_summary.items():
            if v:
                ms.append([str(k), str(v)])
    ms.column_dimensions["A"].width = 28
    ms.column_dimensions["B"].width = 60

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
