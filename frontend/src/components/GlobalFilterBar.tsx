import React, { useState, useRef, useEffect } from 'react';
import {
  Calendar,
  ChevronDown,
  Filter,
  RefreshCw,
  RotateCcw,
  Search,
  Check,
  X,
  Database,
} from 'lucide-react';
import { DBHealth, FilterOption, FilterOptionsResponse, FilterSpec, DEFAULT_FILTERS } from '../types';
import { fmtTimeAgo } from '../format';

interface MultiSelectProps {
  label: string;
  options: FilterOption[];
  selected: Array<string | number>;
  onChange: (vals: any[]) => void;
  numeric?: boolean;
}

const MultiSelectPopover: React.FC<MultiSelectProps> = ({
  label,
  options,
  selected,
  onChange,
  numeric,
}) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const filtered = options.filter((o) =>
    `${o.label} ${o.value}`.toLowerCase().includes(q.toLowerCase())
  );

  const toggle = (val: string | number) => {
    const parsed = numeric ? Number(val) : String(val);
    const exists = selected.some((s) => String(s) === String(parsed));
    if (exists) {
      onChange(selected.filter((s) => String(s) !== String(parsed)));
    } else {
      onChange([...selected, parsed]);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
          selected.length > 0
            ? 'bg-indigo-600/15 border-indigo-500/50 text-indigo-600 dark:text-indigo-300'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
        }`}
      >
        <span>{label}</span>
        {selected.length > 0 && (
          <span className="px-1.5 py-0.2 rounded-full bg-indigo-600 text-white text-[10px] font-bold">
            {selected.length}
          </span>
        )}
        <ChevronDown className="w-3.5 h-3.5 opacity-60" />
      </button>

      {open && (
        <div className="absolute left-0 mt-1.5 w-72 z-50 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
          <div className="p-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
            <Search className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Search ${label.toLowerCase()}...`}
              className="w-full bg-transparent text-xs focus:outline-none text-slate-900 dark:text-slate-100"
              autoFocus
            />
            {selected.length > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                className="text-[11px] text-rose-500 hover:underline shrink-0"
              >
                Clear
              </button>
            )}
          </div>
          <div className="max-h-60 overflow-y-auto p-1">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-xs text-slate-400 text-center">No matching items</div>
            ) : (
              filtered.slice(0, 120).map((opt) => {
                const checked = selected.some((s) => String(s) === String(opt.value));
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => toggle(opt.value)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors ${
                      checked
                        ? 'bg-indigo-600/15 text-indigo-700 dark:text-indigo-200'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                          checked
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {checked && <Check className="w-2.5 h-2.5" />}
                      </span>
                      <span className="truncate">{opt.label}</span>
                    </div>
                    <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                      {opt.count}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const DATE_PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last_7_days', label: 'Last 7d' },
  { id: 'last_30_days', label: 'Last 30d' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'all_time', label: 'All Time' },
  { id: 'custom', label: 'Custom' },
];

interface Props {
  filters: FilterSpec;
  options: FilterOptionsResponse | null;
  dbHealth: DBHealth | null;
  refreshing: boolean;
  onChange: (next: FilterSpec) => void;
  onRefresh: () => void;
}

export const GlobalFilterBar: React.FC<Props> = ({
  filters,
  options,
  dbHealth,
  refreshing,
  onChange,
  onRefresh,
}) => {
  const [expanded, setExpanded] = useState(false);

  const activeFilterCount =
    filters.geos.length +
    filters.offer_ids.length +
    filters.list_ids.length +
    filters.sub_lists.length +
    filters.mailer_ids.length +
    filters.creative_keys.length +
    filters.server_ids.length +
    filters.ip_blocks.length +
    filters.isps.length +
    filters.network_ids.length +
    (filters.vmta_types?.length || 0) +
    (filters.link_types?.length || 0) +
    filters.statuses.length +
    (filters.search ? 1 : 0);

  const setField = <K extends keyof FilterSpec>(key: K, val: FilterSpec[K]) => {
    onChange({ ...filters, [key]: val });
  };

  const resetAll = () => {
    onChange({ ...DEFAULT_FILTERS, date_preset: filters.date_preset, date_from: filters.date_from, date_to: filters.date_to });
  };

  return (
    <div className="bg-white dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 px-4 lg:px-6 py-3 space-y-2.5 sticky top-0 z-30 backdrop-blur">
      {/* Top row: Date range pills + Status & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
            <Calendar className="w-3.5 h-3.5" />
          </div>
          <div className="inline-flex flex-wrap items-center bg-slate-100 dark:bg-slate-950 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800">
            {DATE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setField('date_preset', p.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  filters.date_preset === p.id
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {filters.date_preset === 'custom' && (
            <div className="inline-flex items-center gap-1.5 ml-1">
              <input
                type="date"
                value={filters.date_from || ''}
                onChange={(e) => setField('date_from', e.target.value || null)}
                className="px-2 py-1 text-xs rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={filters.date_to || ''}
                onChange={(e) => setField('date_to', e.target.value || null)}
                className="px-2 py-1 text-xs rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* DB Live Sync Pill */}
          <div
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
              dbHealth?.connected
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-500'
            }`}
            title={
              dbHealth?.connected
                ? `Connected read-only to ${dbHealth.db_name} (${dbHealth.latency_ms}ms)`
                : dbHealth?.last_error || 'Disconnected'
            }
          >
            <Database className="w-3 h-3" />
            <span>
              {dbHealth?.connected
                ? `Live RO · ${fmtTimeAgo(dbHealth.last_sync_at)}`
                : 'DB Offline'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              expanded || activeFilterCount > 0
                ? 'bg-indigo-600/15 border-indigo-500/40 text-indigo-600 dark:text-indigo-300'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            <span>Filters</span>
            {activeFilterCount > 0 && (
              <span className="px-1.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold">
                {activeFilterCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-indigo-500/50 transition-colors"
            title="Refresh data from PostgreSQL"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-indigo-500' : ''}`} />
            <span className="hidden md:inline">Refresh</span>
          </button>
        </div>
      </div>

      {/* Expandable Dimension Multi-Select Row */}
      {(expanded || activeFilterCount > 0) && options && (
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
          <MultiSelectPopover
            label="GEO"
            options={options.geos}
            selected={filters.geos}
            onChange={(v) => setField('geos', v)}
          />
          <MultiSelectPopover
            label="Offer"
            options={options.offers}
            selected={filters.offer_ids}
            onChange={(v) => setField('offer_ids', v)}
            numeric
          />
          <MultiSelectPopover
            label="Email List"
            options={options.lists}
            selected={filters.list_ids}
            onChange={(v) => setField('list_ids', v)}
            numeric
          />
          <MultiSelectPopover
            label="Sub-List"
            options={options.sub_lists}
            selected={filters.sub_lists}
            onChange={(v) => setField('sub_lists', v)}
          />
          <MultiSelectPopover
            label="ISP"
            options={options.isps}
            selected={filters.isps}
            onChange={(v) => setField('isps', v)}
          />
          <MultiSelectPopover
            label="Creative"
            options={options.creatives}
            selected={filters.creative_keys}
            onChange={(v) => setField('creative_keys', v)}
          />
          <MultiSelectPopover
            label="Mailer"
            options={options.mailers}
            selected={filters.mailer_ids}
            onChange={(v) => setField('mailer_ids', v)}
          />
          <MultiSelectPopover
            label="Server"
            options={options.servers}
            selected={filters.server_ids}
            onChange={(v) => setField('server_ids', v)}
          />
          <MultiSelectPopover
            label="IP Block"
            options={options.ip_blocks}
            selected={filters.ip_blocks}
            onChange={(v) => setField('ip_blocks', v)}
          />
          <MultiSelectPopover
            label="Network"
            options={options.networks}
            selected={filters.network_ids}
            onChange={(v) => setField('network_ids', v)}
            numeric
          />
          {options.vmta_types && options.vmta_types.length > 0 && (
            <MultiSelectPopover
              label="VMTA Type"
              options={options.vmta_types}
              selected={filters.vmta_types || []}
              onChange={(v) => setField('vmta_types', v)}
            />
          )}
          <MultiSelectPopover
            label="Status"
            options={options.statuses}
            selected={filters.statuses}
            onChange={(v) => setField('statuses', v)}
          />

          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-800 cursor-pointer select-none text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={filters.include_tests}
              onChange={(e) => setField('include_tests', e.target.checked)}
              className="rounded border-slate-400 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Include Test Sends</span>
          </label>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetAll}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors ml-auto"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear Filters</span>
            </button>
          )}
        </div>
      )}

      {/* Active filter quick-remove chips */}
      {activeFilterCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {filters.geos.map((g) => (
            <span
              key={`geo-${g}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30"
            >
              GEO: {g}
              <button onClick={() => setField('geos', filters.geos.filter((x) => x !== g))}>
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          {filters.isps.map((isp) => (
            <span
              key={`isp-${isp}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30"
            >
              ISP: {isp}
              <button onClick={() => setField('isps', filters.isps.filter((x) => x !== isp))}>
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          {filters.offer_ids.map((oid) => (
            <span
              key={`offer-${oid}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
            >
              Offer #{oid}
              <button
                onClick={() => setField('offer_ids', filters.offer_ids.filter((x) => x !== oid))}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          {filters.server_ids.map((sid) => (
            <span
              key={`srv-${sid}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
            >
              Server #{sid}
              <button
                onClick={() => setField('server_ids', filters.server_ids.filter((x) => x !== sid))}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
