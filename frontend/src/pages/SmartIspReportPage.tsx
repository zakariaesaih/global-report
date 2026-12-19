import React, { useEffect, useState } from 'react';
import {
  Brain,
  Sparkles,
  Copy,
  Check,
  Globe,
  CornerDownRight,
  FileText,
  Code2,
  Clock,
  Trophy,
  SlidersHorizontal,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  CheckCircle2,
  Info,
  Eye,
  X,
  ExternalLink,
  Search,
  ChevronDown,
  ChevronRight,
  Layers,
  Send,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
} from 'lucide-react';
import { api } from '../api';
import { copyWithFeedback } from '../clipboard';
import {
  FilterSpec,
  SmartHeaderConfigItem,
  SmartIspReportResponse,
  SmartOfferItem,
  SmartRankedItem,
  SmartVmtaSubReport,
} from '../types';
import { fmtCompact, fmtCurrency, fmtEpc, fmtInt, fmtPct } from '../format';

type SortDir = 'desc' | 'asc';
interface SortSpec {
  col: string;
  dir: SortDir;
}

function sortRows<T extends Record<string, any>>(
  rows: T[],
  spec: SortSpec,
  isText = false
): T[] {
  const { col, dir } = spec;
  return [...rows].sort((a, b) => {
    const av = a[col];
    const bv = b[col];
    if (isText || typeof av === 'string' || typeof bv === 'string') {
      const sa = String(av ?? '');
      const sb = String(bv ?? '');
      const cmp = sa.localeCompare(sb, undefined, { sensitivity: 'base' });
      if (cmp !== 0) return dir === 'asc' ? cmp : -cmp;
    } else {
      const aNull = av === null || av === undefined || Number.isNaN(Number(av));
      const bNull = bv === null || bv === undefined || Number.isNaN(Number(bv));
      if (aNull && bNull) {
        // tie-break below
      } else if (aNull) {
        return 1;
      } else if (bNull) {
        return -1;
      } else {
        const diff = Number(av) - Number(bv);
        if (diff !== 0) return dir === 'asc' ? diff : -diff;
      }
    }
    const revDiff = Number(b.revenue ?? b.total_revenue ?? 0) - Number(a.revenue ?? a.total_revenue ?? 0);
    if (revDiff !== 0) return revDiff;
    return Number(b.open_rate ?? 0) - Number(a.open_rate ?? 0);
  });
}

function cleanTagName(feature: string): string {
  return feature.replace(/^Header:\s*/i, '').trim();
}

interface Props {
  filters: FilterSpec;
  refreshTick: number;
  onInspect: (dim: string, val: string, title: string) => void;
}

type SmartTab = 'vmta_sub' | 'domains' | 'headers' | 'tags' | 'timing' | 'verticals' | 'offers';

const VMTA_DOT: Record<string, string> = {
  'OAuth2 Graph': 'bg-emerald-500',
  'SMTP VMTAs': 'bg-blue-500',
  Routes: 'bg-violet-500',
  'Default IP VMTAs': 'bg-slate-400',
};

const VMTA_ACTIVE_CLS: Record<string, string> = {
  'OAuth2 Graph': 'bg-emerald-600 text-white border-emerald-600 shadow-sm',
  'SMTP VMTAs': 'bg-blue-600 text-white border-blue-600 shadow-sm',
  Routes: 'bg-violet-600 text-white border-violet-600 shadow-sm',
  'Default IP VMTAs': 'bg-slate-600 text-white border-slate-600 shadow-sm',
};

function scoreBadgeCls(score: number): string {
  if (score >= 70) return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30';
  if (score >= 45) return 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30';
  if (score >= 25) return 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30';
  return 'bg-slate-500/15 text-slate-500 dark:text-slate-400 border-slate-500/30';
}

function verdictBadgeCls(v: string): string {
  if (v === 'Top Winner') return 'bg-emerald-500/20 text-emerald-500 border-emerald-500/40';
  if (v === 'Strong Inboxer') return 'bg-sky-500/15 text-sky-500 border-sky-500/30';
  if (v === 'Profitable') return 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30';
  if (v === 'Promising') return 'bg-amber-500/15 text-amber-500 border-amber-500/30';
  return 'bg-slate-500/15 text-slate-400 border-slate-500/30';
}

function fmtBytes(n: number | undefined): string {
  const v = Number(n || 0);
  if (v <= 0) return '0 B';
  if (v < 1024) return `${v} B`;
  return `${(v / 1024).toFixed(1)} KB`;
}

