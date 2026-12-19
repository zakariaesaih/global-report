import React, { useEffect, useMemo, useState } from 'react';
import { X, Search, MousePointerClick, Eye, Trophy, Layers, ExternalLink, ArrowUp, ArrowDown, ArrowUpDown, Copy } from 'lucide-react';
import { api } from '../api';
import { FilterSpec, KpiBreakdownMetric, KpiBreakdownResponse } from '../types';
import { fmtCompact, fmtCurrency, fmtEpc, fmtInt, fmtPct } from '../format';

interface Props {
  open: boolean;
  metric: KpiBreakdownMetric | null;
  filters: FilterSpec;
  onClose: () => void;
  onInspectOffer: (offerId: number, offerName: string) => void;
}

const META: Record<
  KpiBreakdownMetric,
  {
    title: string;
    singular: string;
    plural: string;
    accentBg: string;
    accentText: string;
    barColor: string;
    icon: React.ComponentType<any>;
  }
> = {
  clicks: {
    title: 'Total Clicks Breakdown',
    singular: 'Click',
    plural: 'Clicks',
    accentBg: 'bg-blue-500/15 border-blue-500/30',
    accentText: 'text-blue-500 dark:text-blue-400',
    barColor: 'bg-blue-500',
    icon: MousePointerClick,
  },
  opens: {
    title: 'Total Opens Breakdown',
    singular: 'Open',
    plural: 'Opens',
    accentBg: 'bg-sky-500/15 border-sky-500/30',
    accentText: 'text-sky-500 dark:text-sky-400',
    barColor: 'bg-sky-500',
    icon: Eye,
  },
  conversions: {
    title: 'Total Conversions Breakdown',
    singular: 'Conversion',
    plural: 'Conversions',
    accentBg: 'bg-amber-500/15 border-amber-500/30',
    accentText: 'text-amber-500 dark:text-amber-400',
    barColor: 'bg-amber-500',
    icon: Trophy,
  },
};

