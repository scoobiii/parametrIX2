export type GColabGpuTier = 'cpu-edge' | 't4-16gb' | 'l4-24gb' | 'a100-40gb';

export type InferenceTargetEngine = 'gcolab-gpu' | 'gcloud-vertex' | 'local-qwen-cpu';

export interface GCloudColabSessionConfig {
  userId: string;
  email: string;
  provider: string;
  isGoogleAccount: boolean;
  colabBridgeUrl: string;
  gcloudRegion: string;
  gpuTier: GColabGpuTier;
  llmModel: string;
  autoRouteHeavyLlm: boolean;
  autoRouteGpuCad: boolean;
  replicatedQuotaGb: number;
  replicationMode: '3x-redundant-20gb';
  replicaNodes: string[];
  updatedAt: string;
}

export interface LoggedServiceStatus {
  id: string;
  label: string;
  category: 'auth' | 'storage' | 'compute' | 'observability';
  connected: boolean;
  statusLabel: string;
  detail: string;
}

export interface ResourceTelemetrySample {
  ts: string;
  cpuPct: number;
  ramPct: number;
  disk20GbPct: number;
  llmLatencyMs: number;
}

export interface ResourceTelemetrySnapshot {
  timestamp: string;
  uptimeSec: number;
  cpuLoadAvg: [number, number, number];
  cpuCores: number;
  cpuUsagePct: number;
  ramTotalBytes: number;
  ramUsedBytes: number;
  ramProcessRssBytes: number;
  ramUsagePct: number;
  shmMountLabel: string;
  shmTotalMb: number;
  shmFreeMb: number;
  sqliteBytes: number;
  sqliteWalBytes: number;
  replicatedUsedBytes: number;
  replicatedQuotaBytes: number;
  replicatedUsagePct: number;
  replicaCount: number;
  llmRequestsTotal: number;
  llmAvgLatencyMs: number;
  gpuTflopsAvailable: number;
  activeEngine: InferenceTargetEngine;
  history: ResourceTelemetrySample[];
}

export const DEFAULT_REPLICATED_QUOTA_GB = 20;
export const DEFAULT_REPLICATED_QUOTA_BYTES = DEFAULT_REPLICATED_QUOTA_GB * 1024 * 1024 * 1024;
export const DEFAULT_REPLICA_NODES = [
  'sqlite-wal-local',
  'gcloud-run-mirror',
  'gcolab-ramdisk-shm',
] as const;

const GPU_TFLOPS_BY_TIER: Record<GColabGpuTier, number> = {
  'cpu-edge': 2.4,
  't4-16gb': 65.0,
  'l4-24gb': 121.0,
  'a100-40gb': 312.0,
};

export function isGoogleEmailDomain(email: string): boolean {
  const cleaned = String(email || '').trim().toLowerCase();
  const atIdx = cleaned.lastIndexOf('@');
  if (atIdx <= 0) return false;
  const domain = cleaned.slice(atIdx + 1);
  return domain === 'gmail.com' || domain === 'googlemail.com';
}

export function getGpuTflopsForTier(tier: GColabGpuTier): number {
  return GPU_TFLOPS_BY_TIER[tier] ?? GPU_TFLOPS_BY_TIER['cpu-edge'];
}

export function normalizeGColabGpuTier(raw?: string): GColabGpuTier {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'l4-24gb' || value === 'a100-40gb' || value === 'cpu-edge' || value === 't4-16gb') {
    return value;
  }
  return 't4-16gb';
}

export function clampPercentage(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(Math.max(0, Math.min(100, value)).toFixed(2));
}

export function computeReplicatedStorageMetrics(params: {
  sqliteBytes: number;
  sqliteWalBytes: number;
  extraArtifactBytes?: number;
  quotaGb?: number;
}): {
  usedBytes: number;
  quotaBytes: number;
  usagePct: number;
  usedMbLabel: string;
  quotaGbLabel: string;
} {
  const safeSqlite = Math.max(0, Number(params.sqliteBytes) || 0);
  const safeWal = Math.max(0, Number(params.sqliteWalBytes) || 0);
  const safeExtra = Math.max(0, Number(params.extraArtifactBytes) || 0);
  const quotaGb = Math.max(1, Number(params.quotaGb) || DEFAULT_REPLICATED_QUOTA_GB);
  const quotaBytes = quotaGb * 1024 * 1024 * 1024;
  const usedBytes = safeSqlite + safeWal + safeExtra;
  const usagePct = clampPercentage((usedBytes / quotaBytes) * 100);
  const usedMb = usedBytes / (1024 * 1024);
  return {
    usedBytes,
    quotaBytes,
    usagePct,
    usedMbLabel: `${usedMb.toFixed(2)} MB`,
    quotaGbLabel: `${quotaGb} GB`,
  };
}

