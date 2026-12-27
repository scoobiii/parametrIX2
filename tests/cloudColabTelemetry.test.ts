import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_REPLICATED_QUOTA_BYTES,
  buildGrafanaSimpleJsonSeries,
  buildLoggedServicesList,
  buildNetdataAllMetricsPayload,
  clampPercentage,
  computeReplicatedStorageMetrics,
  formatPrometheusResourceMetrics,
  getGpuTflopsForTier,
  isGoogleEmailDomain,
  normalizeGColabGpuTier,
  selectHeavyInferenceTarget,
  type GCloudColabSessionConfig,
  type ResourceTelemetrySnapshot,
} from '../src/kernel/cloudColabTelemetry';
import { setColabBridgeUrl } from '../src/server/ramdiskMcpAccelerator';
import {
  buildFullTelemetryBundle,
  collectResourceTelemetrySnapshot,
  createResourceTelemetryTracker,
  recordInferenceMetric,
  resolveGuestColabConfig,
} from '../src/server/resourceTelemetryService';
import { buildZipArchive, computeCrc32 } from '../src/server/sqliteBackupZip';
import { ParametrixSqliteStore, verifyPasswordHash } from '../src/server/sqliteStore';

describe('cloudColabTelemetry kernel', () => {
  it('detects Google email domains and normalizes GPU tiers & percentages', () => {
    expect(isGoogleEmailDomain('sobrinhosj@gmail.com')).toBe(true);
    expect(isGoogleEmailDomain('user@googlemail.com')).toBe(true);
    expect(isGoogleEmailDomain('eng@parametrix.dev')).toBe(false);
    expect(isGoogleEmailDomain('no-at')).toBe(false);
    expect(isGoogleEmailDomain('')).toBe(false);

    expect(normalizeGColabGpuTier('l4-24gb')).toBe('l4-24gb');
    expect(normalizeGColabGpuTier('A100-40GB')).toBe('a100-40gb');
    expect(normalizeGColabGpuTier('cpu-edge')).toBe('cpu-edge');
    expect(normalizeGColabGpuTier('t4-16gb')).toBe('t4-16gb');
    expect(normalizeGColabGpuTier('unknown')).toBe('t4-16gb');
    expect(normalizeGColabGpuTier()).toBe('t4-16gb');

    expect(getGpuTflopsForTier('a100-40gb')).toBe(312);
    expect(getGpuTflopsForTier('unknown' as 't4-16gb')).toBe(2.4);

    expect(clampPercentage(NaN)).toBe(0);
    expect(clampPercentage(-5)).toBe(0);
    expect(clampPercentage(142)).toBe(100);
    expect(clampPercentage(42.126)).toBe(42.13);
  });

  it('computes 20GB replicated storage metrics and heavy inference routing targets', () => {
    const stats = computeReplicatedStorageMetrics({
      sqliteBytes: 1024 * 1024,
      sqliteWalBytes: 0,
      extraArtifactBytes: 1024 * 1024,
      quotaGb: 20,
    });
    expect(stats.quotaBytes).toBe(DEFAULT_REPLICATED_QUOTA_BYTES);
    expect(stats.usedBytes).toBe(2 * 1024 * 1024);
    expect(stats.quotaGbLabel).toBe('20 GB');

    const defaults = computeReplicatedStorageMetrics({
      sqliteBytes: -1,
      sqliteWalBytes: NaN,
      extraArtifactBytes: NaN,
      quotaGb: 0,
    });
    expect(defaults.usedBytes).toBe(0);
    expect(defaults.quotaBytes).toBe(DEFAULT_REPLICATED_QUOTA_BYTES);

    expect(
      selectHeavyInferenceTarget(
        { colabBridgeUrl: 'https://colab.ngrok.app', autoRouteHeavyLlm: true, autoRouteGpuCad: true },
        { kind: 'llm', heavy: true },
        { colabReachable: true, gcloudGeminiConfigured: true }
      )
    ).toBe('gcolab-gpu');

    expect(
      selectHeavyInferenceTarget(
        { colabBridgeUrl: 'https://colab.ngrok.app', autoRouteHeavyLlm: false, autoRouteGpuCad: true },
        { kind: 'cad-gpu', heavy: true },
        { colabReachable: true, gcloudGeminiConfigured: false }
      )
    ).toBe('gcolab-gpu');

    expect(
      selectHeavyInferenceTarget(
        { colabBridgeUrl: '', autoRouteHeavyLlm: true, autoRouteGpuCad: false },
        { kind: 'llm', heavy: true },
        { colabReachable: false, gcloudGeminiConfigured: true }
      )
    ).toBe('gcloud-vertex');

    expect(
      selectHeavyInferenceTarget(
        { colabBridgeUrl: '', autoRouteHeavyLlm: false, autoRouteGpuCad: false },
        { kind: 'fea', heavy: false },
        { colabReachable: false, gcloudGeminiConfigured: true }
      )
    ).toBe('local-qwen-cpu');
  });

  it('builds logged services, Prometheus metrics, Netdata payload, and Grafana series', () => {
    const colabConfig: GCloudColabSessionConfig = {
      userId: 'usr-1',
      email: 'sobrinhosj@gmail.com',
      provider: 'google',
      isGoogleAccount: true,
      colabBridgeUrl: 'https://colab.example.com',
      gcloudRegion: 'us-west1',
      gpuTier: 'l4-24gb',
      llmModel: 'qwen2.5-coder:7b',
      autoRouteHeavyLlm: true,
      autoRouteGpuCad: true,
      replicatedQuotaGb: 20,
      replicationMode: '3x-redundant-20gb',
      replicaNodes: ['sqlite-wal-local', 'gcloud-run-mirror', 'gcolab-ramdisk-shm'],
      updatedAt: '2026-12-01T17:00:00.000Z',
    };

    const servicesActive = buildLoggedServicesList({
      authenticated: true,
      provider: 'google',
      email: 'sobrinhosj@gmail.com',
      firebaseVerified: true,
      colabConfig,
      colabReachable: true,
      gcloudGeminiConfigured: true,
      shmAvailable: true,
      sqliteConnected: true,
    });
    expect(servicesActive.every((s) => s.connected)).toBe(true);

    const servicesOffline = buildLoggedServicesList({
      authenticated: true,
      provider: 'proprietary',
      email: 'eng@gmail.com',
      firebaseVerified: false,
      colabConfig: { ...colabConfig, colabBridgeUrl: '' },
      colabReachable: false,
      gcloudGeminiConfigured: false,
      shmAvailable: false,
      sqliteConnected: false,
    });
    expect(servicesOffline.find((s) => s.id === 'google-session')?.statusLabel).toBe(
      'E-MAIL GOOGLE VINCULADO'
    );

    const servicesAnon = buildLoggedServicesList({
      authenticated: false,
      provider: 'proprietary',
      email: 'anon@local.dev',
      firebaseVerified: false,
      colabConfig: { ...colabConfig, colabBridgeUrl: 'https://pending.example.com' },
      colabReachable: false,
      gcloudGeminiConfigured: false,
      shmAvailable: false,
      sqliteConnected: true,
    });
    expect(servicesAnon.find((s) => s.id === 'gcolab-gpu')?.statusLabel).toBe(
      'BRIDGE AGUARDANDO PING'
    );
    expect(servicesAnon.find((s) => s.id === 'google-session')?.statusLabel).toBe('OPCIONAL');

    const snapshot: ResourceTelemetrySnapshot = {
      timestamp: '2026-12-01T17:00:00.000Z',
      uptimeSec: 55,
      cpuLoadAvg: [0.5, 0.4, 0.3],
      cpuCores: 4,
      cpuUsagePct: 12.5,
      ramTotalBytes: 8_000_000_000,
      ramUsedBytes: 2_500_000_000,
      ramProcessRssBytes: 150_000_000,
      ramUsagePct: 31.25,
      shmMountLabel: '/dev/shm',
      shmTotalMb: 2048,
      shmFreeMb: 1900,
      sqliteBytes: 50_000,
      sqliteWalBytes: 4096,
      replicatedUsedBytes: 54_096,
      replicatedQuotaBytes: DEFAULT_REPLICATED_QUOTA_BYTES,
      replicatedUsagePct: 0.01,
      replicaCount: 3,
      llmRequestsTotal: 1,
      llmAvgLatencyMs: 25,
      gpuTflopsAvailable: 121,
      activeEngine: 'gcolab-gpu',
      history: [],
    };

    const prom = formatPrometheusResourceMetrics(snapshot, colabConfig);
    expect(prom).toContain('parametrix_replicated_quota_bytes 21474836480');
    expect(formatPrometheusResourceMetrics(snapshot)).toContain('parametrix_gpu_tflops_total 121');

    const netdata = buildNetdataAllMetricsPayload(snapshot, servicesActive);
    expect(netdata.services_online).toBe(6);

    const seriesEmptyHistory = buildGrafanaSimpleJsonSeries(snapshot);
    expect(seriesEmptyHistory[0].datapoints.length).toBe(1);

    const seriesWithHistory = buildGrafanaSimpleJsonSeries({
      ...snapshot,
      history: [
        { ts: 'not-a-date', cpuPct: 10, ramPct: 20, disk20GbPct: 1, llmLatencyMs: 5 },
        { ts: '2026-12-01T17:00:05.000Z', cpuPct: 15, ramPct: 22, disk20GbPct: 1, llmLatencyMs: 8 },
      ],
    });
    expect(seriesWithHistory[0].datapoints.length).toBe(2);
  });
});

