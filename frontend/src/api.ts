import {
  AppSettings,
  AuthUser,
  ConfigsFeedbackResponse,
  DBHealth,
  FilterOptionsResponse,
  FilterSpec,
  KpiBreakdownMetric,
  KpiBreakdownResponse,
  OfferFinderOptionsResponse,
  OfferFinderSearchResponse,
  ReportResponse,
  SavedPreset,
  SmartIspReportResponse,
} from './types';

let csrfToken = '';

export function setCsrfToken(token: string) {
  csrfToken = token || '';
}

export function getCsrfToken(): string {
  return csrfToken;
}

async function request<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(opts.headers as Record<string, string> | undefined),
  };
  if (opts.body && !(opts.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const method = (opts.method || 'GET').toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }

  const res = await fetch(path, {
    ...opts,
    credentials: 'include',
    headers,
  });

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) msg = String(data.detail);
    } catch {
      // ignore json parse error
    }
    const err = new Error(msg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return (await res.json()) as T;
}

export const api = {
  me: () =>
    request<{ user: AuthUser; csrf_token: string; app_settings: AppSettings }>('/api/auth/me'),

  login: (username: string, password: string) =>
    request<{
      ok?: boolean;
      status?: string;
      user?: AuthUser;
      csrf_token?: string;
      requires_2fa?: boolean;
      challenge_token?: string;
      masked_target?: string;
      bot_username?: string;
      expires_in?: number;
      dm_sent?: boolean;
      dm_warning?: string;
      requires_2fa_setup?: boolean;
      setup_token?: string;
      user_email?: string;
      assigned_tg_handle?: string;
      assigned_tg_chat_id_masked?: string;
      tg_chat_id_locked?: boolean;
      bot_link?: string;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, email: username, password }),
    }),

  verify2fa: (challenge_token: string, code: string) =>
    request<{ ok: boolean; status: string; user: AuthUser; csrf_token: string }>('/api/auth/2fa/verify', {
      method: 'POST',
      body: JSON.stringify({ challenge_token, code }),
    }),

  poll2fa: (challenge_token: string) =>
    request<{
      ok?: boolean;
      status?: string;
      user?: AuthUser;
      csrf_token?: string;
      error?: string;
    }>('/api/auth/2fa/poll', {
      method: 'POST',
      body: JSON.stringify({ challenge_token }),
    }),

  resend2fa: (challenge_token: string) =>
    request<{
      ok?: boolean;
      challenge_token?: string;
      expires_in?: number;
      dm_sent?: boolean;
      dm_warning?: string;
      error?: string;
    }>('/api/auth/2fa/resend', {
      method: 'POST',
      body: JSON.stringify({ challenge_token }),
    }),

  setup2faSend: (setup_token: string, tg_handle: string) =>
    request<{ ok: boolean; message?: string; error?: string }>('/api/auth/2fa/setup-login/send', {
      method: 'POST',
      body: JSON.stringify({ setup_token, tg_handle, tg_chat_id: tg_handle }),
    }),

  setup2faConfirm: (setup_token: string, code: string) =>
    request<{
      ok: boolean;
      status: string;
      user: AuthUser;
      csrf_token: string;
      backup_codes?: string[];
    }>('/api/auth/2fa/setup-login/confirm', {
      method: 'POST',
      body: JSON.stringify({ setup_token, code }),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  changePassword: (current_password: string, new_password: string) =>
    request<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    }),

  status: () =>
    request<{ db: DBHealth; app_settings: AppSettings; server_time_utc: string }>('/api/status'),

  refresh: () =>
    request<{ ok: boolean; watermark: string; db: DBHealth }>('/api/refresh', { method: 'POST' }),

  filterOptions: (includeTests = false) =>
    request<FilterOptionsResponse>(`/api/filters/options?include_tests=${includeTests}`),

  dashboardOverview: (filters: FilterSpec, granularity: 'daily' | 'weekly' | 'monthly') =>
    request<any>('/api/dashboard/overview', {
      method: 'POST',
      body: JSON.stringify({ filters, granularity }),
    }),

  report: (params: {
    filters: FilterSpec;
    group_by: string[];
    sort_by?: string;
    sort_dir?: 'asc' | 'desc';
    page?: number;
    page_size?: number;
    column_filters?: Record<string, string>;
  }) =>
    request<ReportResponse>('/api/analytics/report', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  rankings: (filters: FilterSpec, dimension: string, limit = 8) =>
    request<any>('/api/analytics/rankings', {
      method: 'POST',
      body: JSON.stringify({ filters, dimension, limit }),
    }),

  detail: (filters: FilterSpec, dimension: string, value: string) =>
    request<any>('/api/analytics/detail', {
      method: 'POST',
      body: JSON.stringify({ filters, dimension, value }),
    }),

  compareServers: (filters: FilterSpec, server_ids: string[]) =>
    request<any>('/api/analytics/servers/compare', {
      method: 'POST',
      body: JSON.stringify({ filters, server_ids }),
    }),

  kpiBreakdown: (filters: FilterSpec, metric: KpiBreakdownMetric) =>
    request<KpiBreakdownResponse>('/api/analytics/kpi-breakdown', {
      method: 'POST',
      body: JSON.stringify({ filters, metric }),
    }),

  configsFeedback: (params: {
    filters: FilterSpec;
    isp?: string;
    vmta_type?: string;
    link_type?: string;
    server_id?: string;
    network_id?: number | null;
    feedback_mode?: 'positive' | 'revenue' | 'all';
    sort_by?: string;
    sort_dir?: 'asc' | 'desc';
    search?: string;
    limit?: number;
  }) =>
    request<ConfigsFeedbackResponse>('/api/analytics/configs-feedback', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  smartIspReport: (params: {
    filters: FilterSpec;
    isp?: string;
    vmta_type?: string;
    scope?: 'all_time' | 'last_30_days' | 'last_7_days' | 'global_filter';
    vertical_scope?: 'all_isps' | 'selected_isp';
  }) =>
    request<SmartIspReportResponse>('/api/analytics/smart-isp-report', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  offerFinderOptions: () =>
    request<OfferFinderOptionsResponse>('/api/analytics/offer-finder/options'),

  offerFinderSearch: (params: {
    geo: string;
    isp?: string;
    scope?: 'all_time' | 'last_90_days' | 'last_30_days' | 'last_7_days';
    include_worldwide?: boolean;
    exclude_paused_name?: boolean;
    network_ids?: number[];
    vertical?: string;
    search?: string;
    min_payout?: number | null;
  }) =>
    request<OfferFinderSearchResponse>('/api/analytics/offer-finder/search', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  listPresets: () => request<{ presets: SavedPreset[] }>('/api/presets'),

  createPreset: (name: string, page: string, config: Record<string, any>) =>
    request<{ preset: SavedPreset }>('/api/presets', {
      method: 'POST',
      body: JSON.stringify({ name, page, config }),
    }),

  deletePreset: (id: number) => request<{ ok: boolean }>(`/api/presets/${id}`, { method: 'DELETE' }),

  getSettings: () => request<{ settings: AppSettings }>('/api/settings'),

  updateSettings: (payload: Partial<AppSettings>) =>
    request<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  async downloadExport(
    format: 'csv' | 'xlsx',
    params: {
      filters: FilterSpec;
      group_by: string[];
      sort_by?: string;
      sort_dir?: string;
      column_filters?: Record<string, string>;
    }
  ) {
    const res = await fetch(`/api/export/${format}`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
      },
      body: JSON.stringify(params),
    });
    if (!res.ok) throw new Error(`Export failed (${res.status})`);
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') || '';
    const match = cd.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : `global-report.${format}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