export const KpiBreakdownModal: React.FC<Props> = ({
  open,
  metric,
  filters,
  onClose,
  onInspectOffer,
}) => {
  const [data, setData] = useState<KpiBreakdownResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedNetworkId, setSelectedNetworkId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [sortCol, setSortCol] = useState<string>('');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [clicksTab, setClicksTab] = useState<'offers' | 'duplicates'>('offers');

  const activeSortCol = sortCol || metric || 'revenue';
  const toggleSort = (col: string) => {
    if (activeSortCol === col) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortCol(col);
      setSortDir('desc');
    }
  };

  useEffect(() => {
    if (!open || !metric) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setSelectedNetworkId(null);
    setSearch('');
    setSortCol('');
    setSortDir('desc');
    setClicksTab('offers');
    api
      .kpiBreakdown(filters, metric)
      .then((res) => !cancelled && setData(res))
      .catch((e) => !cancelled && setError(e?.message || 'Failed to load breakdown'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open, metric, filters]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const filteredRows = useMemo(() => {
    if (!data?.rows) return [];
    const q = search.trim().toLowerCase();
    const list = data.rows.filter((r) => {
      if (selectedNetworkId !== null && r.network_id !== selectedNetworkId) return false;
      if (!q) return true;
      return (
        r.offer_name.toLowerCase().includes(q) ||
        r.network_name.toLowerCase().includes(q) ||
        r.external_offer_id.toLowerCase().includes(q) ||
        r.geo_code.toLowerCase().includes(q)
      );
    });
    const col = activeSortCol;
    return [...list].sort((a, b) => {
      const av = (a as any)[col];
      const bv = (b as any)[col];
      if (typeof av === 'string' || typeof bv === 'string') {
        const cmp = String(av ?? '').localeCompare(String(bv ?? ''), undefined, { sensitivity: 'base' });
        return sortDir === 'asc' ? cmp : -cmp;
      }
      const aNull = av === null || av === undefined || Number.isNaN(Number(av));
      const bNull = bv === null || bv === undefined || Number.isNaN(Number(bv));
      if (aNull && bNull) return 0;
      if (aNull) return 1;
      if (bNull) return -1;
      const diff = Number(av) - Number(bv);
      return sortDir === 'asc' ? diff : -diff;
    });
  }, [data, selectedNetworkId, search, activeSortCol, sortDir]);

  const sortTh = (col: string, label: string, align: 'left' | 'center' | 'right' = 'right', extraCls = '') => {
    const active = activeSortCol === col;
    return (
      <th
        onClick={() => toggleSort(col)}
        className={`py-2.5 px-3 font-semibold cursor-pointer select-none whitespace-nowrap hover:text-indigo-500 transition-colors ${
          align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'
        } ${active ? 'text-indigo-500 dark:text-indigo-400' : ''} ${extraCls}`}
        title={`Sort by ${label} (${active && sortDir === 'desc' ? 'bottom to top' : 'top to bottom'})`}
      >
        <span className="inline-flex items-center gap-1">
          {label}
          {active ? (
            sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />
          ) : (
            <ArrowUpDown className="w-3 h-3 opacity-45" />
          )}
        </span>
      </th>
    );
  };

  const filteredDupRows = useMemo(() => {
    const list = data?.duplicate_clicks?.rows || [];
    const q = search.trim().toLowerCase();
    return list.filter((r) => {
      if (selectedNetworkId !== null && r.network_id !== selectedNetworkId) return false;
      if (!q) return true;
      return (
        r.ip.toLowerCase().includes(q) ||
        r.offer_name.toLowerCase().includes(q) ||
        r.network_name.toLowerCase().includes(q) ||
        r.geo_code.toLowerCase().includes(q) ||
        r.isp.toLowerCase().includes(q) ||
        r.day.toLowerCase().includes(q)
      );
    });
  }, [data, selectedNetworkId, search]);

  const fmtUtcTime = (iso: string) => {
    if (!iso) return '-';
    const m = iso.match(/T(\d{2}:\d{2}:\d{2})/);
    return m ? `${m[1]} UTC` : iso.slice(0, 19);
  };

  if (!open || !metric) return null;

  const meta = META[metric];
  const Icon = meta.icon;
  const totalPrimary = Number((data?.totals as any)?.[metric] || 0);
  const dupSummary = metric === 'clicks' ? data?.duplicate_clicks : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/50">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${meta.accentBg} ${meta.accentText}`}>
              <Icon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
                {meta.title} — Affiliate Network &amp; Offer
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {data?.period?.from
                  ? `Period: ${data.period.from} → ${data.period.to}`
                  : 'All Time'}
                {data ? ` · ${fmtInt(data.networks_count)} network(s) · ${fmtInt(data.offers_count)} offer(s)` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800"
            title="Close popup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-16 text-center text-xs text-slate-400">
              Loading {meta.plural.toLowerCase()} by Affiliate Network &amp; Offer...
            </div>
          ) : data ? (
            <>
              {/* Top Summary Strip */}
              <div className={`grid grid-cols-2 ${dupSummary ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-3`}>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                  <div className="text-[10.5px] uppercase tracking-wide text-slate-400 font-semibold">
                    {metric === 'clicks' ? 'Unique Clicks' : `Total ${meta.plural}`}
                  </div>
                  <div className={`text-xl font-bold tabular-nums mt-0.5 ${meta.accentText}`}>
                    {fmtInt(totalPrimary)}
                  </div>
                  {dupSummary && (
                    <div className="text-[10.5px] text-slate-400 mt-0.5 tabular-nums">
                      +{fmtInt(dupSummary.same_day_duplicates)} dup = <b className="text-slate-600 dark:text-slate-200">{fmtInt(dupSummary.total_real_clicks)} real hits</b>
                    </div>
                  )}
                </div>
                {dupSummary && (
                  <button
                    type="button"
                    onClick={() => setClicksTab(clicksTab === 'duplicates' ? 'offers' : 'duplicates')}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      clicksTab === 'duplicates'
                        ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/40'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-amber-500/50'
                    }`}
                    title="Same-day repeat real clicks from the same IP (bots & proxies excluded; different days are not duplicates)"
                  >
                    <div className="text-[10.5px] uppercase tracking-wide text-amber-500 dark:text-amber-400 font-semibold flex items-center gap-1">
                      <Copy className="w-3 h-3" />
                      Same-Day Duplicates
                    </div>
                    <div className="text-xl font-bold tabular-nums mt-0.5 text-amber-500 dark:text-amber-400">
                      {fmtInt(dupSummary.same_day_duplicates)}
                    </div>
                    <div className="text-[10.5px] text-slate-400 mt-0.5 tabular-nums">
                      {fmtInt(dupSummary.duplicate_ips_count)} IP(s) · click to view
                    </div>
                  </button>
                )}
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                  <div className="text-[10.5px] uppercase tracking-wide text-slate-400 font-semibold">
                    Affiliate Networks
                  </div>
                  <div className="text-xl font-bold tabular-nums mt-0.5 text-slate-900 dark:text-white">
                    {fmtInt(data.networks_count)}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                  <div className="text-[10.5px] uppercase tracking-wide text-slate-400 font-semibold">
                    Offers With {meta.plural}
                  </div>
                  <div className="text-xl font-bold tabular-nums mt-0.5 text-slate-900 dark:text-white">
                    {fmtInt(data.offers_count)}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                  <div className="text-[10.5px] uppercase tracking-wide text-slate-400 font-semibold">
                    Revenue / EPC
                  </div>
                  <div className="text-xl font-bold tabular-nums mt-0.5 text-emerald-500">
                    {fmtCurrency(data.totals.revenue)}{' '}
                    <span className="text-xs font-semibold text-indigo-400">
                      ({fmtEpc(data.totals.epc)})
                    </span>
                  </div>
                </div>
              </div>

              {/* Clicks View Switcher: By Network & Offer vs Same-Day Duplicated Clicks */}
              {dupSummary && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 gap-1">
                    <button
                      type="button"
                      onClick={() => setClicksTab('offers')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        clicksTab === 'offers'
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      By Network &amp; Offer ({fmtInt(data.offers_count)})
                    </button>
                    <button
                      type="button"
                      onClick={() => setClicksTab('duplicates')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
                        clicksTab === 'duplicates'
                          ? 'bg-amber-500 text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Same-Day Duplicated Clicks ({fmtInt(dupSummary.same_day_duplicates)})
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    Real clicks only (no bots/proxies) · Same IP on different days is not counted as duplicate
                  </span>
                </div>
              )}

              {/* Affiliate Network Filter Chips */}
              {data.by_network.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    <Layers className="w-3.5 h-3.5" />
                    <span>By Affiliate Network (click to filter offers)</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedNetworkId(null)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        selectedNetworkId === null
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-500/50'
                      }`}
                    >
                      All Networks · {fmtInt(totalPrimary)}
                    </button>
                    {data.by_network.map((n) => {
                      const active = selectedNetworkId === n.network_id;
                      const netVal = Number((n as any)[metric] || 0);
                      return (
                        <button
                          key={n.network_id}
                          type="button"
                          onClick={() => setSelectedNetworkId(active ? null : n.network_id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors tabular-nums ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                              : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
                          }`}
                        >
                          <span className="font-semibold">{n.network_name}</span>
                          <span className="mx-1.5 opacity-60">·</span>
                          <span className="font-bold">{fmtInt(netVal)}</span>
                          <span className="ml-1 text-[10.5px] opacity-75">
                            ({n.share_pct}% · {n.offers_count} off)
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Search Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={
                      clicksTab === 'duplicates'
                        ? 'Filter IP, date, network, offer, ISP, or GEO...'
                        : 'Filter affiliate network, offer name, or GEO...'
                    }
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <span className="text-[11px] text-slate-400">
                  {clicksTab === 'duplicates'
                    ? `Showing ${fmtInt(filteredDupRows.length)} IP/day pair(s) with same-day repeat real clicks`
                    : `Showing ${fmtInt(filteredRows.length)} offer(s) — click any offer to inspect details`}
                </span>
              </div>

              {metric === 'clicks' && clicksTab === 'duplicates' ? (
                /* Same-Day Duplicated Clicks Table */
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-xs tabular-nums">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">Date (UTC)</th>
                        <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">IP Address</th>
                        <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">Affiliate Network</th>
                        <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">Offer</th>
                        <th className="py-2.5 px-2 text-center font-semibold whitespace-nowrap">GEO</th>
                        <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">Real Hits</th>
                        <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap text-amber-500">Same-Day Dup</th>
                        <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">First → Last Click</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {filteredDupRows.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-slate-400">
                            No same-day duplicated real clicks recorded in this date range.
                          </td>
                        </tr>
                      ) : (
                        filteredDupRows.map((dr, idx) => (
                          <tr
                            key={`${dr.day}-${dr.ip}-${dr.offer_id}-${idx}`}
                            onClick={() => {
                              if (dr.offer_id > 0) {
                                onClose();
                                onInspectOffer(dr.offer_id, dr.offer_name);
                              }
                            }}
                            className="hover:bg-amber-500/10 cursor-pointer transition-colors"
                          >
                            <td className="py-2.5 px-3 font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {dr.day}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11.5px] text-slate-900 dark:text-white whitespace-nowrap">
                              {dr.ip}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold">
                                {dr.network_name}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 max-w-[250px]">
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium text-slate-900 dark:text-white truncate" title={dr.offer_name}>
                                  {dr.offer_name}
                                </span>
                                {dr.offers_count > 1 && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[10px] font-semibold text-slate-500 shrink-0">
                                    +{dr.offers_count - 1} more
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {dr.isp}{dr.external_offer_id ? ` · ID #${dr.external_offer_id}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-2 text-center">
                              <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-500 dark:text-indigo-400 font-bold text-[10.5px]">
                                {dr.geo_code}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-semibold text-slate-700 dark:text-slate-200">
                              {fmtInt(dr.total_clicks)}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                                +{fmtInt(dr.duplicate_clicks)}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {fmtUtcTime(dr.first_click_at)} → {fmtUtcTime(dr.last_click_at)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                /* Offers Table */
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-xs tabular-nums">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        {sortTh('network_name', 'Affiliate Network', 'left')}
                        {sortTh('offer_name', 'Offer', 'left')}
                        {sortTh('geo_code', 'GEO', 'center', 'px-2')}
                        {sortTh(metric, metric === 'clicks' ? 'Unique Clicks' : meta.plural, 'right')}
                        {metric === 'clicks' && sortTh('duplicate_clicks', 'Same-Day Dup', 'right')}
                        {sortTh('share_pct', 'Share', 'left', 'w-28')}
                        {metric === 'opens' ? (
                          <>
                            {sortTh('delivered', 'Delivered', 'right')}
                            {sortTh('open_rate', 'Open Rate', 'right')}
                            {sortTh('clicks', 'Clicks', 'right')}
                            {sortTh('ctor', 'CTOR', 'right')}
                          </>
                        ) : metric === 'conversions' ? (
                          <>
                            {sortTh('revenue', 'Revenue', 'right')}
                            {sortTh('clicks', 'Clicks', 'right')}
                            {sortTh('conversion_rate', 'Conv Rate', 'right')}
                            {sortTh('epc', 'EPC', 'right')}
                          </>
                        ) : (
                          <>
                            {sortTh('opens', 'Opens', 'right')}
                            {sortTh('click_rate', 'CTR', 'right')}
                            {sortTh('conversions', 'Conv', 'right')}
                            {sortTh('revenue', 'Revenue', 'right')}
                            {sortTh('epc', 'EPC', 'right')}
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {filteredRows.length === 0 ? (
                        <tr>
                          <td colSpan={11} className="py-10 text-center text-slate-400">
                            No affiliate networks or offers recorded {meta.plural.toLowerCase()} in this range.
                          </td>
                        </tr>
                      ) : (
                        filteredRows.map((r) => {
                          const rowPrimary = Number((r as any)[metric] || 0);
                          const rowDup = Number(r.duplicate_clicks || 0);
                          return (
                            <tr
                              key={`${r.network_id}-${r.offer_id}`}
                              onClick={() => {
                                if (r.offer_id > 0) {
                                  onClose();
                                  onInspectOffer(r.offer_id, r.offer_name);
                                }
                              }}
                              className="hover:bg-indigo-500/10 cursor-pointer transition-colors"
                            >
                              <td className="py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px]">
                                  {r.network_name}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 max-w-[260px]">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-medium text-slate-900 dark:text-white truncate" title={r.offer_name}>
                                    {r.offer_name}
                                  </span>
                                  {r.offer_id > 0 && <ExternalLink className="w-3 h-3 text-slate-400 shrink-0 opacity-60" />}
                                </div>
                                {r.external_offer_id && (
                                  <div className="text-[10px] text-slate-400">ID #{r.external_offer_id}</div>
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-center">
                                <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-500 dark:text-indigo-400 font-bold text-[10.5px]">
                                  {r.geo_code}
                                </span>
                              </td>
                              <td className={`py-2.5 px-3 text-right font-bold text-sm ${meta.accentText}`}>
                                {fmtInt(rowPrimary)}
                              </td>
                              {metric === 'clicks' && (
                                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                  {rowDup > 0 ? (
                                    <span
                                      className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30"
                                      title={`${fmtInt(r.real_clicks || rowPrimary)} total real hits · ${fmtInt(r.daily_unique_clicks || rowPrimary)} daily IPs`}
                                    >
                                      +{fmtInt(rowDup)}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">0</span>
                                  )}
                                </td>
                              )}
                              <td className="py-2.5 px-3">
                                <div className="flex items-center gap-2">
                                  <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${meta.barColor}`}
                                      style={{ width: `${Math.min(100, Math.max(2, r.share_pct))}%` }}
                                    />
                                  </div>
                                  <span className="text-[10.5px] text-slate-400 w-9 text-right">{r.share_pct}%</span>
                                </div>
                              </td>
                              {metric === 'opens' ? (
                                <>
                                  <td className="py-2.5 px-3 text-right">{fmtCompact(r.delivered)}</td>
                                  <td className="py-2.5 px-3 text-right">{fmtPct(r.open_rate)}</td>
                                  <td className="py-2.5 px-3 text-right font-semibold text-blue-500">{fmtInt(r.clicks)}</td>
                                  <td className="py-2.5 px-3 text-right">{fmtPct(r.ctor)}</td>
                                </>
                              ) : metric === 'conversions' ? (
                                <>
                                  <td className="py-2.5 px-3 text-right font-bold text-emerald-500">{fmtCurrency(r.revenue)}</td>
                                  <td className="py-2.5 px-3 text-right">{fmtInt(r.clicks)}</td>
                                  <td className="py-2.5 px-3 text-right">{fmtPct(r.conversion_rate)}</td>
                                  <td className="py-2.5 px-3 text-right font-semibold text-indigo-400">{fmtEpc(r.epc)}</td>
                                </>
                              ) : (
                                <>
                                  <td className="py-2.5 px-3 text-right">{fmtInt(r.opens)}</td>
                                  <td className="py-2.5 px-3 text-right">{fmtPct(r.click_rate)}</td>
                                  <td className="py-2.5 px-3 text-right font-semibold text-amber-500">{fmtInt(r.conversions)}</td>
                                  <td className="py-2.5 px-3 text-right font-bold text-emerald-500">{fmtCurrency(r.revenue)}</td>
                                  <td className="py-2.5 px-3 text-right font-semibold text-indigo-400">{fmtEpc(r.epc)}</td>
                                </>
                              )}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/50">
          <span className="text-[11px] text-slate-400">
            Metrics reflect active Global Filter Bar settings &amp; date range.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
