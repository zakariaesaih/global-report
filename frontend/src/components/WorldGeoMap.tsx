import React, { useState } from 'react';
import { ReportRow } from '../types';
import { fmtCompact, fmtCurrency, fmtEpc, fmtInt } from '../format';

interface Props {
  rows: ReportRow[];
  onSelectGeo: (code: string, name: string) => void;
}

// Accurate normalized equirectangular SVG map coordinates (viewBox 0 0 900 440)
const GEO_NODES: Array<{
  code: string;
  name: string;
  x: number;
  y: number;
  region: string;
}> = [
  { code: 'US', name: 'United States', x: 195, y: 155, region: 'North America' },
  { code: 'CA', name: 'Canada', x: 190, y: 100, region: 'North America' },
  { code: 'MX', name: 'Mexico', x: 185, y: 200, region: 'North America' },
  { code: 'BR', name: 'Brazil', x: 300, y: 295, region: 'South America' },
  { code: 'GB', name: 'United Kingdom', x: 432, y: 112, region: 'Europe' },
  { code: 'IE', name: 'Ireland', x: 418, y: 112, region: 'Europe' },
  { code: 'FR', name: 'France', x: 444, y: 136, region: 'Europe' },
  { code: 'ES', name: 'Spain', x: 428, y: 156, region: 'Europe' },
  { code: 'PT', name: 'Portugal', x: 416, y: 158, region: 'Europe' },
  { code: 'BE', name: 'Belgium', x: 452, y: 122, region: 'Europe' },
  { code: 'NL', name: 'Netherlands', x: 456, y: 114, region: 'Europe' },
  { code: 'DE', name: 'Germany', x: 468, y: 120, region: 'Europe' },
  { code: 'CH', name: 'Switzerland', x: 462, y: 137, region: 'Europe' },
  { code: 'AT', name: 'Austria', x: 480, y: 137, region: 'Europe' },
  { code: 'IT', name: 'Italy', x: 476, y: 155, region: 'Europe' },
  { code: 'PL', name: 'Poland', x: 492, y: 116, region: 'Europe' },
  { code: 'DK', name: 'Denmark', x: 468, y: 100, region: 'Europe' },
  { code: 'NO', name: 'Norway', x: 466, y: 80, region: 'Europe' },
  { code: 'SE', name: 'Sweden', x: 484, y: 82, region: 'Europe' },
  { code: 'FI', name: 'Finland', x: 504, y: 76, region: 'Europe' },
  { code: 'ZA', name: 'South Africa', x: 500, y: 335, region: 'Africa' },
  { code: 'SG', name: 'Singapore', x: 695, y: 245, region: 'Asia-Pacific' },
  { code: 'JP', name: 'Japan', x: 785, y: 155, region: 'Asia-Pacific' },
  { code: 'AU', name: 'Australia', x: 765, y: 325, region: 'Oceania' },
  { code: 'NZ', name: 'New Zealand', x: 838, y: 360, region: 'Oceania' },
];

// Clean minimalist world continent silhouettes for crisp SaaS visualization
const CONTINENT_PATHS = [
  // North America
  'M 75,70 L 265,62 L 295,112 L 242,165 L 222,208 L 195,222 L 155,195 L 122,145 L 70,115 Z',
  // Greenland
  'M 300,32 L 368,26 L 382,66 L 330,80 L 298,60 Z',
  // South America
  'M 232,232 L 295,238 L 340,282 L 315,355 L 278,405 L 258,395 L 245,320 L 222,265 Z',
  // Europe
  'M 412,95 L 455,66 L 525,62 L 548,108 L 522,148 L 485,165 L 442,168 L 412,155 L 418,125 Z',
  // Africa
  'M 422,182 L 505,178 L 558,218 L 545,295 L 505,360 L 478,358 L 460,282 L 415,245 Z',
  // Asia
  'M 538,65 L 775,65 L 818,118 L 785,192 L 732,238 L 668,242 L 622,218 L 570,202 L 535,155 Z',
  // Australia
  'M 705,288 L 795,285 L 822,332 L 795,368 L 725,362 L 698,325 Z',
];

type MapMetric = 'revenue' | 'epc' | 'clicks' | 'delivered';

