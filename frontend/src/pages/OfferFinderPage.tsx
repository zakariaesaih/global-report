import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  Compass,
  Sparkles,
  Trophy,
  Globe2,
  Search,
  Copy,
  ExternalLink,
  Download,
  TrendingUp,
  Target,
  Layers,
  Award,
  RefreshCw,
  ArrowUpDown,
  BarChart2,
  AlertCircle,
  CheckCircle2,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import {
  OfferFinderItem,
  OfferFinderOptionsResponse,
  OfferFinderSearchResponse,
} from '../types';
import { fmtCompact, fmtCurrency, fmtInt, fmtPct } from '../format';
import { copyWithFeedback } from '../clipboard';

interface Props {
  refreshTick: number;
  onInspect: (dim: string, val: string, title: string) => void;
}

const POPULAR_GEOS = ['DE', 'US', 'UK', 'SE', 'FR', 'AU', 'CA', 'CH', 'NL', 'NO', 'BE', 'ES', 'IT', 'AT', 'PL'];

const TIER_META: Record<
  OfferFinderItem['tier'],
  { label: string; cls: string; dot: string }
> = {
  proven_winner: {
    label: 'Proven Winner on ISP',
    cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
    dot: 'bg-emerald-500',
  },
  proven_elsewhere: {
    label: 'Proven on Other ISPs',
    cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35',
    dot: 'bg-amber-500',
  },
  high_engagement: {
    label: 'Strong Engagement',
    cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
    dot: 'bg-sky-500',
  },
  smart_pick: {
    label: 'Smart Untested Pick',
    cls: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/35',
    dot: 'bg-indigo-500',
  },
  available: {
    label: 'Eligible Offer',
    cls: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25',
    dot: 'bg-slate-400',
  },
};

function fmtPayout(payout: number, currency: string, model: string): string {
  if (payout <= 0) return model || 'Revshare';
  const sym = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
  const val = payout % 1 === 0 ? payout.toFixed(0) : payout.toFixed(2);
  return `${sym}${val} ${model || ''}`.trim();
}

function matchBadge(item: OfferFinderItem, geo: string) {
  if (item.match_type === 'exact') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
        <Target className="w-3 h-3" /> Exact {geo}
      </span>
    );
  }
  if (item.match_type === 'multi') {
    return (
      <span
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30"
        title={item.geos.join(', ')}
      >
        <Layers className="w-3 h-3" /> Multi-GEO ({item.geos.length})
      </span>
    );
  }
  if (item.match_type === 'worldwide') {
    const ex = item.excluded_geos.length ? ` ex ${item.excluded_geos.join('/')}` : '';
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/30">
        <Globe2 className="w-3 h-3" /> Worldwide{ex}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
      <BarChart2 className="w-3 h-3" /> Report Match
    </span>
  );
}

type SortKey = 'rank' | 'score' | 'payout' | 'isp_rev' | 'isp_conv' | 'isp_ecpm' | 'isp_ctr' | 'global_rev' | 'global_conv';

