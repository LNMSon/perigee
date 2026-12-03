export type Maybe = number | null;
export interface Source {
  source: "cad" | "sentry" | "sbdb" | "horizons";
  target: string | null;
  status: "verified" | "archived" | "unavailable";
  clock: string | null;
  sha256: string | null;
  version: string | null;
  url: string | null;
  reason: string | null;
}
export interface Orbit {
  des: string;
  orbit_class: string;
  e: Maybe;
  a: Maybe;
  q: Maybe;
  i: Maybe;
  moid_au: Maybe;
  moid_ld: Maybe;
  condition: Maybe;
  arc_days: Maybe;
  n_obs: Maybe;
  first_obs: string | null;
  last_obs: string | null;
  solution_time: string | null;
  pha: boolean | null;
  albedo: Maybe;
  rotation_h: Maybe;
  spectral: string | null;
  diameter_km: Maybe;
}
export interface AI {
  cluster: string;
  percentile: number;
  isolation: number;
}
export interface Priority {
  total: number;
  tier: 1 | 2 | 3 | 4;
  components: {
    proximity: number;
    size: number;
    uncertainty: number;
    evidence: number;
    anomaly: number;
  };
  reasons: string[];
}
export interface Encounter {
  id: string;
  des: string;
  fullname: string | null;
  orbit_id: string;
  jd: number;
  cd: string;
  au: number;
  km: number;
  ld: number;
  min_au: number;
  max_au: number;
  min_km: number;
  max_km: number;
  min_ld: number;
  max_ld: number;
  corridor_km: number;
  v_rel: Maybe;
  v_inf: Maybe;
  t_sigma_f: string | null;
  h: Maybe;
  diameter_km: Maybe;
  diameter_sigma_km: Maybe;
  h_diameters_km: [Maybe, Maybe, Maybe];
  within_7d: boolean;
  sbdb: Orbit | null;
  sentry: boolean | null;
  ai: AI | null;
  priority: Priority;
}
export interface Snapshot {
  schema: 1;
  mode: "historical" | "operational";
  scope: string;
  window_jd_tdb: [number, number];
  sources: Source[];
  encounters: Encounter[];
}
export type XYZ = [number, number, number];
export interface Sample {
  jd: number;
  tdb: string;
  xyz_km: XYZ;
  velocity_km_s: XYZ | null;
}
export interface Track {
  id: string;
  des: string;
  frame: string;
  hours: 1 | 6;
  samples: Sample[];
  six_hour_jds: number[];
  closest_six_hour_jd: number;
  sample_minus_cad_km: number;
}
export interface Trajectories {
  schema: 1;
  tracks: Track[];
  gaps: { id: string; reason: string }[];
}
export interface SentryEntry {
  des: string;
  fullname: string | null;
  years: string | null;
  last_obs: string | null;
  ps_cum: Maybe;
  ts_max: Maybe;
  ip: Maybe;
  h: Maybe;
  diameter: Maybe;
  n_imp: Maybe;
}
export interface Watchlist {
  schema: 1;
  count: Maybe;
  entries: SentryEntry[];
}
export interface Alert {
  source: "cad" | "sentry";
  kind: string;
  id: string;
  before: Maybe;
  after: Maybe;
  previous_clock: string;
  clock: string;
}
export interface Alerts {
  schema: 1;
  changes: Alert[];
  history: Alert[];
}
export interface CadBaselineRow {
  id: string;
  des: string;
  jd: number;
  ld: number;
  tier: number;
  uncertainty_min: Maybe;
}
export type SentryBaselineRow = Pick<
  SentryEntry,
  "des" | "ip" | "ps_cum" | "ts_max"
>;
export interface Baseline<R, W> {
  scope: string;
  clock: string;
  rows: R[];
  window: W;
}
export interface RiskHistory {
  schema: 1;
  baselines: {
    cad?: Baseline<CadBaselineRow, [number, number]>;
    sentry?: Baseline<SentryBaselineRow, null>;
  };
  alerts: Alert[];
}
export interface Receipt {
  source: "cad";
  version: string;
  url: string;
  bytes: number;
  byte_cap: number;
  months: 60;
  count: number;
  checked: number;
  retrieved_utc: string;
  http_date: string | null;
  etag: string | null;
  modified: string | null;
  sha256: string;
  params: {
    body: string;
    "date-min": string;
    "date-max": string;
    diameter: string;
    "dist-max": string;
    fullname: string;
    nea: string;
    sort: string;
  };
}
export type Feature =
  | "log10_ld"
  | "log10_corridor_fraction"
  | "relative_km_s"
  | "infinity_km_s"
  | "absolute_mag"
  | "log10_energy_J"
  | "uncertainty_minutes";
export interface TrainedReport {
  schema: 1;
  status: "trained";
  receipt: Receipt;
  features: Feature[];
  coverage: Record<Feature, number>;
  censored: number;
  zero_corridor: number;
  train: number;
  evaluation: number;
  first_evaluation_jd: number;
  bic: Record<"4" | "5" | "6", number>;
  k: number;
  silhouette: number;
  davies_bouldin: number;
  labels: string[];
  embedding: {
    method: "UMAP" | "PCA";
    points: number;
    fit_and_repeat_transform_s: number;
    bytes: number;
  };
  scoring: { seconds_64: number; bytes: number; sha256: string };
  benchmarks: {
    id: string;
    ld: number;
    cluster: string;
    percentile: number;
    priority: number;
  }[];
  sensitivity: {
    p: number;
    spearman: number;
    tier12_retention: Maybe;
    reference_tier12: number;
  }[];
  top_anomaly: { id: string; raw: number };
  proximity_baseline_rank_correlation: number;
}
export type ModelReport = TrainedReport | { schema: 1; status: "untrained" };
export interface PublicationFiles {
  "snapshot.json": Snapshot;
  "trajectories.json": Trajectories;
  "sentry_watchlist.json": Watchlist;
  "risk_alerts.json": Alerts;
  "risk_history.json": RiskHistory;
  "ai_model_report.json": ModelReport;
}
/** Display consumers never receive the publisher's full revision baseline. */
export type BundleFiles = Omit<PublicationFiles, "risk_history.json">;
export interface Manifest {
  schema: 1;
  files: { [K in keyof PublicationFiles]: { bytes: number; sha256: string } };
}
