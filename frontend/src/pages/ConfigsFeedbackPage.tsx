import React, { useEffect, useState } from 'react';
import {
  SlidersHorizontal,
  Search,
  Copy,
  Check,
  X,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  RotateCcw,
  Eye,
  Sparkles,
  ExternalLink,
  Code2,
  Globe,
  CornerDownRight,
  FileText,
} from 'lucide-react';
import { api } from '../api';
import { copyWithFeedback } from '../clipboard';
import { ConfigFeedbackRow, ConfigsFeedbackResponse, FilterSpec } from '../types';
import { fmtCompact, fmtCurrency, fmtEpc, fmtInt, fmtPct } from '../format';

interface Props {
  filters: FilterSpec;
  refreshTick: number;
  onInspect: (dim: string, val: string, title: string) => void;
}

const VMTA_BADGE: Record<string, string> = {
  'OAuth2 Graph': 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  'SMTP VMTAs': 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30',
  Routes: 'bg-violet-500/15 text-violet-600 dark:text-violet-400 border-violet-500/30',
  'Default IP VMTAs': 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30',
};

function fmtBytes(n: number | undefined): string {
  const v = Number(n || 0);
  if (v <= 0) return '0 B';
  if (v < 1024) return `${v} B`;
  return `${(v / 1024).toFixed(1)} KB`;
}

