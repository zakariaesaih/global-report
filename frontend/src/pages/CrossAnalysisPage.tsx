import React, { useEffect, useState } from 'react';
import { GitBranch, Plus, X, ArrowRight, Sparkles } from 'lucide-react';
import { api } from '../api';
import { FilterSpec, ReportResponse } from '../types';
import { AnalyticsTable, ColumnDef, METRIC_COLUMNS } from '../components/AnalyticsTable';

const ALL_DIMS = [
  { id: 'geo', label: 'GEO' },
  { id: 'offer', label: 'Offer' },
  { id: 'list', label: 'Email List' },
  { id: 'sub_list', label: 'Sub-List' },
  { id: 'creative', label: 'Creative' },
  { id: 'isp', label: 'ISP' },
  { id: 'mailer', label: 'Mailer' },
  { id: 'server', label: 'Server' },
  { id: 'ip_block', label: 'IP Block' },
  { id: 'network', label: 'Network' },
  { id: 'day', label: 'Day' },
];

const QUICK_TEMPLATES: Array<{ label: string; dims: string[] }> = [
  { label: 'Best Offers per GEO', dims: ['geo', 'offer'] },
  { label: 'Best Lists per Offer', dims: ['offer', 'list'] },
  { label: 'Best Creatives per GEO', dims: ['geo', 'creative'] },
  { label: 'Best Servers per Offer', dims: ['offer', 'server'] },
  { label: 'Full Funnel: GEO → Offer → List → Creative', dims: ['geo', 'offer', 'list', 'creative'] },
  { label: 'Servers per List', dims: ['list', 'server'] },
  { label: 'Creatives across Mailers', dims: ['mailer', 'creative'] },
  { label: 'ISP × Offer × Server', dims: ['isp', 'offer', 'server'] },
];

interface Props {
  filters: FilterSpec;
  refreshTick: number;
  onInspect: (dim: string, val: string, title: string) => void;
}

export const CrossAnalysisPage: React.FC<Props> = ({ filters, refreshTick, onInspect }) => {
  const [dims, setDims] = useState<string[]>(['geo', 'offer', 'list', 'creative']);
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const [sortBy, setSortBy] = useState('revenue');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const scoped = search ? { ...filters, search } : filters;
    api
      .report({
        filters: scoped,
        group_by: dims,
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
  }, [dims, filters, sortBy, sortDir, page, pageSize, columnFilters, search, refreshTick]);

  const addDim = (id: string) => {
    if (dims.includes(id) || dims.length >= 5) return;
    setDims([...dims, id]);
    setPage(1);
  };

  const removeDim = (id: string) => {
    if (dims.length <= 1) return;
    setDims(dims.filter((d) => d !== id));
    setPage(1);
  };

  const dimCols: ColumnDef[] = dims.map((d) => {
    const meta = ALL_DIMS.find((x) => x.id === d);
    return {
      key: d,
      label: meta?.label || d,
      sortable: true,
      filterable: true,
      render: (row) => (
        <span className="font-medium max-w-[210px] inline-block truncate align-bottom" title={String(row[d] || '')}>
          {row[d]}
        </span>
      ),
    };
  });

  return (
    <div className="p-4 lg:p-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
          Advanced Cross-Analysis
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Combine 2 to 5 dimensions to discover winning combinations with zero revenue double-counting
        </p>
      </div>

      {/* Dimension Chain Builder */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 mr-1">
            <GitBranch className="w-4 h-4 text-indigo-400" />
            Grouping Chain:
          </span>
          {dims.map((d, i) => {
            const meta = ALL_DIMS.find((x) => x.id === d);
            return (
              <React.Fragment key={d}>
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold shadow-sm">
                  <span>{meta?.label || d}</span>
                  {dims.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeDim(d)}
                      className="hover:bg-indigo-700 rounded p-0.5"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
                {i < dims.length - 1 && <ArrowRight className="w-3.5 h-3.5 text-slate-400" />}
              </React.Fragment>
            );
          })}
        </div>

        {/* Available Dimensions to Add */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <span className="text-[11px] text-slate-400 mr-1">Add dimension (max 5):</span>
          {ALL_DIMS.filter((x) => !dims.includes(x.id)).map((x) => (
            <button
              key={x.id}
              type="button"
              disabled={dims.length >= 5}
              onClick={() => addDim(x.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-slate-600 dark:text-slate-300 disabled:opacity-40"
            >
              <Plus className="w-3 h-3" />
              {x.label}
            </button>
          ))}
        </div>

        {/* One-Click Analysis Presets */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <span className="inline-flex items-center gap-1 text-[11px] text-amber-500 font-medium mr-1">
            <Sparkles className="w-3.5 h-3.5" />
            Quick Questions:
          </span>
          {QUICK_TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => {
                setDims(tpl.dims);
                setPage(1);
                setColumnFilters({});
              }}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/60 text-slate-700 dark:text-slate-300"
            >
              {tpl.label}
            </button>
          ))}
        </div>
      </div>

      {/* Results Table */}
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
        onInspectRow={(row) => {
          const last = row.dimensions[row.dimensions.length - 1];
          if (last) onInspect(last.dimension, last.key, last.label);
        }}
        onExport={async (fmt) => {
          setExporting(true);
          try {
            await api.downloadExport(fmt, {
              filters: search ? { ...filters, search } : filters,
              group_by: dims,
              sort_by: sortBy,
              sort_dir: sortDir,
              column_filters: columnFilters,
            });
          } finally {
            setExporting(false);
          }
        }}
        exporting={exporting}
        rowActionHint="Use the inspect icon on any combination row to drill into full details"
      />
    </div>
  );
};