export function selectHeavyInferenceTarget(
  config: Pick<
    GCloudColabSessionConfig,
    'colabBridgeUrl' | 'autoRouteHeavyLlm' | 'autoRouteGpuCad'
  >,
  workload: { kind: 'llm' | 'cad-gpu' | 'fea'; heavy: boolean },
  capabilities: { colabReachable: boolean; gcloudGeminiConfigured: boolean }
): InferenceTargetEngine {
  const hasBridge = Boolean(config.colabBridgeUrl.trim());
  const wantsColab =
    workload.kind === 'llm' ? config.autoRouteHeavyLlm : config.autoRouteGpuCad;

  if (workload.heavy && hasBridge && capabilities.colabReachable && wantsColab) {
    return 'gcolab-gpu';
  }
  if (workload.heavy && capabilities.gcloudGeminiConfigured && config.autoRouteHeavyLlm) {
    return 'gcloud-vertex';
  }
  return 'local-qwen-cpu';
}

export function buildLoggedServicesList(params: {
  authenticated: boolean;
  provider: string;
  email: string;
  firebaseVerified: boolean;
  colabConfig: GCloudColabSessionConfig;
  colabReachable: boolean;
  gcloudGeminiConfigured: boolean;
  shmAvailable: boolean;
  sqliteConnected: boolean;
}): LoggedServiceStatus[] {
  const googleLinked = params.firebaseVerified || isGoogleEmailDomain(params.email) || params.provider === 'google';
  return [
    {
      id: 'sqlite-wal',
      label: 'SQLite WAL Local',
      category: 'storage',
      connected: params.sqliteConnected,
      statusLabel: params.sqliteConnected ? 'ONLINE (WAL)' : 'OFFLINE',
      detail: 'Persistência primária transacional e histórico local',
    },
    {
      id: 'auth-hmac',
      label: 'Sessão Auth HMAC-SHA256',
      category: 'auth',
      connected: params.authenticated,
      statusLabel: params.authenticated ? `LOGADO (${params.provider.toUpperCase()})` : 'ANÔNIMO',
      detail: params.authenticated ? params.email : 'Aguardando login SQLite ou Google',
    },
    {
      id: 'google-session',
      label: 'Conta Google / Firebase',
      category: 'auth',
      connected: googleLinked && params.authenticated,
      statusLabel: params.firebaseVerified
        ? 'FIREBASE RS256'
        : googleLinked && params.authenticated
          ? 'E-MAIL GOOGLE VINCULADO'
          : 'OPCIONAL',
      detail: params.firebaseVerified
        ? 'Sincronia Firestore + Google Drive autorizada'
        : 'Replicação SQLite ativa; login Google popup opcional',
    },
    {
      id: 'gcolab-gpu',
      label: 'Google Colab GPU Bridge',
      category: 'compute',
      connected: Boolean(params.colabConfig.colabBridgeUrl) && params.colabReachable,
      statusLabel: params.colabConfig.colabBridgeUrl
        ? params.colabReachable
          ? `ATIVO (${params.colabConfig.gpuTier.toUpperCase()})`
          : 'BRIDGE AGUARDANDO PING'
        : `RESERVADO (${params.colabConfig.gpuTier.toUpperCase()})`,
      detail: `Inferência pesada + aceleração GPU · Pool ${params.colabConfig.replicatedQuotaGb} GB`,
    },
    {
      id: 'gcloud-llm',
      label: 'Google Cloud (Run / Gemini)',
      category: 'compute',
      connected: params.gcloudGeminiConfigured,
      statusLabel: params.gcloudGeminiConfigured
        ? `ONLINE (${params.colabConfig.gcloudRegion})`
        : `EDGE (${params.colabConfig.gcloudRegion})`,
      detail: params.gcloudGeminiConfigured
        ? `Roteamento pesado (${params.colabConfig.llmModel})`
        : 'Configure GEMINI_API_KEY ou Bridge Colab para offload remoto',
    },
    {
      id: 'ramdisk-shm',
      label: 'Ramdisk /dev/shm + Prometheus',
      category: 'observability',
      connected: params.shmAvailable,
      statusLabel: params.shmAvailable ? 'NETDATA / PROMETHEUS ATIVO' : 'TMPFS FALLBACK',
      detail: 'Exposição /metrics e feeds Netdata/Grafana em tempo real',
    },
  ];
}