export const OfferFinderPage: React.FC<Props> = ({ refreshTick, onInspect }) => {
  const [options, setOptions] = useState<OfferFinderOptionsResponse | null>(null);
  const [geo, setGeo] = useState<string>('SE');
  const [isp, setIsp] = useState<string>('Telia');
  const [scope, setScope] = useState<'all_time' | 'last_90_days' | 'last_30_days' | 'last_7_days'>('all_time');
  const [includeWorldwide, setIncludeWorldwide] = useState<boolean>(true);

  const [data, setData] = useState<OfferFinderSearchResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  // Client-side table refinement filters
  const [selectedNetworkId, setSelectedNetworkId] = useState<number | null>(null);
  const [selectedVertical, setSelectedVertical] = useState<string>('');
  const [tierFilter, setTierFilter] = useState<string>('all');
  const [tableSearch, setTableSearch] = useState<string>('');
  const [minPayout, setMinPayout] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortKey>('rank');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [visibleLimit, setVisibleLimit] = useState<number>(60);

  // Load options once + on refresh
  useEffect(() => {
    api
      .offerFinderOptions()
      .then((res) => {
        setOptions(res);
        // Pick top-revenue ISP & its default GEO on first mount if defaults aren't set yet
        if (res.isps.length > 0 && !data) {
          const topIsp = res.isps[0];
          if (topIsp && topIsp.isp) {
            setIsp(topIsp.isp);
            if (topIsp.default_geo) setGeo(topIsp.default_geo);
          }
        }
      })
      .catch((err) => setError(err.message || 'Failed to load offer options'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  const runSearch = useCallback(async () => {
    if (!geo) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.offerFinderSearch({
        geo,
        isp,
        scope,
        include_worldwide: includeWorldwide,
        exclude_paused_name: true,
      });
      setData(res);
      setVisibleLimit(60);
    } catch (err: any) {
      setError(err?.message || 'Failed to search offers');
    } finally {
      setLoading(false);
    }
  }, [geo, isp, scope, includeWorldwide]);

  useEffect(() => {
    runSearch();
  }, [runSearch, refreshTick]);

  // Reset sub-filters when primary GEO / ISP changes
  useEffect(() => {
    setSelectedNetworkId(null);
    setSelectedVertical('');
    setTierFilter('all');
    setTableSearch('');
    setMinPayout('');
    setSortBy('rank');
    setSortDir('asc');
  }, [geo, isp]);

  const selectedIspObj = useMemo(
    () => (options?.isps || []).find((x) => x.isp.toLowerCase() === isp.toLowerCase()) || null,
    [options, isp]
  );

  const handleIspChange = (newIsp: string) => {
    setIsp(newIsp);
    const found = (options?.isps || []).find((x) => x.isp.toLowerCase() === newIsp.toLowerCase());
    if (found && found.default_geo) {
      setGeo(found.default_geo);
    }
  };

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'rank' ? 'asc' : 'desc');
    }
  };

  const filteredOffers = useMemo(() => {
    const list = data?.offers || [];
    const q = tableSearch.trim().toLowerCase();
    const minP = minPayout.trim() !== '' && !Number.isNaN(Number(minPayout)) ? Number(minPayout) : null;

    const out = list.filter((it) => {
      if (selectedNetworkId !== null && it.network_id !== selectedNetworkId) return false;
      if (selectedVertical && it.vertical.toLowerCase() !== selectedVertical.toLowerCase()) return false;
      if (tierFilter === 'proven_winner' && it.tier !== 'proven_winner') return false;
      if (tierFilter === 'proven_elsewhere' && it.tier !== 'proven_elsewhere') return false;
      if (tierFilter === 'smart_pick' && it.tier !== 'smart_pick') return false;
      if (tierFilter === 'exact' && it.match_type !== 'exact') return false;
      if (tierFilter === 'worldwide' && it.match_type !== 'worldwide') return false;
      if (minP !== null && it.payout < minP) return false;
      if (q) {
        const hay = `${it.offer_name} ${it.external_offer_id} ${it.network_name} ${it.vertical} ${it.geos.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    out.sort((a, b) => {
      let va = 0;
      let vb = 0;
      switch (sortBy) {
        case 'rank':
          va = a.rank;
          vb = b.rank;
          break;
        case 'score':
          va = a.score;
          vb = b.score;
          break;
        case 'payout':
          va = a.payout;
          vb = b.payout;
          break;
        case 'isp_rev':
          va = a.isp_perf.revenue;
          vb = b.isp_perf.revenue;
          break;
        case 'isp_conv':
          va = a.isp_perf.conversions;
          vb = b.isp_perf.conversions;
          break;
        case 'isp_ecpm':
          va = a.isp_perf.ecpm;
          vb = b.isp_perf.ecpm;
          break;
        case 'isp_ctr':
          va = a.isp_perf.click_rate;
          vb = b.isp_perf.click_rate;
          break;
        case 'global_rev':
          va = a.global_perf.revenue;
          vb = b.global_perf.revenue;
          break;
        case 'global_conv':
          va = a.global_perf.conversions;
          vb = b.global_perf.conversions;
          break;
      }
      if (va !== vb) return (va - vb) * mult;
      return a.rank - b.rank;
    });
    return out;
  }, [data, selectedNetworkId, selectedVertical, tierFilter, tableSearch, minPayout, sortBy, sortDir]);

  const exportCsv = () => {
    if (!filteredOffers.length) return;
    const header = [
      'Rank',
      'Score',
      'Tier',
      'External Offer ID',
      'Offer Name',
      'Affiliate Network',
      'Vertical',
      'GEO Match',
      'Allowed GEOs',
      'Payout',
      'Currency',
      'Model',
      'ISP Revenue',
      'ISP Conv',
      'ISP eCPM',
      'ISP CTR %',
      'Global Revenue',
      'Global Conv',
      'Why Recommended',
    ];
    const escCsv = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredOffers.map((o) =>
      [
        o.rank,
        o.score,
        TIER_META[o.tier]?.label || o.tier,
        o.external_offer_id,
        o.offer_name,
        o.network_name,
        o.vertical,
        o.match_type,
        o.is_worldwide ? 'WORLDWIDE' : o.geos.join('|'),
        o.payout,
        o.currency,
        o.payout_model,
        o.isp_perf.revenue,
        o.isp_perf.conversions,
        o.isp_perf.ecpm,
        o.isp_perf.click_rate,
        o.global_perf.revenue,
        o.global_perf.conversions,
        o.reasons.join(' ; '),
      ]
        .map(escCsv)
        .join(',')
    );
    const blob = new Blob([[header.map(escCsv).join(','), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `offer-finder-${geo}-${(isp || 'all-isps').replace(/\s+/g, '_')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const podiumTop3 = (data?.top_recommendations || []).slice(0, 3);
  const podiumNext2 = (data?.top_recommendations || []).slice(3, 5);
  const isIspSpecific = Boolean(data?.query.isp_key);

  const medalStyles = [
    {
      badge: '#1 BEST TO SEND',
      border: 'border-amber-400/70 dark:border-amber-500/60',
      bg: 'bg-gradient-to-br from-amber-500/12 via-white dark:via-slate-900 to-emerald-500/5',
      pill: 'bg-amber-500 text-white',
    },
    {
      badge: '#2 SECOND BEST',
      border: 'border-slate-300 dark:border-slate-600',
      bg: 'bg-gradient-to-br from-slate-400/10 via-white dark:via-slate-900 to-indigo-500/5',
      pill: 'bg-slate-600 text-white',
    },
    {
      badge: '#3 THIRD BEST',
      border: 'border-orange-400/50 dark:border-orange-600/50',
      bg: 'bg-gradient-to-br from-orange-500/10 via-white dark:via-slate-900 to-white dark:to-slate-900',
      pill: 'bg-orange-600 text-white',
    },
  ];

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-[1600px] mx-auto">
      {/* Hero Header & Search Controls */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-indigo-600/10 via-purple-600/5 to-emerald-500/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <Compass className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight flex items-center gap-2">
                Offer Finder &amp; Smart Recommender
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
                  {options ? `${fmtInt(options.total_active_offers)} Active Offers · ${options.networks.length} Networks` : 'All Affiliate Networks'}
                </span>
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Enter your target <b>GEO</b> and <b>ISP</b> — pulls every sendable offer across all affiliate networks (including Worldwide/INTL) and ranks #1, #2, #3… from your Global Report data.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={runSearch}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Analyzing Reports…' : 'Find & Rank Best Offers'}
          </button>
        </div>

        {/* Inputs Row */}
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            {/* Target GEO */}
            <div className="md:col-span-4">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                Target GEO (Country)
              </label>
              <select
                value={geo}
                onChange={(e) => setGeo(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {(options?.geos || []).map((g) => (
                  <option key={g.code} value={g.code}>
                    {g.code} — {g.name} ({g.direct_count} direct + {g.worldwide_count} WW)
                  </option>
                ))}
                {!options && <option value={geo}>{geo}</option>}
              </select>
            </div>

            {/* Target ISP */}
            <div className="md:col-span-4">
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Target ISP
                </label>
                {selectedIspObj?.default_geo && selectedIspObj.default_geo !== geo && (
                  <button
                    type="button"
                    onClick={() => setGeo(selectedIspObj.default_geo)}
                    className="text-[10.5px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Switch GEO → {selectedIspObj.default_geo}
                  </button>
                )}
              </div>
              <select
                value={isp}
                onChange={(e) => handleIspChange(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">All ISPs (Global Report Ranking)</option>
                {(options?.isps || []).map((it) => (
                  <option key={it.isp} value={it.isp}>
                    {it.isp}
                    {it.default_geo ? ` (${it.default_geo})` : ''}
                    {it.revenue > 0
                      ? ` · ${fmtCurrency(it.revenue, 0)} rev`
                      : it.drops > 0
                      ? ` · ${it.drops} drops`
                      : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Report Window */}
            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                Report History
              </label>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as any)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="all_time">All Time</option>
                <option value="last_90_days">Last 90 Days</option>
                <option value="last_30_days">Last 30 Days</option>
                <option value="last_7_days">Last 7 Days</option>
              </select>
            </div>

            {/* Toggles */}
            <div className="md:col-span-2 flex flex-col gap-1.5 justify-center pb-0.5">
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeWorldwide}
                  onChange={(e) => setIncludeWorldwide(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Include Worldwide</span>
              </label>
              <span
                title="Paused, deleted, cancelled, missing-sync, rotated, and no-link offers are automatically excluded"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Live Active Offers Only
              </span>
            </div>
          </div>

          {/* Quick Popular GEO Pills */}
          <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-slate-100 dark:border-slate-800/80">
            <span className="text-[11px] font-semibold text-slate-400 mr-1">Quick GEO:</span>
            {POPULAR_GEOS.map((code) => {
              const gOpt = options?.geos.find((x) => x.code === code);
              const active = geo === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setGeo(code)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all border ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                  }`}
                >
                  {code}
                  {gOpt ? <span className={`ml-1 text-[10px] ${active ? 'text-indigo-100' : 'text-slate-400'}`}>{gOpt.direct_count}</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-600 dark:text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Summary Strip */}
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] uppercase font-bold text-slate-400">Sendable Offers ({data.query.geo})</div>
            <div className="text-2xl font-extrabold mt-1 text-indigo-600 dark:text-indigo-400">
              {fmtInt(data.summary.total_matching)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {data.summary.exact_geo_count} Exact · {data.summary.multi_geo_count} Multi · {data.summary.worldwide_count} WW
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] uppercase font-bold text-slate-400">Proven Converting</div>
            <div className="text-2xl font-extrabold mt-1 text-emerald-600 dark:text-emerald-400">
              {fmtInt(data.summary.proven_on_isp_count + data.summary.proven_elsewhere_count)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {data.summary.proven_on_isp_count} on {data.query.isp} · {data.summary.proven_elsewhere_count} other ISPs
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] uppercase font-bold text-slate-400">Smart Untested Picks</div>
            <div className="text-2xl font-extrabold mt-1 text-purple-600 dark:text-purple-400">
              {fmtInt(data.summary.smart_pick_count)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Top vertical: <b>{data.summary.top_vertical || 'All'}</b>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] uppercase font-bold text-slate-400">Networks Matched</div>
            <div className="text-2xl font-extrabold mt-1 text-slate-800 dark:text-slate-100">
              {data.summary.networks_count}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {data.network_breakdown.slice(0, 3).map((n) => n.network_name).join(', ') || 'None'}
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] uppercase font-bold text-slate-400">
              {isIspSpecific ? `${data.query.isp} Report Base` : 'Report Window'}
            </div>
            <div className="text-2xl font-extrabold mt-1 text-slate-800 dark:text-slate-100">
              {data.summary.isp_baseline
                ? fmtCurrency(data.summary.isp_baseline.revenue, 0)
                : fmtInt(data.summary.high_engagement_count)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {data.summary.isp_baseline
                ? `${fmtCompact(data.summary.isp_baseline.sent)} sent · ${data.summary.isp_baseline.conversions} conv`
                : 'Engaged tested offers'}
            </div>
          </div>
        </div>
      )}

      {/* TOP RECOMMENDATIONS PODIUM (#1 BEST, #2 SECOND, #3 THIRD + #4/#5) */}
      {data && podiumTop3.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-500" />
              <h2 className="text-sm font-bold tracking-tight">
                Best Offers to Send for <span className="text-indigo-600 dark:text-indigo-400">{data.query.geo} ({data.query.geo_name})</span> on <span className="text-emerald-600 dark:text-emerald-400">{data.query.isp}</span>
              </h2>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Ranked by ISP conversions &amp; revenue → cross-ISP proof → vertical/network report fit → GEO precision &amp; payout
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {podiumTop3.map((item, idx) => {
              const ms = medalStyles[idx] || medalStyles[2];
              const tm = TIER_META[item.tier];
              const perfShow = isIspSpecific && item.isp_perf.drops > 0 ? item.isp_perf : item.global_perf;
              const perfScopeLbl = isIspSpecific && item.isp_perf.drops > 0 ? `On ${data.query.isp}` : 'Across All ISPs';

              return (
                <div
                  key={item.offer_id}
                  className={`rounded-2xl border p-4 shadow-sm flex flex-col justify-between gap-3 ${ms.border} ${ms.bg}`}
                >
                  <div className="space-y-2.5">
                    {/* Rank + Score header */}
                    <div className="flex items-center justify-between gap-2">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-extrabold tracking-wide ${ms.pill}`}>
                        <Trophy className="w-3 h-3" /> {ms.badge}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${tm.cls}`}>
                          {tm.label}
                        </span>
                        <span className="px-2 py-0.5 rounded-lg text-xs font-extrabold bg-slate-900 text-white dark:bg-white dark:text-slate-900">
                          {item.score.toFixed(0)}/100
                        </span>
                      </div>
                    </div>

                    {/* Offer Title & ID */}
                    <div>
                      <div className="font-bold text-sm leading-snug line-clamp-2" title={item.offer_name}>
                        {item.offer_name}
                      </div>
                      <div className="flex items-center gap-2 flex-wrap mt-1.5 text-[11px]">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-bold text-slate-700 dark:text-slate-200">
                          {item.network_name}
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          ID: #{item.external_offer_id}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 font-semibold">
                          {item.vertical}
                        </span>
                      </div>
                    </div>

                    {/* Geo Match & Payout */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      {matchBadge(item, data.query.geo)}
                      <span className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                        {fmtPayout(item.payout, item.currency, item.payout_model)}
                      </span>
                    </div>

                    {/* Report Performance Box */}
                    <div className="rounded-xl bg-white/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-2.5">
                      <div className="flex items-center justify-between text-[10.5px] font-bold uppercase text-slate-400 mb-1.5">
                        <span>Report Performance ({perfScopeLbl})</span>
                        {perfShow.last_day && <span>Last: {perfShow.last_day}</span>}
                      </div>
                      {perfShow.drops > 0 || perfShow.conversions > 0 ? (
                        <div className="grid grid-cols-4 gap-2 text-center">
                          <div>
                            <div className="text-[10px] text-slate-400">Revenue</div>
                            <div className="text-xs font-extrabold text-emerald-600 dark:text-emerald-400">
                              {fmtCurrency(perfShow.revenue, 2)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-400">Conv</div>
                            <div className="text-xs font-extrabold">{fmtInt(perfShow.conversions)}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-400">eCPM</div>
                            <div className="text-xs font-bold">{fmtCurrency(perfShow.ecpm, 2)}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-400">CTR</div>
                            <div className="text-xs font-bold">{fmtPct(perfShow.click_rate, 2)}</div>
                          </div>
                        </div>
                      ) : (
                        <div className="text-[11.5px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                          <Zap className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                          <span>Fresh untested offer — recommended based on your top-performing vertical &amp; network reports.</span>
                        </div>
                      )}
                    </div>

                    {/* Why Recommended Reasons */}
                    <div className="flex flex-wrap gap-1">
                      {item.reasons.map((r, ri) => (
                        <span
                          key={ri}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300"
                        >
                          <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                          {r}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Card Footer Actions */}
                  <div className="flex items-center gap-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => copyWithFeedback(item.external_offer_id, `Copied Offer ID #${item.external_offer_id}`)}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 transition-colors"
                    >
                      <Copy className="w-3 h-3" /> Copy ID
                    </button>
                    <button
                      type="button"
                      onClick={() => copyWithFeedback(item.offer_name, 'Copied Offer Name')}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 transition-colors"
                    >
                      <Copy className="w-3 h-3" /> Copy Name
                    </button>
                    {item.preview_url && (
                      <a
                        href={item.preview_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 transition-colors"
                        title="Open offer preview page"
                      >
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {item.global_perf.drops > 0 && (
                      <button
                        type="button"
                        onClick={() => onInspect('offer', String(item.offer_id), item.offer_name)}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 transition-colors"
                        title="Open offer report details"
                      >
                        <BarChart2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Runners-Up #4 and #5 compact strip */}
          {podiumNext2.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {podiumNext2.map((item) => {
                const tm = TIER_META[item.tier];
                return (
                  <div
                    key={item.offer_id}
                    className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md text-[10.5px] font-extrabold bg-indigo-600/15 text-indigo-700 dark:text-indigo-300">
                          #{item.rank}
                        </span>
                        <span className="font-bold text-xs truncate" title={item.offer_name}>
                          {item.offer_name}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <b className="text-slate-700 dark:text-slate-200">{item.network_name}</b>
                        <span>#{item.external_offer_id}</span>
                        <span>· {item.vertical}</span>
                        <span>· <b className="text-emerald-600 dark:text-emerald-400">{fmtPayout(item.payout, item.currency, item.payout_model)}</b></span>
                        <span className={`px-1.5 py-0.5 rounded-full text-[10px] border ${tm.cls}`}>{item.score.toFixed(0)}/100</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyWithFeedback(item.external_offer_id, `Copied #${item.external_offer_id}`)}
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700"
                        title="Copy Offer ID"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {item.preview_url && (
                        <a
                          href={item.preview_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300"
                          title="Open Preview"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Network Coverage + Vertical Report Insights */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Network filter chips */}
          <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2.5 flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-indigo-500" /> Affiliate Networks Matching {data.query.geo}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedNetworkId(null)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                  selectedNetworkId === null
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                }`}
              >
                All Networks ({data.summary.total_matching})
              </button>
              {data.network_breakdown.map((nb) => {
                const active = selectedNetworkId === nb.network_id;
                return (
                  <button
                    key={nb.network_id}
                    type="button"
                    onClick={() => setSelectedNetworkId(active ? null : nb.network_id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all flex items-center gap-1.5 ${
                      active
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                    }`}
                  >
                    <span>{nb.network_name}</span>
                    <span className={`text-[10.5px] px-1.5 py-0.2 rounded-full ${active ? 'bg-white/20 text-white' : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
                      {nb.total}
                    </span>
                    {nb.proven > 0 && (
                      <span className={`text-[10px] font-bold ${active ? 'text-emerald-200' : 'text-emerald-600 dark:text-emerald-400'}`}>
                        ★{nb.proven}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Vertical Insights from Reports */}
          <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2.5 flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-emerald-500" /> Top Converting Verticals in Your Reports
            </div>
            {data.vertical_insights.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {selectedVertical && (
                  <button
                    type="button"
                    onClick={() => setSelectedVertical('')}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-300 border border-rose-500/30"
                  >
                    Clear Vertical ×
                  </button>
                )}
                {data.vertical_insights.map((vi) => {
                  const active = selectedVertical.toLowerCase() === vi.vertical_key;
                  const rev = isIspSpecific && vi.isp_revenue > 0 ? vi.isp_revenue : vi.global_revenue;
                  return (
                    <button
                      key={vi.vertical_key}
                      type="button"
                      onClick={() => setSelectedVertical(active ? '' : vi.vertical)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                      }`}
                    >
                      {vi.vertical}
                      {rev > 0 ? (
                        <span className={`ml-1.5 ${active ? 'text-emerald-100' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          {fmtCurrency(rev, 0)}
                        </span>
                      ) : vi.isp_ctr > 0 ? (
                        <span className={`ml-1.5 ${active ? 'text-emerald-100' : 'text-sky-600 dark:text-sky-400'}`}>
                          {fmtPct(vi.isp_ctr, 2)} CTR
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                No historical vertical data in this window yet — offers are ranked by GEO match &amp; payout.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Full Ranked Table of All Sendable Offers */}
      {data && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">
                  All Sendable Offers Ranked ({fmtInt(filteredOffers.length)} shown of {fmtInt(data.summary.total_matching)})
                </h3>
                <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                  Sorted from #1 Best onward for <b>{data.query.geo}</b> on <b>{data.query.isp}</b>. Click any column header to re-sort.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Filter name, ID, vertical…"
                    className="pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 w-52 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <input
                  type="number"
                  value={minPayout}
                  onChange={(e) => setMinPayout(e.target.value)}
                  placeholder="Min payout $"
                  min={0}
                  step={1}
                  className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 w-28 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  type="button"
                  onClick={exportCsv}
                  disabled={!filteredOffers.length}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" /> Export CSV
                </button>
              </div>
            </div>

            {/* Tier / Match Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: `All (${data.summary.total_matching})` },
                { id: 'proven_winner', label: `🏆 Proven on ${data.query.isp} (${data.summary.proven_on_isp_count})` },
                { id: 'proven_elsewhere', label: `🔥 Proven Elsewhere (${data.summary.proven_elsewhere_count})` },
                { id: 'smart_pick', label: `✨ Smart Untested Picks (${data.summary.smart_pick_count})` },
                { id: 'exact', label: `🎯 Exact ${data.query.geo} (${data.summary.exact_geo_count})` },
                { id: 'worldwide', label: `🌍 Worldwide / INTL (${data.summary.worldwide_count})` },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setTierFilter(p.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11.5px] font-semibold border transition-colors ${
                    tierFilter === p.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[10.5px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap" onClick={() => toggleSort('rank')}>
                    <span className="inline-flex items-center gap-1">Rank <ArrowUpDown className="w-3 h-3" /></span>
                  </th>
                  <th className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap" onClick={() => toggleSort('score')}>
                    <span className="inline-flex items-center gap-1">Score <ArrowUpDown className="w-3 h-3" /></span>
                  </th>
                  <th className="px-3 py-2.5 min-w-[260px]">Offer &amp; Network</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">GEO Match</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Vertical</th>
                  <th className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap text-right" onClick={() => toggleSort('payout')}>
                    <span className="inline-flex items-center gap-1">Payout <ArrowUpDown className="w-3 h-3" /></span>
                  </th>
                  <th className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap text-right" onClick={() => toggleSort('isp_rev')}>
                    <span className="inline-flex items-center gap-1">
                      {isIspSpecific ? `${data.query.isp} Rev` : 'ISP Rev'} <ArrowUpDown className="w-3 h-3" />
                    </span>
                  </th>
                  <th className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap text-right" onClick={() => toggleSort('isp_ecpm')}>
                    <span className="inline-flex items-center gap-1">eCPM / CTR <ArrowUpDown className="w-3 h-3" /></span>
                  </th>
                  <th className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap text-right" onClick={() => toggleSort('global_rev')}>
                    <span className="inline-flex items-center gap-1">All-ISP Rev <ArrowUpDown className="w-3 h-3" /></span>
                  </th>
                  <th className="px-3 py-2.5 min-w-[220px]">Why Suggested</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredOffers.slice(0, visibleLimit).map((it) => {
                  const tm = TIER_META[it.tier];
                  return (
                    <tr
                      key={it.offer_id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center justify-center min-w-[32px] px-2 py-0.5 rounded-md font-extrabold text-[11px] ${
                            it.rank === 1
                              ? 'bg-amber-500 text-white'
                              : it.rank === 2
                              ? 'bg-slate-600 text-white'
                              : it.rank === 3
                              ? 'bg-orange-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          #{it.rank}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex flex-col gap-1 items-start">
                          <span className="font-extrabold text-xs">{it.score.toFixed(0)}/100</span>
                          <span className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold border ${tm.cls}`}>
                            {tm.label}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 leading-snug max-w-[380px]">
                          {it.offer_name}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-bold text-indigo-600 dark:text-indigo-400">{it.network_name}</span>
                          <span className="font-mono">#{it.external_offer_id}</span>
                          {it.paused_in_name && (
                            <span className="px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-600 dark:text-rose-300 text-[10px] font-bold">
                              PAUSED IN NAME
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{matchBadge(it, data.query.geo)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium">
                          {it.vertical}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-right font-bold text-emerald-600 dark:text-emerald-400">
                        {fmtPayout(it.payout, it.currency, it.payout_model)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-right">
                        {it.isp_perf.drops > 0 || it.isp_perf.conversions > 0 ? (
                          <div>
                            <div className={`font-bold ${it.isp_perf.revenue > 0 ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>
                              {fmtCurrency(it.isp_perf.revenue, 2)}
                            </div>
                            <div className="text-[10.5px] text-slate-400">
                              {fmtInt(it.isp_perf.conversions)} conv · {fmtCompact(it.isp_perf.sent)} sent
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400 text-[11px]">Untested</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-right">
                        {it.isp_perf.drops > 0 ? (
                          <div>
                            <div className="font-semibold">{fmtCurrency(it.isp_perf.ecpm, 2)}</div>
                            <div className="text-[10.5px] text-slate-400">{fmtPct(it.isp_perf.click_rate, 2)} CTR</div>
                          </div>
                        ) : it.global_perf.drops > 0 ? (
                          <div>
                            <div className="font-semibold text-slate-500">{fmtCurrency(it.global_perf.ecpm, 2)}</div>
                            <div className="text-[10.5px] text-slate-400">{fmtPct(it.global_perf.click_rate, 2)} glob</div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-right">
                        {it.global_perf.revenue > 0 || it.global_perf.conversions > 0 ? (
                          <div>
                            <div className="font-bold text-emerald-600 dark:text-emerald-400">
                              {fmtCurrency(it.global_perf.revenue, 2)}
                            </div>
                            <div className="text-[10.5px] text-slate-400">
                              {fmtInt(it.global_perf.conversions)} conv
                              {it.best_isps.length ? ` · ${it.best_isps[0].isp}` : ''}
                            </div>
                          </div>
                        ) : it.global_perf.drops > 0 ? (
                          <span className="text-[11px] text-slate-400">{fmtCompact(it.global_perf.sent)} sent</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1 max-w-[280px]">
                          {it.reasons.slice(0, 3).map((r, ri) => (
                            <span
                              key={ri}
                              className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] text-slate-600 dark:text-slate-300"
                            >
                              {r}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => copyWithFeedback(it.external_offer_id, `Copied Offer ID #${it.external_offer_id}`)}
                            className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[10.5px] font-semibold"
                            title="Copy Offer ID"
                          >
                            ID
                          </button>
                          {it.preview_url && (
                            <a
                              href={it.preview_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1 rounded-md bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300"
                              title="Open Preview Link"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                          {it.global_perf.drops > 0 && (
                            <button
                              type="button"
                              onClick={() => onInspect('offer', String(it.offer_id), it.offer_name)}
                              className="p-1 rounded-md bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                              title="Inspect Offer Report"
                            >
                              <BarChart2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {filteredOffers.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                      No matching offers for the current filter combination. Try enabling <b>Include Worldwide</b> or clearing the sub-filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {filteredOffers.length > visibleLimit && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-center gap-3 bg-slate-50/50 dark:bg-slate-900/50">
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + 100)}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                Show 100 More ({fmtInt(filteredOffers.length - visibleLimit)} remaining)
              </button>
              <button
                type="button"
                onClick={() => setVisibleLimit(filteredOffers.length)}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700"
              >
                Show All ({fmtInt(filteredOffers.length)})
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
