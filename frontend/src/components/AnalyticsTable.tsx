import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns,
  Download,
  FileSpreadsheet,
  Percent,
  Search,
  ExternalLink,
} from 'lucide-react';
import { Metrics, ReportResponse, ReportRow } from '../types';
import { fmtCompact, fmtCurrency, fmtEpc, fmtInt, fmtPct } from '../format';

export interface ColumnDef {
  key: string;
  label: string;
  align?: 'left' | 'right';
  defaultVisible?: boolean;
  sortable?: boolean;
  filterable?: boolean;
  kind?: 'text' | 'int' | 'currency' | 'epc' | 'pct' | 'rate';
  pctRateKey?: keyof Metrics; // Used when % mode toggle is enabled!
  render?: (row: ReportRow, pctMode: boolean) => React.ReactNode;
}

export const METRIC_COLUMNS: ColumnDef[] = [
  { key: 'drops_count', label: 'Drops', align: 'right', defaultVisible: false, sortable: true, filterable: true, kind: 'int' },
  { key: 'received', label: 'Received', align: 'right', defaultVisible: true, sortable: true, filterable: true, kind: 'int' },
  { key: 'delivered', label: 'Delivered', align: 'right', defaultVisible: true, sortable: true, filterable: true, kind: 'int', pctRateKey: 'delivery_rate' },
  { key: 'hard_bounces', label: 'Hardbounce', align: 'right', defaultVisible: true, sortable: false, filterable: false, kind: 'int' },
  { key: 'bounced', label: 'Bounced', align: 'right', defaultVisible: true, sortable: true, filterable: true, kind: 'int', pctRateKey: 'bounce_rate' },
  { key: 'unsubs', label: 'Unsubs', align: 'right', defaultVisible: true, sortable: true, filterable: true, kind: 'int', pctRateKey: 'unsub_rate' },
  { key: 'opens', label: 'Opens', align: 'right', defaultVisible: true, sortable: true, filterable: true, kind: 'int', pctRateKey: 'open_rate' },
  { key: 'clicks', label: 'Clicks', align: 'right', defaultVisible: true, sortable: true, filterable: true, kind: 'int', pctRateKey: 'click_rate' },
  { key: 'conversions', label: 'Conv', align: 'right', defaultVisible: true, sortable: true, filterable: true, kind: 'int', pctRateKey: 'conversion_rate' },
  { key: 'revenue', label: 'Revenue', align: 'right', defaultVisible: true, sortable: true, filterable: true, kind: 'currency' },
  { key: 'ecpm', label: 'eCPM', align: 'right', defaultVisible: true, sortable: true, filterable: true, kind: 'currency' },
  { key: 'epc', label: 'EPC', align: 'right', defaultVisible: true, sortable: true, filterable: true, kind: 'epc' },
  { key: 'delivery_rate', label: 'Deliv %', align: 'right', defaultVisible: false, sortable: true, filterable: true, kind: 'pct' },
  { key: 'open_rate', label: 'Open %', align: 'right', defaultVisible: false, sortable: true, filterable: true, kind: 'pct' },
  { key: 'click_rate', label: 'Click %', align: 'right', defaultVisible: false, sortable: true, filterable: true, kind: 'pct' },
  { key: 'conversion_rate', label: 'Conv %', align: 'right', defaultVisible: false, sortable: true, filterable: true, kind: 'pct' },
  { key: 'bounce_rate', label: 'Bounce %', align: 'right', defaultVisible: false, sortable: true, filterable: true, kind: 'pct' },
];

function formatCellValue(col: ColumnDef, val: any, rowObj: Record<string, any>, pctMode: boolean, compact = false) {
  if (pctMode && col.pctRateKey) {
    const rate = rowObj[col.pctRateKey];
    return rate === null || rate === undefined ? 'N/A' : fmtPct(rate);
  }
  if (val === null || val === undefined || val === '') return 'N/A';
  if (col.kind === 'currency') return fmtCurrency(Number(val));
  if (col.kind === 'epc') return fmtEpc(Number(val));
  if (col.kind === 'pct') return fmtPct(Number(val));
  if (col.kind === 'int') return compact ? fmtCompact(Number(val)) : fmtInt(Number(val));
  return String(val);
}

interface Props {
  data: ReportResponse | null;
  loading: boolean;
  dimensionColumns: ColumnDef[];
  extraMetricColumns?: ColumnDef[];
  sortBy: string;
  sortDir: 'asc' | 'desc';
  columnFilters: Record<string, string>;
  search: string;
  onSort: (col: string) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  onColumnFilterChange: (col: string, val: string) => void;
  onSearchChange?: (q: string) => void;
  onRowClick?: (row: ReportRow) => void;
  onInspectRow?: (row: ReportRow) => void;
  onExport?: (format: 'csv' | 'xlsx') => void;
  exporting?: boolean;
  rowActionHint?: string;
}

