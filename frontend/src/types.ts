export type PageId =
  | 'dashboard'
  | 'smart_isp'
  | 'offer_finder'
  | 'configs_feedback'
  | 'offers'
  | 'geos'
  | 'lists'
  | 'creatives'
  | 'mailers'
  | 'servers'
  | 'ip_blocks'
  | 'cross_analysis'
  | 'reports'
  | 'settings';

export interface FilterSpec {
  date_preset: string;
  date_from: string | null;
  date_to: string | null;
  geos: string[];
  offer_ids: number[];
  list_ids: number[];
  sub_lists: string[];
  mailer_ids: string[];
  creative_keys: string[];
  server_ids: string[];
  ip_blocks: string[];
  isps: string[];
  network_ids: number[];
  vmta_types: string[];
  link_types: string[];
  statuses: string[];
  include_tests: boolean;
  search: string;
}

export const DEFAULT_FILTERS: FilterSpec = {
  date_preset: 'last_30_days',
  date_from: null,
  date_to: null,
  geos: [],
  offer_ids: [],
  list_ids: [],
  sub_lists: [],
  mailer_ids: [],
  creative_keys: [],
  server_ids: [],
  ip_blocks: [],
  isps: [],
  network_ids: [],
  vmta_types: [],
  link_types: [],
  statuses: [],
  include_tests: false,
  search: '',
};

export interface Metrics {
  drops_count: number;
  received: number;
  delivered: number;
  hard_bounces: number | null;
  bounced: number;
  soft_bounced: number | null;
  unsubs: number;
  opens: number;
  clicks: number;
  conversions: number;
  revenue: number;
  revenue_exact?: number;
  epc: number | null;
  ecpm: number | null;
  rev_per_1k_delivered: number | null;
  delivery_rate: number | null;
  open_rate: number | null;
  click_rate: number | null;
  ctor: number | null;
  conversion_rate: number | null;
  bounce_rate: number | null;
  unsub_rate: number | null;
}

export interface ReportRow extends Metrics {
  primary_key: string;
  primary_label: string;
  dimensions: Array<{ dimension: string; key: string; label: string }>;
  [key: string]: any;
}

export interface ReportResponse {
  group_by: string[];
  period: { preset: string; from: string | null; to: string | null };
  rows: ReportRow[];
  pagination: {
    page: number;
    page_size: number;
    total_rows: number;
    total_pages: number;
  };
  totals: {
    page: Metrics;
    sum: Metrics;
    avg: Metrics;
    max: Metrics;
  };
}

export interface FilterOption {
  value: string | number;
  label: string;
  count: number;
  geo?: string;
  isp?: string;
  network?: string;
  ip?: string;
  ip_block?: string;
  is_archived?: boolean;
}

export interface FilterOptionsResponse {
  date_bounds: { min: string | null; max: string | null; total_rows: number };
  geos: FilterOption[];
  offers: FilterOption[];
  lists: FilterOption[];
  sub_lists: FilterOption[];
  mailers: FilterOption[];
  creatives: FilterOption[];
  servers: FilterOption[];
  ip_blocks: FilterOption[];
  isps: FilterOption[];
  networks: FilterOption[];
  vmta_types?: FilterOption[];
  link_types?: FilterOption[];
  statuses: FilterOption[];
}

export type KpiBreakdownMetric = 'clicks' | 'opens' | 'conversions';

export interface KpiBreakdownNetworkRow extends Metrics {
  network_id: number;
  network_name: string;
  offers_count: number;
  share_pct: number;
}

export interface KpiBreakdownOfferRow extends Metrics {
  network_id: number;
  network_name: string;
  offer_id: number;
  offer_name: string;
  external_offer_id: string;
  geo_code: string;
  share_pct: number;
  real_clicks?: number;
  daily_unique_clicks?: number;
  duplicate_clicks?: number;
}

export interface DuplicateClickDetailRow {
  day: string;
  ip: string;
  network_id: number;
  network_name: string;
  offer_id: number;
  offer_name: string;
  external_offer_id: string;
  geo_code: string;
  isp: string;
  offers_count: number;
  total_clicks: number;
  duplicate_clicks: number;
  first_click_at: string;
  last_click_at: string;
}

