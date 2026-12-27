import os from 'node:os';
import {
  buildGrafanaSimpleJsonSeries,
  buildLoggedServicesList,
  buildNetdataAllMetricsPayload,
  clampPercentage,
  computeReplicatedStorageMetrics,
  formatPrometheusResourceMetrics,
  getGpuTflopsForTier,
  selectHeavyInferenceTarget,
  type GCloudColabSessionConfig,
  type InferenceTargetEngine,
  type LoggedServiceStatus,
  type ResourceTelemetrySample,
  type ResourceTelemetrySnapshot,
} from '../kernel/cloudColabTelemetry';
import { getRamdiskMcpStatus } from './ramdiskMcpAccelerator';
import type { ParametrixSqliteStore } from './sqliteStore';

const MAX_TELEMETRY_HISTORY = 32;

export interface ResourceTelemetryTrackerState {
  llmRequestsTotal: number;
  llmTotalLatencyMs: number;
  colabReachable: boolean;
  colabLastCheckedAt: string | null;
  history: ResourceTelemetrySample[];
}

export function createResourceTelemetryTracker(): ResourceTelemetryTrackerState {
  return {
    llmRequestsTotal: 0,
    llmTotalLatencyMs: 0,
    colabReachable: false,
    colabLastCheckedAt: null,
    history: [],
  };
}

export function recordInferenceMetric(
  tracker: ResourceTelemetryTrackerState,
  latencyMs: number
): void {
  const safeLatency = Math.max(1, Math.round(Number(latencyMs) || 1));
  tracker.llmRequestsTotal += 1;
  tracker.llmTotalLatencyMs += safeLatency;
}

export function resolveGuestColabConfig(): GCloudColabSessionConfig {
  return {
    userId: 'guest-edge',
    email: 'edge@parametrix.local',
    provider: 'proprietary',
    isGoogleAccount: false,
    colabBridgeUrl: getRamdiskMcpStatus().colabBridgeUrl || '',
    gcloudRegion: 'us-west1',
    gpuTier: 't4-16gb',
    llmModel: 'qwen2.5-coder:7b',
    autoRouteHeavyLlm: true,
    autoRouteGpuCad: true,
    replicatedQuotaGb: 20,
    replicationMode: '3x-redundant-20gb',
    replicaNodes: ['sqlite-wal-local', 'gcloud-run-mirror', 'gcolab-ramdisk-shm'],
    updatedAt: new Date().toISOString(),
  };
}

