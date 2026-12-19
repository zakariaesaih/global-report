import React, { useEffect, useState } from 'react';
import { Trophy, GitCompare, Eye, CheckSquare, Square } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import { api } from '../api';
import { FilterSpec, ReportResponse, ReportRow } from '../types';
import { AnalyticsTable, ColumnDef, METRIC_COLUMNS } from '../components/AnalyticsTable';
import { WorldGeoMap } from '../components/WorldGeoMap';
import { fmtCompact, fmtCurrency, fmtEpc, fmtInt, fmtPct } from '../format';

interface Props {
  dimension: 'offer' | 'geo' | 'list' | 'creative' | 'mailer' | 'server' | 'ip_block';
  title: string;
  subtitle: string;
  filters: FilterSpec;
  refreshTick: number;
  onInspect: (dim: string, val: string, title: string) => void;
}

const RANKING_TABS: Record<string, Array<{ key: string; label: string; fmt: (r: any) => string }>> = {
  offer: [
    { key: 'by_revenue', label: 'Highest Revenue', fmt: (r) => fmtCurrency(r.revenue) },
    { key: 'by_epc', label: 'Highest EPC', fmt: (r) => fmtEpc(r.epc) },
    { key: 'by_ecpm', label: 'Highest eCPM', fmt: (r) => fmtCurrency(r.ecpm) },
    { key: 'by_clicks', label: 'Most Clicks', fmt: (r) => fmtInt(r.clicks) },
    { key: 'by_conversions', label: 'Most Conversions', fmt: (r) => fmtInt(r.conversions) },
    { key: 'by_conversion_rate', label: 'Best Conv Rate', fmt: (r) => fmtPct(r.conversion_rate) },
    { key: 'by_rev_per_1k', label: 'Rev / 1k Deliv', fmt: (r) => fmtCurrency(r.rev_per_1k_delivered) },
  ],
  geo: [
    { key: 'by_revenue', label: 'Top by Revenue', fmt: (r) => fmtCurrency(r.revenue) },
    { key: 'by_epc', label: 'Top by EPC', fmt: (r) => fmtEpc(r.epc) },
    { key: 'by_ecpm', label: 'Top by eCPM', fmt: (r) => fmtCurrency(r.ecpm) },
    { key: 'by_conversions', label: 'Top Conversions', fmt: (r) => fmtInt(r.conversions) },
    { key: 'by_conversion_rate', label: 'Best Conv Rate', fmt: (r) => fmtPct(r.conversion_rate) },
  ],
  list: [
    { key: 'by_revenue', label: 'Highest Revenue', fmt: (r) => fmtCurrency(r.revenue) },
    { key: 'by_epc', label: 'Highest EPC', fmt: (r) => fmtEpc(r.epc) },
    { key: 'by_ecpm', label: 'Highest eCPM', fmt: (r) => fmtCurrency(r.ecpm) },
    { key: 'by_clicks', label: 'Most Clicks', fmt: (r) => fmtInt(r.clicks) },
    { key: 'by_conversions', label: 'Most Conversions', fmt: (r) => fmtInt(r.conversions) },
    { key: 'by_conversion_rate', label: 'Best Conv Rate', fmt: (r) => fmtPct(r.conversion_rate) },
  ],
  creative: [
    { key: 'by_revenue', label: 'Top by Revenue', fmt: (r) => fmtCurrency(r.revenue) },
    { key: 'by_epc', label: 'Top by EPC', fmt: (r) => fmtEpc(r.epc) },
    { key: 'by_ecpm', label: 'Top by eCPM', fmt: (r) => fmtCurrency(r.ecpm) },
    { key: 'by_clicks', label: 'Top by Clicks', fmt: (r) => fmtInt(r.clicks) },
    { key: 'by_conversions', label: 'Top Conversions', fmt: (r) => fmtInt(r.conversions) },
  ],
  mailer: [
    { key: 'by_revenue', label: 'Top by Revenue', fmt: (r) => fmtCurrency(r.revenue) },
    { key: 'by_epc', label: 'Top by EPC', fmt: (r) => fmtEpc(r.epc) },
    { key: 'by_clicks', label: 'Top by Clicks', fmt: (r) => fmtInt(r.clicks) },
    { key: 'by_conversions', label: 'Top Conversions', fmt: (r) => fmtInt(r.conversions) },
  ],
  server: [
    { key: 'by_revenue', label: 'Highest Revenue', fmt: (r) => fmtCurrency(r.revenue) },
    { key: 'by_epc', label: 'Highest EPC', fmt: (r) => fmtEpc(r.epc) },
    { key: 'by_ecpm', label: 'Highest eCPM', fmt: (r) => fmtCurrency(r.ecpm) },
    { key: 'by_delivery_rate', label: 'Best Delivery %', fmt: (r) => fmtPct(r.delivery_rate) },
    { key: 'by_clicks', label: 'Most Clicks', fmt: (r) => fmtInt(r.clicks) },
    { key: 'by_conversions', label: 'Most Conversions', fmt: (r) => fmtInt(r.conversions) },
  ],
  ip_block: [
    { key: 'by_revenue', label: 'Highest Revenue', fmt: (r) => fmtCurrency(r.revenue) },
    { key: 'by_epc', label: 'Highest EPC', fmt: (r) => fmtEpc(r.epc) },
    { key: 'by_ecpm', label: 'Highest eCPM', fmt: (r) => fmtCurrency(r.ecpm) },
  ],
};