export interface DuplicateClicksSummary {
  total_real_clicks: number;
  daily_unique_ips: number;
  same_day_duplicates: number;
  duplicate_ips_count: number;
  rows: DuplicateClickDetailRow[];
}

export interface KpiBreakdownResponse {
  metric: KpiBreakdownMetric;
  period: { preset: string; from: string | null; to: string | null };
  totals: Metrics;
  networks_count: number;
  offers_count: number;
  by_network: KpiBreakdownNetworkRow[];
  rows: KpiBreakdownOfferRow[];
  duplicate_clicks?: DuplicateClicksSummary | null;
}

export interface ConfigFeedbackFacet {
  value: string;
  label: string;
  drops: number;
  clicks: number;
  opens: number;
  revenue: number;
}

export interface ConfigFeedbackRow extends Metrics {
  config_id: string;
  config_hash: string;
  isp: string;
  vmta_type: string;
  link_type: string;
  process_mode: string;
  from_line: string;
  subject_line: string;
  reply_to: string;
  message_id_pattern: string;
  return_path: string;
  content_type: string;
  charset: string;
  transfer_encoding: string;
  creative: string;
  custom_headers: string;
  body_html: string;
  body_preview: string;
  body_length: number;
  offers_count: number;
  offers_list: string;
  networks_list: string;
  servers_list: string;
  tracking_domains: string;
  redirect_domains: string;
  placeholders: string;
  redirect_source: string;
  first_day: string | null;
  last_day: string | null;
  sample_drop_id: number;
  has_positive_feedback: boolean;
  has_revenue: boolean;
}

export interface ConfigsFeedbackResponse {
  period: { preset: string; from: string | null; to: string | null };
  summary: Metrics & {
    total_configs: number;
    positive_configs: number;
    revenue_configs: number;
    matched_configs: number;
  };
  facets: {
    isps: ConfigFeedbackFacet[];
    vmta_types: ConfigFeedbackFacet[];
    link_types: ConfigFeedbackFacet[];
    servers: ConfigFeedbackFacet[];
    networks: ConfigFeedbackFacet[];
  };
  rows: ConfigFeedbackRow[];
}

export interface SmartRankedItem extends Metrics {
  key: string;
  label: string;
  inbox_score: number;
  confidence: 'High' | 'Medium' | 'Early' | string;
  verdict: string;
  first_day: string | null;
  last_day: string | null;
  sample_drop_id: number;
  vmta_types: string[];
  servers: string[];
  offers: string[];
  networks: string[];
}

export interface SmartHeaderConfigItem extends SmartRankedItem {
  from_line: string;
  subject_line: string;
  return_path: string;
  redirect_domains: string;
  tracking_domains: string;
  from_domains: string[];
  custom_headers: string;
  body_html: string;
  body_preview: string;
  body_length: number;
  content_type: string;
  charset: string;
  transfer_encoding: string;
  link_type: string;
}

export interface SmartHeaderLiftRow {
  feature: string;
  category: string;
  with_drops: number;
  without_drops: number;
  usage_pct: number;
  delivered: number;
  opens: number;
  clicks: number;
  revenue: number;
  epc: number;
  open_rate: number;
  without_open_rate: number;
  open_lift_pct: number;
  click_rate: number;
  without_click_rate: number;
  click_lift_pct: number;
  recommendation: string;
}

export interface SmartTimingBucket {
  hour?: number;
  dow?: number;
  label: string;
  drops_count: number;
  delivered: number;
  opens: number;
  clicks: number;
  conversions: number;
  revenue: number;
  open_rate: number;
  click_rate: number;
  epc: number;
}

export interface SmartVerticalListRow extends Metrics {
  list_id: number;
  list_name: string;
  isp: string;
  countries: string;
  top_offer: string;
  list_total: number;
  list_active: number;
  list_openers: number;
  list_clickers: number;
  list_leads: number;
  list_bounce_pct: number;
  last_day: string | null;
}

export interface SmartVerticalGroup {
  vertical: string;
  lists_count: number;
  total_revenue: number;
  total_conversions: number;
  total_clicks: number;
  total_opens: number;
  total_delivered: number;
  epc: number;
  best_list: SmartVerticalListRow;
  lists: SmartVerticalListRow[];
}