export function collectResourceTelemetrySnapshot(params: {
  store: ParametrixSqliteStore;
  tracker: ResourceTelemetryTrackerState;
  colabConfig: GCloudColabSessionConfig;
  gcloudGeminiConfigured: boolean;
  recordSample?: boolean;
  shmRoot?: string;
}): ResourceTelemetrySnapshot {
  const nowIso = new Date().toISOString();
  const load = os.loadavg() as [number, number, number];
  const cpus = os.cpus();
  const cpuCores = Math.max(1, cpus.length);
  const cpuUsagePct = clampPercentage((load[0] / cpuCores) * 100);

  const ramTotalBytes = os.totalmem();
  const ramFreeBytes = os.freemem();
  const ramUsedBytes = Math.max(0, ramTotalBytes - ramFreeBytes);
  const ramUsagePct = clampPercentage(ramTotalBytes > 0 ? (ramUsedBytes / ramTotalBytes) * 100 : 0);
  const ramProcessRssBytes = process.memoryUsage().rss;

  const shm = getRamdiskMcpStatus(params.colabConfig.colabBridgeUrl || undefined, params.shmRoot);
  const storageStats = params.store.getSqliteStorageStats();
  const replicated = computeReplicatedStorageMetrics({
    sqliteBytes: storageStats.sqliteBytes,
    sqliteWalBytes: storageStats.sqliteWalBytes,
    quotaGb: params.colabConfig.replicatedQuotaGb,
  });

  const avgLatency =
    params.tracker.llmRequestsTotal > 0
      ? Math.round(params.tracker.llmTotalLatencyMs / params.tracker.llmRequestsTotal)
      : 0;

  const activeEngine: InferenceTargetEngine = selectHeavyInferenceTarget(
    params.colabConfig,
    { kind: 'llm', heavy: true },
    {
      colabReachable: params.tracker.colabReachable,
      gcloudGeminiConfigured: params.gcloudGeminiConfigured,
    }
  );

  const computeNodes = params.store.listComputeNodes();
  const poolTflops = computeNodes.reduce((sum, n) => sum + (n.active ? Number(n.tflopsEst) || 0 : 0), 0);
  const colabOnline = Boolean(params.colabConfig.colabBridgeUrl.trim()) && params.tracker.colabReachable;
  const gpuTflopsAvailable = Number(
    (poolTflops + (colabOnline ? getGpuTflopsForTier(params.colabConfig.gpuTier) : 0)).toFixed(2)
  );

  if (params.recordSample !== false) {
    params.tracker.history.push({
      ts: nowIso,
      cpuPct: cpuUsagePct,
      ramPct: ramUsagePct,
      disk20GbPct: replicated.usagePct,
      llmLatencyMs: avgLatency,
    });
    if (params.tracker.history.length > MAX_TELEMETRY_HISTORY) {
      params.tracker.history.splice(0, params.tracker.history.length - MAX_TELEMETRY_HISTORY);
    }
  }

  return {
    timestamp: nowIso,
    uptimeSec: Math.round(process.uptime()),
    cpuLoadAvg: [
      Number(load[0].toFixed(2)),
      Number(load[1].toFixed(2)),
      Number(load[2].toFixed(2)),
    ],
    cpuCores,
    cpuUsagePct,
    ramTotalBytes,
    ramUsedBytes,
    ramProcessRssBytes,
    ramUsagePct,
    shmMountLabel: shm.available ? '/dev/shm' : 'os-tmpdir',
    shmTotalMb: shm.totalMb,
    shmFreeMb: shm.freeMb,
    sqliteBytes: storageStats.sqliteBytes,
    sqliteWalBytes: storageStats.sqliteWalBytes,
    replicatedUsedBytes: replicated.usedBytes,
    replicatedQuotaBytes: replicated.quotaBytes,
    replicatedUsagePct: replicated.usagePct,
    replicaCount: params.colabConfig.replicaNodes.length,
    llmRequestsTotal: params.tracker.llmRequestsTotal,
    llmAvgLatencyMs: avgLatency,
    gpuTflopsAvailable,
    activeEngine,
    history: [...params.tracker.history],
  };
}

export function buildFullTelemetryBundle(params: {
  store: ParametrixSqliteStore;
  tracker: ResourceTelemetryTrackerState;
  authenticated: boolean;
  userId?: string;
  email?: string;
  provider?: string;
  firebaseVerified?: boolean;
  gcloudGeminiConfigured: boolean;
  recordSample?: boolean;
  shmRoot?: string;
}): {
  snapshot: ResourceTelemetrySnapshot;
  colabConfig: GCloudColabSessionConfig;
  services: LoggedServiceStatus[];
  netdata: Record<string, unknown>;
  grafana: Array<{ target: string; datapoints: Array<[number, number]> }>;
  prometheusText: string;
} {
  const email = params.email?.trim() || 'edge@parametrix.local';
  const provider = params.provider?.trim() || 'proprietary';
  const colabConfig = params.userId
    ? params.store.getOrProvisionColabConfig({ userId: params.userId, email, provider })
    : resolveGuestColabConfig();

  const snapshot = collectResourceTelemetrySnapshot({
    store: params.store,
    tracker: params.tracker,
    colabConfig,
    gcloudGeminiConfigured: params.gcloudGeminiConfigured,
    recordSample: params.recordSample,
    shmRoot: params.shmRoot,
  });

  const shm = getRamdiskMcpStatus(colabConfig.colabBridgeUrl || undefined, params.shmRoot);
  const services = buildLoggedServicesList({
    authenticated: params.authenticated,
    provider,
    email,
    firebaseVerified: Boolean(params.firebaseVerified || provider === 'google'),
    colabConfig,
    colabReachable: params.tracker.colabReachable,
    gcloudGeminiConfigured: params.gcloudGeminiConfigured,
    shmAvailable: shm.available,
    sqliteConnected: true,
  });

  return {
    snapshot,
    colabConfig,
    services,
    netdata: buildNetdataAllMetricsPayload(snapshot, services),
    grafana: buildGrafanaSimpleJsonSeries(snapshot),
    prometheusText: formatPrometheusResourceMetrics(snapshot, colabConfig),
  };
}