export const AnalyticsTable: React.FC<Props> = ({
  data,
  loading,
  dimensionColumns,
  extraMetricColumns,
  sortBy,
  sortDir,
  columnFilters,
  search,
  onSort,
  onPageChange,
  onPageSizeChange,
  onColumnFilterChange,
  onSearchChange,
  onRowClick,
  onInspectRow,
  onExport,
  exporting,
  rowActionHint,
}) => {
  const allCols = [...dimensionColumns, ...(extraMetricColumns || METRIC_COLUMNS)];
  const [visibleMap, setVisibleMap] = useState<Record<string, boolean>>(() => {
    const m: Record<string, boolean> = {};
    allCols.forEach((c) => {
      m[c.key] = c.defaultVisible !== false;
    });
    return m;
  });
  const [pctMode, setPctMode] = useState(false);
  const [showColPicker, setShowColPicker] = useState(false);

  const visibleCols = allCols.filter((c) => visibleMap[c.key] !== false);
  const dimCount = dimensionColumns.filter((c) => visibleMap[c.key] !== false).length;

  const rows = data?.rows || [];
  const totals = data?.totals;
  const pag = data?.pagination;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden">
      {/* Table Toolbar */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
          {onSearchChange && (
            <div className="relative max-w-xs w-full">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Quick search..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          )}
          {rowActionHint && (
            <span className="hidden xl:inline text-[11px] text-slate-400">{rowActionHint}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Inline % mode toggle (from reference screenshots!) */}
          <button
            type="button"
            onClick={() => setPctMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              pctMode
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300'
            }`}
            title="Toggle percentage rate display for volume columns"
          >
            <Percent className="w-3.5 h-3.5" />
            <span>% View</span>
          </button>

          {/* Column Chooser */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowColPicker((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300"
            >
              <Columns className="w-3.5 h-3.5" />
              <span>Columns</span>
            </button>
            {showColPicker && (
              <div className="absolute right-0 mt-1.5 w-56 z-40 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-2 max-h-80 overflow-y-auto">
                <div className="text-[11px] font-semibold text-slate-400 uppercase px-2 py-1">
                  Toggle Columns
                </div>
                {allCols.map((c) => (
                  <label
                    key={c.key}
                    className="flex items-center gap-2 px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={visibleMap[c.key] !== false}
                      onChange={(e) =>
                        setVisibleMap((prev) => ({ ...prev, [c.key]: e.target.checked }))
                      }
                      className="rounded border-slate-400 text-indigo-600"
                    />
                    <span>{c.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Export CSV / Excel */}
          {onExport && (
            <>
              <button
                type="button"
                disabled={exporting}
                onClick={() => onExport('csv')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-indigo-500/50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={() => onExport('xlsx')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Scrollable Data Grid */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-950/80 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
              {visibleCols.map((col) => (
                <th
                  key={col.key}
                  className={`px-3 py-2.5 font-semibold whitespace-nowrap select-none ${
                    col.align === 'right' ? 'text-right' : 'text-left'
                  }`}
                >
                  {col.sortable !== false ? (
                    <button
                      type="button"
                      onClick={() => onSort(col.key)}
                      className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white ${
                        col.align === 'right' ? 'flex-row-reverse' : ''
                      }`}
                    >
                      <span>
                        {col.label}
                        {pctMode && col.pctRateKey ? ' (%)' : ''}
                      </span>
                      {sortBy === col.key ? (
                        sortDir === 'asc' ? (
                          <ArrowUp className="w-3 h-3 text-indigo-500" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-indigo-500" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-30" />
                      )}
                    </button>
                  ) : (
                    <span>{col.label}</span>
                  )}
                </th>
              ))}
              {onInspectRow && <th className="px-2 py-2.5 w-8" />}
            </tr>

            {/* Inline Column Filter Row (inspired by reference screenshots) */}
            <tr className="bg-slate-50/60 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800">
              {visibleCols.map((col) => (
                <th key={`flt-${col.key}`} className="px-2 py-1.5">
                  {col.filterable !== false ? (
                    <input
                      type="text"
                      value={columnFilters[col.key] || ''}
                      onChange={(e) => onColumnFilterChange(col.key, e.target.value)}
                      placeholder={col.align === 'right' ? '>0' : 'Filter...'}
                      className={`w-full min-w-[54px] px-1.5 py-1 rounded text-[11px] font-normal bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-indigo-500 ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    />
                  ) : null}
                </th>
              ))}
              {onInspectRow && <th />}
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={`sk-${i}`} className="animate-pulse">
                  {visibleCols.map((c) => (
                    <td key={c.key} className="px-3 py-3">
                      <div className="h-3.5 bg-slate-200 dark:bg-slate-800 rounded w-16 ml-auto" />
                    </td>
                  ))}
                  {onInspectRow && <td />}
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td
                  colSpan={visibleCols.length + (onInspectRow ? 1 : 0)}
                  className="px-6 py-12 text-center text-slate-400"
                >
                  No records match the current date range and filters.
                </td>
              </tr>
            ) : (
              rows.map((row, idx) => (
                <tr
                  key={`${row.primary_key}-${idx}`}
                  onClick={() => onRowClick && onRowClick(row)}
                  className={`transition-colors ${
                    onRowClick
                      ? 'cursor-pointer hover:bg-indigo-50/70 dark:hover:bg-indigo-500/10'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  {visibleCols.map((col) => {
                    const isRev = col.key === 'revenue' && Number(row.revenue) > 0;
                    const isEpc = (col.key === 'epc' || col.key === 'ecpm') && Number(row[col.key]) > 0;
                    return (
                      <td
                        key={col.key}
                        className={`px-3 py-2.5 whitespace-nowrap tabular-nums ${
                          col.align === 'right' ? 'text-right' : 'text-left'
                        } ${
                          isRev
                            ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                            : isEpc
                            ? 'font-medium text-indigo-600 dark:text-indigo-300'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {col.render
                          ? col.render(row, pctMode)
                          : formatCellValue(col, row[col.key], row, pctMode)}
                      </td>
                    );
                  })}
                  {onInspectRow && (
                    <td className="px-2 py-2 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspectRow(row);
                        }}
                        className="p-1 rounded hover:bg-indigo-500/20 text-slate-400 hover:text-indigo-400"
                        title="Open detailed report"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>

          {/* 4 Summary Footer Rows: Page Total, SUM T, AVG T, MAX T */}
          {totals && rows.length > 0 && (
            <tfoot className="border-t-2 border-slate-300 dark:border-slate-700 font-semibold tabular-nums">
              {[
                {
                  label: 'PAGE TOTAL',
                  obj: totals.page,
                  rowCls: 'bg-rose-50/70 dark:bg-rose-950/25 text-rose-700 dark:text-rose-300',
                  compact: true,
                },
                {
                  label: 'SUM T:',
                  obj: totals.sum,
                  rowCls: 'bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300',
                  compact: true,
                },
                {
                  label: 'AVG T:',
                  obj: totals.avg,
                  rowCls: 'bg-slate-100/80 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300',
                  compact: false,
                },
                {
                  label: 'MAX T:',
                  obj: totals.max,
                  rowCls: 'bg-slate-50 dark:bg-slate-900/90 text-indigo-700 dark:text-indigo-300',
                  compact: true,
                },
              ].map((ft) => (
                <tr key={ft.label} className={`${ft.rowCls} border-t border-slate-200/70 dark:border-slate-800`}>
                  {visibleCols.map((col, idx) => {
                    if (idx === 0) {
                      return (
                        <td key={col.key} className="px-3 py-2 text-left text-[11px] font-bold tracking-wide">
                          {ft.label}
                        </td>
                      );
                    }
                    if (idx < dimCount) {
                      return <td key={col.key} className="px-3 py-2" />;
                    }
                    const val = (ft.obj as any)[col.key];
                    return (
                      <td key={col.key} className="px-3 py-2 text-right whitespace-nowrap">
                        {formatCellValue(col, val, ft.obj as any, pctMode, ft.compact)}
                      </td>
                    );
                  })}
                  {onInspectRow && <td />}
                </tr>
              ))}
            </tfoot>
          )}
        </table>
      </div>

      {/* Pagination Footer */}
      {pag && (
        <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <span>Rows per page:</span>
            <select
              value={pag.page_size}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
            >
              {[10, 20, 25, 50, 100].map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
            <span>
              View {pag.total_rows === 0 ? 0 : (pag.page - 1) * pag.page_size + 1}–
              {Math.min(pag.page * pag.page_size, pag.total_rows)} of {pag.total_rows}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={pag.page <= 1}
              onClick={() => onPageChange(pag.page - 1)}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 font-medium text-slate-700 dark:text-slate-200">
              Page {pag.page} of {pag.total_pages}
            </span>
            <button
              type="button"
              disabled={pag.page >= pag.total_pages}
              onClick={() => onPageChange(pag.page + 1)}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