export interface SmartIspOption {
  isp: string;
  drops_count: number;
  received: number;
  delivered: number;
  opens: number;
  clicks: number;
  conversions: number;
  revenue: number;
  open_rate: number;
  click_rate: number;
  delivery_rate: number;
  epc: number;
  last_day: string;
}

export interface SmartVmtaOption {
  vmta_type: string;
  drops_count: number;
  delivered: number;
  opens: number;
  clicks: number;
  conversions: number;
  revenue: number;
  open_rate: number;
  click_rate: number;
  epc: number;
  inbox_score: number;
  verdict: string;
}

export interface SmartVmtaSubReport extends SmartRankedItem {
  vmta_type: string;
  unique_from_domains: number;
  unique_return_paths: number;
  unique_redirect_domains: number;
  unique_headers: number;
  best_from_domain: SmartRankedItem | null;
  best_return_path: SmartRankedItem | null;
  best_redirect_domain: SmartRankedItem | null;
  best_tracking_domain: SmartRankedItem | null;
  best_header: (SmartRankedItem & { subject_line?: string }) | null;
  best_timing: string;
}

export interface SmartOfferItem extends SmartRankedItem {
  offer_id: number;
  external_offer_id: string;
  offer_name: string;
  network_id: number | null;
  network_name: string;
  vertical: string;
  countries: string;
  isps: string[];
  best_list: string;
  best_vmta_type: string;
  best_subject: string;
  best_from_name: string;
  revenue_share_pct: number;
}

export interface SmartIspReportResponse {
  selected_isp: string;
  selected_vmta_type: string;
  scope: string;
  vertical_scope: string;
  period: { from: string | null; to: string | null };
  available_isps: SmartIspOption[];
  available_vmta_types: SmartVmtaOption[];
  vmta_sub_reports: SmartVmtaSubReport[];
  isp_summary: Metrics & {
    unique_from_domains: number;
    unique_return_paths: number;
    unique_redirect_domains: number;
    unique_headers: number;
    unique_offers?: number;
  };
  blueprint: {
    from_domain: SmartRankedItem | null;
    return_path: SmartRankedItem | null;
    redirect_domain: SmartRankedItem | null;
    tracking_domain: SmartRankedItem | null;
    vmta_type: SmartRankedItem | null;
    link_type: SmartRankedItem | null;
    encoding: SmartRankedItem | null;
    header_config: SmartHeaderConfigItem | null;
    server: SmartRankedItem | null;
    segment: SmartRankedItem | null;
    best_hour: SmartTimingBucket | null;
    best_weekday: SmartTimingBucket | null;
    top_offer?: SmartOfferItem | null;
    recommended_tags: SmartHeaderLiftRow[];
    avoid_tags: SmartHeaderLiftRow[];
  };
  insights: Array<{ kind: 'good' | 'info' | 'warn' | string; title: string; detail: string }>;
  best_from_domains: SmartRankedItem[];
  best_return_paths: SmartRankedItem[];
  best_redirect_domains: SmartRankedItem[];
  best_tracking_domains: SmartRankedItem[];
  best_headers: SmartHeaderConfigItem[];
  header_tag_lifts: SmartHeaderLiftRow[];
  best_dynamic_tags: SmartRankedItem[];
  top_offers: SmartOfferItem[];
  sending_matrix: {
    vmta_types: SmartRankedItem[];
    link_types: SmartRankedItem[];
    encodings: SmartRankedItem[];
    process_modes: SmartRankedItem[];
    body_sizes: SmartRankedItem[];
    servers: SmartRankedItem[];
    segments: SmartRankedItem[];
  };
  timing: {
    hours_utc: SmartTimingBucket[];
    weekdays: SmartTimingBucket[];
  };
  verticals_best_lists: SmartVerticalGroup[];
}

export interface OfferFinderGeoOption {
  code: string;
  name: string;
  exact_count: number;
  multi_count: number;
  direct_count: number;
  worldwide_count: number;
  total_available: number;
}

