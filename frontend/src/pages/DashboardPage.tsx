import React, { useEffect, useState } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Minus,
  AlertTriangle,
  ShieldAlert,
  Info,
  Activity,
  Bot,
  Layers,
  Award,
  Download,
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import { api } from '../api';
import { FilterSpec, KpiBreakdownMetric } from '../types';
import { fmtCompact, fmtCurrency, fmtEpc, fmtInt, fmtPct } from '../format';
import { KpiBreakdownModal } from '../components/KpiBreakdownModal';

interface Props {
  filters: FilterSpec;
  refreshTick: number;
  onInspect: (dim: string, val: string, title: string) => void;
}

const CHART_SERIES = [
  { key: 'revenue', label: 'Revenue ($)', color: '#10b981', axis: 'left', type: 'area' },
  { key: 'clicks', label: 'Clicks', color: '#6366f1', axis: 'right', type: 'line' },
  { key: 'opens', label: 'Opens', color: '#06b6d4', axis: 'right', type: 'line' },
  { key: 'delivered', label: 'Delivered', color: '#8b5cf6', axis: 'right', type: 'bar' },
  { key: 'conversions', label: 'Conversions', color: '#f59e0b', axis: 'left', type: 'line' },
  { key: 'epc', label: 'EPC ($)', color: '#ec4899', axis: 'left', type: 'line' },
  { key: 'ecpm', label: 'eCPM ($)', color: '#14b8a6', axis: 'left', type: 'line' },
] as const;

