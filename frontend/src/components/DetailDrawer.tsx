import React, { useEffect, useState } from 'react';
import {
  X,
  Eye,
  Code2,
  Server,
  ListChecks,
  Globe,
  DollarSign,
  MousePointerClick,
  Send,
  AlertTriangle,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { api } from '../api';
import { FilterSpec } from '../types';
import { fmtCompact, fmtCurrency, fmtEpc, fmtInt, fmtPct } from '../format';

interface Props {
  open: boolean;
  dimension: string;
  value: string;
  title: string;
  filters: FilterSpec;
  onClose: () => void;
  onNavigateDetail: (dim: string, val: string, title: string) => void;
}

const BREAKDOWN_LABELS: Record<string, string> = {
  geo: 'GEOs',
  offer: 'Offers',
  list: 'Lists',
  sub_list: 'Sub-Lists',
  creative: 'Creatives',
  isp: 'ISPs',
  mailer: 'Mailers',
  server: 'Servers',
};

export const DetailDrawer: React.FC<Props> = ({
  open,
  dimension,
  value,
  title,
  filters,
  onClose,
  onNavigateDetail,
}) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('breakdowns');
  const [activeBreakdown, setActiveBreakdown] = useState('offer');
  const [previewMode, setPreviewMode] = useState<'rendered' | 'source'>('rendered');

  useEffect(() => {
    if (!open || !value) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .detail(filters, dimension, value)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        const firstBd = Object.keys(res.breakdowns || {}).find(
          (k) => (res.breakdowns[k] || []).length > 0
        );
        if (firstBd) setActiveBreakdown(firstBd);
        if (res.preview?.has_html && (dimension === 'creative' || dimension === 'drop')) {
          setActiveTab('preview');
        } else {
          setActiveTab('breakdowns');
        }
      })
      .catch((e) => !cancelled && setError(e?.message || 'Failed to load details'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open, dimension, value, filters]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const summary = data?.summary;
  const meta = data?.metadata || {};
  const preview = data?.preview;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-sm">
      <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-indigo-500">
              <span>{dimension.replace('_', ' ')} Detailed Report</span>
              {meta.external_offer_id && (
                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                  Ext ID: {meta.external_offer_id}
                </span>
              )}
              {meta.network_name && (
                <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-400">
                  {meta.network_name}
                </span>
              )}
              {meta.is_archived && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400">
                  Archived Server
                </span>
              )}
            </div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate mt-0.5">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-400 animate-pulse">
              Loading detailed analytics from read-only source database...
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-sm flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" />
              <span>{error}</span>
            </div>
          ) : (
            <>
              {/* KPI Summary Strip */}
              {summary && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: 'Revenue', val: fmtCurrency(summary.revenue), icon: DollarSign, cls: 'text-emerald-500' },
                    { label: 'EPC (Weighted)', val: fmtEpc(summary.epc), icon: MousePointerClick, cls: 'text-indigo-400' },
                    { label: 'eCPM (Weighted)', val: fmtCurrency(summary.ecpm), icon: Globe, cls: 'text-cyan-400' },
                    { label: 'Delivered / Sent', val: `${fmtCompact(summary.delivered)} / ${fmtCompact(summary.received)}`, icon: Send, cls: 'text-slate-400' },
                  ].map((k) => (
                    <div
                      key={k.label}
                      className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{k.label}</span>
                        <k.icon className={`w-3.5 h-3.5 ${k.cls}`} />
                      </div>
                      <div className="text-base font-bold mt-1 tabular-nums text-slate-900 dark:text-white">
                        {k.val}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {summary && (
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                  {[
                    { l: 'Opens', v: fmtInt(summary.opens), sub: fmtPct(summary.open_rate) },
                    { l: 'Clicks', v: fmtInt(summary.clicks), sub: fmtPct(summary.click_rate) },
                    { l: 'Conversions', v: fmtInt(summary.conversions), sub: fmtPct(summary.conversion_rate) },
                    { l: 'Delivery %', v: fmtPct(summary.delivery_rate), sub: `${summary.drops_count} drops` },
                    { l: 'Bounced', v: fmtInt(summary.bounced), sub: fmtPct(summary.bounce_rate) },
                    { l: 'Unsubs', v: fmtInt(summary.unsubs), sub: fmtPct(summary.unsub_rate) },
                  ].map((m) => (
                    <div
                      key={m.l}
                      className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-200/70 dark:border-slate-800"
                    >
                      <div className="text-[10px] text-slate-400 uppercase">{m.l}</div>
                      <div className="text-xs font-bold tabular-nums mt-0.5">{m.v}</div>
                      <div className="text-[10px] text-slate-500 tabular-nums">{m.sub}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Entity-specific enrichment cards */}
              {dimension === 'list' && meta.total_count !== undefined && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <ListChecks className="w-4 h-4 text-indigo-400" />
                    <span>Live List Audience Health (from data_lists &amp; data_report_state)</span>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-xs">
                    <div><span className="text-slate-400 block text-[10px]">Total</span><b>{fmtInt(meta.total_count)}</b></div>
                    <div><span className="text-slate-400 block text-[10px]">Active</span><b>{fmtInt(meta.active_count)}</b></div>
                    <div><span className="text-slate-400 block text-[10px]">Hard Bounces</span><b className="text-rose-400">{fmtInt(meta.bounce_count)}</b></div>
                    <div><span className="text-slate-400 block text-[10px]">Openers</span><b>{fmtInt(meta.openers)}</b></div>
                    <div><span className="text-slate-400 block text-[10px]">Clickers</span><b>{fmtInt(meta.clickers)}</b></div>
                    <div><span className="text-slate-400 block text-[10px]">Leads</span><b className="text-emerald-400">{fmtInt(meta.state_leads)}</b></div>
                  </div>
                  {meta.secondary_multi_list_drops > 0 && (
                    <p className="text-[11px] text-slate-400 pt-1">
                      Note: This list was also included as a secondary list in {meta.secondary_multi_list_drops} multi-list drops (excluded from primary totals to prevent revenue double-counting).
                    </p>
                  )}
                </div>
              )}

              {dimension === 'server' && meta.vmtas_summary && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex flex-wrap gap-6 text-xs">
                  <div className="flex items-center gap-2 font-semibold">
                    <Server className="w-4 h-4 text-indigo-400" />
                    <span>{meta.main_ip || 'N/A'}</span>
                  </div>
                  <div><span className="text-slate-400">Provider:</span> {meta.provider_name || 'N/A'}</div>
                  <div><span className="text-slate-400">PMTA Routes:</span> {meta.routes_count}</div>
                  {meta.vmtas_summary.map((v: any) => (
                    <div key={v.vmta_type}>
                      <span className="text-slate-400">{v.vmta_type} VMTAs:</span> <b>{v.cnt}</b>
                    </div>
                  ))}
                </div>
              )}

              {dimension === 'ip_block' && (meta.associated_servers || []).length > 0 && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="text-xs font-semibold">Associated Active Servers in {value}</div>
                  <div className="flex flex-wrap gap-2">
                    {meta.associated_servers.map((s: any) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onNavigateDetail('server', String(s.id), s.name)}
                        className="px-3 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-indigo-500 transition-colors"
                      >
                        <b>{s.name}</b> · {s.main_ip} ({s.vmta_count} VMTAs)
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Daily Trend Spark Chart */}
              {(data?.timeseries || []).length > 1 && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                  <div className="text-xs font-semibold mb-3">Daily Revenue &amp; Clicks Trend</div>
                  <div className="h-44">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={data.timeseries}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.25} />
                        <XAxis dataKey="period" tick={{ fontSize: 10 }} stroke="#94a3b8" />
                        <YAxis yAxisId="rev" tick={{ fontSize: 10 }} stroke="#10b981" />
                        <YAxis yAxisId="clk" orientation="right" tick={{ fontSize: 10 }} stroke="#6366f1" />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            fontSize: 12,
                            borderRadius: 8,
                          }}
                        />
                        <Area yAxisId="rev" type="monotone" dataKey="revenue" name="Revenue ($)" stroke="#10b981" fill="#10b981" fillOpacity={0.2} />
                        <Area yAxisId="clk" type="monotone" dataKey="clicks" name="Clicks" stroke="#6366f1" fill="#6366f1" fillOpacity={0.12} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* Sub-Navigation Tabs */}
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                {preview?.has_html && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('preview')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                      activeTab === 'preview'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    Creative Preview
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('breakdowns')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                    activeTab === 'breakdowns'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Dimension Breakdowns
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('drops')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                    activeTab === 'drops'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Drops ({(data?.recent_drops || []).length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('conversions')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                    activeTab === 'conversions'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Conversions ({(data?.conversions || []).length})
                </button>
              </div>

              {/* Creative HTML Preview Tab */}
              {activeTab === 'preview' && preview && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                    <div className="space-y-1 min-w-0">
                      <div><span className="text-slate-400">From:</span> <span className="font-mono">{preview.from_header}</span></div>
                      <div><span className="text-slate-400">Subject:</span> <span className="font-medium">{preview.subject}</span></div>
                    </div>
                    <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setPreviewMode('rendered')}
                        className={`px-2.5 py-1 inline-flex items-center gap-1 ${
                          previewMode === 'rendered' ? 'bg-indigo-600 text-white' : 'text-slate-400'
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5" /> Rendered
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewMode('source')}
                        className={`px-2.5 py-1 inline-flex items-center gap-1 ${
                          previewMode === 'source' ? 'bg-indigo-600 text-white' : 'text-slate-400'
                        }`}
                      >
                        <Code2 className="w-3.5 h-3.5" /> HTML Source
                      </button>
                    </div>
                  </div>
                  {previewMode === 'rendered' ? (
                    <iframe
                      title="Creative HTML Preview"
                      sandbox=""
                      srcDoc={preview.body_html}
                      className="w-full h-[420px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
                    />
                  ) : (
                    <pre className="p-4 rounded-xl bg-slate-950 text-slate-300 text-[11px] font-mono overflow-auto max-h-[420px] border border-slate-800">
                      {preview.body_html}
                    </pre>
                  )}
                </div>
              )}

              {/* Breakdowns Tab */}
              {activeTab === 'breakdowns' && data?.breakdowns && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {Object.keys(data.breakdowns).map((bd) => (
                      <button
                        key={bd}
                        type="button"
                        onClick={() => setActiveBreakdown(bd)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium border ${
                          activeBreakdown === bd
                            ? 'bg-indigo-600/15 border-indigo-500 text-indigo-500 dark:text-indigo-300'
                            : 'border-slate-200 dark:border-slate-800 text-slate-500'
                        }`}
                      >
                        {BREAKDOWN_LABELS[bd] || bd} ({(data.breakdowns[bd] || []).length})
                      </button>
                    ))}
                  </div>
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left">{BREAKDOWN_LABELS[activeBreakdown] || activeBreakdown}</th>
                          <th className="px-3 py-2 text-right">Delivered</th>
                          <th className="px-3 py-2 text-right">Opens</th>
                          <th className="px-3 py-2 text-right">Clicks</th>
                          <th className="px-3 py-2 text-right">Conv</th>
                          <th className="px-3 py-2 text-right">Revenue</th>
                          <th className="px-3 py-2 text-right">EPC</th>
                          <th className="px-3 py-2 text-right">eCPM</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                        {(data.breakdowns[activeBreakdown] || []).map((r: any) => (
                          <tr
                            key={r.key}
                            onClick={() => onNavigateDetail(activeBreakdown, r.key, r.label)}
                            className="cursor-pointer hover:bg-indigo-500/10"
                          >
                            <td className="px-3 py-2 font-medium max-w-[260px] truncate">{r.label}</td>
                            <td className="px-3 py-2 text-right">{fmtInt(r.delivered)}</td>
                            <td className="px-3 py-2 text-right">{fmtInt(r.opens)}</td>
                            <td className="px-3 py-2 text-right">{fmtInt(r.clicks)}</td>
                            <td className="px-3 py-2 text-right">{fmtInt(r.conversions)}</td>
                            <td className="px-3 py-2 text-right font-semibold text-emerald-500">{fmtCurrency(r.revenue)}</td>
                            <td className="px-3 py-2 text-right">{fmtEpc(r.epc)}</td>
                            <td className="px-3 py-2 text-right">{fmtCurrency(r.ecpm)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Recent Drops Tab */}
              {activeTab === 'drops' && (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-xs tabular-nums">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-left">Drop ID</th>
                        <th className="px-3 py-2 text-left">Day</th>
                        <th className="px-3 py-2 text-left">Status</th>
                        <th className="px-3 py-2 text-left">ISP</th>
                        <th className="px-3 py-2 text-right">Delivered</th>
                        <th className="px-3 py-2 text-right">Clicks</th>
                        <th className="px-3 py-2 text-right">Conv</th>
                        <th className="px-3 py-2 text-right">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(data?.recent_drops || []).map((d: any) => (
                        <tr
                          key={d.drop_id}
                          onClick={() => onNavigateDetail('drop', String(d.drop_id), `Drop #${d.drop_id}`)}
                          className="cursor-pointer hover:bg-indigo-500/10"
                        >
                          <td className="px-3 py-2 font-mono font-semibold text-indigo-400">#{d.drop_id}</td>
                          <td className="px-3 py-2">{d.day}</td>
                          <td className="px-3 py-2 capitalize">{d.status}</td>
                          <td className="px-3 py-2">{d.isp}</td>
                          <td className="px-3 py-2 text-right">{fmtInt(d.delivered)}</td>
                          <td className="px-3 py-2 text-right">{fmtInt(d.clicks)}</td>
                          <td className="px-3 py-2 text-right">{fmtInt(d.conversions)}</td>
                          <td className="px-3 py-2 text-right font-semibold text-emerald-500">{fmtCurrency(d.revenue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Conversions Ledger Tab */}
              {activeTab === 'conversions' && (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  {(data?.conversions || []).length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-400">
                      No recorded sponsor conversions for this selection.
                    </div>
                  ) : (
                    <table className="w-full text-xs tabular-nums">
                      <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left">Conversion ID</th>
                          <th className="px-3 py-2 text-left">Drop</th>
                          <th className="px-3 py-2 text-left">Offer</th>
                          <th className="px-3 py-2 text-right">Payout</th>
                          <th className="px-3 py-2 text-left">Status</th>
                          <th className="px-3 py-2 text-left">Recorded (UTC)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {data.conversions.map((c: any) => (
                          <tr key={c.id}>
                            <td className="px-3 py-2 font-mono">{c.conversion_id}</td>
                            <td className="px-3 py-2 font-mono">#{c.job_id}</td>
                            <td className="px-3 py-2 max-w-[220px] truncate">{c.offer_name || `#${c.offer_id}`}</td>
                            <td className="px-3 py-2 text-right font-semibold text-emerald-500">{fmtCurrency(c.payout)}</td>
                            <td className="px-3 py-2 capitalize">{c.status}</td>
                            <td className="px-3 py-2 text-slate-400">{(c.created_at || '').slice(0, 19).replace('T', ' ')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
