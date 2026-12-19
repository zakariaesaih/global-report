import React, { useEffect, useState } from 'react';
import { Bookmark, Plus, Trash2, X, Layers } from 'lucide-react';
import { api } from '../api';
import { FilterSpec, ReportResponse, ReportRow, SavedPreset } from '../types';
import { AnalyticsTable, ColumnDef, METRIC_COLUMNS } from '../components/AnalyticsTable';

const REPORT_TABS = [
  { id: 'day', label: 'Day' },
  { id: 'list', label: 'List ID' },
  { id: 'sub_list', label: 'Sub-Lists' },
  { id: 'isp', label: 'ISP' },
  { id: 'mailer', label: 'Mailer' },
  { id: 'offer', label: 'Offer Name' },
  { id: 'geo', label: 'GEO' },
  { id: 'creative', label: 'Creative' },
  { id: 'server', label: 'Server' },
  { id: 'ip_block', label: 'IP-Block' },
  { id: 'drop', label: 'Drop ID' },
];

interface DrillChip {
  dimension: string;
  key: string;
  label: string;
}

interface Props {
  filters: FilterSpec;
  refreshTick: number;
  onFiltersChange: (f: FilterSpec) => void;
  onInspect: (dim: string, val: string, title: string) => void;
}

export const ReportsExplorerPage: React.FC<Props> = ({
  filters,
  refreshTick,
  onFiltersChange,
  onInspect,
}) => {
  const [activeTab, setActiveTab] = useState('offer');
  const [chips, setChips] = useState<DrillChip[]>([]);
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const [sortBy, setSortBy] = useState('revenue');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');

  // Saved Views / Presets ("Load Settings" modernized!)
  const [presets, setPresets] = useState<SavedPreset[]>([]);
  const [presetName, setPresetName] = useState('');
  const [showPresetInput, setShowPresetInput] = useState(false);

  useEffect(() => {
    api.listPresets().then((r) => setPresets(r.presets || [])).catch(() => {});
  }, []);

  // Merge global filters + interactive drill-down chips (without mutating global date range!)
  const effectiveFilters: FilterSpec = React.useMemo(() => {
    const f: FilterSpec = {
      ...filters,
      geos: [...filters.geos],
      offer_ids: [...filters.offer_ids],
      list_ids: [...filters.list_ids],
      sub_lists: [...filters.sub_lists],
      mailer_ids: [...filters.mailer_ids],
      creative_keys: [...filters.creative_keys],
      server_ids: [...filters.server_ids],
      ip_blocks: [...filters.ip_blocks],
      isps: [...filters.isps],
      search: search || filters.search,
    };
    chips.forEach((c) => {
      if (c.dimension === 'geo') f.geos = [c.key];
      else if (c.dimension === 'offer' && /^\d+$/.test(c.key)) f.offer_ids = [Number(c.key)];
      else if (c.dimension === 'list' && /^\d+$/.test(c.key)) f.list_ids = [Number(c.key)];
      else if (c.dimension === 'sub_list') f.sub_lists = [c.key];
      else if (c.dimension === 'mailer') f.mailer_ids = [c.key];
      else if (c.dimension === 'creative') f.creative_keys = [c.key];
      else if (c.dimension === 'server') f.server_ids = [c.key];
      else if (c.dimension === 'ip_block') f.ip_blocks = [c.key];
      else if (c.dimension === 'isp') f.isps = [c.key];
      else if (c.dimension === 'day') {
        f.date_preset = 'custom';
        f.date_from = c.key;
        f.date_to = c.key;
      }
    });
    return f;
  }, [filters, chips, search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .report({
        filters: effectiveFilters,
        group_by: [activeTab],
        sort_by: sortBy,
        sort_dir: sortDir,
        page,
        page_size: pageSize,
        column_filters: columnFilters,
      })
      .then((res) => !cancelled && setReport(res))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [effectiveFilters, activeTab, sortBy, sortDir, page, pageSize, columnFilters, refreshTick]);

  const handleRowDrill = (row: ReportRow) => {
    if (activeTab === 'drop') {
      onInspect('drop', row.primary_key, `Drop #${row.primary_key}`);
      return;
    }
    // Add breadcrumb chip and automatically switch to the next logical dimension tab!
    const nextChip: DrillChip = {
      dimension: activeTab,
      key: row.primary_key,
      label: row.primary_label,
    };
    setChips((prev) => [...prev.filter((c) => c.dimension !== activeTab), nextChip]);
    const drillOrder = ['isp', 'offer', 'list', 'creative', 'server', 'drop'];
    const usedDims = new Set([...chips.map((c) => c.dimension), activeTab]);
    const nextTab = drillOrder.find((d) => !usedDims.has(d)) || 'drop';
    setActiveTab(nextTab);
    setPage(1);
    setColumnFilters({});
  };

  const removeChip = (dim: string) => {
    setChips((prev) => prev.filter((c) => c.dimension !== dim));
    setPage(1);
  };

  const saveCurrentPreset = async () => {
    if (!presetName.trim()) return;
    const res = await api.createPreset(presetName.trim(), 'reports', {
      activeTab,
      chips,
      filters,
      sortBy,
      sortDir,
    });
    setPresets((prev) => [res.preset, ...prev]);
    setPresetName('');
    setShowPresetInput(false);
  };

  const applyPreset = (p: SavedPreset) => {
    const cfg = p.config || {};
    if (cfg.activeTab) setActiveTab(cfg.activeTab);
    if (Array.isArray(cfg.chips)) setChips(cfg.chips);
    if (cfg.filters) onFiltersChange({ ...filters, ...cfg.filters });
    if (cfg.sortBy) setSortBy(cfg.sortBy);
    if (cfg.sortDir) setSortDir(cfg.sortDir);
    setPage(1);
  };

  const activeTabMeta = REPORT_TABS.find((t) => t.id === activeTab);
  const dimCols: ColumnDef[] =
    activeTab === 'drop'
      ? [
          { key: 'drop', label: 'Drop ID', sortable: true, filterable: true, render: (r) => <span className="font-mono font-bold text-indigo-400">#{r.drop_id}</span> },
          { key: 'day', label: 'Day', sortable: true, filterable: true },
          { key: 'list_name', label: 'List', sortable: true, filterable: true },
          { key: 'offer_name', label: 'Offer', sortable: true, filterable: true, render: (r) => <span className="max-w-[180px] inline-block truncate align-bottom">{r.offer_name}</span> },
          { key: 'isp', label: 'ISP', sortable: true, filterable: true },
        ]
      : [
          {
            key: activeTab,
            label: activeTabMeta?.label || activeTab,
            sortable: true,
            filterable: true,
            render: (r) => <span className="font-semibold text-indigo-500 dark:text-indigo-300">{r[activeTab]}</span>,
          },
        ];

  return (
    <div className="p-4 lg:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Advanced Reporting Explorer
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Click any row to drill down with breadcrumb chips, switch dimensions without losing your date range, and save custom presets
          </p>
        </div>

        {/* Saved Views / Load Settings */}
        <div className="flex flex-wrap items-center gap-2">
          {presets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {presets.slice(0, 4).map((p) => (
                <div
                  key={p.id}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => applyPreset(p)}
                    className="inline-flex items-center gap-1 hover:text-indigo-400 font-medium"
                  >
                    <Bookmark className="w-3 h-3 text-indigo-400" />
                    {p.name}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deletePreset(p.id);
                      setPresets((prev) => prev.filter((x) => x.id !== p.id));
                    }}
                    className="text-slate-400 hover:text-rose-500 ml-0.5"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {showPresetInput ? (
            <div className="inline-flex items-center gap-1.5">
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="Preset name..."
                className="px-2.5 py-1 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                onKeyDown={(e) => e.key === 'Enter' && saveCurrentPreset()}
                autoFocus
              />
              <button
                type="button"
                onClick={saveCurrentPreset}
                className="px-2.5 py-1 rounded-lg text-xs bg-indigo-600 text-white font-medium"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setShowPresetInput(false)}
                className="p-1 text-slate-400"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowPresetInput(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500"
            >
              <Plus className="w-3.5 h-3.5" />
              Save View
            </button>
          )}
        </div>
      </div>

      {/* Interactive Drill-Down Breadcrumb Chips (Signature Feature from Reference App!) */}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30">
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-400">
            <Layers className="w-3.5 h-3.5" />
            Active Drill-Down:
          </span>
          {chips.map((c) => (
            <span
              key={`${c.dimension}-${c.key}`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-indigo-500/40 text-xs font-semibold text-slate-800 dark:text-slate-100 shadow-sm"
            >
              <button
                type="button"
                onClick={() => removeChip(c.dimension)}
                className="text-slate-400 hover:text-rose-500"
              >
                <X className="w-3.5 h-3.5" />
              </button>
              <span className="text-[10px] uppercase text-indigo-400">{c.dimension}:</span>
              <span className="max-w-[200px] truncate">{c.label}</span>
            </span>
          ))}
          <button
            type="button"
            onClick={() => setChips([])}
            className="text-xs text-rose-400 hover:underline ml-auto"
          >
            Clear Drill-Down
          </button>
        </div>
      )}

      {/* Dimension Switching Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800 pb-2">
        {REPORT_TABS.map((tab) => {
          const isLocked = chips.some((c) => c.dimension === tab.id);
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setPage(1);
                setColumnFilters({});
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === tab.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : isLocked
                  ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/30'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Main Advanced Table */}
      <AnalyticsTable
        data={report}
        loading={loading}
        dimensionColumns={dimCols}
        extraMetricColumns={METRIC_COLUMNS}
        sortBy={sortBy}
        sortDir={sortDir}
        columnFilters={columnFilters}
        search={search}
        onSort={(col) => {
          if (sortBy === col) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
          else {
            setSortBy(col);
            setSortDir('desc');
          }
        }}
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
        onRowClick={handleRowDrill}
        onInspectRow={(row) => onInspect(activeTab, row.primary_key, row.primary_label)}
        onExport={async (fmt) => {
          setExporting(true);
          try {
            await api.downloadExport(fmt, {
              filters: effectiveFilters,
              group_by: [activeTab],
              sort_by: sortBy,
              sort_dir: sortDir,
              column_filters: columnFilters,
            });
          } finally {
            setExporting(false);
          }
        }}
        exporting={exporting}
        rowActionHint="Click any row to drill down with a chip · Click the right arrow icon for full detail drawer"
      />
    </div>
  );
};