export interface OfferFinderIspOption {
  isp: string;
  default_geo: string;
  drops: number;
  sent: number;
  conversions: number;
  revenue: number;
}

export interface OfferFinderOptionsResponse {
  total_active_offers: number;
  worldwide_count: number;
  geos: OfferFinderGeoOption[];
  isps: OfferFinderIspOption[];
  networks: Array<{ id: number; name: string; platform: string; offer_count: number }>;
  verticals: Array<{ vertical: string; offer_count: number }>;
}

export interface OfferFinderPerf {
  drops: number;
  sent: number;
  delivered: number;
  bounced: number;
  opens: number;
  clicks: number;
  conversions: number;
  revenue: number;
  open_rate: number;
  click_rate: number;
  delivery_rate: number;
  bounce_rate: number;
  cvr: number;
  epc: number;
  ecpm: number;
  last_day: string;
}

export interface OfferFinderItem {
  rank: number;
  score: number;
  tier: 'proven_winner' | 'proven_elsewhere' | 'high_engagement' | 'smart_pick' | 'available';
  match_type: 'exact' | 'multi' | 'worldwide' | 'history_match';
  offer_id: number;
  external_offer_id: string;
  offer_name: string;
  network_id: number;
  network_name: string;
  network_platform: string;
  vertical: string;
  payout: number;
  currency: string;
  payout_model: string;
  geos: string[];
  excluded_geos: string[];
  is_worldwide: boolean;
  paused_in_name: boolean;
  preview_url: string;
  has_tracking_url: boolean;
  isp_perf: OfferFinderPerf;
  geo_perf: OfferFinderPerf;
  global_perf: OfferFinderPerf;
  best_isps: Array<{
    isp: string;
    revenue: number;
    conversions: number;
    clicks: number;
    delivered: number;
    ecpm: number;
  }>;
  reasons: string[];
}

export interface OfferFinderNetworkBreakdown {
  network_id: number;
  network_name: string;
  platform: string;
  total: number;
  exact: number;
  multi: number;
  worldwide: number;
  proven: number;
  top_score: number;
}

export interface OfferFinderVerticalInsight {
  vertical: string;
  vertical_key: string;
  score: number;
  isp_drops: number;
  isp_sent: number;
  isp_clicks: number;
  isp_conversions: number;
  isp_revenue: number;
  isp_ecpm: number;
  isp_ctr: number;
  global_conversions: number;
  global_revenue: number;
  global_ecpm: number;
}

export interface OfferFinderSearchResponse {
  ok: boolean;
  query: {
    geo: string;
    geo_name: string;
    isp: string;
    isp_key: string;
    scope: string;
    include_worldwide: boolean;
    exclude_paused_name: boolean;
  };
  summary: {
    total_matching: number;
    exact_geo_count: number;
    multi_geo_count: number;
    worldwide_count: number;
    history_match_count: number;
    proven_on_isp_count: number;
    proven_elsewhere_count: number;
    high_engagement_count: number;
    smart_pick_count: number;
    networks_count: number;
    top_vertical: string;
    isp_baseline: OfferFinderPerf | null;
  };
  top_recommendations: OfferFinderItem[];
  network_breakdown: OfferFinderNetworkBreakdown[];
  vertical_insights: OfferFinderVerticalInsight[];
  offers: OfferFinderItem[];
}

export interface AppSettings {
  auto_refresh_seconds: number;
  default_date_preset: string;
  cache_ttl_seconds: number;
  anomaly_bounce_threshold_pct: number;
  anomaly_delivery_floor_pct: number;
  anomaly_epc_drop_pct: number;
  include_tests_default: boolean;
}

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  last_login_at: string | null;
}

export interface SavedPreset {
  id: number;
  name: string;
  page: string;
  config: Record<string, any>;
  created_at: string;
}

export interface DBHealth {
  connected: boolean;
  latency_ms: number;
  db_user: string;
  db_name: string;
  read_only: boolean;
  total_drops: number;
  total_conversions: number;
  source_timezone: string;
  sponsor_sync_at: string | null;
  last_sync_at: string | null;
  last_error: string | null;
  cache: {
    entries: number;
    hits: number;
    misses: number;
    watermark: string;
  };
}
