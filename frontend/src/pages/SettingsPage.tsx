import React, { useState } from 'react';
import { Database, ShieldCheck, RefreshCw, KeyRound, Save, CheckCircle2, Info } from 'lucide-react';
import { api } from '../api';
import { AppSettings, DBHealth } from '../types';
import { fmtTimeAgo } from '../format';

interface Props {
  settings: AppSettings;
  dbHealth: DBHealth | null;
  onSettingsUpdated: (next: AppSettings) => void;
  onRefresh: () => void;
}

export const SettingsPage: React.FC<Props> = ({
  settings,
  dbHealth,
  onSettingsUpdated,
  onRefresh,
}) => {
  const [form, setForm] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');

  const [currPw, setCurrPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg('');
    try {
      const res = await api.updateSettings(form);
      onSettingsUpdated(res.settings);
      setSavedMsg('Settings saved successfully.');
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg('');
    setPwErr('');
    try {
      await api.changePassword(currPw, newPw);
      setPwMsg('Admin password updated successfully.');
      setCurrPw('');
      setNewPw('');
    } catch (err: any) {
      setPwErr(err?.message || 'Password update failed');
    }
  };

  return (
    <div className="p-4 lg:p-6 max-w-5xl space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
          Platform Settings &amp; Data Health
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Manage refresh cadence, anomaly alert thresholds, read-only database diagnostics, and security
        </p>
      </div>

      {/* Live Database & Cache Health */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold">Read-Only Source Integration Status</h2>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-500"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Force Cache Invalidation &amp; Sync
          </button>
        </div>

        {dbHealth && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-400 text-[10px] uppercase">Connection</div>
              <div className={`font-bold mt-1 ${dbHealth.connected ? 'text-emerald-500' : 'text-rose-500'}`}>
                {dbHealth.connected ? `Connected (${dbHealth.latency_ms} ms)` : 'Unavailable'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-400 text-[10px] uppercase">Access Mode</div>
              <div className="font-bold mt-1 text-indigo-400">
                {dbHealth.read_only ? 'Strict Read-Only' : 'Standard'} ({dbHealth.db_user})
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-400 text-[10px] uppercase">Last Sync / Conversions</div>
              <div className="font-bold mt-1">{fmtTimeAgo(dbHealth.last_sync_at)}</div>
              <div className="text-[10px] text-slate-400">
                Sponsor sync: {fmtTimeAgo(dbHealth.sponsor_sync_at)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-400 text-[10px] uppercase">Query Cache</div>
              <div className="font-bold mt-1">
                {dbHealth.cache.hits} hits / {dbHealth.cache.misses} misses
              </div>
              <div className="text-[10px] text-slate-400">
                Watermark: <code>{dbHealth.cache.watermark}</code>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Refresh & Anomaly Configuration */}
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-sm space-y-4"
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-indigo-400" />
          <h2 className="text-sm font-semibold">Refresh Interval, Caching &amp; Alert Thresholds</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block font-medium text-slate-500 mb-1">Auto-Refresh Interval (seconds, 0=off)</label>
            <input
              type="number"
              min={0}
              max={3600}
              value={form.auto_refresh_seconds}
              onChange={(e) => setForm({ ...form, auto_refresh_seconds: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-500 mb-1">Query Cache TTL (seconds)</label>
            <input
              type="number"
              min={5}
              max={600}
              value={form.cache_ttl_seconds}
              onChange={(e) => setForm({ ...form, cache_ttl_seconds: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-500 mb-1">Default Date Range</label>
            <select
              value={form.default_date_preset}
              onChange={(e) => setForm({ ...form, default_date_preset: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="today">Today</option>
              <option value="last_7_days">Last 7 Days</option>
              <option value="last_30_days">Last 30 Days</option>
              <option value="this_month">This Month</option>
              <option value="all_time">All Time</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-500 mb-1">High Bounce Alert Threshold (%)</label>
            <input
              type="number"
              min={1}
              max={100}
              step={0.5}
              value={form.anomaly_bounce_threshold_pct}
              onChange={(e) => setForm({ ...form, anomaly_bounce_threshold_pct: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-500 mb-1">Low Delivery Alert Floor (%)</label>
            <input
              type="number"
              min={1}
              max={100}
              step={1}
              value={form.anomaly_delivery_floor_pct}
              onChange={(e) => setForm({ ...form, anomaly_delivery_floor_pct: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
          {savedMsg && (
            <span className="inline-flex items-center gap-1 text-xs text-emerald-500">
              <CheckCircle2 className="w-3.5 h-3.5" /> {savedMsg}
            </span>
          )}
        </div>
      </form>

      {/* Change Admin Password */}
      <form
        onSubmit={handlePasswordChange}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-sm space-y-4"
      >
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-amber-400" />
          <h2 className="text-sm font-semibold">Change Admin Password</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-medium text-slate-500 mb-1">Current Password</label>
            <input
              type="password"
              required
              value={currPw}
              onChange={(e) => setCurrPw(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-500 mb-1">New Password (min 8 chars)</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
          </div>
        </div>
        {pwErr && <div className="text-xs text-rose-500">{pwErr}</div>}
        {pwMsg && <div className="text-xs text-emerald-500">{pwMsg}</div>}
        <button
          type="submit"
          className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white"
        >
          Update Password
        </button>
      </form>

      {/* Data Transparency Disclosures */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-sm space-y-2.5 text-xs">
        <div className="flex items-center gap-2 font-semibold">
          <Info className="w-4 h-4 text-sky-400" />
          <span>Source Data Integrity &amp; Attribution Notes</span>
        </div>
        <ul className="list-disc pl-5 space-y-1.5 text-slate-500 dark:text-slate-400">
          <li><b>Zero Fabrication Policy:</b> All statistics come directly from read-only PostgreSQL queries against <code>mailflow_jm</code>. Unavailable per-drop fields (such as separate per-drop Hard Bounces) are displayed explicitly as <code>N/A</code>.</li>
          <li><b>No Revenue Double-Counting:</b> Every drop maps to exactly one primary Offer, List, GEO, Creative, Mailer, Server, and IP Block so revenue totals match across every page and grouping.</li>
          <li><b>Weighted Rates:</b> Aggregate EPC, eCPM, Delivery, Open, Click, CTOR, Conversion, and Bounce rates are always computed from summed totals rather than unweighted row averages.</li>
          <li><b>Large Table Protection:</b> Global Report never scans <code>list_emails</code> (91.7M rows / 26 GB), keeping CPU and memory minimal on the shared Ubuntu host.</li>
        </ul>
      </div>
    </div>
  );
};