export const SmartIspReportPage: React.FC<Props> = ({ filters, refreshTick, onInspect }) => {
  const [selectedIsp, setSelectedIsp] = useState<string>('');
  const [selectedVmtaType, setSelectedVmtaType] = useState<string>('');
  const [scope, setScope] = useState<'all_time' | 'last_30_days' | 'last_7_days' | 'global_filter'>('all_time');
  const [verticalScope, setVerticalScope] = useState<'all_isps' | 'selected_isp'>('all_isps');
  const [activeTab, setActiveTab] = useState<SmartTab>('domains');

  const [data, setData] = useState<SmartIspReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activeHdr, setActiveHdr] = useState<SmartHeaderConfigItem | null>(null);
  const [bodyView, setBodyView] = useState<'raw' | 'preview'>('raw');
  const [vertSearch, setVertSearch] = useState('');
  const [offerSearch, setOfferSearch] = useState('');
  const [offerOnlyRev, setOfferOnlyRev] = useState(false);
  const [offerVertFilter, setOfferVertFilter] = useState('__ALL__');
  const [expandedVerts, setExpandedVerts] = useState<Record<string, boolean>>({});
  const [tableSorts, setTableSorts] = useState<Record<string, SortSpec>>({
    from_dom: { col: 'inbox_score', dir: 'desc' },
    rp: { col: 'inbox_score', dir: 'desc' },
    redir: { col: 'inbox_score', dir: 'desc' },
    track: { col: 'inbox_score', dir: 'desc' },
    dyntag: { col: 'inbox_score', dir: 'desc' },
    headers: { col: 'inbox_score', dir: 'desc' },
    tags: { col: 'open_lift_pct', dir: 'desc' },
    vmta_sub: { col: 'inbox_score', dir: 'desc' },
    verticals: { col: 'total_revenue', dir: 'desc' },
    vert_lists: { col: 'revenue', dir: 'desc' },
    top_offers: { col: 'revenue', dir: 'desc' },
  });

  const getSort = (tableId: string, fallbackCol = 'inbox_score'): SortSpec =>
    tableSorts[tableId] || { col: fallbackCol, dir: 'desc' };

  const toggleSort = (tableId: string, col: string, isText = false) => {
    setTableSorts((prev) => {
      const cur = prev[tableId];
      if (cur && cur.col === col) {
        return { ...prev, [tableId]: { col, dir: cur.dir === 'desc' ? 'asc' : 'desc' } };
      }
      return { ...prev, [tableId]: { col, dir: isText ? 'asc' : 'desc' } };
    });
  };

  const applyDomainBulkSort = (col: string) => {
    setTableSorts((prev) => {
      const cur = prev.from_dom;
      const nextDir: SortDir = cur && cur.col === col ? (cur.dir === 'desc' ? 'asc' : 'desc') : 'desc';
      const spec: SortSpec = { col, dir: nextDir };
      return {
        ...prev,
        from_dom: spec,
        rp: spec,
        redir: spec,
        track: spec,
      };
    });
  };

  const renderSortTh = (
    tableId: string,
    col: string,
    label: string,
    align: 'left' | 'center' | 'right' = 'right',
    isText = false,
    extraCls = ''
  ) => {
    const cur = getSort(tableId);
    const active = cur.col === col;
    return (
      <th
        onClick={() => toggleSort(tableId, col, isText)}
        className={`py-2 px-2.5 font-semibold cursor-pointer select-none whitespace-nowrap hover:text-indigo-500 transition-colors ${
          align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'
        } ${active ? 'text-indigo-500 dark:text-indigo-400' : ''} ${extraCls}`}
        title={`Sort by ${label} (${active && cur.dir === 'desc' ? 'bottom to top' : 'top to bottom'})`}
      >
        <span className="inline-flex items-center gap-1">
          {label}
          {active ? (
            cur.dir === 'desc' ? (
              <ArrowDown className="w-3 h-3 shrink-0" />
            ) : (
              <ArrowUp className="w-3 h-3 shrink-0" />
            )
          ) : (
            <ArrowUpDown className="w-3 h-3 opacity-45 shrink-0" />
          )}
        </span>
      </th>
    );
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .smartIspReport({
        filters,
        isp: selectedIsp,
        vmta_type: selectedVmtaType,
        scope,
        vertical_scope: verticalScope,
      })
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setOfferVertFilter('__ALL__');
        if (!selectedIsp && res.selected_isp) {
          setSelectedIsp(res.selected_isp);
        }
      })
      .catch((e) => !cancelled && setError(e?.message || 'Failed to compute Smart ISP Report'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [filters, refreshTick, selectedIsp, selectedVmtaType, scope, verticalScope]);

  useEffect(() => {
    if (!activeHdr) return;
    setBodyView('raw');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveHdr(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeHdr]);

  const copyText = async (key: string, text: string, label = 'Copied to clipboard') => {
    const ok = await copyWithFeedback(text, label);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    }
  };

  const buildVmtaSubReportText = (sr: SmartVmtaSubReport): string => {
    const lines = [
      `=== ${baseIspLabel} · ${sr.vmta_type} (${data?.scope || 'all_time'}) ===`,
      `Inbox Score:        ${sr.inbox_score}/100 (${sr.verdict})`,
      `Performance:        ${fmtInt(sr.drops_count)} drops | ${fmtCompact(sr.delivered)} dlv | ${fmtPct(sr.open_rate)} OR | ${fmtInt(sr.clicks)} clicks | ${fmtCurrency(sr.revenue)} rev | ${fmtEpc(sr.epc)} EPC`,
      `Best From Domain:   ${sr.best_from_domain?.label || '—'}`,
      `Best Return Path:   ${sr.best_return_path?.label || '—'}`,
      `Best Redirect Dom:  ${sr.best_redirect_domain?.label || '—'}`,
      `Best Tracking Dom:  ${sr.best_tracking_domain?.label || '—'}`,
      `Peak Send Window:   ${sr.best_timing || '—'}`,
    ];
    if (sr.best_header) {
      lines.push(`Best Header:        ${sr.best_header.label}${sr.best_header.subject_line ? ` — ${sr.best_header.subject_line}` : ''}`);
    }
    return lines.join('\n');
  };

  const buildHeaderBundle = (h: SmartHeaderConfigItem): string =>
    [
      `=== RETURN PATH ===\n${h.return_path || '(Null / Empty)'}`,
      `=== FROM DOMAIN(S) ===\n${h.from_domains.length ? h.from_domains.join('\n') : '(None)'}`,
      `=== REDIRECT DOMAIN(S) ===\n${h.redirect_domains || '(None)'}`,
      ...(h.tracking_domains ? [`=== TRACKING DOMAIN(S) ===\n${h.tracking_domains}`] : []),
      `=== HEADER ===\n${h.custom_headers || '(None)'}`,
      `=== BODY ===\n${h.body_html || '(Empty)'}`,
    ].join('\n\n');

  const buildWinningRecipeText = (): string => {
    if (!data) return '';
    const bp = data.blueprint;
    const baseTitle = data.selected_isp === '__ALL__' ? 'ALL ISPs' : data.selected_isp;
    const vmtaSuffix = data.selected_vmta_type && data.selected_vmta_type !== '__ALL__' ? ` · ${data.selected_vmta_type}` : '';
    const ispTitle = `${baseTitle}${vmtaSuffix}`;
    const lines = [
      `=== SMART ISP WINNING PLAYBOOK: ${ispTitle} (${data.scope}) ===`,
      `Best VMTA Type:     ${bp.vmta_type?.label || '—'}`,
      `Best From Domain:   ${bp.from_domain?.label || '—'}`,
      `Best Return Path:   ${bp.return_path?.label || '—'}`,
      `Best Redirect Dom:  ${bp.redirect_domain?.label || '—'}`,
      `Best Tracking Dom:  ${bp.tracking_domain?.label || '—'}`,
      `Best Link / Enc:    ${bp.link_type?.label || '—'} | ${bp.encoding?.label || '—'}`,
      `Best Send Window:   ${bp.best_weekday?.label || '—'} around ${bp.best_hour?.label || '—'} UTC`,
      ...(bp.top_offer ? [`Top Offer:          ${bp.top_offer.offer_name}${bp.top_offer.external_offer_id ? ` (#${bp.top_offer.external_offer_id})` : ''} | Rev ${fmtCurrency(bp.top_offer.revenue)} | EPC ${fmtEpc(bp.top_offer.epc)}`] : []),
      `Recommended Tags:   ${(bp.recommended_tags || []).map((t) => `${t.feature} (+${t.open_lift_pct}%)`).join(', ') || '—'}`,
    ];
    if (bp.header_config) {
      lines.push(
        ``,
        `=== TOP WINNING HEADER ===`,
        bp.header_config.custom_headers || '(None)',
        ``,
        `=== TOP WINNING BODY ===`,
        bp.header_config.body_html || '(Empty)'
      );
    }
    return lines.join('\n');
  };

  const baseIspLabel = !data ? '—' : data.selected_isp === '__ALL__' ? 'All ISPs' : data.selected_isp;
  const activeVmta = data?.selected_vmta_type && data.selected_vmta_type !== '__ALL__' ? data.selected_vmta_type : '';
  const ispLabel = activeVmta ? `${baseIspLabel} · ${activeVmta}` : baseIspLabel;
  const bp = data?.blueprint;
  const sum = data?.isp_summary;

  const renderRankedTable = (
    title: string,
    icon: React.ReactNode,
    items: SmartRankedItem[],
    copyPrefix: string,
    emptyMsg: string
  ) => {
    const sortSpec = getSort(copyPrefix, 'inbox_score');
    const sortedItems = sortRows(items, sortSpec, sortSpec.col === 'label');
    const copyableValues = sortedItems
      .map((x) => (x.key === '__NULL__' ? '' : x.label))
      .filter(Boolean);

    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
            {icon}
            <span>{title}</span>
            <span className="text-[11px] font-normal text-slate-400">({sortedItems.length})</span>
          </div>
          {copyableValues.length > 0 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  copyText(
                    `${copyPrefix}_top10`,
                    copyableValues.slice(0, 10).join('\n'),
                    `Copied Top ${Math.min(10, copyableValues.length)} (${sortSpec.col.replace('_', ' ')})`
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                title="Copy Top 10 in current sort order"
              >
                {copiedKey === `${copyPrefix}_top10` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                {copiedKey === `${copyPrefix}_top10` ? 'Copied!' : 'Copy Top 10'}
              </button>
              {copyableValues.length > 10 && (
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      `${copyPrefix}_all`,
                      copyableValues.join('\n'),
                      `Copied all ${copyableValues.length} items`
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-emerald-600 hover:text-white transition-colors"
                  title="Copy every row in current sort order"
                >
                  {copiedKey === `${copyPrefix}_all` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === `${copyPrefix}_all` ? 'Copied!' : `Copy All (${copyableValues.length})`}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs tabular-nums">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-3 text-left font-semibold">#</th>
                {renderSortTh(copyPrefix, 'label', 'Value', 'left', true, 'px-3')}
                {renderSortTh(copyPrefix, 'inbox_score', 'Inbox Score', 'center')}
                {renderSortTh(copyPrefix, 'drops_count', 'Drops', 'right')}
                {renderSortTh(copyPrefix, 'delivered', 'Delivered', 'right')}
                {renderSortTh(copyPrefix, 'open_rate', 'Open %', 'right')}
                {renderSortTh(copyPrefix, 'clicks', 'Clicks (CTR)', 'right')}
                {renderSortTh(copyPrefix, 'revenue', 'Revenue', 'right')}
                {renderSortTh(copyPrefix, 'epc', 'EPC', 'right')}
                <th className="py-2 px-3 text-right font-semibold">Copy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {!sortedItems.length ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-400">
                    {emptyMsg}
                  </td>
                </tr>
              ) : (
                sortedItems.map((it, i) => {
                  const isNullVal = it.key === '__NULL__';
                  const rowKey = `${copyPrefix}_${it.key}`;
                  return (
                    <tr key={it.key} className="hover:bg-indigo-500/5 transition-colors">
                      <td className="py-2 px-3 text-slate-400 font-semibold">{i + 1}</td>
                      <td className="py-2 px-3 max-w-[260px]">
                        {isNullVal ? (
                          <div className="font-mono font-semibold text-slate-500 italic truncate" title={it.label}>
                            {it.label}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => copyText(rowKey, it.label, 'Copied value')}
                            className="group max-w-full flex items-center gap-1.5 text-left font-mono font-semibold text-slate-900 dark:text-white hover:text-indigo-500 dark:hover:text-indigo-400 transition-colors"
                            title={`Click to copy: ${it.label}`}
                          >
                            <span className="truncate">{it.label}</span>
                            {copiedKey === rowKey ? (
                              <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                            ) : (
                              <Copy className="w-3 h-3 opacity-0 group-hover:opacity-70 shrink-0 transition-opacity" />
                            )}
                          </button>
                        )}
                        <div className="flex flex-wrap items-center gap-1 mt-0.5">
                          <span className={`px-1.5 py-0.2 rounded text-[9.5px] font-semibold border ${verdictBadgeCls(it.verdict)}`}>
                            {it.verdict}
                          </span>
                          <span className="text-[10px] text-slate-400">{it.confidence} conf</span>
                          {it.vmta_types.slice(0, 2).map((vt) => (
                            <span key={vt} className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-[9.5px] text-slate-500 dark:text-slate-400">
                              {vt}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2 px-2.5 text-center whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${scoreBadgeCls(it.inbox_score)}`}>
                          {it.inbox_score}/100
                        </span>
                      </td>
                      <td className="py-2 px-2.5 text-right text-slate-500">{fmtInt(it.drops_count)}</td>
                      <td className="py-2 px-2.5 text-right">
                        <div>{fmtCompact(it.delivered)}</div>
                        <div className="text-[10px] text-slate-400">{fmtPct(it.delivery_rate)} dlv</div>
                      </td>
                      <td className="py-2 px-2.5 text-right">
                        <div className="font-semibold text-sky-500 dark:text-sky-400">{fmtPct(it.open_rate)}</div>
                        <div className="text-[10px] text-slate-400">{fmtInt(it.opens)} opens</div>
                      </td>
                      <td className="py-2 px-2.5 text-right">
                        <div className="font-semibold text-blue-500 dark:text-blue-400">{fmtInt(it.clicks)}</div>
                        <div className="text-[10px] text-slate-400">{fmtPct(it.click_rate)} CTR</div>
                      </td>
                      <td className="py-2 px-2.5 text-right font-bold text-emerald-500 whitespace-nowrap">
                        {fmtCurrency(it.revenue)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-semibold text-indigo-500 dark:text-indigo-400 whitespace-nowrap">
                        {fmtEpc(it.epc)}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          disabled={isNullVal}
                          onClick={() => copyText(rowKey, it.label, 'Copied value')}
                          className={`p-1.5 rounded-lg transition-colors ${
                            isNullVal
                              ? 'bg-slate-100/50 dark:bg-slate-800/40 text-slate-300 dark:text-slate-600 cursor-not-allowed'
                              : copiedKey === rowKey
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white'
                          }`}
                          title={isNullVal ? 'Empty Return-Path (leave Return-Path blank)' : `Copy ${it.label}`}
                        >
                          {copiedKey === rowKey ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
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
    );
  };

  const renderMiniMatrixCard = (title: string, items: SmartRankedItem[]) => (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm space-y-2.5">
      <div className="text-xs font-bold text-slate-800 dark:text-slate-100">{title}</div>
      {!items.length ? (
        <div className="text-xs text-slate-400 py-4 text-center">No data</div>
      ) : (
        <div className="space-y-2">
          {items.slice(0, 6).map((it, idx) => {
            const mKey = `mini_${title}_${it.key}`;
            return (
              <div
                key={it.key}
                onClick={() => copyText(mKey, it.label, `Copied ${title}`)}
                className="group p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800/80 hover:border-indigo-500/50 cursor-pointer flex items-center justify-between gap-2 text-xs tabular-nums transition-colors"
                title={`Click to copy: ${it.label}`}
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                    {idx === 0 && <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                    <span className="truncate">{it.label}</span>
                    {copiedKey === mKey ? (
                      <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                    ) : (
                      <Copy className="w-3 h-3 opacity-0 group-hover:opacity-60 text-indigo-400 shrink-0 transition-opacity" />
                    )}
                  </div>
                  <div className="text-[10.5px] text-slate-400 mt-0.5">
                    {fmtInt(it.drops_count)} drops · {fmtCompact(it.delivered)} dlv · {fmtPct(it.delivery_rate)} dlv%
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="flex items-center justify-end gap-1.5">
                    <span className="text-sky-500 font-semibold">{fmtPct(it.open_rate)} OR</span>
                    <span className="text-emerald-500 font-bold">{fmtCurrency(it.revenue)}</span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {fmtInt(it.clicks)} clicks · Score <b>{it.inbox_score}</b>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const filteredVerticals = (data?.verticals_best_lists || []).filter((v) => {
    const q = vertSearch.trim().toLowerCase();
    if (!q) return true;
    if (v.vertical.toLowerCase().includes(q)) return true;
    return v.lists.some(
      (l) =>
        l.list_name.toLowerCase().includes(q) ||
        l.isp.toLowerCase().includes(q) ||
        l.top_offer.toLowerCase().includes(q)
    );
  });

  const offerVerticalOptions = Array.from(
    new Set((data?.top_offers || []).map((o) => o.vertical).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const filteredTopOffers: SmartOfferItem[] = (data?.top_offers || []).filter((o) => {
    if (offerOnlyRev && Number(o.revenue || 0) <= 0 && Number(o.conversions || 0) <= 0) return false;
    if (offerVertFilter !== '__ALL__' && o.vertical !== offerVertFilter) return false;
    const q = offerSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      o.offer_name.toLowerCase().includes(q) ||
      (o.external_offer_id || '').toLowerCase().includes(q) ||
      String(o.offer_id || '').includes(q) ||
      (o.network_name || '').toLowerCase().includes(q) ||
      (o.vertical || '').toLowerCase().includes(q) ||
      (o.best_list || '').toLowerCase().includes(q) ||
      (o.best_subject || '').toLowerCase().includes(q) ||
      (o.countries || '').toLowerCase().includes(q)
    );
  });

  const offerSortSpec = getSort('top_offers', 'revenue');
  const sortedTopOffers = sortRows(
    filteredTopOffers,
    offerSortSpec,
    ['offer_name', 'network_name', 'vertical', 'best_list', 'last_day'].includes(offerSortSpec.col)
  );

  const maxHourOr = Math.max(1, ...(data?.timing.hours_utc || []).map((h) => h.open_rate));
  const maxDayRev = Math.max(1, ...(data?.timing.weekdays || []).map((d) => d.revenue));
  const maxDayOr = Math.max(1, ...(data?.timing.weekdays || []).map((d) => d.open_rate));

  return (
    <div className="p-4 lg:p-6 space-y-5">
      {/* Header & Data Scope Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Brain className="w-5 h-5 text-indigo-500" />
            <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              Smart ISP Playbook &amp; Vertical Intelligence
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Live data-driven winning recipe for every ISP (From Domains, Return Paths, Redirect Domains, Headers, Tag Lift, Timing) + Best Converting Email List per Vertical — updates automatically with all past &amp; future drops
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
            {(
              [
                ['all_time', 'All Time (Full Learning)'],
                ['last_30_days', 'Last 30d'],
                ['last_7_days', 'Last 7d'],
                ['global_filter', 'Global Period'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setScope(k)}
                className={`px-2.5 py-1.5 rounded-md font-semibold transition-colors ${
                  scope === k
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {data && (
            <button
              type="button"
              onClick={() => copyText('recipe', buildWinningRecipeText(), `Copied ${ispLabel} Winning Playbook`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm"
            >
              {copiedKey === 'recipe' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'recipe' ? 'Copied Playbook!' : 'Copy Winning Playbook'}
            </button>
          )}
        </div>
      </div>

      {scope !== 'global_filter' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs bg-amber-50 dark:bg-amber-950/40 border border-amber-300/70 dark:border-amber-700/60 text-amber-900 dark:text-amber-200">
          <span className="inline-flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span>
              <strong>Period Override Active:</strong> Smart ISP Report is currently showing{' '}
              <strong>{scope === 'all_time' ? 'All Time' : scope === 'last_30_days' ? 'Last 30 Days' : 'Last 7 Days'}</strong>{' '}
              independently of the top Global Filter bar.
            </span>
          </span>
          <button
            type="button"
            onClick={() => setScope('global_filter')}
            className="px-2 py-0.5 rounded font-semibold bg-amber-200/80 dark:bg-amber-800/70 hover:bg-amber-300 dark:hover:bg-amber-700 transition-colors"
          >
            Match Global Period
          </button>
        </div>
      )}

      {/* ISP Selector Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 shadow-sm space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Select Target ISP ({data?.available_isps?.length || 0} ISPs tracked)
          </span>
          {sum && (
            <span className="text-[11px] text-slate-400 tabular-nums">
              Analyzing <b>{fmtInt(sum.drops_count)}</b> drops · <b>{fmtCompact(sum.delivered)}</b> delivered ·{' '}
              <b className="text-sky-500">{fmtPct(sum.open_rate)}</b> avg open rate ·{' '}
              <b className="text-emerald-500">{fmtCurrency(sum.revenue)}</b> revenue on <b>{ispLabel}</b>
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              setSelectedIsp('__ALL__');
              setSelectedVmtaType('');
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              data?.selected_isp === '__ALL__'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
            }`}
          >
            All ISPs
          </button>
          {(data?.available_isps || []).map((item) => {
            const active = data?.selected_isp === item.isp;
            return (
              <button
                key={item.isp}
                type="button"
                onClick={() => {
                  setSelectedIsp(item.isp);
                  setSelectedVmtaType('');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors tabular-nums flex items-center gap-1.5 ${
                  active
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
                }`}
              >
                <span>{item.isp}</span>
                <span className={`text-[10.5px] ${active ? 'text-indigo-100' : 'text-slate-400'}`}>
                  {item.drops_count}d
                  {item.revenue > 0 ? ` · ${fmtCurrency(item.revenue)}` : item.opens > 0 ? ` · ${fmtPct(item.open_rate)} OR` : ''}
                </span>
              </button>
            );
          })}
        </div>

        {/* VMTA Type Sub-Report Pill Strip */}
        {(data?.available_vmta_types || []).length > 0 && (
          <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center gap-1.5">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 mr-1.5">
              VMTA Type Sub-Report:
            </span>
            <button
              type="button"
              onClick={() => setSelectedVmtaType('')}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
                !activeVmta
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
              }`}
            >
              All VMTA Types
            </button>
            {(data?.available_vmta_types || []).map((vt) => {
              const isAct = activeVmta === vt.vmta_type;
              const dotCls = isAct ? 'bg-white' : (VMTA_DOT[vt.vmta_type] || 'bg-slate-400');
              const actCls = VMTA_ACTIVE_CLS[vt.vmta_type] || 'bg-indigo-600 text-white border-indigo-600 shadow-sm';
              return (
                <button
                  key={vt.vmta_type}
                  type="button"
                  onClick={() => setSelectedVmtaType(isAct ? '' : vt.vmta_type)}
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors tabular-nums inline-flex items-center gap-1.5 ${
                    isAct
                      ? actCls
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${dotCls}`} />
                  <span>{vt.vmta_type}</span>
                  <span className={`text-[10.5px] ${isAct ? 'opacity-90' : 'text-slate-400'}`}>
                    {vt.drops_count}d · {fmtPct(vt.open_rate)} OR
                    {vt.revenue > 0 ? ` · ${fmtCurrency(vt.revenue)}` : ''}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="p-12 text-center text-slate-400 text-sm">
          Computing Smart ISP Playbook from live drop, open, click &amp; conversion history...
        </div>
      ) : (
        data && (
          <>
            {/* Recommended Launch Blueprint Card */}
            <div className="bg-gradient-to-br from-indigo-600/10 via-slate-900/5 to-emerald-500/10 dark:from-indigo-950/50 dark:via-slate-900 dark:to-emerald-950/30 border border-indigo-500/30 rounded-2xl p-4 lg:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-500" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Recommended Winning Blueprint for {ispLabel}
                  </h2>
                </div>
                {bp?.header_config && (
                  <button
                    type="button"
                    onClick={() => setActiveHdr(bp.header_config)}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Inspect #1 Winning Full Config
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 text-xs tabular-nums">
                <div
                  onClick={() => bp?.vmta_type && copyText('bp_vmta', bp.vmta_type.label, 'Copied Best VMTA Type')}
                  className={`bg-white/90 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-xl p-3 transition-colors ${
                    bp?.vmta_type ? 'cursor-pointer hover:border-indigo-500/60' : ''
                  }`}
                  title={bp?.vmta_type ? `Click to copy: ${bp.vmta_type.label}` : undefined}
                >
                  <div className="text-[10px] uppercase font-bold text-slate-400 flex items-center justify-between">
                    <span className="flex items-center gap-1"><Send className="w-3 h-3 text-indigo-400" /> Best VMTA Type</span>
                    {bp?.vmta_type && (
                      <span className="text-slate-400">
                        {copiedKey === 'bp_vmta' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      </span>
                    )}
                  </div>
                  <div className="font-bold text-sm text-slate-900 dark:text-white mt-1 truncate">
                    {bp?.vmta_type?.label || '—'}
                  </div>
                  <div className="text-[10.5px] text-slate-500 mt-1">
                    {bp?.vmta_type ? `${fmtPct(bp.vmta_type.open_rate)} OR · ${fmtCurrency(bp.vmta_type.revenue)}` : 'No data'}
                  </div>
                </div>

                <div
                  onClick={() => bp?.from_domain && copyText('bp_from', bp.from_domain.label, 'Copied From Domain')}
                  className={`bg-white/90 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-xl p-3 transition-colors ${
                    bp?.from_domain ? 'cursor-pointer hover:border-emerald-500/60' : ''
                  }`}
                  title={bp?.from_domain ? `Click to copy: ${bp.from_domain.label}` : undefined}
                >
                  <div className="text-[10px] uppercase font-bold text-slate-400 flex items-center justify-between">
                    <span className="flex items-center gap-1"><Globe className="w-3 h-3 text-emerald-500" /> Best From Domain</span>
                    {bp?.from_domain && (
                      <span className="text-slate-400">
                        {copiedKey === 'bp_from' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      </span>
                    )}
                  </div>
                  <div className="font-mono font-bold text-xs text-emerald-600 dark:text-emerald-400 mt-1.5 truncate">
                    {bp?.from_domain?.label || '—'}
                  </div>
                  <div className="text-[10.5px] text-slate-500 mt-1">
                    {bp?.from_domain ? `Score ${bp.from_domain.inbox_score} · ${fmtPct(bp.from_domain.open_rate)} OR` : 'No data'}
                  </div>
                </div>

                <div
                  onClick={() =>
                    bp?.return_path &&
                    bp.return_path.key !== '__NULL__' &&
                    copyText('bp_rp', bp.return_path.label, 'Copied Return-Path')
                  }
                  className={`bg-white/90 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-xl p-3 transition-colors ${
                    bp?.return_path && bp.return_path.key !== '__NULL__' ? 'cursor-pointer hover:border-blue-500/60' : ''
                  }`}
                  title={
                    bp?.return_path && bp.return_path.key !== '__NULL__'
                      ? `Click to copy: ${bp.return_path.label}`
                      : undefined
                  }
                >
                  <div className="text-[10px] uppercase font-bold text-slate-400 flex items-center justify-between">
                    <span className="flex items-center gap-1"><CornerDownRight className="w-3 h-3 text-blue-500" /> Best Return Path</span>
                    {bp?.return_path && bp.return_path.key !== '__NULL__' && (
                      <span className="text-slate-400">
                        {copiedKey === 'bp_rp' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      </span>
                    )}
                  </div>
                  <div className="font-mono font-bold text-xs text-blue-600 dark:text-blue-400 mt-1.5 truncate">
                    {bp?.return_path?.label || '—'}
                  </div>
                  <div className="text-[10.5px] text-slate-500 mt-1">
                    {bp?.return_path ? `${fmtPct(bp.return_path.open_rate)} OR · ${fmtCurrency(bp.return_path.revenue)}` : 'No data'}
                  </div>
                </div>

                <div
                  onClick={() => bp?.redirect_domain && copyText('bp_redir', bp.redirect_domain.label, 'Copied Redirect Domain')}
                  className={`bg-white/90 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-xl p-3 transition-colors ${
                    bp?.redirect_domain ? 'cursor-pointer hover:border-sky-500/60' : ''
                  }`}
                  title={bp?.redirect_domain ? `Click to copy: ${bp.redirect_domain.label}` : undefined}
                >
                  <div className="text-[10px] uppercase font-bold text-slate-400 flex items-center justify-between">
                    <span className="flex items-center gap-1"><Globe className="w-3 h-3 text-sky-500" /> Best Redirect Dom</span>
                    {bp?.redirect_domain && (
                      <span className="text-slate-400">
                        {copiedKey === 'bp_redir' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      </span>
                    )}
                  </div>
                  <div className="font-mono font-bold text-xs text-sky-600 dark:text-sky-400 mt-1.5 truncate">
                    {bp?.redirect_domain?.label || '—'}
                  </div>
                  <div className="text-[10.5px] text-slate-500 mt-1">
                    {bp?.redirect_domain ? `${fmtInt(bp.redirect_domain.clicks)} clicks · ${fmtEpc(bp.redirect_domain.epc)} EPC` : 'No data'}
                  </div>
                </div>

                <div
                  onClick={() => {
                    const txt = [bp?.link_type?.label, bp?.encoding?.label].filter(Boolean).join(' | ');
                    if (txt) copyText('bp_enc', txt, 'Copied Link & Encoding');
                  }}
                  className={`bg-white/90 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-xl p-3 transition-colors ${
                    bp?.link_type || bp?.encoding ? 'cursor-pointer hover:border-violet-500/60' : ''
                  }`}
                  title="Click to copy Link & Encoding"
                >
                  <div className="text-[10px] uppercase font-bold text-slate-400 flex items-center justify-between">
                    <span className="flex items-center gap-1"><SlidersHorizontal className="w-3 h-3 text-violet-400" /> Link &amp; Encoding</span>
                    {(bp?.link_type || bp?.encoding) && (
                      <span className="text-slate-400">
                        {copiedKey === 'bp_enc' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      </span>
                    )}
                  </div>
                  <div className="font-bold text-xs text-slate-900 dark:text-white mt-1.5 truncate" title={bp?.encoding?.label}>
                    {bp?.link_type?.label || '—'}
                  </div>
                  <div className="text-[10.5px] text-slate-500 mt-1 truncate" title={bp?.encoding?.label}>
                    {bp?.encoding?.label || '—'}
                  </div>
                </div>

                <div
                  onClick={() => {
                    if (bp?.best_weekday || bp?.best_hour) {
                      copyText('bp_win', `${bp?.best_weekday?.label || ''} ${bp?.best_hour?.label || ''} UTC`.trim(), 'Copied Peak Send Window');
                    }
                  }}
                  className={`bg-white/90 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-xl p-3 transition-colors ${
                    bp?.best_weekday || bp?.best_hour ? 'cursor-pointer hover:border-amber-500/60' : ''
                  }`}
                  title="Click to copy Peak Send Window"
                >
                  <div className="text-[10px] uppercase font-bold text-slate-400 flex items-center justify-between">
                    <span className="flex items-center gap-1"><Clock className="w-3 h-3 text-amber-400" /> Peak Send Window</span>
                    {(bp?.best_weekday || bp?.best_hour) && (
                      <span className="text-slate-400">
                        {copiedKey === 'bp_win' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      </span>
                    )}
                  </div>
                  <div className="font-bold text-sm text-amber-500 mt-1">
                    {bp?.best_weekday?.label || '—'} · {bp?.best_hour?.label || '—'}
                  </div>
                  <div className="text-[10.5px] text-slate-500 mt-1">
                    {bp?.best_hour ? `${fmtPct(bp.best_hour.open_rate)} OR · ${fmtCurrency(bp.best_hour.revenue)}` : 'No data'}
                  </div>
                </div>
              </div>

              {/* Smart Data Insights */}
              {data.insights.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {data.insights.map((ins, idx) => {
                    const cls =
                      ins.kind === 'good'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : ins.kind === 'warn'
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                        : 'bg-sky-500/10 border-sky-500/30 text-sky-700 dark:text-sky-300';
                    const Icon = ins.kind === 'good' ? CheckCircle2 : ins.kind === 'warn' ? AlertTriangle : Info;
                    return (
                      <div key={idx} className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 ${cls}`}>
                        <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="font-bold leading-snug">{ins.title}</div>
                          <div className="text-[11px] opacity-85 mt-0.5">{ins.detail}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Section Navigation Tabs */}
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
              {(
                [
                  ['domains', 'From, Return-Path & Redirect Domains', Globe, data.best_from_domains.length + data.best_redirect_domains.length],
                  ['vmta_sub', 'Sub-Reports by VMTA Type', Send, (data.vmta_sub_reports || []).length],
                  ['headers', 'Best Inboxing Headers & Configs', FileText, data.best_headers.length],
                  ['tags', 'Header Tags Lift & Sending Matrix', Code2, data.header_tag_lifts.length],
                  ['timing', 'Best Send Timing (UTC)', Clock, 24],
                  ['verticals', 'Best Converting Lists by Vertical', Layers, data.verticals_best_lists.length],
                  ['offers', 'Top Offers', Trophy, (data.top_offers || []).length],
                ] as const
              ).map(([tid, label, Icon, cnt]) => (
                <button
                  key={tid}
                  type="button"
                  onClick={() => setActiveTab(tid)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                    activeTab === tid
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                      activeTab === tid ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                    }`}
                  >
                    {cnt}
                  </span>
                </button>
              ))}
            </div>

            {/* TAB 0: Side-by-Side Sub-Reports by VMTA Type */}
            {activeTab === 'vmta_sub' && (
              <div className="space-y-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">
                    Compare every VMTA Type on <b className="text-slate-900 dark:text-white">{baseIspLabel}</b>. Click any domain or button to copy.
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10.5px] font-bold uppercase text-slate-400 mr-1">Sort:</span>
                    {(
                      [
                        ['inbox_score', 'Inbox Score'],
                        ['revenue', 'Revenue'],
                        ['open_rate', 'Open %'],
                        ['clicks', 'Clicks'],
                        ['epc', 'EPC'],
                        ['drops_count', 'Drops'],
                      ] as const
                    ).map(([col, lbl]) => {
                      const s = getSort('vmta_sub', 'inbox_score');
                      const act = s.col === col;
                      return (
                        <button
                          key={col}
                          type="button"
                          onClick={() => toggleSort('vmta_sub', col)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                            act
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
                          }`}
                        >
                          <span>{lbl}</span>
                          {act && (s.dir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />)}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {!(data.vmta_sub_reports || []).length ? (
                  <div className="p-10 text-center text-slate-400 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
                    No VMTA types found for {baseIspLabel}.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {sortRows(data.vmta_sub_reports || [], getSort('vmta_sub', 'inbox_score')).map((sr) => {
                      const dotCls = VMTA_DOT[sr.vmta_type] || 'bg-slate-400';
                      const isCurrent = activeVmta === sr.vmta_type;
                      return (
                        <div
                          key={sr.vmta_type}
                          className={`bg-white dark:bg-slate-900 border rounded-2xl p-4 shadow-sm space-y-3 ${
                            isCurrent
                              ? 'border-indigo-500 ring-1 ring-indigo-500/40'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className={`w-2.5 h-2.5 rounded-full ${dotCls}`} />
                              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                                {baseIspLabel} · {sr.vmta_type}
                              </h3>
                              <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${scoreBadgeCls(sr.inbox_score)}`}>
                                {sr.inbox_score}/100
                              </span>
                              <span className={`px-1.5 py-0.2 rounded text-[10px] font-semibold border ${verdictBadgeCls(sr.verdict)}`}>
                                {sr.verdict}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  copyText(
                                    `vmta_card_${sr.vmta_type}`,
                                    buildVmtaSubReportText(sr),
                                    `Copied ${baseIspLabel} · ${sr.vmta_type}`
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-emerald-600 hover:text-white transition-colors"
                                title="Copy winning recipe for this VMTA Type"
                              >
                                {copiedKey === `vmta_card_${sr.vmta_type}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                                {copiedKey === `vmta_card_${sr.vmta_type}` ? 'Copied!' : 'Copy'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedVmtaType(sr.vmta_type);
                                  setActiveTab('domains');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
                              >
                                Open Full Sub-Report &rarr;
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center text-xs tabular-nums">
                            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                              <div className="text-[9.5px] text-slate-400 uppercase">Drops</div>
                              <div className="font-bold mt-0.5">{fmtInt(sr.drops_count)}</div>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                              <div className="text-[9.5px] text-slate-400 uppercase">Delivered</div>
                              <div className="font-bold mt-0.5">{fmtCompact(sr.delivered)}</div>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                              <div className="text-[9.5px] text-slate-400 uppercase">Open %</div>
                              <div className="font-bold mt-0.5 text-sky-500">{fmtPct(sr.open_rate)}</div>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                              <div className="text-[9.5px] text-slate-400 uppercase">Clicks</div>
                              <div className="font-bold mt-0.5 text-blue-500">{fmtInt(sr.clicks)}</div>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                              <div className="text-[9.5px] text-slate-400 uppercase">Revenue</div>
                              <div className="font-bold mt-0.5 text-emerald-500">{fmtCurrency(sr.revenue)}</div>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                              <div className="text-[9.5px] text-slate-400 uppercase">EPC</div>
                              <div className="font-bold mt-0.5 text-indigo-400">{fmtEpc(sr.epc)}</div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs tabular-nums">
                            <div
                              onClick={() => sr.best_from_domain && copyText(`sr_from_${sr.vmta_type}`, sr.best_from_domain.label, 'Copied From Domain')}
                              className={`p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800/80 transition-colors ${
                                sr.best_from_domain ? 'cursor-pointer hover:border-emerald-500/60' : ''
                              }`}
                              title={sr.best_from_domain ? `Click to copy: ${sr.best_from_domain.label}` : undefined}
                            >
                              <div className="text-[10px] text-slate-400 uppercase font-bold flex items-center justify-between">
                                <span>Best From Domain ({sr.unique_from_domains})</span>
                                {sr.best_from_domain && (
                                  copiedKey === `sr_from_${sr.vmta_type}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3 opacity-60" />
                                )}
                              </div>
                              <div className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 truncate mt-0.5">
                                {sr.best_from_domain?.label || '—'}
                              </div>
                              {sr.best_from_domain && (
                                <div className="text-[10px] text-slate-400 mt-0.5">
                                  {fmtPct(sr.best_from_domain.open_rate)} OR · {fmtCurrency(sr.best_from_domain.revenue)}
                                </div>
                              )}
                            </div>

                            <div
                              onClick={() =>
                                sr.best_return_path &&
                                sr.best_return_path.label !== '(Null / Empty Return-Path)' &&
                                copyText(`sr_rp_${sr.vmta_type}`, sr.best_return_path.label, 'Copied Return-Path')
                              }
                              className={`p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800/80 transition-colors ${
                                sr.best_return_path && sr.best_return_path.label !== '(Null / Empty Return-Path)'
                                  ? 'cursor-pointer hover:border-blue-500/60'
                                  : ''
                              }`}
                              title={sr.best_return_path ? `Click to copy: ${sr.best_return_path.label}` : undefined}
                            >
                              <div className="text-[10px] text-slate-400 uppercase font-bold flex items-center justify-between">
                                <span>Best Return Path ({sr.unique_return_paths})</span>
                                {sr.best_return_path && sr.best_return_path.label !== '(Null / Empty Return-Path)' && (
                                  copiedKey === `sr_rp_${sr.vmta_type}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3 opacity-60" />
                                )}
                              </div>
                              <div className="font-mono font-semibold text-blue-600 dark:text-blue-400 truncate mt-0.5">
                                {sr.best_return_path?.label || '—'}
                              </div>
                              {sr.best_return_path && (
                                <div className="text-[10px] text-slate-400 mt-0.5">
                                  {fmtPct(sr.best_return_path.open_rate)} OR · {fmtCurrency(sr.best_return_path.revenue)}
                                </div>
                              )}
                            </div>

                            <div
                              onClick={() => sr.best_redirect_domain && copyText(`sr_redir_${sr.vmta_type}`, sr.best_redirect_domain.label, 'Copied Redirect Domain')}
                              className={`p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800/80 transition-colors ${
                                sr.best_redirect_domain ? 'cursor-pointer hover:border-sky-500/60' : ''
                              }`}
                              title={sr.best_redirect_domain ? `Click to copy: ${sr.best_redirect_domain.label}` : undefined}
                            >
                              <div className="text-[10px] text-slate-400 uppercase font-bold flex items-center justify-between">
                                <span>Best Redirect Domain ({sr.unique_redirect_domains})</span>
                                {sr.best_redirect_domain && (
                                  copiedKey === `sr_redir_${sr.vmta_type}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3 opacity-60" />
                                )}
                              </div>
                              <div className="font-mono font-semibold text-sky-600 dark:text-sky-400 truncate mt-0.5">
                                {sr.best_redirect_domain?.label || '—'}
                              </div>
                              {sr.best_redirect_domain && (
                                <div className="text-[10px] text-slate-400 mt-0.5">
                                  {fmtInt(sr.best_redirect_domain.clicks)} clicks · {fmtCurrency(sr.best_redirect_domain.revenue)}
                                </div>
                              )}
                            </div>

                            <div
                              onClick={() => sr.best_tracking_domain && copyText(`sr_track_${sr.vmta_type}`, sr.best_tracking_domain.label, 'Copied Tracking Domain')}
                              className={`p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800/80 transition-colors ${
                                sr.best_tracking_domain ? 'cursor-pointer hover:border-violet-500/60' : ''
                              }`}
                              title={sr.best_tracking_domain ? `Click to copy: ${sr.best_tracking_domain.label}` : undefined}
                            >
                              <div className="text-[10px] text-slate-400 uppercase font-bold flex items-center justify-between">
                                <span>Best Tracking &amp; Peak Timing</span>
                                {sr.best_tracking_domain && (
                                  copiedKey === `sr_track_${sr.vmta_type}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3 opacity-60" />
                                )}
                              </div>
                              <div className="font-mono font-semibold text-violet-500 truncate mt-0.5">
                                {sr.best_tracking_domain?.label || '—'}
                              </div>
                              <div className="text-[10px] text-amber-500 font-semibold mt-0.5">
                                Peak: {sr.best_timing}
                              </div>
                            </div>

                            {sr.best_header && (
                              <div
                                onClick={() =>
                                  copyText(
                                    `sr_hdr_${sr.vmta_type}`,
                                    `${sr.best_header!.label}${sr.best_header!.subject_line ? `\nSubject: ${sr.best_header!.subject_line}` : ''}`,
                                    'Copied Header Summary'
                                  )
                                }
                                className="sm:col-span-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800/80 hover:border-indigo-500/60 cursor-pointer transition-colors"
                                title="Click to copy Header From & Subject"
                              >
                                <div className="text-[10px] text-slate-400 uppercase font-bold flex items-center justify-between">
                                  <span>Best Winning Header ({sr.unique_headers} configs)</span>
                                  {copiedKey === `sr_hdr_${sr.vmta_type}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3 opacity-60" />}
                                </div>
                                <div className="font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                                  {sr.best_header.label}
                                  {sr.best_header.subject_line ? ` — ${sr.best_header.subject_line}` : ''}
                                </div>
                                <div className="text-[10px] text-slate-400 mt-0.5">
                                  Score {sr.best_header.inbox_score}/100 · {fmtPct(sr.best_header.open_rate)} OR · {fmtInt(sr.best_header.clicks)} clicks · {fmtCurrency(sr.best_header.revenue)}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 1: From Domains, Return Paths, Redirect Domains, Tracking Domains */}
            {activeTab === 'domains' && (
              <div className="space-y-5">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                      Sort All Tables By:
                    </span>
                    {(
                      [
                        ['inbox_score', 'Inbox Score'],
                        ['revenue', 'Revenue'],
                        ['open_rate', 'Open %'],
                        ['clicks', 'Clicks'],
                        ['epc', 'EPC'],
                        ['delivered', 'Delivered'],
                        ['drops_count', 'Drops'],
                      ] as const
                    ).map(([col, lbl]) => {
                      const s = getSort('from_dom', 'inbox_score');
                      const allMatch =
                        s.col === col &&
                        getSort('rp').col === col &&
                        getSort('redir').col === col &&
                        getSort('track').col === col;
                      return (
                        <button
                          key={col}
                          type="button"
                          onClick={() => applyDomainBulkSort(col)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                            allMatch
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                              : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
                          }`}
                          title={`Sort all 4 domain tables by ${lbl} (${allMatch && s.dir === 'desc' ? 'bottom to top' : 'top to bottom'})`}
                        >
                          <span>{lbl}</span>
                          {allMatch && (s.dir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />)}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[11px] text-slate-400">
                    Click any column header to sort top-to-bottom / bottom-to-top · Click any value to copy
                  </span>
                </div>

                {renderRankedTable(
                  `Best From Domains (Sending Domains) on ${ispLabel}`,
                  <Globe className="w-4 h-4 text-emerald-500" />,
                  data.best_from_domains,
                  'from_dom',
                  `No sending domains recorded yet for ${ispLabel}.`
                )}
                {renderRankedTable(
                  `Best Return Paths on ${ispLabel}`,
                  <CornerDownRight className="w-4 h-4 text-blue-500" />,
                  data.best_return_paths,
                  'rp',
                  `No return-path records yet for ${ispLabel}.`
                )}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                  {renderRankedTable(
                    `Best Redirect Domains on ${ispLabel}`,
                    <Globe className="w-4 h-4 text-sky-500" />,
                    data.best_redirect_domains,
                    'redir',
                    `No redirect domains recorded yet for ${ispLabel}.`
                  )}
                  {renderRankedTable(
                    `Best Tracking Domains on ${ispLabel}`,
                    <Globe className="w-4 h-4 text-violet-500" />,
                    data.best_tracking_domains,
                    'track',
                    `No tracking domains recorded yet for ${ispLabel}.`
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: Best Winning Headers & Full Configs */}
            {activeTab === 'headers' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                    <FileText className="w-4 h-4 text-indigo-400" />
                    <span>Top Inboxing Headers &amp; Full Configs on {ispLabel}</span>
                    <span className="text-[11px] font-normal text-slate-400">({data.best_headers.length})</span>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    Click column headers to sort · Click RP / Redir or Copy button to copy · Click row for Full Config
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs tabular-nums">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3 text-left font-semibold">#</th>
                        {renderSortTh('headers', 'from_line', 'Header (From / Subject)', 'left', true, 'py-2.5 px-3')}
                        <th className="py-2.5 px-2.5 text-left font-semibold">Return Path &amp; Redirect</th>
                        {renderSortTh('headers', 'inbox_score', 'Inbox Score', 'center', false, 'py-2.5')}
                        {renderSortTh('headers', 'delivered', 'Delivered', 'right', false, 'py-2.5')}
                        {renderSortTh('headers', 'open_rate', 'Open %', 'right', false, 'py-2.5')}
                        {renderSortTh('headers', 'clicks', 'Clicks', 'right', false, 'py-2.5')}
                        {renderSortTh('headers', 'revenue', 'Revenue', 'right', false, 'py-2.5')}
                        {renderSortTh('headers', 'epc', 'EPC', 'right', false, 'py-2.5')}
                        <th className="py-2.5 px-3 text-right font-semibold">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {!data.best_headers.length ? (
                        <tr>
                          <td colSpan={10} className="py-10 text-center text-slate-400">
                            No headers found for {ispLabel}.
                          </td>
                        </tr>
                      ) : (
                        sortRows(
                          data.best_headers,
                          getSort('headers', 'inbox_score'),
                          getSort('headers', 'inbox_score').col === 'from_line'
                        ).map((h, i) => (
                          <tr
                            key={h.key}
                            onClick={() => setActiveHdr(h)}
                            className="hover:bg-indigo-500/10 cursor-pointer transition-colors"
                          >
                            <td className="py-2.5 px-3 text-slate-400 font-bold">{i + 1}</td>
                            <td className="py-2.5 px-3 max-w-[290px]">
                              <div className="font-semibold text-slate-900 dark:text-white truncate" title={h.from_line}>
                                {h.from_line}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5" title={h.subject_line}>
                                Subj: {h.subject_line}
                              </div>
                              <div className="flex flex-wrap gap-1 mt-1 text-[10px]">
                                <span className={`px-1.5 py-0.2 rounded font-semibold border ${verdictBadgeCls(h.verdict)}`}>
                                  {h.verdict}
                                </span>
                                <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                                  {fmtInt(h.drops_count)} drops
                                </span>
                                <span className="px-1.5 py-0.2 rounded bg-violet-500/10 text-violet-500">
                                  Body {fmtBytes(h.body_length)}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 max-w-[210px]">
                              <div className="text-[11px] truncate flex items-center gap-1">
                                <span className="text-slate-400 font-semibold shrink-0">RP:</span>
                                {h.return_path ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      copyText(`hdr_rp_${h.key}`, h.return_path, 'Copied Return-Path');
                                    }}
                                    className="inline-flex items-center gap-1 font-mono text-emerald-500 hover:underline truncate text-left"
                                    title={`Click to copy: ${h.return_path}`}
                                  >
                                    <span className="truncate">{h.return_path}</span>
                                    {copiedKey === `hdr_rp_${h.key}` ? <Check className="w-2.5 h-2.5 shrink-0" /> : <Copy className="w-2.5 h-2.5 opacity-50 shrink-0" />}
                                  </button>
                                ) : (
                                  <span className="font-mono text-slate-400 italic">Null</span>
                                )}
                              </div>
                              <div className="text-[11px] truncate mt-0.5 flex items-center gap-1">
                                <span className="text-slate-400 font-semibold shrink-0">Redir:</span>
                                {h.redirect_domains ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      copyText(`hdr_redir_${h.key}`, h.redirect_domains, 'Copied Redirect Domain');
                                    }}
                                    className="inline-flex items-center gap-1 font-mono text-sky-500 hover:underline truncate text-left"
                                    title={`Click to copy: ${h.redirect_domains}`}
                                  >
                                    <span className="truncate">{h.redirect_domains}</span>
                                    {copiedKey === `hdr_redir_${h.key}` ? <Check className="w-2.5 h-2.5 shrink-0" /> : <Copy className="w-2.5 h-2.5 opacity-50 shrink-0" />}
                                  </button>
                                ) : (
                                  <span className="font-mono text-slate-400">—</span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                              <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold border ${scoreBadgeCls(h.inbox_score)}`}>
                                {h.inbox_score}/100
                              </span>
                            </td>
                            <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                              <div>{fmtCompact(h.delivered)}</div>
                              <div className="text-[10px] text-slate-400">{fmtPct(h.delivery_rate)}</div>
                            </td>
                            <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                              <div className="font-semibold text-sky-500">{fmtPct(h.open_rate)}</div>
                              <div className="text-[10px] text-slate-400">{fmtInt(h.opens)}</div>
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-semibold text-blue-500 whitespace-nowrap">
                              {fmtInt(h.clicks)}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-bold text-emerald-500 whitespace-nowrap">
                              {fmtCurrency(h.revenue)}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-semibold text-indigo-400 whitespace-nowrap">
                              {fmtEpc(h.epc)}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    copyText(`hdr_full_${h.key}`, buildHeaderBundle(h), 'Copied Full Config');
                                  }}
                                  className={`p-1.5 rounded-lg transition-colors ${
                                    copiedKey === `hdr_full_${h.key}`
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-slate-100 dark:bg-slate-800 hover:bg-emerald-600 hover:text-white'
                                  }`}
                                  title="Copy Full Config (RP + Redirect + Header + Body)"
                                >
                                  {copiedKey === `hdr_full_${h.key}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveHdr(h);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                                >
                                  <Eye className="w-3 h-3" /> Inspect
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 3: Header Tags A/B Lift + Dynamic Tags + Sending Matrix */}
            {activeTab === 'tags' && (
              <div className="space-y-5">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                      <Code2 className="w-4 h-4 text-emerald-500" />
                      <span>Header Tags &amp; Structural Fingerprint Lift on {ispLabel} (With Tag vs. Without Tag)</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {data.header_tag_lifts.some((r) => r.recommendation === 'Recommended') && (
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              'tags_rec',
                              data.header_tag_lifts
                                .filter((r) => r.recommendation === 'Recommended')
                                .map((r) => cleanTagName(r.feature))
                                .join('\n'),
                              'Copied Recommended Tags'
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white transition-colors"
                        >
                          {copiedKey === 'tags_rec' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          {copiedKey === 'tags_rec' ? 'Copied!' : 'Copy Recommended Tags'}
                        </button>
                      )}
                      <span className="text-[11px] text-slate-400 hidden sm:inline">
                        Click column headers to sort · Click any tag to copy
                      </span>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs tabular-nums">
                      <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          {renderSortTh('tags', 'feature', 'Header Tag / Pattern', 'left', true, 'py-2.5 px-3')}
                          {renderSortTh('tags', 'recommendation', 'Verdict', 'center', true, 'py-2.5')}
                          {renderSortTh('tags', 'with_drops', 'Usage', 'right', false, 'py-2.5')}
                          {renderSortTh('tags', 'open_rate', 'Open % (With)', 'right', false, 'py-2.5')}
                          {renderSortTh('tags', 'without_open_rate', 'Open % (Without)', 'right', false, 'py-2.5')}
                          {renderSortTh('tags', 'open_lift_pct', 'Open Lift', 'right', false, 'py-2.5')}
                          {renderSortTh('tags', 'click_rate', 'Click % (With)', 'right', false, 'py-2.5')}
                          {renderSortTh('tags', 'revenue', 'Revenue', 'right', false, 'py-2.5')}
                          {renderSortTh('tags', 'epc', 'EPC', 'right', false, 'py-2.5 px-3')}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {sortRows(
                          data.header_tag_lifts,
                          getSort('tags', 'open_lift_pct'),
                          ['feature', 'recommendation'].includes(getSort('tags', 'open_lift_pct').col)
                        ).map((row) => {
                          const recCls =
                            row.recommendation === 'Recommended'
                              ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                              : row.recommendation === 'Caution'
                              ? 'bg-rose-500/15 text-rose-500 border-rose-500/30'
                              : 'bg-slate-500/15 text-slate-400 border-slate-500/30';
                          const tagCopyKey = `tag_${row.feature}`;
                          return (
                            <tr key={row.feature} className="hover:bg-indigo-500/5">
                              <td className="py-2 px-3 font-semibold text-slate-900 dark:text-white">
                                <button
                                  type="button"
                                  onClick={() => copyText(tagCopyKey, cleanTagName(row.feature), 'Copied Tag')}
                                  className="group inline-flex items-center gap-1.5 hover:text-indigo-500 dark:hover:text-indigo-400 text-left transition-colors"
                                  title={`Click to copy: ${cleanTagName(row.feature)}`}
                                >
                                  <span>{row.feature}</span>
                                  {copiedKey === tagCopyKey ? (
                                    <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                                  ) : (
                                    <Copy className="w-3 h-3 opacity-0 group-hover:opacity-60 shrink-0 transition-opacity" />
                                  )}
                                </button>
                              </td>
                              <td className="py-2 px-2.5 text-center whitespace-nowrap">
                                <span className={`inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${recCls}`}>
                                  {row.recommendation}
                                </span>
                              </td>
                              <td className="py-2 px-2.5 text-right text-slate-500">
                                {row.with_drops} drops ({row.usage_pct}%)
                              </td>
                              <td className="py-2 px-2.5 text-right font-bold text-sky-500">
                                {fmtPct(row.open_rate)}
                              </td>
                              <td className="py-2 px-2.5 text-right text-slate-400">
                                {row.without_drops > 0 ? fmtPct(row.without_open_rate) : '—'}
                              </td>
                              <td className="py-2 px-2.5 text-right font-bold whitespace-nowrap">
                                {row.without_drops === 0 ? (
                                  <span className="text-slate-400">—</span>
                                ) : row.open_lift_pct > 0 ? (
                                  <span className="inline-flex items-center gap-0.5 text-emerald-500">
                                    <TrendingUp className="w-3 h-3" />+{row.open_lift_pct.toFixed(2)}%
                                  </span>
                                ) : row.open_lift_pct < 0 ? (
                                  <span className="inline-flex items-center gap-0.5 text-rose-500">
                                    <TrendingDown className="w-3 h-3" />
                                    {row.open_lift_pct.toFixed(2)}%
                                  </span>
                                ) : (
                                  <span className="text-slate-400">0.00%</span>
                                )}
                              </td>
                              <td className="py-2 px-2.5 text-right text-blue-500 font-semibold">
                                {fmtPct(row.click_rate)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-bold text-emerald-500">
                                {fmtCurrency(row.revenue)}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold text-indigo-400">
                                {fmtEpc(row.epc)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {renderRankedTable(
                  `Top Dynamic Template Tags ([custom_domain], [n_8], [anl_8], etc.) on ${ispLabel}`,
                  <Sparkles className="w-4 h-4 text-amber-400" />,
                  data.best_dynamic_tags,
                  'dyntag',
                  'No dynamic header tags found.'
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {renderMiniMatrixCard('Best VMTA Types', data.sending_matrix.vmta_types)}
                  {renderMiniMatrixCard('Best Link Types', data.sending_matrix.link_types)}
                  {renderMiniMatrixCard('Best Content / Transfer Encodings', data.sending_matrix.encodings)}
                  {renderMiniMatrixCard('Best Body Sizes', data.sending_matrix.body_sizes)}
                  {renderMiniMatrixCard('Best Sending Servers', data.sending_matrix.servers)}
                  {renderMiniMatrixCard('Best Audience Segments', data.sending_matrix.segments)}
                </div>
              </div>
            )}

            {/* TAB 4: Best Send Timing (UTC Hour & Weekday) */}
            {activeTab === 'timing' && (
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
                <div className="xl:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                      <Clock className="w-4 h-4 text-indigo-400" />
                      <span>Open Rate &amp; Revenue by Send Hour (UTC) on {ispLabel}</span>
                    </div>
                    <span className="text-[11px] text-slate-400">Bar height = Open Rate % · Green label = Revenue</span>
                  </div>
                  <div className="grid grid-cols-6 sm:grid-cols-12 gap-2 pt-2">
                    {data.timing.hours_utc.map((h) => {
                      const pctH = h.drops_count > 0 ? Math.max(8, Math.round((h.open_rate / maxHourOr) * 100)) : 0;
                      const isPeak = bp?.best_hour?.hour === h.hour;
                      return (
                        <div
                          key={h.hour}
                          title={`${h.label} UTC: ${h.drops_count} drops · ${fmtCompact(h.delivered)} dlv · ${fmtPct(h.open_rate)} OR · ${h.clicks} clicks · ${fmtCurrency(h.revenue)}`}
                          className={`p-2 rounded-lg border flex flex-col items-center justify-end h-32 tabular-nums ${
                            isPeak
                              ? 'border-emerald-500/60 bg-emerald-500/10'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'
                          }`}
                        >
                          <div className="text-[9.5px] font-bold text-emerald-500 mb-1 truncate max-w-full">
                            {h.revenue > 0 ? fmtCurrency(h.revenue) : ''}
                          </div>
                          <div className="w-full flex-1 flex items-end justify-center">
                            <div
                              style={{ height: `${pctH}%` }}
                              className={`w-full max-w-[20px] rounded-t transition-all ${
                                isPeak ? 'bg-emerald-500' : h.open_rate > 0 ? 'bg-indigo-500/80' : 'bg-slate-300 dark:bg-slate-800'
                              }`}
                            />
                          </div>
                          <div className="text-[9.5px] text-sky-500 font-semibold mt-1">
                            {h.drops_count > 0 ? `${Number(h.open_rate || 0).toFixed(1)}%` : '—'}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500">{String(h.hour).padStart(2, '0')}h</div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm space-y-3">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Performance by Day of Week (UTC)
                  </div>
                  <div className="space-y-2.5 tabular-nums">
                    {data.timing.weekdays.map((d) => {
                      const barW = d.drops_count > 0 ? Math.max(6, Math.round((d.open_rate / maxDayOr) * 100)) : 0;
                      const revW = d.revenue > 0 ? Math.max(8, Math.round((d.revenue / maxDayRev) * 100)) : 0;
                      return (
                        <div key={d.label} className="space-y-1 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-800 dark:text-slate-200">
                              {d.label}{' '}
                              <span className="font-normal text-[10.5px] text-slate-400">({d.drops_count} drops)</span>
                            </span>
                            <span className="flex items-center gap-2">
                              <span className="text-sky-500 font-semibold">{fmtPct(d.open_rate)} OR</span>
                              <span className="text-emerald-500 font-bold">{fmtCurrency(d.revenue)}</span>
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                            <div style={{ width: `${barW}%` }} className="bg-sky-500 h-full" />
                          </div>
                          {d.revenue > 0 && (
                            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div style={{ width: `${revW}%` }} className="bg-emerald-500 h-full" />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 5: Best Converting Email Lists by Vertical */}
            {activeTab === 'verticals' && (
              <div className="space-y-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex bg-slate-100 dark:bg-slate-950 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                    <button
                      type="button"
                      onClick={() => setVerticalScope('all_isps')}
                      className={`px-3 py-1.5 rounded-md font-semibold transition-colors ${
                        verticalScope === 'all_isps'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      All ISPs (Global Vertical Winners)
                    </button>
                    <button
                      type="button"
                      onClick={() => setVerticalScope('selected_isp')}
                      className={`px-3 py-1.5 rounded-md font-semibold transition-colors ${
                        verticalScope === 'selected_isp'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Only {ispLabel}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap items-center gap-1 text-xs">
                      <span className="text-[10.5px] font-bold uppercase text-slate-400 mr-1">Sort:</span>
                      {(
                        [
                          ['total_revenue', 'Revenue'],
                          ['total_conversions', 'Conv'],
                          ['total_clicks', 'Clicks'],
                          ['epc', 'EPC'],
                          ['lists_count', 'Lists'],
                          ['vertical', 'A–Z'],
                        ] as const
                      ).map(([col, lbl]) => {
                        const s = getSort('verticals', 'total_revenue');
                        const act = s.col === col;
                        return (
                          <button
                            key={col}
                            type="button"
                            onClick={() => toggleSort('verticals', col, col === 'vertical')}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                              act
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
                            }`}
                          >
                            <span>{lbl}</span>
                            {act && (s.dir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />)}
                          </button>
                        );
                      })}
                    </div>

                    <div className="relative min-w-[220px] flex-1 max-w-sm">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={vertSearch}
                        onChange={(e) => setVertSearch(e.target.value)}
                        placeholder="Filter vertical, email list, ISP, or offer..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                </div>

                {!filteredVerticals.length ? (
                  <div className="p-10 text-center text-slate-400 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
                    No vertical list data matched your current filter.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {sortRows(
                      filteredVerticals,
                      getSort('verticals', 'total_revenue'),
                      getSort('verticals', 'total_revenue').col === 'vertical'
                    ).map((vg) => {
                      const best = vg.best_list;
                      const isExp = !!expandedVerts[vg.vertical];
                      const listSortSpec = getSort('vert_lists', 'revenue');
                      const sortedLists = sortRows(
                        vg.lists,
                        listSortSpec,
                        ['list_name', 'isp', 'top_offer'].includes(listSortSpec.col)
                      );
                      return (
                        <div
                          key={vg.vertical}
                          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden"
                        >
                          <div
                            onClick={() =>
                              setExpandedVerts((prev) => ({ ...prev, [vg.vertical]: !prev[vg.vertical] }))
                            }
                            className="p-4 cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-950/60 transition-colors"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-2 min-w-0">
                                {isExp ? (
                                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                                ) : (
                                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                                )}
                                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                  {vg.vertical}
                                </h3>
                                <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500">
                                  {vg.lists_count} list{vg.lists_count === 1 ? '' : 's'}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                                <div>
                                  <span className="text-slate-400">Conv:</span>{' '}
                                  <b className="text-amber-500">{fmtInt(vg.total_conversions)}</b>
                                </div>
                                <div>
                                  <span className="text-slate-400">Revenue:</span>{' '}
                                  <b className="text-emerald-500">{fmtCurrency(vg.total_revenue)}</b>
                                </div>
                                <div>
                                  <span className="text-slate-400">Clicks:</span>{' '}
                                  <b className="text-blue-500">{fmtInt(vg.total_clicks)}</b>
                                </div>
                                <div>
                                  <span className="text-slate-400">EPC:</span>{' '}
                                  <b className="text-indigo-400">{fmtEpc(vg.epc)}</b>
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    copyText(
                                      `vert_lists_${vg.vertical}`,
                                      sortedLists.map((l) => l.list_name).join('\n'),
                                      `Copied ${sortedLists.length} list(s) for ${vg.vertical}`
                                    );
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                                  title="Copy all list names in this vertical"
                                >
                                  {copiedKey === `vert_lists_${vg.vertical}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                                  Copy Lists
                                </button>
                              </div>
                            </div>

                            {/* #1 Best Converting List Highlight */}
                            <div className="mt-3 p-3 rounded-xl bg-emerald-500/8 dark:bg-emerald-950/25 border border-emerald-500/25 flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white">
                                    <Trophy className="w-3 h-3" /> #1 Best List
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onInspect('list', String(best.list_id), best.list_name);
                                    }}
                                    className="font-mono font-bold text-slate-900 dark:text-white hover:text-indigo-500 underline-offset-2 hover:underline"
                                  >
                                    {best.list_name}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      copyText(`vert_best_${vg.vertical}`, best.list_name, 'Copied Email List');
                                    }}
                                    className="p-1 rounded bg-slate-200/80 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                                    title={`Copy list name: ${best.list_name}`}
                                  >
                                    {copiedKey === `vert_best_${vg.vertical}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                                  </button>
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10.5px] font-semibold">
                                    {best.isp}
                                  </span>
                                  {best.countries && (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10.5px] text-slate-500">
                                      {best.countries}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  Top Offer:{' '}
                                  {best.top_offer ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        copyText(`vert_offer_${vg.vertical}`, best.top_offer, 'Copied Top Offer');
                                      }}
                                      className="font-bold text-slate-700 dark:text-slate-200 hover:text-indigo-500 hover:underline"
                                      title="Click to copy offer name"
                                    >
                                      {best.top_offer}
                                    </button>
                                  ) : (
                                    <b>—</b>
                                  )}
                                  {best.list_total > 0 && (
                                    <span className="ml-2">
                                      · List Health: {fmtCompact(best.list_active || best.list_total)} active ·{' '}
                                      {fmtCompact(best.list_openers)} openers · {fmtCompact(best.list_clickers)} clickers ·{' '}
                                      {fmtInt(best.list_leads)} leads · {best.list_bounce_pct}% bounce
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-3 shrink-0">
                                <div className="text-right">
                                  <div className="text-[10px] text-slate-400 uppercase">Conv</div>
                                  <div className="font-bold text-amber-500">{fmtInt(best.conversions)}</div>
                                </div>
                                <div className="text-right">
                                  <div className="text-[10px] text-slate-400 uppercase">Revenue</div>
                                  <div className="font-bold text-emerald-500">{fmtCurrency(best.revenue)}</div>
                                </div>
                                <div className="text-right">
                                  <div className="text-[10px] text-slate-400 uppercase">EPC</div>
                                  <div className="font-bold text-indigo-400">{fmtEpc(best.epc)}</div>
                                </div>
                                <div className="text-right">
                                  <div className="text-[10px] text-slate-400 uppercase">Open %</div>
                                  <div className="font-semibold text-sky-500">{fmtPct(best.open_rate)}</div>
                                </div>
                                <div className="text-right">
                                  <div className="text-[10px] text-slate-400 uppercase">Conv %</div>
                                  <div className="font-semibold text-slate-700 dark:text-slate-200">
                                    {fmtPct(best.conversion_rate)}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Expanded Ranked Lists Table for this Vertical */}
                          {isExp && sortedLists.length > 0 && (
                            <div className="border-t border-slate-200 dark:border-slate-800 overflow-x-auto">
                              <table className="w-full text-xs tabular-nums">
                                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
                                  <tr>
                                    <th className="py-2 px-3 text-left font-semibold">#</th>
                                    {renderSortTh('vert_lists', 'list_name', 'Email List', 'left', true, 'px-3')}
                                    {renderSortTh('vert_lists', 'isp', 'ISP', 'left', true)}
                                    {renderSortTh('vert_lists', 'top_offer', 'Top Offer', 'left', true)}
                                    {renderSortTh('vert_lists', 'delivered', 'Delivered', 'right')}
                                    {renderSortTh('vert_lists', 'open_rate', 'Open %', 'right')}
                                    {renderSortTh('vert_lists', 'clicks', 'Clicks', 'right')}
                                    {renderSortTh('vert_lists', 'conversions', 'Conv', 'right')}
                                    {renderSortTh('vert_lists', 'revenue', 'Revenue', 'right')}
                                    {renderSortTh('vert_lists', 'epc', 'EPC', 'right')}
                                    <th className="py-2 px-3 text-right font-semibold">Copy</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                                  {sortedLists.map((l, idx) => (
                                    <tr
                                      key={l.list_id}
                                      onClick={() => onInspect('list', String(l.list_id), l.list_name)}
                                      className="hover:bg-indigo-500/10 cursor-pointer"
                                    >
                                      <td className="py-2 px-3 text-slate-400 font-semibold">{idx + 1}</td>
                                      <td className="py-2 px-3 font-mono font-semibold text-slate-900 dark:text-white">
                                        {l.list_name}
                                        {l.list_total > 0 && (
                                          <div className="text-[10px] font-sans font-normal text-slate-400">
                                            {fmtCompact(l.list_openers)} openers · {fmtCompact(l.list_clickers)} clickers · {fmtInt(l.list_leads)} leads
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-2 px-2.5 whitespace-nowrap">{l.isp}</td>
                                      <td className="py-2 px-2.5 max-w-[220px] truncate text-slate-500" title={l.top_offer}>
                                        {l.top_offer || '—'}
                                      </td>
                                      <td className="py-2 px-2.5 text-right">{fmtCompact(l.delivered)}</td>
                                      <td className="py-2 px-2.5 text-right text-sky-500 font-semibold">{fmtPct(l.open_rate)}</td>
                                      <td className="py-2 px-2.5 text-right text-blue-500 font-semibold">{fmtInt(l.clicks)}</td>
                                      <td className="py-2 px-2.5 text-right text-amber-500 font-bold">{fmtInt(l.conversions)}</td>
                                      <td className="py-2 px-2.5 text-right text-emerald-500 font-bold">{fmtCurrency(l.revenue)}</td>
                                      <td className="py-2 px-2.5 text-right text-indigo-400 font-semibold">{fmtEpc(l.epc)}</td>
                                      <td className="py-2 px-3 text-right">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            copyText(`vl_${vg.vertical}_${l.list_id}`, l.list_name, 'Copied Email List');
                                          }}
                                          className={`p-1.5 rounded-lg transition-colors ${
                                            copiedKey === `vl_${vg.vertical}_${l.list_id}`
                                              ? 'bg-emerald-600 text-white'
                                              : 'bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white'
                                          }`}
                                          title={`Copy ${l.list_name}`}
                                        >
                                          {copiedKey === `vl_${vg.vertical}_${l.list_id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                        </button>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 6: Top Offers on Selected ISP (x VMTA Type) */}
            {activeTab === 'offers' && (
              <div className="space-y-4">
                {/* Top 3 Winning Offers Podium */}
                {(data.top_offers || []).length > 0 && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                    {(data.top_offers || []).slice(0, 3).map((o, idx) => {
                      const medalCls =
                        idx === 0
                          ? 'border-amber-500/40 bg-gradient-to-br from-amber-500/10 via-white to-white dark:from-amber-500/10 dark:via-slate-900 dark:to-slate-900'
                          : idx === 1
                            ? 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900';
                      return (
                        <div
                          key={o.key}
                          className={`border rounded-2xl p-4 shadow-sm space-y-2.5 ${medalCls}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    idx === 0
                                      ? 'bg-amber-500 text-slate-950'
                                      : idx === 1
                                        ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100'
                                        : 'bg-orange-500/15 text-orange-600 dark:text-orange-400'
                                  }`}
                                >
                                  <Trophy className="w-3 h-3" /> #{idx + 1} Offer
                                </span>
                                {o.external_offer_id && (
                                  <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                                    #{o.external_offer_id}
                                  </span>
                                )}
                                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold border ${scoreBadgeCls(o.inbox_score)}`}>
                                  Score {o.inbox_score}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => o.offer_id > 0 && onInspect('offer', String(o.offer_id), o.offer_name)}
                                className="mt-1.5 text-left text-sm font-bold text-slate-900 dark:text-white hover:text-indigo-500 hover:underline line-clamp-1"
                                title={o.offer_name}
                              >
                                {o.offer_name}
                              </button>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap mt-0.5">
                                <span className="font-semibold text-slate-700 dark:text-slate-300">{o.network_name}</span>
                                <span>·</span>
                                <span>{o.vertical}</span>
                                {o.countries && (
                                  <>
                                    <span>·</span>
                                    <span className="font-mono text-[10.5px]">{o.countries}</span>
                                  </>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                copyText(
                                  `top_off_card_${o.key}`,
                                  `${o.offer_name}${o.external_offer_id ? ` (#${o.external_offer_id})` : ''} | ${o.network_name} | Rev ${fmtCurrency(o.revenue)} | Conv ${fmtInt(o.conversions)} | EPC ${fmtEpc(o.epc)} | OR ${fmtPct(o.open_rate)}`,
                                  'Copied Offer Summary'
                                )
                              }
                              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors shrink-0"
                              title="Copy offer summary"
                            >
                              {copiedKey === `top_off_card_${o.key}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          </div>

                          <div className="grid grid-cols-4 gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-xs tabular-nums">
                            <div>
                              <div className="text-[10px] text-slate-400 uppercase">Revenue</div>
                              <div className="font-bold text-emerald-500">{fmtCurrency(o.revenue)}</div>
                              {o.revenue_share_pct > 0 && (
                                <div className="text-[10px] text-slate-400">{o.revenue_share_pct}% share</div>
                              )}
                            </div>
                            <div>
                              <div className="text-[10px] text-slate-400 uppercase">Conv</div>
                              <div className="font-bold text-amber-500">{fmtInt(o.conversions)}</div>
                              <div className="text-[10px] text-slate-400">{fmtPct(o.conversion_rate)} CVR</div>
                            </div>
                            <div>
                              <div className="text-[10px] text-slate-400 uppercase">EPC</div>
                              <div className="font-bold text-indigo-400">{fmtEpc(o.epc)}</div>
                              <div className="text-[10px] text-slate-400">{fmtInt(o.clicks)} clk</div>
                            </div>
                            <div>
                              <div className="text-[10px] text-slate-400 uppercase">Open %</div>
                              <div className="font-bold text-sky-500">{fmtPct(o.open_rate)}</div>
                              <div className="text-[10px] text-slate-400">{fmtInt(o.drops_count)} drops</div>
                            </div>
                          </div>

                          {(o.best_list || o.best_vmta_type || o.best_subject) && (
                            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                              {o.best_list && (
                                <div className="truncate" title={o.best_list}>
                                  Best List:{' '}
                                  <button
                                    type="button"
                                    onClick={() => copyText(`top_off_list_${o.key}`, o.best_list, 'Copied Best List')}
                                    className="font-mono font-semibold text-slate-700 dark:text-slate-200 hover:text-indigo-500 hover:underline"
                                  >
                                    {o.best_list}
                                  </button>
                                </div>
                              )}
                              {o.best_vmta_type && (
                                <div className="truncate">
                                  Best Channel: <b className="text-slate-700 dark:text-slate-200">{o.best_vmta_type}</b>
                                </div>
                              )}
                              {o.best_subject && (
                                <div className="truncate" title={o.best_subject}>
                                  Best Subject:{' '}
                                  <button
                                    type="button"
                                    onClick={() => copyText(`top_off_subj_${o.key}`, o.best_subject, 'Copied Best Subject')}
                                    className="text-slate-700 dark:text-slate-200 hover:text-indigo-500 hover:underline"
                                  >
                                    {o.best_subject}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Filter & Actions Bar */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                    <div className="relative flex-1 min-w-[200px] max-w-sm">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={offerSearch}
                        onChange={(e) => setOfferSearch(e.target.value)}
                        placeholder="Search offer, ID, network, vertical, list, subject..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    <select
                      value={offerVertFilter}
                      onChange={(e) => setOfferVertFilter(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-indigo-500"
                    >
                      <option value="__ALL__">All Verticals ({offerVerticalOptions.length})</option>
                      {offerVerticalOptions.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => setOfferOnlyRev((v) => !v)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        offerOnlyRev
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-emerald-500/50'
                      }`}
                    >
                      {offerOnlyRev ? 'Converting Only ✓' : 'Converting Only'}
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-400">
                      Showing <b className="text-slate-700 dark:text-slate-200">{sortedTopOffers.length}</b> of {(data.top_offers || []).length} offer(s) on{' '}
                      <b className="text-slate-700 dark:text-slate-200">{ispLabel}</b>
                    </span>
                    {sortedTopOffers.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            'copy_all_offers',
                            sortedTopOffers
                              .map(
                                (o, i) =>
                                  `${i + 1}. ${o.offer_name}${o.external_offer_id ? ` (#${o.external_offer_id})` : ''} | ${o.network_name} | ${o.vertical} | Rev ${fmtCurrency(o.revenue)} | Conv ${fmtInt(o.conversions)} | EPC ${fmtEpc(o.epc)} | OR ${fmtPct(o.open_rate)} | Best List: ${o.best_list || '-'}`
                              )
                              .join('\n'),
                            `Copied ${sortedTopOffers.length} Top Offers`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                      >
                        {copiedKey === 'copy_all_offers' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        Copy Offers
                      </button>
                    )}
                  </div>
                </div>

                {/* Full Sortable Top Offers Table */}
                {!sortedTopOffers.length ? (
                  <div className="p-10 text-center text-slate-400 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
                    No offers matched your current ISP / filter selection.
                  </div>
                ) : (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-x-auto">
                    <table className="w-full text-xs tabular-nums">
                      <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-2.5 px-3 text-left font-semibold">#</th>
                          {renderSortTh('top_offers', 'offer_name', 'Offer', 'left', true, 'px-3')}
                          {renderSortTh('top_offers', 'network_name', 'Network / Vertical', 'left', true)}
                          {renderSortTh('top_offers', 'best_list', 'Best List / Channel', 'left', true)}
                          {renderSortTh('top_offers', 'drops_count', 'Drops', 'right')}
                          {renderSortTh('top_offers', 'delivered', 'Delivered', 'right')}
                          {renderSortTh('top_offers', 'open_rate', 'Open %', 'right')}
                          {renderSortTh('top_offers', 'clicks', 'Clicks', 'right')}
                          {renderSortTh('top_offers', 'click_rate', 'CTR %', 'right')}
                          {renderSortTh('top_offers', 'conversions', 'Conv', 'right')}
                          {renderSortTh('top_offers', 'conversion_rate', 'CVR %', 'right')}
                          {renderSortTh('top_offers', 'revenue', 'Revenue', 'right')}
                          {renderSortTh('top_offers', 'epc', 'EPC', 'right')}
                          {renderSortTh('top_offers', 'ecpm', 'eCPM', 'right')}
                          {renderSortTh('top_offers', 'inbox_score', 'Score', 'right')}
                          {renderSortTh('top_offers', 'last_day', 'Last Drop', 'right', true)}
                          <th className="py-2.5 px-3 text-right font-semibold"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {sortedTopOffers.map((o, idx) => (
                          <tr
                            key={o.key}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-950/60 transition-colors"
                          >
                            <td className="py-2.5 px-3 text-slate-400 font-semibold">{idx + 1}</td>
                            <td className="py-2.5 px-3 max-w-[260px]">
                              <div className="flex items-center gap-1.5">
                                {idx === 0 && <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                                <button
                                  type="button"
                                  onClick={() => o.offer_id > 0 && onInspect('offer', String(o.offer_id), o.offer_name)}
                                  className="font-semibold text-slate-900 dark:text-white hover:text-indigo-500 hover:underline truncate text-left"
                                  title={o.offer_name}
                                >
                                  {o.offer_name}
                                </button>
                              </div>
                              <div className="text-[10.5px] text-slate-400 flex items-center gap-1.5 mt-0.5">
                                {o.external_offer_id && <span className="font-mono">#{o.external_offer_id}</span>}
                                {o.countries && <span className="font-mono">{o.countries}</span>}
                                {o.best_subject && (
                                  <span className="truncate max-w-[160px]" title={`Best Subject: ${o.best_subject}`}>
                                    · {o.best_subject}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap">
                              <div className="font-semibold text-slate-700 dark:text-slate-200">{o.network_name}</div>
                              <div className="text-[10.5px] text-slate-400">{o.vertical}</div>
                            </td>
                            <td className="py-2.5 px-2.5 max-w-[200px]">
                              <div className="font-mono text-[11px] text-slate-700 dark:text-slate-200 truncate" title={o.best_list}>
                                {o.best_list || '—'}
                              </div>
                              {o.best_vmta_type && (
                                <div className="text-[10.5px] text-slate-400 flex items-center gap-1 mt-0.5">
                                  <span className={`w-1.5 h-1.5 rounded-full ${VMTA_DOT[o.best_vmta_type] || 'bg-slate-400'}`} />
                                  <span>{o.best_vmta_type}</span>
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 text-right">{fmtInt(o.drops_count)}</td>
                            <td className="py-2.5 px-2.5 text-right">{fmtCompact(o.delivered)}</td>
                            <td className="py-2.5 px-2.5 text-right text-sky-500 font-semibold">{fmtPct(o.open_rate)}</td>
                            <td className="py-2.5 px-2.5 text-right text-blue-500 font-semibold">{fmtInt(o.clicks)}</td>
                            <td className="py-2.5 px-2.5 text-right">{fmtPct(o.click_rate)}</td>
                            <td className="py-2.5 px-2.5 text-right text-amber-500 font-bold">{fmtInt(o.conversions)}</td>
                            <td className="py-2.5 px-2.5 text-right">{fmtPct(o.conversion_rate)}</td>
                            <td className="py-2.5 px-2.5 text-right">
                              <div className="font-bold text-emerald-500">{fmtCurrency(o.revenue)}</div>
                              {o.revenue_share_pct > 0 && (
                                <div className="text-[10px] text-slate-400">{o.revenue_share_pct}%</div>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 text-right text-indigo-400 font-semibold">{fmtEpc(o.epc)}</td>
                            <td className="py-2.5 px-2.5 text-right text-slate-600 dark:text-slate-300">{fmtCurrency(o.ecpm)}</td>
                            <td className="py-2.5 px-2.5 text-right">
                              <span className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-bold border ${scoreBadgeCls(o.inbox_score)}`}>
                                {o.inbox_score}
                              </span>
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-mono text-[10.5px] text-slate-400 whitespace-nowrap">
                              {o.last_day || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  copyText(
                                    `off_row_${o.key}`,
                                    o.external_offer_id ? `${o.offer_name} (#${o.external_offer_id})` : o.offer_name,
                                    'Copied Offer'
                                  )
                                }
                                className={`p-1.5 rounded-lg transition-colors ${
                                  copiedKey === `off_row_${o.key}`
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white'
                                }`}
                                title={`Copy ${o.offer_name}`}
                              >
                                {copiedKey === `off_row_${o.key}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </>
        )
      )}

      {/* Full Config Inspector Modal */}
      {activeHdr && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveHdr(null);
          }}
        >
          <div className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/50">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  Winning Config on {ispLabel} — Inbox Score {activeHdr.inbox_score}/100 ({activeHdr.verdict})
                </h3>
                <p className="text-[11px] text-slate-400 truncate">
                  {activeHdr.from_line} — {activeHdr.subject_line}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => copyText('modal_full', buildHeaderBundle(activeHdr), 'Copied Full Config')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  {copiedKey === 'modal_full' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey === 'modal_full' ? 'Copied Full Config!' : 'Copy Full Config'}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveHdr(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center tabular-nums">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Delivered</div>
                  <div className="font-bold text-sm mt-0.5">{fmtCompact(activeHdr.delivered)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Open %</div>
                  <div className="font-bold text-sm mt-0.5 text-sky-500">{fmtPct(activeHdr.open_rate)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Clicks</div>
                  <div className="font-bold text-sm mt-0.5 text-blue-500">{fmtInt(activeHdr.clicks)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Conv</div>
                  <div className="font-bold text-sm mt-0.5 text-amber-500">{fmtInt(activeHdr.conversions)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">Revenue</div>
                  <div className="font-bold text-sm mt-0.5 text-emerald-500">{fmtCurrency(activeHdr.revenue)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400 uppercase">EPC</div>
                  <div className="font-bold text-sm mt-0.5 text-indigo-400">{fmtEpc(activeHdr.epc)}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">Return Path</span>
                    {activeHdr.return_path && (
                      <button
                        type="button"
                        onClick={() => copyText('modal_rp', activeHdr.return_path, 'Copied Return-Path')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-slate-200/80 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                      >
                        {copiedKey === 'modal_rp' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        {copiedKey === 'modal_rp' ? 'Copied!' : 'Copy'}
                      </button>
                    )}
                  </div>
                  <code className="block font-mono text-emerald-500 break-all">
                    {activeHdr.return_path || '(Null / Empty Return-Path)'}
                  </code>
                  {activeHdr.from_domains.length > 0 && (
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
                      <div className="truncate">
                        From Domains: <code className="font-mono text-slate-700 dark:text-slate-300">{activeHdr.from_domains.join(', ')}</code>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText('modal_froms', activeHdr.from_domains.join('\n'), 'Copied From Domain(s)')}
                        className="shrink-0 p-1 rounded bg-slate-200/70 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                        title="Copy From Domain(s)"
                      >
                        {copiedKey === 'modal_froms' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      </button>
                    </div>
                  )}
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">Redirect &amp; Tracking Domains</span>
                    {activeHdr.redirect_domains && (
                      <button
                        type="button"
                        onClick={() => copyText('modal_redir', activeHdr.redirect_domains, 'Copied Redirect Domain(s)')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-slate-200/80 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                      >
                        {copiedKey === 'modal_redir' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        {copiedKey === 'modal_redir' ? 'Copied!' : 'Copy Redir'}
                      </button>
                    )}
                  </div>
                  <code className="block font-mono text-sky-500 break-all">
                    {activeHdr.redirect_domains || '(None)'}
                  </code>
                  {activeHdr.tracking_domains && (
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
                      <div className="truncate">
                        Tracking: <code className="font-mono text-slate-700 dark:text-slate-300">{activeHdr.tracking_domains}</code>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText('modal_track', activeHdr.tracking_domains, 'Copied Tracking Domain(s)')}
                        className="shrink-0 p-1 rounded bg-slate-200/70 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white transition-colors"
                        title="Copy Tracking Domain(s)"
                      >
                        {copiedKey === 'modal_track' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">Full Header</span>
                  <button
                    type="button"
                    onClick={() => copyText('modal_hdr', activeHdr.custom_headers || '', 'Copied Full Header')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
                  >
                    {copiedKey === 'modal_hdr' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedKey === 'modal_hdr' ? 'Copied!' : 'Copy Header'}
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-950 text-slate-200 text-[11.5px] font-mono overflow-x-auto whitespace-pre-wrap border border-slate-800 max-h-60">
                  {activeHdr.custom_headers || '(None)'}
                </pre>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5 gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Full Body ({fmtBytes(activeHdr.body_length)})
                  </span>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex bg-slate-100 dark:bg-slate-950 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setBodyView('raw')}
                        className={`px-2 py-0.5 rounded font-semibold ${bodyView === 'raw' ? 'bg-indigo-600 text-white' : 'text-slate-500'}`}
                      >
                        Raw Code
                      </button>
                      <button
                        type="button"
                        onClick={() => setBodyView('preview')}
                        className={`px-2 py-0.5 rounded font-semibold ${bodyView === 'preview' ? 'bg-indigo-600 text-white' : 'text-slate-500'}`}
                      >
                        Visual Preview
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText('modal_body', activeHdr.body_html || '', 'Copied HTML Body')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-violet-600 hover:bg-violet-500 text-white"
                    >
                      {copiedKey === 'modal_body' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'modal_body' ? 'Copied!' : 'Copy Body'}
                    </button>
                  </div>
                </div>
                {bodyView === 'raw' ? (
                  <pre className="p-3 rounded-xl bg-slate-950 text-slate-200 text-[11.5px] font-mono overflow-x-auto whitespace-pre-wrap break-words border border-slate-800 max-h-72">
                    {activeHdr.body_html || '(Empty)'}
                  </pre>
                ) : (
                  <iframe
                    sandbox=""
                    title="Body Preview"
                    srcDoc={activeHdr.body_html || '<p style="color:#666;padding:16px">Empty</p>'}
                    className="w-full h-72 bg-white rounded-xl border border-slate-200 dark:border-slate-700"
                  />
                )}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/50">
              {activeHdr.sample_drop_id > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    const id = activeHdr.sample_drop_id;
                    setActiveHdr(null);
                    onInspect('drop', String(id), `Drop #${id}`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-500/15 text-indigo-400 hover:bg-indigo-500/25"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Inspect Latest Drop (#{activeHdr.sample_drop_id})
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setActiveHdr(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-200 dark:bg-slate-800"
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