function splitDomains(s: string | undefined): string[] {
  return String(s || '')
    .split(/[\r\n,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export const ConfigsFeedbackPage: React.FC<Props> = ({ filters, refreshTick, onInspect }) => {
  const [isp, setIsp] = useState('');
  const [vmtaType, setVmtaType] = useState('');
  const [linkType, setLinkType] = useState('');
  const [serverId, setServerId] = useState('');
  const [networkId, setNetworkId] = useState<string>('');
  const [feedbackMode, setFeedbackMode] = useState<'positive' | 'revenue' | 'all'>('positive');
  const [sortBy, setSortBy] = useState<string>('revenue');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [data, setData] = useState<ConfigsFeedbackResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeConfig, setActiveConfig] = useState<ConfigFeedbackRow | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [bodyView, setBodyView] = useState<'raw' | 'preview'>('raw');

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search), 240);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .configsFeedback({
        filters,
        isp,
        vmta_type: vmtaType,
        link_type: linkType,
        server_id: serverId,
        network_id: networkId ? Number(networkId) : null,
        feedback_mode: feedbackMode,
        sort_by: sortBy,
        sort_dir: sortDir,
        search: debouncedSearch,
        limit: 250,
      })
      .then((res) => !cancelled && setData(res))
      .catch((e) => !cancelled && setError(e?.message || 'Failed to load configs feedback'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [
    filters,
    refreshTick,
    isp,
    vmtaType,
    linkType,
    serverId,
    networkId,
    feedbackMode,
    sortBy,
    sortDir,
    debouncedSearch,
  ]);

  useEffect(() => {
    if (!activeConfig) return;
    setBodyView('raw');
    setCopiedKey(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveConfig(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeConfig]);

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const hasLocalFilters = Boolean(
    isp || vmtaType || linkType || serverId || networkId || search.trim() || feedbackMode !== 'positive'
  );

  const resetLocal = () => {
    setIsp('');
    setVmtaType('');
    setLinkType('');
    setServerId('');
    setNetworkId('');
    setSearch('');
    setFeedbackMode('positive');
  };

  const copyText = async (key: string, text: string, label = 'Copied to clipboard') => {
    const ok = await copyWithFeedback(text, label);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    }
  };

  const buildFullConfigBundle = (cfg: ConfigFeedbackRow): string => {
    const lines = [
      `=== RETURN PATH ===`,
      cfg.return_path || '(Null / Empty)',
      ``,
      `=== REDIRECT DOMAIN(S) ===`,
      cfg.redirect_domains ? splitDomains(cfg.redirect_domains).join('\n') : '(None)',
    ];
    if (cfg.tracking_domains) {
      lines.push(``, `=== TRACKING DOMAIN(S) ===`, splitDomains(cfg.tracking_domains).join('\n'));
    }
    lines.push(
      ``,
      `=== HEADER ===`,
      cfg.custom_headers || '(None)',
      ``,
      `=== BODY ===`,
      cfg.body_html || '(Empty)'
    );
    return lines.join('\n');
  };

  const sum = data?.summary;
  const facets = data?.facets;
  const rows = data?.rows || [];

  const sortHeader = (col: string, label: string, align: 'left' | 'right' = 'right') => (
    <th
      onClick={() => toggleSort(col)}
      className={`py-2.5 px-3 font-semibold cursor-pointer select-none hover:text-indigo-500 transition-colors whitespace-nowrap ${
        align === 'right' ? 'text-right' : 'text-left'
      } ${sortBy === col ? 'text-indigo-500 dark:text-indigo-400' : ''}`}
      title={`Sort by ${label} (${sortBy === col && sortDir === 'desc' ? 'bottom to top' : 'top to bottom'})`}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {sortBy === col ? (
          sortDir === 'desc' ? (
            <ArrowDown className="w-3 h-3" />
          ) : (
            <ArrowUp className="w-3 h-3" />
          )
        ) : (
          <ArrowUpDown className="w-3 h-3 opacity-50" />
        )}
      </span>
    </th>
  );

  return (
    <div className="p-4 lg:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-emerald-500" />
            <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              Configs Positive Feedback
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Full sending configs (Header + Return Path + Body + Redirect Domain) generating positive feedback across ISPs &amp; VMTA Types
            {data?.period?.from ? ` · ${data.period.from} → ${data.period.to}` : ''}
          </p>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-4 border-l-emerald-500 rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Positive Configs</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-slate-900 dark:text-white">
            {loading ? '—' : fmtInt(sum?.matched_configs)}
          </div>
          <div className="text-[10px] text-slate-400 mt-1">
            {fmtInt(sum?.revenue_configs)} w/ revenue · {fmtInt(sum?.total_configs)} total
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-4 border-l-emerald-400 rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Revenue</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-emerald-500">
            {loading ? '—' : fmtCurrency(sum?.revenue)}
          </div>
          <div className="text-[10px] text-slate-400 mt-1">{fmtInt(sum?.conversions)} conversions</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-4 border-l-indigo-500 rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Weighted EPC</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-indigo-500 dark:text-indigo-400">
            {loading ? '—' : fmtEpc(sum?.epc)}
          </div>
          <div className="text-[10px] text-slate-400 mt-1">eCPM: {fmtCurrency(sum?.ecpm)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-4 border-l-blue-500 rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Clicks</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-blue-500 dark:text-blue-400">
            {loading ? '—' : fmtInt(sum?.clicks)}
          </div>
          <div className="text-[10px] text-slate-400 mt-1">CTR: {fmtPct(sum?.click_rate)} · CTOR: {fmtPct(sum?.ctor)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-4 border-l-sky-500 rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Opens</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-sky-500 dark:text-sky-400">
            {loading ? '—' : fmtCompact(sum?.opens)}
          </div>
          <div className="text-[10px] text-slate-400 mt-1">Open Rate: {fmtPct(sum?.open_rate)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-4 border-l-slate-400 rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Nmb Sent</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-slate-900 dark:text-white">
            {loading ? '—' : fmtCompact(sum?.received)}
          </div>
          <div className="text-[10px] text-slate-400 mt-1">{fmtInt(sum?.drops_count)} drops</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-4 border-l-violet-500 rounded-xl p-3.5 shadow-sm">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Delivered</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-slate-900 dark:text-white">
            {loading ? '—' : fmtCompact(sum?.delivered)}
          </div>
          <div className="text-[10px] text-slate-400 mt-1">Rate: {fmtPct(sum?.delivery_rate)}</div>
        </div>
      </div>

      {/* Filter Bar (ISP, VMTA Type, Link Type, Server, Network, Feedback Mode, Search) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Feedback Mode Switcher */}
          <div className="inline-flex bg-slate-100 dark:bg-slate-950 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
            {(
              [
                ['positive', 'Positive Feedback (Rev/Clicks/Opens > 0)'],
                ['revenue', 'With Revenue ($ > 0)'],
                ['all', 'All Configs'],
              ] as const
            ).map(([m, lbl]) => (
              <button
                key={m}
                type="button"
                onClick={() => setFeedbackMode(m)}
                className={`px-3 py-1.5 rounded-md font-semibold transition-colors ${
                  feedbackMode === m
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {hasLocalFilters && (
            <button
              type="button"
              onClick={resetLocal}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:text-rose-500 border border-slate-200 dark:border-slate-800"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Config Filters
            </button>
          )}
        </div>

        {/* VMTA Type Quick Pills */}
        {facets?.vmta_types && facets.vmta_types.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mr-1">
              VMTA Type:
            </span>
            <button
              type="button"
              onClick={() => setVmtaType('')}
              className={`px-2.5 py-1 rounded-lg font-semibold border transition-colors ${
                vmtaType === ''
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
              }`}
            >
              All Types
            </button>
            {facets.vmta_types.map((vt) => {
              const active = vmtaType === vt.value;
              return (
                <button
                  key={vt.value}
                  type="button"
                  onClick={() => setVmtaType(active ? '' : vt.value)}
                  className={`px-2.5 py-1 rounded-lg font-medium border transition-colors tabular-nums ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
                  }`}
                >
                  {vt.label}{' '}
                  <span className="opacity-75 text-[10.5px]">
                    ({vt.drops} · {fmtCurrency(vt.revenue)})
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Dropdown Row: ISP, Link Type, Server, Network, Search */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <select
            value={isp}
            onChange={(e) => setIsp(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-medium"
          >
            <option value="">All ISPs ({facets?.isps?.length || 0})</option>
            {(facets?.isps || []).map((it) => (
              <option key={it.value} value={it.value}>
                {it.label} ({it.drops} drops · {fmtCurrency(it.revenue)})
              </option>
            ))}
          </select>

          <select
            value={linkType}
            onChange={(e) => setLinkType(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-medium"
          >
            <option value="">All Link Types</option>
            {(facets?.link_types || []).map((it) => (
              <option key={it.value} value={it.value}>
                {it.label} ({it.drops})
              </option>
            ))}
          </select>

          <select
            value={serverId}
            onChange={(e) => setServerId(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-medium"
          >
            <option value="">All Servers</option>
            {(facets?.servers || []).map((it) => (
              <option key={it.value} value={it.value}>
                {it.label} ({it.drops})
              </option>
            ))}
          </select>

          <select
            value={networkId}
            onChange={(e) => setNetworkId(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-medium"
          >
            <option value="">All Affiliate Networks</option>
            {(facets?.networks || [])
              .filter((n) => n.value !== '0')
              .map((it) => (
                <option key={it.value} value={it.value}>
                  {it.label} ({fmtCurrency(it.revenue)})
                </option>
              ))}
          </select>

          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Header, Return Path, Redirect Domain, Body, Offer..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs">
          {error}
        </div>
      )}

      {/* Main Configs Positive Feedback Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <SlidersHorizontal className="w-4 h-4 text-indigo-400" />
            <span>
              Full Sending Configs ({fmtInt(rows.length)} shown)
            </span>
          </div>
          <span className="text-[11px] text-slate-400">
            Click any row to inspect &amp; copy Full Header, Return Path, Body &amp; Redirect Domain
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs tabular-nums">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-3 text-left font-semibold">Config (From / Subject / Body)</th>
                <th className="py-2.5 px-2.5 text-left font-semibold">Return Path &amp; Redirect</th>
                <th className="py-2.5 px-2.5 text-left font-semibold">ISP</th>
                <th className="py-2.5 px-2.5 text-left font-semibold">VMTA Type</th>
                {sortHeader('received', 'Nmb Sent')}
                {sortHeader('opens', 'Opens')}
                {sortHeader('clicks', 'Clicks')}
                {sortHeader('conversions', 'Conv')}
                {sortHeader('revenue', 'Revenue')}
                {sortHeader('epc', 'EPC')}
                <th className="py-2.5 px-3 text-right font-semibold">Config</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {loading ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400">
                    Loading configs positive feedback...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400">
                    No configs matched your current filters. Try switching to &ldquo;All Configs&rdquo; or broadening the date range.
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const vtCls =
                    VMTA_BADGE[r.vmta_type] ||
                    'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30';
                  const redirs = splitDomains(r.redirect_domains);
                  return (
                    <tr
                      key={r.config_id}
                      onClick={() => setActiveConfig(r)}
                      className="hover:bg-indigo-500/10 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-3 max-w-[300px]">
                        <div className="font-semibold text-slate-900 dark:text-white truncate" title={r.from_line}>
                          {r.from_line}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5" title={r.subject_line}>
                          Subj: {r.subject_line}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-slate-400">
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                            {fmtInt(r.drops_count)} drop{r.drops_count === 1 ? '' : 's'}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-600 dark:text-violet-400">
                            Body {fmtBytes(r.body_length)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                            {r.link_type}
                          </span>
                          {r.last_day && <span>{r.last_day}</span>}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 max-w-[230px]">
                        <div className="flex items-center gap-1 text-[11px] truncate" title={r.return_path ? `Click to copy: ${r.return_path}` : 'Null Return-Path'}>
                          <span className="text-[10px] uppercase font-semibold text-slate-400 shrink-0">RP:</span>
                          {r.return_path ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                copyText(`cfg_rp_${r.config_id}`, r.return_path, 'Copied Return-Path');
                              }}
                              className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline font-mono truncate text-left"
                            >
                              <span className="truncate">{r.return_path}</span>
                              {copiedKey === `cfg_rp_${r.config_id}` ? (
                                <Check className="w-2.5 h-2.5 text-emerald-500 shrink-0" />
                              ) : (
                                <Copy className="w-2.5 h-2.5 opacity-50 shrink-0" />
                              )}
                            </button>
                          ) : (
                            <span className="italic text-slate-400">Null (empty)</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 text-[11px] truncate mt-0.5" title={redirs.length ? `Click to copy: ${redirs.join(', ')}` : '—'}>
                          <span className="text-[10px] uppercase font-semibold text-slate-400 shrink-0">Redir:</span>
                          {redirs.length > 0 ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                copyText(`cfg_redir_${r.config_id}`, redirs.join('\n'), 'Copied Redirect Domain(s)');
                              }}
                              className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline font-mono truncate text-left"
                            >
                              <span className="truncate">
                                {redirs[0]}
                                {redirs.length > 1 ? ` +${redirs.length - 1}` : ''}
                              </span>
                              {copiedKey === `cfg_redir_${r.config_id}` ? (
                                <Check className="w-2.5 h-2.5 text-emerald-500 shrink-0" />
                              ) : (
                                <Copy className="w-2.5 h-2.5 opacity-50 shrink-0" />
                              )}
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap font-semibold text-slate-700 dark:text-slate-200">
                        {r.isp}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${vtCls}`}>
                          {r.vmta_type}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="font-semibold text-slate-900 dark:text-white">{fmtCompact(r.received)}</div>
                        <div className="text-[10px] text-slate-400">
                          Dlv: {fmtCompact(r.delivered)} ({fmtPct(r.delivery_rate)})
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="font-semibold text-sky-500 dark:text-sky-400">{fmtInt(r.opens)}</div>
                        <div className="text-[10px] text-slate-400">{fmtPct(r.open_rate)}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="font-semibold text-blue-500 dark:text-blue-400">{fmtInt(r.clicks)}</div>
                        <div className="text-[10px] text-slate-400">CTR {fmtPct(r.click_rate)}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-amber-500 whitespace-nowrap">
                        {fmtInt(r.conversions)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-emerald-500 whitespace-nowrap">
                        {fmtCurrency(r.revenue)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-indigo-500 dark:text-indigo-400 whitespace-nowrap">
                        {fmtEpc(r.epc)}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveConfig(r);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                        >
                          <Eye className="w-3 h-3" />
                          Full Config
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Full Config Inspector Modal (Header + Return Path + Body + Redirect Domain) */}
      {activeConfig && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveConfig(null);
          }}
        >
          <div className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/50">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  Full Sending Config — {activeConfig.isp} · {activeConfig.vmta_type}
                </h3>
                <p className="text-[11px] text-slate-400 truncate">
                  {activeConfig.from_line} — {activeConfig.subject_line}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => copyText('full', buildFullConfigBundle(activeConfig))}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  {copiedKey === 'full' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey === 'full' ? 'Copied Full Config!' : 'Copy Full Config'}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveConfig(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              {/* Metrics bar */}
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center tabular-nums">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Sent</div>
                  <div className="font-bold text-sm mt-0.5">{fmtCompact(activeConfig.received)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Opens</div>
                  <div className="font-bold text-sm mt-0.5 text-sky-500">{fmtInt(activeConfig.opens)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Clicks</div>
                  <div className="font-bold text-sm mt-0.5 text-blue-500">{fmtInt(activeConfig.clicks)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Conv</div>
                  <div className="font-bold text-sm mt-0.5 text-amber-500">{fmtInt(activeConfig.conversions)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Revenue</div>
                  <div className="font-bold text-sm mt-0.5 text-emerald-500">{fmtCurrency(activeConfig.revenue)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">EPC</div>
                  <div className="font-bold text-sm mt-0.5 text-indigo-400">{fmtEpc(activeConfig.epc)}</div>
                </div>
              </div>

              {/* Return Path + Redirect Domain Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Return Path */}
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                      <CornerDownRight className="w-3.5 h-3.5 text-emerald-500" />
                      Return Path
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText('rp', activeConfig.return_path || '')}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-slate-200/80 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                    >
                      {copiedKey === 'rp' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'rp' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11.5px] break-all">
                    {activeConfig.return_path ? (
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                        {activeConfig.return_path}
                      </span>
                    ) : (
                      <span className="italic text-slate-400">(Null / Empty Return-Path)</span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10.5px] text-slate-500 dark:text-slate-400">
                    {activeConfig.content_type && (
                      <span className="px-2 py-0.5 rounded bg-slate-200/60 dark:bg-slate-800">
                        Type: <b>{activeConfig.content_type}</b>
                      </span>
                    )}
                    {activeConfig.charset && (
                      <span className="px-2 py-0.5 rounded bg-slate-200/60 dark:bg-slate-800">
                        Charset: <b>{activeConfig.charset}</b>
                      </span>
                    )}
                    {activeConfig.transfer_encoding && (
                      <span className="px-2 py-0.5 rounded bg-slate-200/60 dark:bg-slate-800">
                        Encoding: <b>{activeConfig.transfer_encoding}</b>
                      </span>
                    )}
                  </div>
                </div>

                {/* Redirect Domain(s) */}
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                      <Globe className="w-3.5 h-3.5 text-sky-500" />
                      Redirect Domain(s)
                      {activeConfig.redirect_source === 'placeholders' && (
                        <span className="text-[10px] font-normal px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                          via placeholder
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        copyText('redir', splitDomains(activeConfig.redirect_domains).join('\n'))
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-slate-200/80 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                    >
                      {copiedKey === 'redir' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'redir' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 min-h-[36px]">
                    {splitDomains(activeConfig.redirect_domains).length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {splitDomains(activeConfig.redirect_domains).map((dom) => (
                          <code
                            key={dom}
                            className="px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20 font-mono text-[11px]"
                          >
                            {dom}
                          </code>
                        ))}
                      </div>
                    ) : (
                      <span className="italic text-slate-400 text-[11px]">(No redirect domain recorded)</span>
                    )}
                  </div>
                  {activeConfig.tracking_domains && (
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400 break-all">
                      <span className="font-semibold">Tracking Domain:</span>{' '}
                      <code className="font-mono text-slate-700 dark:text-slate-300">
                        {activeConfig.tracking_domains}
                      </code>
                    </div>
                  )}
                </div>
              </div>

              {/* Full Header Config */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                    <FileText className="w-3.5 h-3.5 text-indigo-400" />
                    Full Header
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText('hdr', activeConfig.custom_headers || '')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
                  >
                    {copiedKey === 'hdr' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedKey === 'hdr' ? 'Copied Header!' : 'Copy Header'}
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-950 text-slate-200 text-[11.5px] font-mono overflow-x-auto whitespace-pre-wrap border border-slate-800 max-h-64">
                  {activeConfig.custom_headers || '(No custom headers recorded on this drop)'}
                </pre>
              </div>

              {/* Full Body (Raw HTML / Visual Preview) */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                      <Code2 className="w-3.5 h-3.5 text-violet-400" />
                      Full Body
                    </span>
                    <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 tabular-nums">
                      {fmtBytes(activeConfig.body_length)} · {fmtInt(activeConfig.body_length)} chars
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex bg-slate-100 dark:bg-slate-950 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setBodyView('raw')}
                        className={`px-2.5 py-0.5 rounded-md font-semibold transition-colors ${
                          bodyView === 'raw'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Raw Code
                      </button>
                      <button
                        type="button"
                        onClick={() => setBodyView('preview')}
                        className={`px-2.5 py-0.5 rounded-md font-semibold transition-colors ${
                          bodyView === 'preview'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Visual Preview
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText('body', activeConfig.body_html || '')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-violet-600 hover:bg-violet-500 text-white"
                    >
                      {copiedKey === 'body' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'body' ? 'Copied Body!' : 'Copy Body'}
                    </button>
                  </div>
                </div>

                {bodyView === 'raw' ? (
                  <pre className="p-3 rounded-xl bg-slate-950 text-slate-200 text-[11.5px] font-mono overflow-x-auto whitespace-pre-wrap break-words border border-slate-800 max-h-80">
                    {activeConfig.body_html || '(Empty body)'}
                  </pre>
                ) : (
                  <iframe
                    sandbox=""
                    title="Email Body Preview"
                    srcDoc={activeConfig.body_html || '<p style="color:#666;font-family:sans-serif;padding:16px">Empty body</p>'}
                    className="w-full h-80 bg-white rounded-xl border border-slate-200 dark:border-slate-700"
                  />
                )}
              </div>

              {/* Campaign Metadata grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11.5px]">
                <div><span className="text-slate-400">ISP:</span> <b className="ml-1">{activeConfig.isp}</b></div>
                <div><span className="text-slate-400">VMTA Type:</span> <b className="ml-1">{activeConfig.vmta_type}</b></div>
                <div><span className="text-slate-400">Link Type:</span> <b className="ml-1">{activeConfig.link_type}</b></div>
                <div><span className="text-slate-400">Process Mode:</span> <b className="ml-1">{activeConfig.process_mode}</b></div>
                {activeConfig.creative && (
                  <div><span className="text-slate-400">Creative:</span> <b className="ml-1">#{activeConfig.creative}</b></div>
                )}
                <div>
                  <span className="text-slate-400">Period:</span>{' '}
                  <b className="ml-1">
                    {activeConfig.first_day || '—'} → {activeConfig.last_day || '—'}
                  </b>
                </div>
                <div className="sm:col-span-2"><span className="text-slate-400">Networks:</span> <span className="ml-1">{activeConfig.networks_list || '—'}</span></div>
                <div className="sm:col-span-2"><span className="text-slate-400">Offers ({activeConfig.offers_count}):</span> <span className="ml-1">{activeConfig.offers_list || '—'}</span></div>
                <div className="sm:col-span-2"><span className="text-slate-400">Servers:</span> <span className="ml-1">{activeConfig.servers_list || '—'}</span></div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/50">
              {activeConfig.sample_drop_id > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    const id = activeConfig.sample_drop_id;
                    setActiveConfig(null);
                    onInspect('drop', String(id), `Drop #${id}`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-500/15 text-indigo-500 dark:text-indigo-400 hover:bg-indigo-500/25"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Inspect Latest Drop (#{activeConfig.sample_drop_id})
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setActiveConfig(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