export const DimensionAnalyticsPage: React.FC<Props> = ({
  dimension,
  title,
  subtitle,
  filters,
  refreshTick,
  onInspect,
}) => {
  const [listMode, setListMode] = useState<'list' | 'sub_list'>('list');
  const activeDim = dimension === 'list' ? listMode : dimension;

  const [report, setReport] = useState<ReportResponse | null>(null);
  const [rankings, setRankings] = useState<any>(null);
  const [rankTab, setRankTab] = useState('by_revenue');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const [sortBy, setSortBy] = useState('revenue');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');

  // Server side-by-side comparison state
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareData, setCompareData] = useState<any>(null);
  const [showCompare, setShowCompare] = useState(false);

  useEffect(() => {
    setPage(1);
    setColumnFilters({});
    setRankTab('by_revenue');
    setCompareIds([]);
    setShowCompare(false);
  }, [activeDim]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const scopedFilters = search ? { ...filters, search } : filters;
    Promise.all([
      api.report({
        filters: scopedFilters,
        group_by: [activeDim],
        sort_by: sortBy,
        sort_dir: sortDir,
        page,
        page_size: pageSize,
        column_filters: columnFilters,
      }),
      api.rankings(scopedFilters, activeDim, 6),
    ])
      .then(([rep, rnk]) => {
        if (cancelled) return;
        setReport(rep);
        setRankings(rnk);
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activeDim, filters, sortBy, sortDir, page, pageSize, columnFilters, search, refreshTick]);

  useEffect(() => {
    if (dimension !== 'server' || !showCompare || compareIds.length < 2) return;
    api.compareServers(filters, compareIds).then(setCompareData);
  }, [dimension, showCompare, compareIds, filters]);

  const handleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const handleExport = async (format: 'csv' | 'xlsx') => {
    setExporting(true);
    try {
      await api.downloadExport(format, {
        filters: search ? { ...filters, search } : filters,
        group_by: [activeDim],
        sort_by: sortBy,
        sort_dir: sortDir,
        column_filters: columnFilters,
      });
    } finally {
      setExporting(false);
    }
  };

  const toggleCompareServer = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 6)
    );
  };

  // Dimension-specific leading columns
  const dimCols: ColumnDef[] = (() => {
    switch (activeDim) {
      case 'offer':
        return [
          { key: 'offer', label: 'Offer Name', sortable: true, filterable: true, render: (r) => <span className="font-medium max-w-[260px] inline-block truncate align-bottom" title={r.offer}>{r.offer}</span> },
          { key: 'offer_id', label: 'Offer ID', sortable: true, filterable: true, render: (r) => <span className="font-mono text-slate-400">#{r.offer_id ?? 'N/A'}</span> },
          { key: 'geo_code', label: 'GEO', sortable: true, filterable: true, render: (r) => <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-400 font-mono text-[10px]">{r.geo_code}</span> },
          { key: 'vertical', label: 'Vertical', sortable: true, filterable: true },
        ];
      case 'geo':
        return [
          { key: 'geo', label: 'Country', sortable: true, filterable: true, render: (r) => <span className="font-semibold">{r.geo}</span> },
          { key: 'geo_code', label: 'Code', sortable: true, filterable: true, render: (r) => <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-400 font-mono text-[10px]">{r.geo_code}</span> },
        ];
      case 'list':
        return [
          { key: 'list', label: 'List Name', sortable: true, filterable: true, render: (r) => <span className="font-medium">{r.list}</span> },
          { key: 'list_id', label: 'List ID', sortable: true, filterable: true, render: (r) => <span className="font-mono text-slate-400">#{r.list_id}</span> },
          { key: 'geo_code', label: 'GEO', sortable: true, filterable: true },
          { key: 'list_hard_bounces', label: 'List Hard Bounces', align: 'right', sortable: true, filterable: true, kind: 'int' },
        ];
      case 'sub_list':
        return [
          { key: 'sub_list', label: 'Sub-List / Segment Filter', sortable: true, filterable: true, render: (r) => <span className="font-medium">{r.sub_list}</span> },
        ];
      case 'creative':
        return [
          {
            key: 'creative',
            label: 'Creative',
            sortable: true,
            filterable: true,
            render: (r) => (
              <span className="inline-flex items-center gap-1.5 font-medium text-indigo-400">
                <Eye className="w-3.5 h-3.5" />
                {r.creative}
              </span>
            ),
          },
          { key: 'creative_id', label: 'Creative ID', sortable: true, filterable: true, render: (r) => <span className="font-mono text-slate-400">{r.creative_id || 'Inline'}</span> },
          { key: 'offer_name', label: 'Associated Offer', sortable: true, filterable: true, render: (r) => <span className="max-w-[200px] inline-block truncate align-bottom">{r.offer_name}</span> },
          { key: 'geo_code', label: 'GEO', sortable: true, filterable: true },
          { key: 'list_name', label: 'Primary List', sortable: true, filterable: true },
        ];
      case 'mailer':
        return [
          { key: 'mailer', label: 'Mailer Name', sortable: true, filterable: true, render: (r) => <span className="font-semibold">{r.mailer}</span> },
          { key: 'mailer_id', label: 'Mailer ID', sortable: true, filterable: true, render: (r) => <span className="font-mono text-slate-400">{r.mailer_id ?? 'Legacy'}</span> },
          { key: 'isp', label: 'ISPs', sortable: false, filterable: true, render: (r) => <span className="max-w-[180px] inline-block truncate align-bottom text-slate-400">{r.isp}</span> },
        ];
      case 'server':
        return [
          {
            key: 'server',
            label: 'Server',
            sortable: true,
            filterable: true,
            render: (r) => (
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => toggleCompareServer(r.primary_key, e)}
                  className="text-slate-400 hover:text-indigo-400"
                  title="Select for side-by-side comparison"
                >
                  {compareIds.includes(r.primary_key) ? (
                    <CheckSquare className="w-3.5 h-3.5 text-indigo-500" />
                  ) : (
                    <Square className="w-3.5 h-3.5" />
                  )}
                </button>
                <span className="font-semibold">{r.server}</span>
                {r.is_archived && (
                  <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-400 text-[10px]">
                    Archived
                  </span>
                )}
              </div>
            ),
          },
          { key: 'server_ip', label: 'IP Address', sortable: true, filterable: true, render: (r) => <span className="font-mono">{r.server_ip || 'N/A'}</span> },
          { key: 'ip_block', label: 'IP Block', sortable: true, filterable: true, render: (r) => <span className="font-mono text-slate-400">{r.ip_block}</span> },
        ];
      case 'ip_block':
        return [
          { key: 'ip_block', label: 'IP Block', sortable: true, filterable: true, render: (r) => <span className="font-mono font-semibold">{r.ip_block}</span> },
          { key: 'servers_count', label: 'Servers', align: 'right', sortable: true, filterable: true, kind: 'int' },
          { key: 'servers_list', label: 'Associated Servers', sortable: false, filterable: true, render: (r) => <span className="max-w-[220px] inline-block truncate align-bottom text-slate-400">{r.servers_list}</span> },
        ];
      default:
        return [];
    }
  })();

  const rankTabs = RANKING_TABS[dimension] || RANKING_TABS.offer;
  const activeRankMeta = rankTabs.find((t) => t.key === rankTab) || rankTabs[0];
  const rankRows: ReportRow[] = rankings?.[activeRankMeta.key] || [];

  return (
    <div className="p-4 lg:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">{title}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
        </div>

        <div className="flex items-center gap-2">
          {dimension === 'list' && (
            <div className="inline-flex bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setListMode('list')}
                className={`px-3 py-1.5 rounded-md font-medium ${listMode === 'list' ? 'bg-indigo-600 text-white' : 'text-slate-500'}`}
              >
                Email Lists
              </button>
              <button
                type="button"
                onClick={() => setListMode('sub_list')}
                className={`px-3 py-1.5 rounded-md font-medium ${listMode === 'sub_list' ? 'bg-indigo-600 text-white' : 'text-slate-500'}`}
              >
                Sub-Lists / Segments
              </button>
            </div>
          )}

          {dimension === 'server' && (
            <button
              type="button"
              disabled={compareIds.length < 2}
              onClick={() => setShowCompare((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                compareIds.length >= 2
                  ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-500'
                  : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-400 cursor-not-allowed'
              }`}
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>Compare Selected ({compareIds.length})</span>
            </button>
          )}
        </div>
      </div>

      {/* GEO World Map */}
      {dimension === 'geo' && report && (
        <WorldGeoMap
          rows={report.rows}
          onSelectGeo={(code, name) => onInspect('geo', code, `${name} (${code})`)}
        />
      )}

      {/* Side-by-Side Server Comparator */}
      {dimension === 'server' && showCompare && compareData && (
        <div className="bg-white dark:bg-slate-900 border border-indigo-500/40 rounded-xl p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-indigo-400">
                Side-by-Side Server Comparison ({compareData.servers.length} servers)
              </h3>
              <p className="text-xs text-slate-400">
                Direct verified sending metrics from mailflow-jm (note: represents PMTA delivery, not inbox placement)
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCompare(false)}
              className="text-xs text-slate-400 hover:text-white"
            >
              Close comparison
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs tabular-nums">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-400">
                  <tr>
                    <th className="px-3 py-2 text-left">Metric</th>
                    {compareData.servers.map((s: any) => (
                      <th key={s.server_key} className="px-3 py-2 text-right">{s.server_name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {[
                    ['IP Address', (s: any) => s.server_ip || 'Archived'],
                    ['Delivered', (s: any) => fmtCompact(s.delivered)],
                    ['Delivery Rate', (s: any) => fmtPct(s.delivery_rate)],
                    ['Bounce Rate', (s: any) => fmtPct(s.bounce_rate)],
                    ['Clicks', (s: any) => fmtInt(s.clicks)],
                    ['Conversions', (s: any) => fmtInt(s.conversions)],
                    ['Revenue', (s: any) => fmtCurrency(s.revenue)],
                    ['EPC', (s: any) => fmtEpc(s.epc)],
                    ['eCPM', (s: any) => fmtCurrency(s.ecpm)],
                  ].map(([lbl, fn]: any) => (
                    <tr key={lbl}>
                      <td className="px-3 py-2 font-medium text-slate-500">{lbl}</td>
                      {compareData.servers.map((s: any) => (
                        <td key={s.server_key} className="px-3 py-2 text-right font-semibold">{fn(s)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={compareData.servers}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} />
                  <XAxis dataKey="server_name" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                  <YAxis yAxisId="rev" tick={{ fontSize: 11 }} stroke="#10b981" />
                  <YAxis yAxisId="dr" orientation="right" tick={{ fontSize: 11 }} stroke="#6366f1" />
                  <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar yAxisId="rev" dataKey="revenue" name="Revenue ($)" fill="#10b981" radius={[4, 4, 0, 0]} />
                  <Bar yAxisId="dr" dataKey="delivery_rate" name="Delivery Rate (%)" fill="#6366f1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Rankings Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-semibold">Performance Rankings</h3>
          </div>
          <div className="flex flex-wrap gap-1">
            {rankTabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setRankTab(t.key)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                  rankTab === t.key
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {rankRows.length === 0 ? (
            <div className="col-span-full text-xs text-slate-400 py-3">
              No ranked items available for this filter selection.
            </div>
          ) : (
            rankRows.map((r, i) => (
              <button
                key={r.primary_key}
                type="button"
                onClick={() => onInspect(activeDim, r.primary_key, r.primary_label)}
                className="flex items-center justify-between gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 text-left transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${
                      i === 0
                        ? 'bg-amber-500/20 text-amber-400'
                        : i === 1
                        ? 'bg-slate-400/20 text-slate-300'
                        : i === 2
                        ? 'bg-orange-500/20 text-orange-400'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    #{i + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {r.primary_label}
                    </div>
                    <div className="text-[10px] text-slate-400 tabular-nums">
                      {fmtCompact(r.delivered)} deliv · {fmtInt(r.clicks)} clicks · {fmtInt(r.conversions)} conv
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs font-bold text-emerald-500 tabular-nums">
                    {activeRankMeta.fmt(r)}
                  </div>
                  <div className="text-[10px] text-slate-400 tabular-nums">
                    EPC {fmtEpc(r.epc)}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Full Data Table */}
      <AnalyticsTable
        data={report}
        loading={loading}
        dimensionColumns={dimCols}
        extraMetricColumns={METRIC_COLUMNS}
        sortBy={sortBy}
        sortDir={sortDir}
        columnFilters={columnFilters}
        search={search}
        onSort={handleSort}
        onPageChange={setPage}
        onPageSizeChange={(sz) => {
          setPageSize(sz);
          setPage(1);
        }}
        onColumnFilterChange={(col, val) => {
          setColumnFilters((prev) => ({ ...prev, [col]: val }));
          setPage(1);
        }}
        onSearchChange={(q) => {
          setSearch(q);
          setPage(1);
        }}
        onRowClick={(row) => onInspect(activeDim, row.primary_key, row.primary_label)}
        onExport={handleExport}
        exporting={exporting}
        rowActionHint={
          dimension === 'creative'
            ? 'Click any creative row to open its live HTML preview & breakdown'
            : dimension === 'server'
            ? 'Check 2+ servers to compare side by side, or click a row for detailed server stats'
            : 'Click any row to open its full detailed report'
        }
      />
    </div>
  );
};