const DeltaBadge: React.FC<{ value: number | null | undefined; invert?: boolean }> = ({
  value,
  invert = false,
}) => {
  if (value === null || value === undefined) {
    return <span className="text-[11px] text-slate-400">vs prev: N/A</span>;
  }
  const positive = invert ? value < 0 : value > 0;
  const negative = invert ? value > 0 : value < 0;
  const cls = positive
    ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
    : negative
    ? 'text-rose-600 dark:text-rose-400 bg-rose-500/10'
    : 'text-slate-500 bg-slate-500/10';
  return (
    <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-semibold tabular-nums ${cls}`}>
      {value > 0 ? <TrendingUp className="w-3 h-3" /> : value < 0 ? <TrendingDown className="w-3 h-3" /> : <Minus className="w-3 h-3" />}
      {value > 0 ? '+' : ''}
      {value.toFixed(1)}%
    </span>
  );
};

export const DashboardPage: React.FC<Props> = ({ filters, refreshTick, onInspect }) => {
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [selectedMetrics, setSelectedMetrics] = useState<string[]>(['revenue', 'clicks']);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [highlightTab, setHighlightTab] = useState<'top_offers' | 'top_geos' | 'top_lists' | 'top_creatives' | 'top_servers' | 'top_isps'>('top_offers');
  const [kpiModal, setKpiModal] = useState<KpiBreakdownMetric | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .dashboardOverview(filters, granularity)
      .then((res) => !cancelled && setData(res))
      .catch((e) => !cancelled && setError(e?.message || 'Failed to load dashboard'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [filters, granularity, refreshTick]);

  const toggleMetric = (k: string) => {
    setSelectedMetrics((prev) => {
      if (prev.includes(k)) return prev.length > 1 ? prev.filter((x) => x !== k) : prev;
      return [...prev, k].slice(-3);
    });
  };

  if (error) {
    return (
      <div className="p-6">
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-sm">
          {error}
        </div>
      </div>
    );
  }

  const k = data?.kpis;
  const d = data?.deltas || {};
  const ts = data?.timeseries || [];
  const tvy = data?.today_vs_yesterday;
  const tq = data?.traffic_quality;
  const anomalies = data?.anomalies || [];

  const kpiCards: Array<{
    label: string;
    val: string;
    delta: number | null | undefined;
    accent: string;
    sub: string;
    invert?: boolean;
    drillMetric?: KpiBreakdownMetric;
  }> = [
    { label: 'Total Revenue', val: fmtCurrency(k?.revenue), delta: d.revenue, accent: 'border-l-emerald-500', sub: `${fmtInt(k?.conversions)} conversions` },
    { label: 'Average EPC', val: fmtEpc(k?.epc), delta: d.epc, accent: 'border-l-indigo-500', sub: 'Weighted Rev / Clicks' },
    { label: 'Average eCPM', val: fmtCurrency(k?.ecpm), delta: d.ecpm, accent: 'border-l-cyan-500', sub: 'Rev per 1,000 Delivered' },
    { label: 'Total Conversions', val: fmtInt(k?.conversions), delta: d.conversions, accent: 'border-l-amber-500', sub: `Conv Rate: ${fmtPct(k?.conversion_rate)}`, drillMetric: 'conversions' },
    { label: 'Total Received', val: fmtCompact(k?.received), delta: d.received, accent: 'border-l-slate-400', sub: `${fmtInt(k?.drops_count)} drops` },
    { label: 'Total Delivered', val: fmtCompact(k?.delivered), delta: d.delivered, accent: 'border-l-violet-500', sub: `Delivery: ${fmtPct(k?.delivery_rate)}` },
    { label: 'Total Opens', val: fmtCompact(k?.opens), delta: d.opens, accent: 'border-l-sky-500', sub: `Open Rate: ${fmtPct(k?.open_rate)}`, drillMetric: 'opens' },
    { label: 'Total Clicks', val: fmtCompact(k?.clicks), delta: d.clicks, accent: 'border-l-blue-500', sub: `CTR: ${fmtPct(k?.click_rate)} · CTOR: ${fmtPct(k?.ctor)}`, drillMetric: 'clicks' },
    { label: 'Total Bounced', val: fmtCompact(k?.bounced), delta: d.bounced, invert: true, accent: 'border-l-rose-500', sub: `Bounce Rate: ${fmtPct(k?.bounce_rate)}` },
    { label: 'Hard Bounces', val: 'N/A', delta: null, accent: 'border-l-rose-400', sub: 'Per-list only (see Lists)' },
    { label: 'Total Unsubscribes', val: fmtCompact(k?.unsubs), delta: d.unsubs, invert: true, accent: 'border-l-orange-500', sub: `Unsub Rate: ${fmtPct(k?.unsub_rate)}` },
    { label: 'Delivery Rate', val: fmtPct(k?.delivery_rate), delta: d.delivery_rate, accent: 'border-l-teal-500', sub: 'Delivered / Received' },
    { label: 'Open Rate', val: fmtPct(k?.open_rate), delta: d.open_rate, accent: 'border-l-cyan-400', sub: 'Unique Opens / Delivered' },
    { label: 'Click Rate', val: fmtPct(k?.click_rate), delta: d.click_rate, accent: 'border-l-indigo-400', sub: 'Unique Clicks / Delivered' },
  ];

  const highlightDimMap: Record<string, string> = {
    top_offers: 'offer',
    top_geos: 'geo',
    top_lists: 'list',
    top_creatives: 'creative',
    top_servers: 'server',
    top_isps: 'isp',
  };

  return (
    <div className="p-4 lg:p-6 space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Executive Overview
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {data?.period?.from
              ? `Period: ${data.period.from} → ${data.period.to} (compared vs ${data.period.prev_from} → ${data.period.prev_to})`
              : 'Showing all available historical drops from mailflow-jm (read-only)'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => api.downloadExport('xlsx', { filters, group_by: ['day'], sort_by: 'day', sort_dir: 'desc' })}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm"
        >
          <Download className="w-3.5 h-3.5" />
          Export Daily Summary (.xlsx)
        </button>
      </div>

      {/* 14 KPI Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
        {kpiCards.map((c) => {
          const clickable = Boolean(c.drillMetric);
          return (
            <div
              key={c.label}
              role={clickable ? 'button' : undefined}
              tabIndex={clickable ? 0 : undefined}
              onClick={clickable ? () => setKpiModal(c.drillMetric!) : undefined}
              onKeyDown={
                clickable
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setKpiModal(c.drillMetric!);
                      }
                    }
                  : undefined
              }
              title={clickable ? `Click to view ${c.label} by Affiliate Network & Offer` : undefined}
              className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-4 ${c.accent} rounded-xl p-3.5 shadow-sm flex flex-col justify-between ${
                clickable
                  ? 'cursor-pointer hover:border-indigo-500/60 hover:shadow-md hover:-translate-y-0.5 transition-all'
                  : ''
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                  {c.label}
                </div>
                {clickable && (
                  <span className="text-[9.5px] font-semibold text-indigo-500 dark:text-indigo-400 shrink-0">
                    Details ↗
                  </span>
                )}
              </div>
              <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-1.5">
                {loading ? <span className="inline-block h-5 w-16 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" /> : c.val}
              </div>
              <div className="mt-2 flex flex-col gap-1">
                <DeltaBadge value={c.delta} invert={c.invert} />
                <span className="text-[10px] text-slate-400 truncate">{c.sub}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive Time-Series Chart */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Performance Trends Over Time
            </h2>
            <p className="text-xs text-slate-400">
              Select up to 3 metrics to overlay simultaneously
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1">
              {CHART_SERIES.map((s) => {
                const active = selectedMetrics.includes(s.key);
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => toggleMetric(s.key)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                      active
                        ? 'border-transparent text-white'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white'
                    }`}
                    style={active ? { backgroundColor: s.color } : undefined}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>

            <div className="inline-flex bg-slate-100 dark:bg-slate-950 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
              {(['daily', 'weekly', 'monthly'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGranularity(g)}
                  className={`px-2.5 py-1 rounded-md capitalize font-medium ${
                    granularity === g ? 'bg-indigo-600 text-white' : 'text-slate-500'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="h-72">
          {ts.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              No time-series data in the selected date range.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={ts}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.22} />
                <XAxis dataKey="period" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <YAxis yAxisId="left" tick={{ fontSize: 11 }} stroke="#10b981" />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} stroke="#6366f1" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {CHART_SERIES.filter((s) => selectedMetrics.includes(s.key)).map((s) => {
                  if (s.type === 'area') {
                    return (
                      <Area
                        key={s.key}
                        yAxisId={s.axis}
                        type="monotone"
                        dataKey={s.key}
                        name={s.label}
                        stroke={s.color}
                        fill={s.color}
                        fillOpacity={0.18}
                        strokeWidth={2}
                      />
                    );
                  }
                  if (s.type === 'bar') {
                    return (
                      <Bar
                        key={s.key}
                        yAxisId={s.axis}
                        dataKey={s.key}
                        name={s.label}
                        fill={s.color}
                        fillOpacity={0.35}
                        radius={[4, 4, 0, 0]}
                      />
                    );
                  }
                  return (
                    <Line
                      key={s.key}
                      yAxisId={s.axis}
                      type="monotone"
                      dataKey={s.key}
                      name={s.label}
                      stroke={s.color}
                      strokeWidth={2}
                      dot={{ r: 2.5 }}
                    />
                  );
                })}
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Middle Insights Row: Top Performers + Anomaly Radar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Top Performers Switcher */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold">Top Performers Snapshot</h3>
            </div>
            <div className="flex flex-wrap gap-1 text-xs">
              {(
                [
                  ['top_offers', 'Offers'],
                  ['top_geos', 'GEOs'],
                  ['top_lists', 'Lists'],
                  ['top_creatives', 'Creatives'],
                  ['top_servers', 'Servers'],
                  ['top_isps', 'ISPs'],
                ] as const
              ).map(([tab, lbl]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setHighlightTab(tab)}
                  className={`px-2 py-1 rounded-md font-medium ${
                    highlightTab === tab
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead className="text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 text-left">Name</th>
                  <th className="py-2 text-right">Delivered</th>
                  <th className="py-2 text-right">Clicks</th>
                  <th className="py-2 text-right">Conv</th>
                  <th className="py-2 text-right">Revenue</th>
                  <th className="py-2 text-right">EPC</th>
                  <th className="py-2 text-right">eCPM</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {(data?.highlights?.[highlightTab] || []).map((r: any) => (
                  <tr
                    key={r.key}
                    onClick={() => onInspect(highlightDimMap[highlightTab], r.key, r.label)}
                    className="cursor-pointer hover:bg-indigo-500/10"
                  >
                    <td className="py-2.5 pr-3 font-medium max-w-[230px] truncate">{r.label}</td>
                    <td className="py-2.5 text-right">{fmtCompact(r.delivered)}</td>
                    <td className="py-2.5 text-right">{fmtInt(r.clicks)}</td>
                    <td className="py-2.5 text-right">{fmtInt(r.conversions)}</td>
                    <td className="py-2.5 text-right font-semibold text-emerald-500">{fmtCurrency(r.revenue)}</td>
                    <td className="py-2.5 text-right text-indigo-400">{fmtEpc(r.epc)}</td>
                    <td className="py-2.5 text-right">{fmtCurrency(r.ecpm)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Deliverability & Anomaly Radar */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400" />
              <h3 className="text-sm font-semibold">Deliverability &amp; Anomaly Radar</h3>
            </div>
            <span className="text-[11px] text-slate-400">{anomalies.length} signals</span>
          </div>

          <div className="space-y-2 flex-1 overflow-y-auto max-h-[260px]">
            {anomalies.length === 0 ? (
              <div className="p-6 text-center text-xs text-emerald-500 bg-emerald-500/5 rounded-lg border border-emerald-500/20">
                No deliverability or zero-conversion anomalies detected in this range.
              </div>
            ) : (
              anomalies.map((a: any, i: number) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onInspect(a.dimension, a.value, a.title)}
                  className="w-full text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 bg-slate-50/70 dark:bg-slate-950/60 transition-colors"
                >
                  <div className="flex items-center gap-2 text-[11px] font-semibold">
                    {a.severity === 'critical' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    ) : a.severity === 'warning' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    ) : (
                      <Info className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    )}
                    <span className="uppercase tracking-wide text-[10px] text-slate-400">
                      {a.category}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                    {a.title}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5 truncate">{a.detail}</div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Bottom Row: Today vs Yesterday + Traffic Quality (Human vs Proxy vs Bot) + Network Reconciliation */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {/* Today vs Yesterday */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm">
          <div className="flex items-center gap-2 mb-3">
            <Activity className="w-4 h-4 text-indigo-400" />
            <h3 className="text-sm font-semibold">Today vs. Yesterday (UTC)</h3>
          </div>
          {tvy && (
            <div className="space-y-2 text-xs tabular-nums">
              <div className="flex justify-between text-[11px] text-slate-400 pb-1 border-b border-slate-200 dark:border-slate-800">
                <span>Metric</span>
                <span>
                  {tvy.today_date} vs {tvy.yesterday_date}
                </span>
              </div>
              {[
                ['Delivered', fmtCompact(tvy.today.delivered), fmtCompact(tvy.yesterday.delivered), tvy.deltas.delivered],
                ['Clicks', fmtInt(tvy.today.clicks), fmtInt(tvy.yesterday.clicks), tvy.deltas.clicks],
                ['Conversions', fmtInt(tvy.today.conversions), fmtInt(tvy.yesterday.conversions), tvy.deltas.conversions],
                ['Revenue', fmtCurrency(tvy.today.revenue), fmtCurrency(tvy.yesterday.revenue), tvy.deltas.revenue],
                ['EPC', fmtEpc(tvy.today.epc), fmtEpc(tvy.yesterday.epc), tvy.deltas.epc],
              ].map(([lbl, tv, yv, dl]) => (
                <div key={String(lbl)} className="flex items-center justify-between py-1">
                  <span className="text-slate-500">{lbl}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{tv}</span>
                    <span className="text-slate-400 text-[11px]">({yv})</span>
                    <DeltaBadge value={dl as number | null} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bot vs Proxy vs Human Traffic Quality */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm">
          <div className="flex items-center gap-2 mb-3">
            <Bot className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold">Tracking Quality (Human / Proxy / Bot)</h3>
          </div>
          {tq && (
            <div className="space-y-2.5 text-xs tabular-nums">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                  <div className="text-[10px] text-emerald-400 uppercase">Human Opens</div>
                  <div className="font-bold text-sm mt-0.5">{fmtInt(tq.human_opens)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20">
                  <div className="text-[10px] text-amber-400 uppercase">Proxy Opens</div>
                  <div className="font-bold text-sm mt-0.5">{fmtInt(tq.proxy_opens)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20">
                  <div className="text-[10px] text-rose-400 uppercase">Bot Opens</div>
                  <div className="font-bold text-sm mt-0.5">{fmtInt(tq.bot_opens)}</div>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20">
                  <div className="text-[10px] text-indigo-400 uppercase">Human Clicks</div>
                  <div className="font-bold text-sm mt-0.5">{fmtInt(tq.human_clicks)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-500/10 border border-slate-500/20">
                  <div className="text-[10px] text-slate-400 uppercase">Proxy Clicks</div>
                  <div className="font-bold text-sm mt-0.5">{fmtInt(tq.proxy_clicks)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20">
                  <div className="text-[10px] text-rose-400 uppercase">Bot Clicks</div>
                  <div className="font-bold text-sm mt-0.5">{fmtInt(tq.bot_clicks)}</div>
                </div>
              </div>
              <p className="text-[10px] text-slate-400">
                Source: <code>tracking_unique_events</code>. Proxy/bot traffic is separated so human open/click rates remain accurate.
              </p>
            </div>
          )}
        </div>

        {/* Sponsor Network Reconciliation */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm">
          <div className="flex items-center gap-2 mb-3">
            <Layers className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold">Sponsor Network Reconciliation</h3>
          </div>
          <p className="text-[11px] text-slate-400 mb-3">
            Network-wide affiliate API snapshots cached by mailflow-jm (kept strictly separate from drop-attributed totals to prevent double-counting):
          </p>
          <div className="space-y-2 text-xs tabular-nums">
            {(data?.sponsor_reconciliation?.snapshots || []).map((s: any) => (
              <div
                key={s.key}
                className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between"
              >
                <div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    {s.key.includes('month') ? 'Month-to-Date (All Networks)' : 'Year-to-Date (All Networks)'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {s.from} → {s.to} · {fmtInt(s.clicks)} clicks · {fmtInt(s.leads)} leads
                  </div>
                </div>
                <div className="text-sm font-bold text-emerald-500">{fmtCurrency(s.revenue)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Clickable KPI Breakdown Popup (Total Clicks / Total Opens / Total Conversions) */}
      <KpiBreakdownModal
        open={kpiModal !== null}
        metric={kpiModal}
        filters={filters}
        onClose={() => setKpiModal(null)}
        onInspectOffer={(offerId, offerName) => onInspect('offer', String(offerId), offerName)}
      />
    </div>
  );
};
