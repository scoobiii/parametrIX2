import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_REPLICATED_QUOTA_BYTES,
  DEFAULT_REPLICATED_QUOTA_GB,
  buildGrafanaSimpleJsonSeries,
  buildLoggedServicesList,
  buildNetdataAllMetricsPayload,
  computeReplicatedStorageMetrics,
  formatPrometheusResourceMetrics,
  getGpuTflopsForTier,
  isGoogleEmailDomain,
  selectHeavyInferenceTarget,
} from '../src/kernel/cloudColabTelemetry';
import { buildZipArchive } from '../src/server/sqliteBackupZip';

test('isGoogleEmailDomain recognizes gmail and googlemail only', () => {
  assert.equal(isGoogleEmailDomain('engenheiro@gmail.com'), true);
  assert.equal(isGoogleEmailDomain(' Eng@GoogleMail.com '), true);
  assert.equal(isGoogleEmailDomain('eng@parametrix.local'), false);
  assert.equal(isGoogleEmailDomain('invalid'), false);
});

test('20GB replicated pool calculations & heavy inference routing', () => {
  const storage = computeReplicatedStorageMetrics({
    sqliteBytes: 512 * 1024,
    sqliteWalBytes: 512 * 1024,
    quotaGb: DEFAULT_REPLICATED_QUOTA_GB,
  });
  assert.equal(storage.quotaBytes, DEFAULT_REPLICATED_QUOTA_BYTES);
  assert.equal(storage.usedMbLabel, '1.00 MB');
  assert.equal(getGpuTflopsForTier('a100-40gb'), 312);

  assert.equal(
    selectHeavyInferenceTarget(
      { colabBridgeUrl: 'https://colab.example.com', autoRouteHeavyLlm: true, autoRouteGpuCad: true },
      { kind: 'llm', heavy: true },
      { colabReachable: true, gcloudGeminiConfigured: true }
    ),
    'gcolab-gpu'
  );
  assert.equal(
    selectHeavyInferenceTarget(
      { colabBridgeUrl: '', autoRouteHeavyLlm: true, autoRouteGpuCad: true },
      { kind: 'llm', heavy: true },
      { colabReachable: false, gcloudGeminiConfigured: true }
    ),
    'gcloud-vertex'
  );
});

test('ZIP archive & Netdata/Grafana/Prometheus formatters emit valid artifacts', () => {
  const zip = buildZipArchive([
    { name: 'manifest.json', data: '{"format":"parametrix-sqlite-portable-v1"}' },
  ]);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);

  const snapshot = {
    timestamp: '2026-12-01T17:00:00.000Z',
    uptimeSec: 120,
    cpuLoadAvg: [0.4, 0.3, 0.2] as [number, number, number],
    cpuCores: 4,
    cpuUsagePct: 10,
    ramTotalBytes: 8_000_000_000,
    ramUsedBytes: 2_000_000_000,
    ramProcessRssBytes: 120_000_000,
    ramUsagePct: 25,
    shmMountLabel: '/dev/shm',
    shmTotalMb: 2048,
    shmFreeMb: 1800,
    sqliteBytes: 100_000,
    sqliteWalBytes: 4096,
    replicatedUsedBytes: 104_096,
    replicatedQuotaBytes: DEFAULT_REPLICATED_QUOTA_BYTES,
    replicatedUsagePct: 0.01,
    replicaCount: 3,
    llmRequestsTotal: 2,
    llmAvgLatencyMs: 42,
    gpuTflopsAvailable: 65,
    activeEngine: 'gcolab-gpu' as const,
    history: [],
  };

  const prom = formatPrometheusResourceMetrics(snapshot);
  assert.match(prom, /parametrix_replicated_quota_bytes 21474836480/);
  const services = buildLoggedServicesList({
    authenticated: true,
    provider: 'google',
    email: 'sobrinhosj@gmail.com',
    firebaseVerified: true,
    colabConfig: {
      userId: 'u1',
      email: 'sobrinhosj@gmail.com',
      provider: 'google',
      isGoogleAccount: true,
      colabBridgeUrl: 'https://colab.example.com',
      gcloudRegion: 'us-west1',
      gpuTier: 't4-16gb',
      llmModel: 'qwen2.5-coder:7b',
      autoRouteHeavyLlm: true,
      autoRouteGpuCad: true,
      replicatedQuotaGb: 20,
      replicationMode: '3x-redundant-20gb',
      replicaNodes: ['sqlite-wal-local', 'gcloud-run-mirror', 'gcolab-ramdisk-shm'],
      updatedAt: '2026-12-01T17:00:00.000Z',
    },
    colabReachable: true,
    gcloudGeminiConfigured: true,
    shmAvailable: true,
    sqliteConnected: true,
  });
  const netdata = buildNetdataAllMetricsPayload(snapshot, services);
  assert.equal(netdata.services_online, 6);
  const grafana = buildGrafanaSimpleJsonSeries(snapshot);
  assert.equal(grafana.length, 4);
});
