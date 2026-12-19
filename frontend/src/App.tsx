import React, { Suspense, lazy, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  LayoutDashboard,
  Tag,
  Globe2,
  List,
  Palette,
  Users,
  Server,
  Network,
  GitBranch,
  Table2,
  Settings,
  Sun,
  Moon,
  LogOut,
  BarChart3,
  Menu,
  X,
  AlertTriangle,
  SlidersHorizontal,
  Brain,
  Compass,
  Search,
  ChevronDown,
  ExternalLink,
  Check,
} from 'lucide-react';
import { api, setCsrfToken } from './api';
import {
  AppSettings,
  AuthUser,
  DBHealth,
  DEFAULT_FILTERS,
  FilterOptionsResponse,
  FilterSpec,
  PageId,
} from './types';
import { LoginScreen } from './components/LoginScreen';
import { GlobalFilterBar } from './components/GlobalFilterBar';
import { DetailDrawer } from './components/DetailDrawer';
import { CopyToast } from './components/CopyToast';
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const SmartIspReportPage = lazy(() =>
  import('./pages/SmartIspReportPage').then((m) => ({ default: m.SmartIspReportPage }))
);
const OfferFinderPage = lazy(() =>
  import('./pages/OfferFinderPage').then((m) => ({ default: m.OfferFinderPage }))
);
const ConfigsFeedbackPage = lazy(() =>
  import('./pages/ConfigsFeedbackPage').then((m) => ({ default: m.ConfigsFeedbackPage }))
);
const DimensionAnalyticsPage = lazy(() =>
  import('./pages/DimensionAnalyticsPage').then((m) => ({ default: m.DimensionAnalyticsPage }))
);
const CrossAnalysisPage = lazy(() =>
  import('./pages/CrossAnalysisPage').then((m) => ({ default: m.CrossAnalysisPage }))
);
const ReportsExplorerPage = lazy(() =>
  import('./pages/ReportsExplorerPage').then((m) => ({ default: m.ReportsExplorerPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

const NAV_ITEMS: Array<{ id: PageId; label: string; icon: React.ComponentType<any> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'smart_isp', label: 'Smart ISP Report', icon: Brain },
  { id: 'offer_finder', label: 'Offer Finder', icon: Compass },
  { id: 'configs_feedback', label: 'Configs Feedback', icon: SlidersHorizontal },
  { id: 'offers', label: 'Offers', icon: Tag },
  { id: 'geos', label: 'GEO Analytics', icon: Globe2 },
  { id: 'lists', label: 'Email Lists', icon: List },
  { id: 'creatives', label: 'Creatives', icon: Palette },
  { id: 'mailers', label: 'Mailers', icon: Users },
  { id: 'servers', label: 'Servers', icon: Server },
  { id: 'ip_blocks', label: 'IP Blocks', icon: Network },
  { id: 'cross_analysis', label: 'Cross-Analysis', icon: GitBranch },
  { id: 'reports', label: 'Reports', icon: Table2 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const CROSS_APP_JUMP_ITEMS = [
  { id: 'ext_main_send', label: 'Main App — Send Page', sub: 'aurasmartmail.site · Launch drops & tests', badge: 'Main App', badgeClass: 'text-blue-600 bg-blue-500/10 border-blue-500/20', url: 'https://aurasmartmail.site/#send-page' },
  { id: 'ext_main_osh', label: 'Main App — Office Sending History', sub: 'aurasmartmail.site · Cap matrix & Message Trace', badge: 'Main App', badgeClass: 'text-blue-600 bg-blue-500/10 border-blue-500/20', url: 'https://aurasmartmail.site/#office-sending-history' },
  { id: 'ext_main_drops', label: 'Main App — MTA Drops Monitor', sub: 'aurasmartmail.site · Campaign drops', badge: 'Main App', badgeClass: 'text-blue-600 bg-blue-500/10 border-blue-500/20', url: 'https://aurasmartmail.site/#mta-drops' },
  { id: 'ext_main_dash', label: 'Main App — Dashboard', sub: 'aurasmartmail.site · Operations overview', badge: 'Main App', badgeClass: 'text-blue-600 bg-blue-500/10 border-blue-500/20', url: 'https://aurasmartmail.site/#dashboard' },
  { id: 'ext_pulse_runner', label: 'PMTA Pulse — Test Runner', sub: 'pulse.aurasmartmail.site · Live inbox placement', badge: 'Pulse', badgeClass: 'text-sky-600 bg-sky-500/10 border-sky-500/20', url: 'https://pulse.aurasmartmail.site/#runner' },
  { id: 'ext_pulse_heat', label: 'PMTA Pulse — ISP Heatmap', sub: 'pulse.aurasmartmail.site · Per-ISP inbox matrix', badge: 'Pulse', badgeClass: 'text-sky-600 bg-sky-500/10 border-sky-500/20', url: 'https://pulse.aurasmartmail.site/#isp_heatmap' },
  { id: 'ext_pulse_hist', label: 'PMTA Pulse — History & Logs', sub: 'pulse.aurasmartmail.site · Compact logs & headers', badge: 'Pulse', badgeClass: 'text-sky-600 bg-sky-500/10 border-sky-500/20', url: 'https://pulse.aurasmartmail.site/#history' },
];

function readAuraThemeCookie(): 'dark' | 'light' | null {
  try {
    const m = document.cookie.match(/(?:^|;\s*)aura_theme=(dark|light)(?:;|$)/);
    return m ? (m[1] as 'dark' | 'light') : null;
  } catch {
    return null;
  }
}

function writeAuraThemeCookie(theme: 'dark' | 'light') {
  try {
    const host = window.location?.hostname || '';
    const domPart =
      host === 'aurasmartmail.site' || host.endsWith('.aurasmartmail.site')
        ? '; Domain=.aurasmartmail.site'
        : '';
    document.cookie = `aura_theme=${theme}${domPart}; Path=/; Max-Age=31536000; SameSite=Lax`;
  } catch {
    // ignore
  }
}

function initialPageFromHash(): PageId {
  try {
    const h = (window.location.hash || '').replace(/^#/, '') as PageId;
    if (NAV_ITEMS.some((n) => n.id === h)) return h;
  } catch {
    // ignore
  }
  return 'dashboard';
}

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [appSettings, setAppSettings] = useState<AppSettings>({
    auto_refresh_seconds: 60,
    default_date_preset: 'last_30_days',
    cache_ttl_seconds: 60,
    anomaly_bounce_threshold_pct: 15,
    anomaly_delivery_floor_pct: 70,
    anomaly_epc_drop_pct: 35,
    include_tests_default: false,
  });

  const [darkMode, setDarkMode] = useState(() => {
    const c = readAuraThemeCookie();
    if (c) return c === 'dark';
    return localStorage.getItem('gr_theme') !== 'light';
  });
  const [page, setPage] = useState<PageId>(initialPageFromHash);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [cmdIdx, setCmdIdx] = useState(0);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const cmdInputRef = useRef<HTMLInputElement | null>(null);

  const [filters, setFilters] = useState<FilterSpec>(DEFAULT_FILTERS);
  const [filterOpts, setFilterOpts] = useState<FilterOptionsResponse | null>(null);
  const [dbHealth, setDbHealth] = useState<DBHealth | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const [drawer, setDrawer] = useState<{ open: boolean; dim: string; val: string; title: string }>({
    open: false,
    dim: '',
    val: '',
    title: '',
  });

  const toggleThemeShared = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      writeAuraThemeCookie(next ? 'dark' : 'light');
      return next;
    });
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('gr_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    const syncCookie = () => {
      const c = readAuraThemeCookie();
      if (c) {
        const wantDark = c === 'dark';
        setDarkMode((cur) => (cur === wantDark ? cur : wantDark));
      }
    };
    window.addEventListener('focus', syncCookie);
    const onVis = () => { if (!document.hidden) syncCookie(); };
    document.addEventListener('visibilitychange', onVis);
    const timer = window.setInterval(syncCookie, 1500);
    return () => {
      window.removeEventListener('focus', syncCookie);
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((o) => {
          const next = !o;
          if (next) {
            setCmdQuery('');
            setCmdIdx(0);
            window.setTimeout(() => cmdInputRef.current?.focus(), 15);
          }
          return next;
        });
      } else if (e.key === 'Escape') {
        setSwitcherOpen(false);
        setCmdOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const cmdMatches = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    const toks = q.split(/\s+/).filter(Boolean);
    const localItems = NAV_ITEMS.map((n) => ({
      kind: 'page' as const,
      id: n.id,
      label: n.label,
      sub: 'Global Report · Analytics Section',
      badge: 'Report',
      badgeClass: 'text-indigo-600 bg-indigo-500/10 border-indigo-500/20',
      url: '',
    }));
    const extItems = CROSS_APP_JUMP_ITEMS.map((c) => ({
      kind: 'url' as const,
      id: c.id,
      label: c.label,
      sub: c.sub,
      badge: c.badge,
      badgeClass: c.badgeClass,
      url: c.url,
    }));
    const actItems = [
      {
        kind: 'theme' as const,
        id: '__theme',
        label: darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode',
        sub: 'Synced across Main App, PMTA Pulse & Global Report',
        badge: 'Action',
        badgeClass: 'text-slate-600 bg-slate-500/10 border-slate-500/20',
        url: '',
      },
      {
        kind: 'refresh' as const,
        id: '__refresh',
        label: 'Refresh Analytics Data',
        sub: 'Trigger manual refresh against source DB',
        badge: 'Action',
        badgeClass: 'text-slate-600 bg-slate-500/10 border-slate-500/20',
        url: '',
      },
    ];
    const all = [...localItems, ...extItems, ...actItems];
    if (!toks.length) return all;
    return all.filter((x) => {
      const hay = `${x.label} ${x.sub} ${x.badge} ${x.id}`.toLowerCase();
      return toks.every((t) => hay.includes(t));
    });
  }, [cmdQuery, darkMode]);

  const bootstrapSession = useCallback(async () => {
    try {
      const res = await api.me();
      setCsrfToken(res.csrf_token);
      setUser(res.user);
      if (res.app_settings) {
        setAppSettings(res.app_settings);
        setFilters((prev) => ({
          ...prev,
          date_preset: res.app_settings.default_date_preset || 'last_30_days',
          include_tests: res.app_settings.include_tests_default || false,
        }));
      }
    } catch {
      setUser(null);
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    bootstrapSession();
  }, [bootstrapSession]);

  // Load filter options + DB status whenever logged in or refreshed
  useEffect(() => {
    if (!user) return;
    api.filterOptions(filters.include_tests).then(setFilterOpts).catch(() => {});
    api.status().then((s) => setDbHealth(s.db)).catch(() => {});
  }, [user, filters.include_tests, refreshTick]);

  // Configurable auto-refresh interval
  useEffect(() => {
    if (!user || !appSettings.auto_refresh_seconds || appSettings.auto_refresh_seconds <= 0) return;
    const id = window.setInterval(() => {
      setRefreshTick((t) => t + 1);
    }, appSettings.auto_refresh_seconds * 1000);
    return () => window.clearInterval(id);
  }, [user, appSettings.auto_refresh_seconds]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await api.refresh();
      setDbHealth(res.db);
      setRefreshTick((t) => t + 1);
    } finally {
      setRefreshing(false);
    }
  };

  const openDetail = (dim: string, val: string, title: string) => {
    setDrawer({ open: true, dim, val, title });
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setUser(null);
    setCsrfToken('');
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-400 text-sm">
        Initializing Global Report...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        onSuccess={(u) => {
          setUser(u);
          bootstrapSession();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Sidebar Desktop + Mobile Overlay */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-60 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform lg:translate-x-0 lg:static ${
          mobileMenu ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-3 flex items-center justify-between gap-1 border-b border-slate-200 dark:border-slate-800 relative" ref={switcherRef}>
          <button
            type="button"
            onClick={() => setSwitcherOpen((o) => !o)}
            className="flex-1 min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors text-left"
            title="Switch AURA workspace app"
          >
            <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center text-white shadow-sm shrink-0">
              <BarChart3 className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold tracking-tight leading-tight truncate">Global Report</div>
              <div className="text-[10px] text-slate-400 leading-tight truncate">AURA Analytics</div>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>
          <button
            type="button"
            onClick={() => setMobileMenu(false)}
            className="lg:hidden p-1 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>

          {switcherOpen && (
            <div className="fixed top-14 left-3 w-64 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-1.5 z-50">
              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                AURA Workspace
              </div>
              <a
                href="https://aurasmartmail.site/"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <span className="w-7 h-7 rounded-md bg-blue-600 text-white text-xs font-extrabold flex items-center justify-center shrink-0">A</span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold truncate">AURA Main App</div>
                  <div className="text-[10px] text-slate-400 truncate">Operations, Send, Office, Servers</div>
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </a>
              <a
                href="https://pulse.aurasmartmail.site/"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <span className="w-7 h-7 rounded-md bg-sky-600 text-white text-xs font-extrabold flex items-center justify-center shrink-0">P</span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold truncate">PMTA Pulse</div>
                  <div className="text-[10px] text-slate-400 truncate">Inbox Testing, Warmup &amp; Heatmap</div>
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </a>
              <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg bg-indigo-500/10">
                <span className="w-7 h-7 rounded-md bg-indigo-600 text-white text-xs font-extrabold flex items-center justify-center shrink-0">R</span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold truncate">Global Report</div>
                  <div className="text-[10px] text-slate-400 truncate">Revenue, Offers &amp; ISP Analytics</div>
                </div>
                <Check className="w-4 h-4 text-indigo-500 shrink-0" />
              </div>
            </div>
          )}
        </div>

        <div className="px-3 pt-2.5 pb-1">
          <button
            type="button"
            onClick={() => {
              setCmdQuery('');
              setCmdIdx(0);
              setCmdOpen(true);
              window.setTimeout(() => cmdInputRef.current?.focus(), 15);
            }}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400 hover:border-indigo-500 hover:text-slate-900 dark:hover:text-white text-xs transition-colors"
            title="Jump to any page across AURA (Ctrl+K)"
          >
            <span className="flex items-center gap-1.5 truncate">
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span>Jump to page…</span>
            </span>
            <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900">Ctrl K</kbd>
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 pt-1.5 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setPage(item.id);
                  setMobileMenu(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom User & Theme Footer */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between px-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">{user.username}</div>
              <div className="text-[10px] text-slate-400 truncate">{user.email}</div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={toggleThemeShared}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"
                title="Toggle Dark / Light mode (synced across AURA)"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="p-1.5 rounded-lg hover:bg-rose-500/10 text-slate-500 hover:text-rose-500"
                title="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile Top Bar */}
        <div className="lg:hidden h-12 px-4 flex items-center justify-between bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
          <button type="button" onClick={() => setMobileMenu(true)} className="p-1.5">
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-sm font-bold">Global Report</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setCmdQuery('');
                setCmdIdx(0);
                setCmdOpen(true);
                window.setTimeout(() => cmdInputRef.current?.focus(), 15);
              }}
              className="p-1.5"
              title="Search pages (Ctrl+K)"
            >
              <Search className="w-4 h-4" />
            </button>
            <button type="button" onClick={toggleThemeShared} className="p-1.5" title="Toggle theme">
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Source DB Outage Banner (graceful failure handling) */}
        {dbHealth && !dbHealth.connected && (
          <div className="bg-rose-600 text-white px-4 py-2 text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Source PostgreSQL database is currently unreachable. Last successful sync:{' '}
                <b>{dbHealth.last_sync_at || 'N/A'}</b>. ({dbHealth.last_error})
              </span>
            </div>
            <button onClick={handleManualRefresh} className="underline font-semibold">
              Retry
            </button>
          </div>
        )}

        {/* Persistent Global Filter Bar on all analytics pages */}
        {page !== 'settings' && page !== 'offer_finder' && (
          <GlobalFilterBar
            filters={filters}
            options={filterOpts}
            dbHealth={dbHealth}
            refreshing={refreshing}
            onChange={setFilters}
            onRefresh={handleManualRefresh}
          />
        )}

        {/* Active Page View */}
        <main className="flex-1">
          <Suspense
            fallback={
              <div className="flex items-center justify-center min-h-[320px] text-slate-400">
                <div className="flex items-center gap-3 text-sm">
                  <div className="h-5 w-5 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
                  Loading analytics view…
                </div>
              </div>
            }
          >
          {page === 'dashboard' && (
            <DashboardPage filters={filters} refreshTick={refreshTick} onInspect={openDetail} />
          )}
          {page === 'smart_isp' && (
            <SmartIspReportPage filters={filters} refreshTick={refreshTick} onInspect={openDetail} />
          )}
          {page === 'offer_finder' && (
            <OfferFinderPage refreshTick={refreshTick} onInspect={openDetail} />
          )}
          {page === 'configs_feedback' && (
            <ConfigsFeedbackPage filters={filters} refreshTick={refreshTick} onInspect={openDetail} />
          )}
          {page === 'offers' && (
            <DimensionAnalyticsPage
              dimension="offer"
              title="Offers Analytics"
              subtitle="Identify top converting offers by Revenue, weighted EPC, eCPM, and conversion rate"
              filters={filters}
              refreshTick={refreshTick}
              onInspect={openDetail}
            />
          )}
          {page === 'geos' && (
            <DimensionAnalyticsPage
              dimension="geo"
              title="GEO Analytics"
              subtitle="Country-level revenue, EPC, and delivery performance with interactive world map"
              filters={filters}
              refreshTick={refreshTick}
              onInspect={openDetail}
            />
          )}
          {page === 'lists' && (
            <DimensionAnalyticsPage
              dimension="list"
              title="Email Lists & Sub-Lists Analytics"
              subtitle="Evaluate list profitability, audience health, segment filters, and hard bounces"
              filters={filters}
              refreshTick={refreshTick}
              onInspect={openDetail}
            />
          )}
          {page === 'creatives' && (
            <DimensionAnalyticsPage
              dimension="creative"
              title="Creative Analytics"
              subtitle="Compare email creatives by real Creative ID & Offer with sandboxed live HTML previews"
              filters={filters}
              refreshTick={refreshTick}
              onInspect={openDetail}
            />
          )}
          {page === 'mailers' && (
            <DimensionAnalyticsPage
              dimension="mailer"
              title="Mailer Analytics"
              subtitle="Operator & account performance breakdown across ISPs, offers, and lists"
              filters={filters}
              refreshTick={refreshTick}
              onInspect={openDetail}
            />
          )}
          {page === 'servers' && (
            <DimensionAnalyticsPage
              dimension="server"
              title="Sending Server Analytics"
              subtitle="Verified PMTA server delivery, bounce, and revenue metrics with side-by-side comparison"
              filters={filters}
              refreshTick={refreshTick}
              onInspect={openDetail}
            />
          )}
          {page === 'ip_blocks' && (
            <DimensionAnalyticsPage
              dimension="ip_block"
              title="IP Block Analytics"
              subtitle="/24 subnet performance aggregation with drill-down into associated sending servers"
              filters={filters}
              refreshTick={refreshTick}
              onInspect={openDetail}
            />
          )}
          {page === 'cross_analysis' && (
            <CrossAnalysisPage filters={filters} refreshTick={refreshTick} onInspect={openDetail} />
          )}
          {page === 'reports' && (
            <ReportsExplorerPage
              filters={filters}
              refreshTick={refreshTick}
              onFiltersChange={setFilters}
              onInspect={openDetail}
            />
          )}
          {page === 'settings' && (
            <SettingsPage
              settings={appSettings}
              dbHealth={dbHealth}
              onSettingsUpdated={setAppSettings}
              onRefresh={handleManualRefresh}
            />
          )}
          </Suspense>
        </main>
      </div>

      {/* Global Slide-Over Entity Detail Drawer */}
      <DetailDrawer
        open={drawer.open}
        dimension={drawer.dim}
        value={drawer.val}
        title={drawer.title}
        filters={filters}
        onClose={() => setDrawer((d) => ({ ...d, open: false }))}
        onNavigateDetail={(dim, val, title) => setDrawer({ open: true, dim, val, title })}
      />

      {/* Global Ctrl+K Command Palette */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-start justify-center pt-[12vh] px-3"
          onClick={(e) => { if (e.target === e.currentTarget) setCmdOpen(false); }}
        >
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2.5 px-3.5 py-3 border-b border-slate-200 dark:border-slate-800">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                ref={cmdInputRef}
                type="text"
                value={cmdQuery}
                onChange={(e) => { setCmdQuery(e.target.value); setCmdIdx(0); }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (cmdMatches.length) setCmdIdx((i) => (i + 1) % cmdMatches.length);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (cmdMatches.length) setCmdIdx((i) => (i - 1 + cmdMatches.length) % cmdMatches.length);
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    const item = cmdMatches[Math.min(cmdIdx, cmdMatches.length - 1)];
                    if (!item) return;
                    setCmdOpen(false);
                    if (item.kind === 'page') setPage(item.id as PageId);
                    else if (item.kind === 'url') window.open(item.url, '_blank', 'noopener,noreferrer');
                    else if (item.kind === 'theme') toggleThemeShared();
                    else if (item.kind === 'refresh') handleManualRefresh();
                  }
                }}
                placeholder="Jump to any Report, Main App or Pulse page…"
                className="flex-1 bg-transparent border-0 outline-none text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-700 text-slate-400">Esc</kbd>
            </div>
            <div className="max-h-80 overflow-y-auto p-1.5 space-y-0.5">
              {cmdMatches.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">No matching pages or actions</div>
              ) : (
                cmdMatches.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setCmdIdx(idx)}
                    onClick={() => {
                      setCmdOpen(false);
                      if (item.kind === 'page') setPage(item.id as PageId);
                      else if (item.kind === 'url') window.open(item.url, '_blank', 'noopener,noreferrer');
                      else if (item.kind === 'theme') toggleThemeShared();
                      else if (item.kind === 'refresh') handleManualRefresh();
                    }}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-left transition-colors ${
                      idx === Math.min(cmdIdx, cmdMatches.length - 1)
                        ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/80'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{item.label}</div>
                      <div className="text-[11px] text-slate-400 truncate">{item.sub}</div>
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${item.badgeClass}`}>
                      {item.badge}
                    </span>
                  </button>
                ))
              )}
            </div>
            <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between text-[11px] text-slate-400">
              <span>↑ ↓ navigate · ↵ open · Esc close</span>
              <span>{cmdMatches.length} matches</span>
            </div>
          </div>
        </div>
      )}

      {/* Global Clipboard Toast */}
      <CopyToast />
    </div>
  );
}