export function formatPrometheusResourceMetrics(
  snapshot: ResourceTelemetrySnapshot,
  _colabConfig?: Pick<GCloudColabSessionConfig, 'gpuTier' | 'replicatedQuotaGb'>
): string {
  const gpuTflops = snapshot.gpuTflopsAvailable;

  return [
    '# HELP parametrix_cpu_usage_percent Estimated host CPU load percentage',
    '# TYPE parametrix_cpu_usage_percent gauge',
    `parametrix_cpu_usage_percent ${snapshot.cpuUsagePct}`,
    '# HELP parametrix_ram_used_bytes Host RAM currently used in bytes',
    '# TYPE parametrix_ram_used_bytes gauge',
    `parametrix_ram_used_bytes ${snapshot.ramUsedBytes}`,
    '# HELP parametrix_process_rss_bytes Node.js ParametrIX process RSS memory in bytes',
    '# TYPE parametrix_process_rss_bytes gauge',
    `parametrix_process_rss_bytes ${snapshot.ramProcessRssBytes}`,
    '# HELP parametrix_sqlite_db_bytes Primary SQLite + WAL storage size in bytes',
    '# TYPE parametrix_sqlite_db_bytes gauge',
    `parametrix_sqlite_db_bytes ${snapshot.sqliteBytes + snapshot.sqliteWalBytes}`,
    '# HELP parametrix_replicated_quota_bytes Replicated redundant GCloud/GColab/SQLite quota in bytes',
    '# TYPE parametrix_replicated_quota_bytes gauge',
    `parametrix_replicated_quota_bytes ${snapshot.replicatedQuotaBytes}`,
    '# HELP parametrix_replicated_used_bytes Replicated storage currently used in bytes',
    '# TYPE parametrix_replicated_used_bytes gauge',
    `parametrix_replicated_used_bytes ${snapshot.replicatedUsedBytes}`,
    '# HELP parametrix_replicated_nodes_total Number of active redundant replication targets',
    '# TYPE parametrix_replicated_nodes_total gauge',
    `parametrix_replicated_nodes_total ${snapshot.replicaCount}`,
    '# HELP parametrix_gpu_tflops_total Configured GPU acceleration pool capacity in TFLOPs',
    '# TYPE parametrix_gpu_tflops_total gauge',
    `parametrix_gpu_tflops_total ${gpuTflops}`,
    '# HELP parametrix_llm_requests_total Total heavy LLM/CAD inference requests dispatched',
    '# TYPE parametrix_llm_requests_total counter',
    `parametrix_llm_requests_total ${snapshot.llmRequestsTotal}`,
    '# HELP parametrix_llm_latency_ms Average LLM/GPU inference dispatch latency in milliseconds',
    '# TYPE parametrix_llm_latency_ms gauge',
    `parametrix_llm_latency_ms ${snapshot.llmAvgLatencyMs}`,
  ].join('\n');
}

export function buildNetdataAllMetricsPayload(
  snapshot: ResourceTelemetrySnapshot,
  services: LoggedServiceStatus[]
): Record<string, unknown> {
  return {
    api: 1,
    hostname: 'parametrix-gcloud-node',
    os: 'linux',
    update_every: 5,
    timestamp: snapshot.timestamp,
    charts: {
      'system.cpu': {
        units: 'percentage',
        dimensions: {
          used: snapshot.cpuUsagePct,
          idle: Number(Math.max(0, 100 - snapshot.cpuUsagePct).toFixed(2)),
        },
      },
      'system.ram': {
        units: 'bytes',
        dimensions: {
          used: snapshot.ramUsedBytes,
          process_rss: snapshot.ramProcessRssBytes,
          total: snapshot.ramTotalBytes,
        },
      },
      'parametrix.sqlite_replicated_20gb': {
        units: 'bytes',
        dimensions: {
          used: snapshot.replicatedUsedBytes,
          quota_20gb: snapshot.replicatedQuotaBytes,
          sqlite_primary: snapshot.sqliteBytes,
          sqlite_wal: snapshot.sqliteWalBytes,
        },
      },
      'parametrix.gpu_llm': {
        units: 'tflops_ms',
        dimensions: {
          gpu_tflops: snapshot.gpuTflopsAvailable,
          llm_latency_ms: snapshot.llmAvgLatencyMs,
          llm_requests: snapshot.llmRequestsTotal,
        },
      },
    },
    services_online: services.filter((s) => s.connected).length,
    services_total: services.length,
  };
}

export function buildGrafanaSimpleJsonSeries(snapshot: ResourceTelemetrySnapshot): Array<{
  target: string;
  datapoints: Array<[number, number]>;
}> {
  const samples =
    snapshot.history.length > 0
      ? snapshot.history
      : [
          {
            ts: snapshot.timestamp,
            cpuPct: snapshot.cpuUsagePct,
            ramPct: snapshot.ramUsagePct,
            disk20GbPct: snapshot.replicatedUsagePct,
            llmLatencyMs: snapshot.llmAvgLatencyMs,
          },
        ];

  const toEpoch = (iso: string) => {
    const parsed = Date.parse(iso);
    return Number.isFinite(parsed) ? parsed : Date.now();
  };

  return [
    {
      target: 'parametrix_cpu_usage_percent',
      datapoints: samples.map((s) => [s.cpuPct, toEpoch(s.ts)]),
    },
    {
      target: 'parametrix_ram_usage_percent',
      datapoints: samples.map((s) => [s.ramPct, toEpoch(s.ts)]),
    },
    {
      target: 'parametrix_replicated_20gb_usage_percent',
      datapoints: samples.map((s) => [s.disk20GbPct, toEpoch(s.ts)]),
    },
    {
      target: 'parametrix_llm_latency_ms',
      datapoints: samples.map((s) => [s.llmLatencyMs, toEpoch(s.ts)]),
    },
  ];
}