export const WorldGeoMap: React.FC<Props> = ({ rows, onSelectGeo }) => {
  const [metric, setMetric] = useState<MapMetric>('revenue');
  const [hovered, setHovered] = useState<string | null>(null);

  const byCode = new Map<string, ReportRow>();
  rows.forEach((r) => byCode.set(String(r.primary_key || r.geo_code || '').toUpperCase(), r));

  const values = rows.map((r) => Number(r[metric] || 0)).filter((n) => n > 0);
  const maxVal = values.length > 0 ? Math.max(...values) : 1;

  const hoveredRow = hovered ? byCode.get(hovered) : null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Global GEO Performance Map
          </h3>
          <p className="text-xs text-slate-400">
            Click any highlighted country node to open its full GEO performance report
          </p>
        </div>
        <div className="inline-flex bg-slate-100 dark:bg-slate-950 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
          {(
            [
              ['revenue', 'Revenue'],
              ['epc', 'EPC'],
              ['clicks', 'Clicks'],
              ['delivered', 'Delivered'],
            ] as Array<[MapMetric, string]>
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMetric(m)}
              className={`px-2.5 py-1 rounded-md font-medium ${
                metric === m
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="relative rounded-xl bg-slate-950 border border-slate-800 overflow-hidden">
        <svg viewBox="0 0 900 430" className="w-full h-[300px] sm:h-[340px]">
          <defs>
            <radialGradient id="geoGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="geoBlueGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#6366f1" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Subtle latitude/longitude grid */}
          {[100, 200, 300].map((y) => (
            <line key={`lat-${y}`} x1="0" y1={y} x2="900" y2={y} stroke="#1e293b" strokeWidth="0.6" strokeDasharray="3 3" />
          ))}
          {[180, 360, 540, 720].map((x) => (
            <line key={`lon-${x}`} x1={x} y1="0" x2={x} y2="430" stroke="#1e293b" strokeWidth="0.6" strokeDasharray="3 3" />
          ))}

          {/* Continents */}
          {CONTINENT_PATHS.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="#1e293b"
              stroke="#334155"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
          ))}

          {/* Country bubbles */}
          {GEO_NODES.map((node) => {
            const row = byCode.get(node.code);
            if (!row) {
              return (
                <circle
                  key={node.code}
                  cx={node.x}
                  cy={node.y}
                  r={2.5}
                  fill="#475569"
                  opacity={0.45}
                />
              );
            }
            const val = Number(row[metric] || 0);
            const ratio = Math.max(0.15, Math.sqrt(val / maxVal));
            const radius = 6 + ratio * 16;
            const hasRev = Number(row.revenue || 0) > 0;
            const isHov = hovered === node.code;

            return (
              <g
                key={node.code}
                className="cursor-pointer"
                onMouseEnter={() => setHovered(node.code)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => onSelectGeo(node.code, row.primary_label || node.name)}
              >
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={radius * 1.9}
                  fill={hasRev ? 'url(#geoGlow)' : 'url(#geoBlueGlow)'}
                />
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={isHov ? radius + 2 : radius}
                  fill={hasRev ? '#10b981' : '#6366f1'}
                  fillOpacity={0.85}
                  stroke="#ffffff"
                  strokeWidth={isHov ? 2 : 1.2}
                />
                <text
                  x={node.x}
                  y={node.y + 3.5}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize="9"
                  fontWeight="700"
                >
                  {node.code}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Floating Tooltip */}
        {hovered && hoveredRow && (
          <div className="absolute top-3 right-3 bg-slate-900/95 border border-slate-700 rounded-xl p-3 text-xs shadow-xl min-w-[200px] pointer-events-none">
            <div className="font-bold text-white flex items-center justify-between">
              <span>{hoveredRow.primary_label}</span>
              <span className="text-indigo-400 font-mono">{hovered}</span>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 mt-2 tabular-nums text-[11px]">
              <span className="text-slate-400">Revenue:</span>
              <span className="text-right font-semibold text-emerald-400">{fmtCurrency(hoveredRow.revenue)}</span>
              <span className="text-slate-400">EPC:</span>
              <span className="text-right text-indigo-300">{fmtEpc(hoveredRow.epc)}</span>
              <span className="text-slate-400">eCPM:</span>
              <span className="text-right text-slate-200">{fmtCurrency(hoveredRow.ecpm)}</span>
              <span className="text-slate-400">Delivered:</span>
              <span className="text-right text-slate-200">{fmtCompact(hoveredRow.delivered)}</span>
              <span className="text-slate-400">Clicks / Conv:</span>
              <span className="text-right text-slate-200">
                {fmtInt(hoveredRow.clicks)} / {fmtInt(hoveredRow.conversions)}
              </span>
            </div>
          </div>
        )}

        {/* Active country pills bar */}
        <div className="px-4 py-2.5 border-t border-slate-800/80 bg-slate-950/90 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="text-slate-400 font-medium">Active GEOs:</span>
          {rows.slice(0, 10).map((r) => (
            <button
              key={r.primary_key}
              type="button"
              onClick={() => onSelectGeo(r.primary_key, r.primary_label)}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 hover:border-emerald-500/60 text-slate-200"
            >
              <span className={`w-2 h-2 rounded-full ${r.revenue > 0 ? 'bg-emerald-400' : 'bg-indigo-400'}`} />
              <span>{r.primary_key}</span>
              <span className="text-emerald-400 font-mono">{fmtCurrency(r.revenue)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