describe('sqliteBackupZip', () => {
  it('builds a valid DEFLATE ZIP buffer from string and binary entries', () => {
    const rawText = JSON.stringify({ ok: true, items: [1, 2, 3] });
    const rawBin = Buffer.from([1, 2, 3, 4, 5, 6]);
    const zip = buildZipArchive(
      [
        { name: '/manifest.json', data: rawText },
        { name: 'payload.bin', data: rawBin },
      ],
      new Date('2026-12-01T12:00:00Z')
    );

    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    expect(computeCrc32(Buffer.from('123456789'))).toBe(0xcbf43926);

    // Decompress first entry payload directly from Local File Header offsets
    const nameLen = zip.readUInt16LE(26);
    const compLen = zip.readUInt32LE(18);
    const compressed = zip.subarray(30 + nameLen, 30 + nameLen + compLen);
    expect(zlib.inflateRawSync(compressed).toString('utf8')).toBe(rawText);
  });
});

describe('sqliteStore security + 20GB Colab config + resourceTelemetryService', () => {
  it('supports per-user salted scrypt and legacy password verification + HTTP login guard', () => {
    const legacyHash = crypto
      .scryptSync('legacy-pass', 'parametrix_vuc_local_salt_v1', 32)
      .toString('hex');
    expect(verifyPasswordHash('legacy-pass', legacyHash)).toBe(true);
    expect(verifyPasswordHash('wrong-pass', legacyHash)).toBe(false);
    expect(verifyPasswordHash('anything', '')).toBe(false);
    expect(verifyPasswordHash('anything', 'scrypt2:bad')).toBe(false);
    expect(verifyPasswordHash('anything', 'scrypt2::abc')).toBe(false);

    const store = new ParametrixSqliteStore(':memory:');
    const gUser = store.loginOrRegister({
      email: 'sobrinhosj@gmail.com',
      displayName: 'Sobrinho',
      provider: 'google',
      role: 'client',
    });

    expect(() =>
      store.loginOrRegister({
        email: 'sobrinhosj@gmail.com',
        provider: 'proprietary',
        enforcePasswordOnExisting: true,
      })
    ).toThrow('Conta vinculada ao Google');

    const pUser = store.loginOrRegister({
      email: 'secure@parametrix.dev',
      provider: 'proprietary',
      password: 'my-strong-password',
      enforcePasswordOnExisting: true,
    });
    expect(pUser.email).toBe('secure@parametrix.dev');

    const pUserRelogin = store.loginOrRegister({
      email: 'secure@parametrix.dev',
      provider: 'email',
      password: 'my-strong-password',
      enforcePasswordOnExisting: true,
    });
    expect(pUserRelogin.id).toBe(pUser.id);

    expect(() =>
      store.loginOrRegister({
        email: 'secure@parametrix.dev',
        provider: 'proprietary',
        enforcePasswordOnExisting: true,
      })
    ).toThrow('Senha obrigatória');

    // @handle + password registration and lookup by @handle
    const handleUser = store.loginOrRegister({
      email: '@pilot_vuc',
      provider: 'proprietary',
      password: 'handle-pass-123',
      enforcePasswordOnExisting: true,
    });
    expect(handleUser.handleAt).toBe('@pilot_vuc');
    expect(handleUser.email).toBe('pilot_vuc@local.parametrix');
    const handleRelogin = store.loginOrRegister({
      email: '@pilot_vuc',
      provider: 'proprietary',
      password: 'handle-pass-123',
      enforcePasswordOnExisting: true,
    });
    expect(handleRelogin.id).toBe(handleUser.id);
    expect(() =>
      store.loginOrRegister({
        email: '@pilot_vuc',
        provider: 'proprietary',
        password: 'wrong-password',
        enforcePasswordOnExisting: true,
      })
    ).toThrow('Senha incorreta');

    // Update & malformed replica_nodes_json fallback
    store.db
      .prepare('UPDATE colab_gcloud_configs SET replica_nodes_json = ? WHERE user_id = ?')
      .run('{broken', gUser.id);
    const cfg = store.getOrProvisionColabConfig({
      userId: gUser.id,
      email: gUser.email,
      provider: 'google',
    });
    expect(cfg.replicaNodes.length).toBe(3);

    store.db
      .prepare('UPDATE colab_gcloud_configs SET replica_nodes_json = ? WHERE user_id = ?')
      .run('[]', gUser.id);
    expect(
      store.getOrProvisionColabConfig({ userId: gUser.id, email: gUser.email, provider: 'google' })
        .replicaNodes.length
    ).toBe(3);

    const updated = store.updateColabConfig(gUser.id, gUser.email, 'google', {
      colabBridgeUrl: 'https://colab-gpu.example.com',
      gcloudRegion: 'southamerica-east1',
      gpuTier: 'a100-40gb',
      llmModel: 'qwen2.5-coder:14b',
      autoRouteHeavyLlm: false,
      autoRouteGpuCad: true,
      replicatedQuotaGb: 40,
    });
    expect(updated.gpuTier).toBe('a100-40gb');
    expect(updated.replicatedQuotaGb).toBe(40);

    const toggled = store.updateColabConfig(gUser.id, gUser.email, 'google', {
      autoRouteHeavyLlm: true,
      autoRouteGpuCad: false,
    });
    expect(toggled.autoRouteHeavyLlm).toBe(true);
    expect(toggled.autoRouteGpuCad).toBe(false);

    const unchanged = store.updateColabConfig(gUser.id, gUser.email, 'google', {
      gcloudRegion: '   ',
      llmModel: '',
      replicatedQuotaGb: NaN,
    });
    expect(unchanged.gcloudRegion).toBe('southamerica-east1');
    expect(unchanged.llmModel).toBe('qwen2.5-coder:14b');

    store.saveProject({
      ownerId: pUser.id,
      name: 'Other Owner Rotor',
      presetId: 'impeller',
      segment: 'aeroespacial',
      paramsJson: '{}',
      camJson: '{}',
    });

    const memStats = store.getSqliteStorageStats();
    expect(memStats.sqliteBytes).toBeGreaterThan(0);

    const memSnap = store.checkpointAndCreatePortableSnapshot(gUser.id);
    expect(memSnap.manifest.includesRawSqlite).toBe(false);
    expect(memSnap.sqliteSnapshotBuffer).toBeNull();
  });

  it('snapshots file-backed SQLite DB and exercises resourceTelemetryService branches', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmx-zip-'));
    try {
      const dbFile = path.join(tmpDir, 'test.sqlite');
      const store = new ParametrixSqliteStore(dbFile);
      const user = store.loginOrRegister({
        email: 'disk@gmail.com',
        provider: 'google',
      });
      store.saveProject({
        ownerId: user.id,
        name: 'Disk Rotor',
        presetId: 'impeller',
        segment: 'aeroespacial',
        paramsJson: '{}',
        camJson: '{}',
      });

      // Reopen existing DB to exercise schema-already-migrated branches
      const reopened = new ParametrixSqliteStore(dbFile);
      expect(reopened.listProjects().length).toBeGreaterThan(0);
      reopened.db.close();

      // Add inactive and zero-tflops compute nodes to cover reduce branches
      store.upsertComputeNode({
        id: 'node-inactive',
        userId: user.id,
        label: 'Inactive Node',
        osName: 'linux',
        cpuCores: 2,
        gpuName: 'none',
        sharePct: 0,
        tflopsEst: 50,
        active: false,
      });
      store.upsertComputeNode({
        id: 'node-zero-tflops',
        userId: user.id,
        label: 'Zero TFLOPS Node',
        osName: 'linux',
        cpuCores: 2,
        gpuName: 'cpu',
        sharePct: 10,
        tflopsEst: 0,
        active: true,
      });

      const stats = store.getSqliteStorageStats();
      expect(stats.sqliteBytes).toBeGreaterThan(0);

      const snap = store.checkpointAndCreatePortableSnapshot(user.id);
      expect(snap.manifest.includesRawSqlite).toBe(true);
      expect(Buffer.isBuffer(snap.sqliteSnapshotBuffer)).toBe(true);

      const missingUserSnap = store.checkpointAndCreatePortableSnapshot('non-existent-id');
      expect(missingUserSnap.workspaceExport.user).toBeNull();

      const anonSnap = store.checkpointAndCreatePortableSnapshot();
      expect(anonSnap.workspaceExport.user).toBeNull();

      // Missing files (including WAL) branch check
      fs.rmSync(dbFile, { force: true });
      fs.rmSync(`${dbFile}-wal`, { force: true });
      const missingStats = store.getSqliteStorageStats();
      expect(missingStats.sqliteBytes).toBe(0);
      expect(missingStats.sqliteWalBytes).toBe(0);

      // Fresh tracker with llmRequestsTotal === 0 and non-existent /dev/shm fallback
      const tracker = createResourceTelemetryTracker();
      setColabBridgeUrl('https://colab-live.example.com');
      const guestWithBridge = resolveGuestColabConfig();
      expect(guestWithBridge.colabBridgeUrl).toBe('https://colab-live.example.com');
      setColabBridgeUrl(undefined);

      const zeroReqBundle = buildFullTelemetryBundle({
        store,
        tracker,
        authenticated: false,
        gcloudGeminiConfigured: false,
        recordSample: false,
        shmRoot: '/nonexistent-shm-test-dir',
      });
      expect(zeroReqBundle.snapshot.llmAvgLatencyMs).toBe(0);
      expect(zeroReqBundle.snapshot.shmMountLabel).toBe('os-tmpdir');
      expect(zeroReqBundle.snapshot.gpuTflopsAvailable).toBe(0);

      tracker.colabReachable = true;
      const connectedColabSnap = collectResourceTelemetrySnapshot({
        store,
        tracker,
        colabConfig: { ...resolveGuestColabConfig(), colabBridgeUrl: 'https://colab-live.example.com' },
        gcloudGeminiConfigured: false,
        recordSample: false,
      });
      expect(connectedColabSnap.gpuTflopsAvailable).toBeGreaterThan(0);
      tracker.colabReachable = false;

      recordInferenceMetric(tracker, 35);
      recordInferenceMetric(tracker, NaN);
      expect(tracker.llmRequestsTotal).toBe(2);

      const guest = resolveGuestColabConfig();
      expect(guest.replicatedQuotaGb).toBe(20);

      for (let i = 0; i < 35; i++) {
        collectResourceTelemetrySnapshot({
          store,
          tracker,
          colabConfig: guest,
          gcloudGeminiConfigured: false,
          recordSample: true,
        });
      }
      expect(tracker.history.length).toBe(32);

      const totalmemSpy = vi.spyOn(os, 'totalmem').mockReturnValueOnce(0);
      const freememSpy = vi.spyOn(os, 'freemem').mockReturnValueOnce(0);
      const bundleZeroMem = buildFullTelemetryBundle({
        store,
        tracker,
        authenticated: false,
        gcloudGeminiConfigured: false,
        recordSample: false,
      });
      expect(bundleZeroMem.snapshot.ramUsagePct).toBe(0);
      totalmemSpy.mockRestore();
      freememSpy.mockRestore();

      const authBundle = buildFullTelemetryBundle({
        store,
        tracker,
        authenticated: true,
        userId: user.id,
        email: user.email,
        provider: 'google',
        gcloudGeminiConfigured: true,
        recordSample: true,
      });
      expect(authBundle.services.some((s) => s.connected)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
