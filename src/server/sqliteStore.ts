import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ECOSYSTEM_ROLE_DEFINITIONS,
  buildUserProfileWithRole,
  createDefaultAgentForRole,
} from '../kernel/ecosystemErpLogistics';
import { normalizeAuthIdentifier } from '../contexts/authHelpers';
import { computeDeterministicVucHash } from '../kernel/vucHash';
import {
  DEFAULT_REPLICATED_QUOTA_GB,
  DEFAULT_REPLICA_NODES,
  getGpuTflopsForTier,
  isGoogleEmailDomain,
  normalizeGColabGpuTier,
  type GColabGpuTier,
  type GCloudColabSessionConfig,
} from '../kernel/cloudColabTelemetry';
import type { PrevaylerBatchQueueState } from '../kernel/prevaylerRingBufferQueue';
import {
  SEEDED_GEMINI_GRABCAD_HALLUCINATION,
  type HallucinationIncidentRecord,
  type HallucinationViolationType,
} from '../kernel/harnessAuthorityGuard';
import {
  createInitialCd1GpaSurveyState,
  evaluateCd1SurveyVuc,
  type Cd1GpaSurveyState,
} from '../kernel/cd1GpaHvacSurvey';
import {
  createInitialCd1VisionState,
  evaluateCd1VisionPipelineVuc,
  type Cd1VisionState,
} from '../kernel/cd1VisionPipeline';
import {
  maskAuthTokenPreview,
  type EcosystemConnectorConnectionState,
  type EcosystemConnectorId,
} from '../kernel/mobileConnectors';
import type {
  AuthProviderKind,
  AuthUserProfile,
  CamCertificationReport,
  CamProgramTargetCategory,
  CamServiceJob,
  CamServiceSourceKind,
  ComputeShareNode,
  EcosystemChatMessage,
  EcosystemRole,
  ErpCrmRecord,
  LogisticsModal,
  LogisticsTelemetryNode,
  MachineType,
  MultiphysicsCaeReport,
  PlmChangeOrder,
  PlmLifecycleState,
  PlmRevisionRecord,
  PlmRoleAssignment,
  PlmUserRole,
  PostProcessorFormat,
  ProductionSessionLogRecord,
  RemoteMachineTarget,
  VerificationVerdict,
  VirtualTwinStateReport,
  AssemblyAnalysisReport,
  VucLedgerEntry,
} from '../types/cad';

export type { VucLedgerEntry };

export interface EcosystemConnectorSavedConfig {
  connectorId: EcosystemConnectorId;
  webhookUrl: string;
  hasAuthToken: boolean;
  authHeaderPreview: string;
  lastStatus: EcosystemConnectorConnectionState;
  lastHttpStatus: number | null;
  lastLatencyMs: number | null;
  lastResponsePreview: string;
  lastCheckedAt: string | null;
  updatedAt: string;
}

export interface EcosystemDatabaseSnapshot {
  capturedAt: string;
  tables: {
    users: number;
    projects: number;
    erpRecords: number;
    camJobs: number;
    plmRevisions: number;
    vucLedger: number;
    configuredConnectors: number;
  };
}

export interface SavedSqliteProject {
  id: string;
  ownerId: string;
  name: string;
  presetId: string;
  segment: string;
  paramsJson: string;
  camJson: string;
  vucHash: string;
  updatedAt: string;
}

export interface GoogleSqlAccountRow {
  googleUid: string;
  email: string;
  displayName: string;
  role: EcosystemRole;
  workspaceSlug: string;
  firestoreDbId: string;
  syncTarget: string;
  lastSyncVuc: string;
  updatedAt: string;
}

export interface GoogleSqlWorkspaceRecord {
  id: string;
  googleUid: string;
  recordKey: string;
  category: string;
  payloadJson: string;
  vucHash: string;
  updatedAt: string;
}

export interface RingBufferSyncTargetRow {
  targetId: string;
  googleUid: string;
  kind: 'colab' | 'gcloud' | 'docker-shm';
  endpointUrl: string;
  ringCapacity: number;
  lastBatchHash: string;
  lastSyncAt: string;
  status: string;
}

export interface GoogleSqlAccountSummary {
  account: GoogleSqlAccountRow | null;
  records: GoogleSqlWorkspaceRecord[];
  syncTargets: RingBufferSyncTargetRow[];
}

const LEGACY_STATIC_SALT = 'parametrix_vuc_local_salt_v1';

function hashPassword(raw: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(raw, salt, 32).toString('hex');
  return `scrypt2:${salt}:${derived}`;
}

export function verifyPasswordHash(raw: string, storedHash: string): boolean {
  const stored = String(storedHash || '');
  if (!stored) return false;
  if (stored.startsWith('scrypt2:')) {
    const parts = stored.split(':');
    if (parts.length !== 3 || !parts[1] || !parts[2]) return false;
    const expected = crypto.scryptSync(raw, parts[1], 32).toString('hex');
    const a = Buffer.from(stored, 'utf8');
    const b = Buffer.from(`scrypt2:${parts[1]}:${expected}`, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  const legacyExpected = crypto.scryptSync(raw, LEGACY_STATIC_SALT, 32).toString('hex');
  const a = Buffer.from(stored, 'utf8');
  const b = Buffer.from(legacyExpected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export class ParametrixSqliteStore {
  public readonly db: DatabaseSync;
  public readonly resolvedPath: string;

  constructor(dbPath?: string) {
    const resolved =
      dbPath ??
      process.env.PARAMETRIX_DB_PATH ??
      path.resolve(process.cwd(), 'data', 'parametrix.sqlite');

    if (resolved !== ':memory:') {
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
    }
    this.resolvedPath = resolved;
    this.db = new DatabaseSync(resolved);
    this.initSchema();
    this.seedIfEmpty();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        auth_provider TEXT NOT NULL,
        role TEXT NOT NULL,
        handle_at TEXT NOT NULL,
        phone TEXT NOT NULL,
        address TEXT NOT NULL,
        compute_share_pct REAL NOT NULL DEFAULT 20,
        agent_config_json TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        session_token TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        preset_id TEXT NOT NULL,
        segment TEXT NOT NULL,
        params_json TEXT NOT NULL,
        cam_json TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS erp_records (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        party_name TEXT NOT NULL,
        segment TEXT NOT NULL,
        amount_brl REAL NOT NULL,
        modal TEXT,
        owner_role TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        room TEXT NOT NULL,
        theme TEXT NOT NULL DEFAULT 'geral',
        sender_id TEXT NOT NULL,
        sender_email TEXT NOT NULL DEFAULT '',
        sender_name TEXT NOT NULL,
        sender_role TEXT NOT NULL,
        is_agent INTEGER NOT NULL DEFAULT 0,
        content TEXT NOT NULL,
        process_url TEXT NOT NULL DEFAULT '',
        lat REAL,
        lng REAL,
        vuc_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS logistics_nodes (
        id TEXT PRIMARY KEY,
        driver_name TEXT NOT NULL,
        service_tag TEXT NOT NULL,
        modal TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        status TEXT NOT NULL,
        route_label TEXT NOT NULL,
        speed_kmh REAL NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS compute_nodes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        label TEXT NOT NULL,
        os_name TEXT NOT NULL,
        cpu_cores INTEGER NOT NULL,
        gpu_name TEXT NOT NULL,
        share_pct REAL NOT NULL,
        tflops_est REAL NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS remote_machines (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        machine_type TEXT NOT NULL,
        protocol TEXT NOT NULL,
        endpoint_url TEXT NOT NULL,
        status TEXT NOT NULL,
        last_job_vuc TEXT NOT NULL,
        mqtt_enabled INTEGER NOT NULL DEFAULT 0,
        mqtt_broker_url TEXT NOT NULL DEFAULT '',
        mqtt_topic TEXT NOT NULL DEFAULT '',
        mqtt_qos INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vuc_ledger (
        vuc_hash TEXT PRIMARY KEY,
        domain TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        sha256_hex TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cam_service_jobs (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        target_category TEXT NOT NULL,
        program_id TEXT NOT NULL,
        source_kind TEXT NOT NULL,
        source_ref TEXT NOT NULL,
        filename TEXT NOT NULL,
        machine_type TEXT NOT NULL,
        post_format TEXT NOT NULL,
        status TEXT NOT NULL,
        progress_pct REAL NOT NULL DEFAULT 0,
        restart_count INTEGER NOT NULL DEFAULT 0,
        estimated_minutes REAL NOT NULL,
        cutting_length_mm REAL NOT NULL,
        post_code_snippet TEXT NOT NULL,
        geometry_summary TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS production_session_logs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        po_humano TEXT NOT NULL,
        llm_agent TEXT NOT NULL,
        delegated_by_po INTEGER NOT NULL DEFAULT 0,
        active_tab TEXT NOT NULL,
        process_machine TEXT NOT NULL,
        process_url TEXT NOT NULL,
        pointer_count INTEGER NOT NULL DEFAULT 0,
        action_count INTEGER NOT NULL DEFAULT 0,
        duration_sec REAL NOT NULL DEFAULT 0,
        hotzone_label TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS prevayler_batches (
        batch_id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        sequence_cursor INTEGER NOT NULL,
        last_committed_index INTEGER NOT NULL,
        snapshot_vuc TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS colab_gcloud_configs (
        user_id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        provider TEXT NOT NULL,
        colab_bridge_url TEXT NOT NULL DEFAULT '',
        gcloud_region TEXT NOT NULL DEFAULT 'us-west1',
        gpu_tier TEXT NOT NULL DEFAULT 't4-16gb',
        llm_model TEXT NOT NULL DEFAULT 'qwen2.5-coder:7b',
        auto_route_heavy_llm INTEGER NOT NULL DEFAULT 1,
        auto_route_gpu_cad INTEGER NOT NULL DEFAULT 1,
        replicated_quota_gb REAL NOT NULL DEFAULT 20,
        replication_mode TEXT NOT NULL DEFAULT '3x-redundant-20gb',
        replica_nodes_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS google_sql_accounts (
        google_uid TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL,
        workspace_slug TEXT NOT NULL,
        firestore_db_id TEXT NOT NULL,
        sync_target TEXT NOT NULL DEFAULT 'colab+gcloud',
        last_sync_vuc TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS google_sql_workspace_records (
        id TEXT PRIMARY KEY,
        google_uid TEXT NOT NULL,
        record_key TEXT NOT NULL,
        category TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ring_buffer_sync_targets (
        target_id TEXT PRIMARY KEY,
        google_uid TEXT NOT NULL,
        kind TEXT NOT NULL,
        endpoint_url TEXT NOT NULL,
        ring_capacity INTEGER NOT NULL,
        last_batch_hash TEXT NOT NULL DEFAULT '',
        last_sync_at TEXT NOT NULL,
        status TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS multiphysics_cae_runs (
        id TEXT PRIMARY KEY,
        part_name TEXT NOT NULL,
        segment TEXT NOT NULL,
        material TEXT NOT NULL,
        overall_verdict TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        formal_vuc_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS certified_cam_dossiers (
        id TEXT PRIMARY KEY,
        certificate_id TEXT NOT NULL,
        machine_type TEXT NOT NULL,
        post_format TEXT NOT NULL,
        release_verdict TEXT NOT NULL,
        can_execute_on_machine INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        formal_vuc_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS plm_revisions (
        id TEXT PRIMARY KEY,
        part_number TEXT NOT NULL,
        revision_code TEXT NOT NULL,
        title TEXT NOT NULL,
        segment TEXT NOT NULL,
        lifecycle_state TEXT NOT NULL,
        author_email TEXT NOT NULL,
        cad_sha256 TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        formal_vuc_id TEXT NOT NULL,
        bom_count INTEGER NOT NULL,
        standards_pass_count INTEGER NOT NULL,
        standards_total_count INTEGER NOT NULL,
        notes TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS plm_ecos (
        id TEXT PRIMARY KEY,
        eco_number TEXT NOT NULL,
        title TEXT NOT NULL,
        reason TEXT NOT NULL,
        target_part_number TEXT NOT NULL,
        from_revision TEXT NOT NULL,
        to_revision TEXT NOT NULL,
        status TEXT NOT NULL,
        author_email TEXT NOT NULL,
        affected_component_ids_json TEXT NOT NULL,
        before_vuc_hash TEXT NOT NULL,
        after_vuc_hash TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS plm_user_roles (
        email TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        assigned_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS virtual_twin_telemetry (
        id TEXT PRIMARY KEY,
        machine_id TEXT NOT NULL,
        source_protocol TEXT NOT NULL,
        health_status TEXT NOT NULL,
        cumulative_fatigue_damage REAL NOT NULL,
        payload_json TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS assembly_analysis_runs (
        id TEXT PRIMARY KEY,
        part_count INTEGER NOT NULL,
        collision_count INTEGER NOT NULL,
        overall_verdict TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hallucination_incidents (
        id TEXT PRIMARY KEY,
        incident_code TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        user_email TEXT NOT NULL,
        prompt TEXT NOT NULL,
        hallucinated_output TEXT NOT NULL,
        violation_type TEXT NOT NULL,
        action_taken TEXT NOT NULL,
        harness_correction_summary TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cd1_gpa_surveys (
        project_id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        overall_status TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cd1_vision_states (
        project_id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        overall_status TEXT NOT NULL,
        vuc_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ecosystem_connector_configs (
        connector_id TEXT PRIMARY KEY,
        webhook_url TEXT NOT NULL DEFAULT '',
        auth_token TEXT NOT NULL DEFAULT '',
        last_status TEXT NOT NULL DEFAULT 'AWAITING_ENDPOINT',
        last_http_status INTEGER,
        last_latency_ms INTEGER,
        last_response_preview TEXT NOT NULL DEFAULT '',
        last_checked_at TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
    `);

    const userCols = (
      this.db.prepare('PRAGMA table_info(users)').all() as { name: string }[]
    ).map((c) => c.name);
    if (!userCols.includes('has_custom_password')) {
      this.db.exec(`ALTER TABLE users ADD COLUMN has_custom_password INTEGER NOT NULL DEFAULT 0;`);
    }

    const remoteCols = (
      this.db.prepare('PRAGMA table_info(remote_machines)').all() as { name: string }[]
    ).map((c) => c.name);
    if (!remoteCols.includes('mqtt_broker_url')) {
      this.db.exec(`
        ALTER TABLE remote_machines ADD COLUMN mqtt_enabled INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE remote_machines ADD COLUMN mqtt_broker_url TEXT NOT NULL DEFAULT '';
        ALTER TABLE remote_machines ADD COLUMN mqtt_topic TEXT NOT NULL DEFAULT '';
        ALTER TABLE remote_machines ADD COLUMN mqtt_qos INTEGER NOT NULL DEFAULT 1;
      `);
    }
    if (!remoteCols.includes('assigned_program_id')) {
      this.db.exec(`
        ALTER TABLE remote_machines ADD COLUMN assigned_program_id TEXT NOT NULL DEFAULT '';
        ALTER TABLE remote_machines ADD COLUMN last_probe_latency_ms INTEGER;
        ALTER TABLE remote_machines ADD COLUMN last_probe_detail TEXT NOT NULL DEFAULT '';
        ALTER TABLE remote_machines ADD COLUMN last_probe_at TEXT NOT NULL DEFAULT '';
      `);
    }

    const chatCols = (
      this.db.prepare('PRAGMA table_info(chat_messages)').all() as { name: string }[]
    ).map((c) => c.name);
    if (!chatCols.includes('theme')) {
      this.db.exec(`
        ALTER TABLE chat_messages ADD COLUMN theme TEXT NOT NULL DEFAULT 'geral';
        ALTER TABLE chat_messages ADD COLUMN sender_email TEXT NOT NULL DEFAULT '';
        ALTER TABLE chat_messages ADD COLUMN process_url TEXT NOT NULL DEFAULT '';
      `);
    }
  }

  private seedIfEmpty(): void {
    const now = new Date().toISOString();

    // Zero-mock policy: ERP records, logistics GPS nodes, remote machines, chat messages,
    // and CAM service jobs start completely empty until created by real operator/API actions.
    const compCount = (this.db.prepare('SELECT COUNT(*) as c FROM compute_nodes').get() as { c: number }).c;
    if (compCount === 0) {
      const localCores = Math.max(1, os.cpus().length);
      const stmt = this.db.prepare(
        `INSERT INTO compute_nodes (id, user_id, label, os_name, cpu_cores, gpu_name, share_pct, tflops_est, active, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      stmt.run(
        'node-host-local',
        'system-host',
        'Host Servidor Localhost SQLite',
        `${os.platform()} ${os.arch()}`,
        localCores,
        'Host CPU Runtime',
        20,
        0,
        1,
        now
      );
    }

    const incCount = (
      this.db.prepare('SELECT COUNT(*) as c FROM hallucination_incidents').get() as { c: number }
    ).c;
    if (incCount === 0) {
      this.recordHallucinationIncident(SEEDED_GEMINI_GRABCAD_HALLUCINATION);
    }
  }

  public loginOrRegister(input: {
    email: string;
    displayName?: string;
    provider: AuthProviderKind;
    role?: EcosystemRole;
    password?: string;
    handleAt?: string;
    phone?: string;
    address?: string;
    offlineMode?: boolean;
    enforcePasswordOnExisting?: boolean;
  }): AuthUserProfile {
    const identifier = normalizeAuthIdentifier(input.email);
    const cleanEmail = identifier.normalizedEmail;

    const existing = (
      identifier.lookupHandle
        ? this.db
            .prepare('SELECT * FROM users WHERE email = ? OR LOWER(handle_at) = LOWER(?)')
            .get(cleanEmail, identifier.lookupHandle)
        : this.db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail)
    ) as Record<string, unknown> | undefined;

    const token = crypto.randomBytes(24).toString('hex');

    if (existing) {
      const hasCustomPw = Number(existing.has_custom_password) === 1;
      const existingProvider = String(existing.auth_provider);
      if (input.enforcePasswordOnExisting && (hasCustomPw || existingProvider === 'google')) {
        if (!input.password) {
          throw new Error(
            existingProvider === 'google'
              ? 'Conta vinculada ao Google: faça login com Google ou informe a senha local configurada.'
              : 'Senha obrigatória para acessar esta conta SQLite.'
          );
        }
      }

      if ((input.provider === 'proprietary' || input.provider === 'email') && input.password) {
        if (!verifyPasswordHash(input.password, String(existing.password_hash))) {
          throw new Error('Senha incorreta para a conta SQLite.');
        }
      }
      this.db
        .prepare('UPDATE users SET session_token = ?, auth_provider = ? WHERE id = ?')
        .run(token, input.provider, String(existing.id));

      this.getOrProvisionColabConfig({
        userId: String(existing.id),
        email: String(existing.email),
        provider: input.provider,
      });

      return {
        id: String(existing.id),
        email: String(existing.email),
        displayName: String(existing.display_name),
        provider: input.provider,
        role: existing.role as EcosystemRole,
        handleAt: String(existing.handle_at),
        phone: String(existing.phone),
        address: String(existing.address),
        computeSharePct: Number(existing.compute_share_pct),
        offlineMode: Boolean(input.offlineMode),
        agentConfig: JSON.parse(String(existing.agent_config_json)),
        sessionToken: token,
      };
    }

    const role: EcosystemRole = input.role ?? 'client';
    const def = ECOSYSTEM_ROLE_DEFINITIONS[role];
    const id = `usr-${crypto.randomBytes(6).toString('hex')}`;
    const displayName =
      input.displayName?.trim() || identifier.displayNameFallback || 'Engenheiro Parametrix';
    const handleAt =
      input.handleAt?.trim() ||
      identifier.lookupHandle ||
      `@${displayName.toLowerCase().replace(/[^a-z0-9]/g, '') || def.shortTag.toLowerCase()}`;
    const phone = input.phone?.trim() || def.defaultPhone;
    const address = input.address?.trim() || def.defaultAddress;
    const agentConfig = createDefaultAgentForRole(role, {
      handleAt,
      phone,
      address,
    });
    const hasCustomPassword = Boolean(input.password && input.password.length > 0);
    const pwHash = hashPassword(input.password || `${input.provider}:${cleanEmail}`);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO users (id, email, display_name, auth_provider, role, handle_at, phone, address, compute_share_pct, agent_config_json, password_hash, has_custom_password, session_token, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        cleanEmail,
        displayName,
        input.provider,
        role,
        handleAt,
        phone,
        address,
        20,
        JSON.stringify(agentConfig),
        pwHash,
        hasCustomPassword ? 1 : 0,
        token,
        now
      );

    const googleDetected = input.provider === 'google' || isGoogleEmailDomain(cleanEmail);
    const colabCfg = this.getOrProvisionColabConfig({
      userId: id,
      email: cleanEmail,
      provider: input.provider,
    });

    // Also register the user's 20% / 20GB replicated compute node automatically in SQLite
    this.upsertComputeNode({
      id: `node-${id}`,
      userId: id,
      label: googleDetected
        ? `${displayName} (GColab + GCloud 20GB Replicado)`
        : `${displayName} (20% Edge)`,
      osName: `${os.platform()} · ${googleDetected ? 'GColab/GCloud' : 'Browser/Client'}`,
      cpuCores: Math.max(2, os.cpus().length),
      gpuName: googleDetected
        ? `GColab ${colabCfg.gpuTier.toUpperCase()} (aguardando bridge)`
        : 'Shared 20% WebGL Node',
      sharePct: 20,
      tflopsEst: 0,
      active: true,
    });

    return buildUserProfileWithRole(
      {
        id,
        email: cleanEmail,
        displayName,
        provider: input.provider,
        offlineMode: Boolean(input.offlineMode),
      },
      role,
      agentConfig
    );
  }

  public updateUserProfile(input: {
    userId: string;
    role: EcosystemRole;
    handleAt: string;
    phone: string;
    address: string;
    computeSharePct: number;
    agentConfig: AuthUserProfile['agentConfig'];
  }): AuthUserProfile | null {
    const existing = this.db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(input.userId) as Record<string, unknown> | undefined;
    if (!existing) return null;

    const share = Math.max(0, Math.min(50, Number(input.computeSharePct) || 20));
    this.db
      .prepare(
        `UPDATE users SET role = ?, handle_at = ?, phone = ?, address = ?, compute_share_pct = ?, agent_config_json = ?
         WHERE id = ?`
      )
      .run(
        input.role,
        input.handleAt,
        input.phone,
        input.address,
        share,
        JSON.stringify(input.agentConfig),
        input.userId
      );

    this.db
      .prepare('UPDATE compute_nodes SET share_pct = ?, updated_at = ? WHERE user_id = ?')
      .run(share, new Date().toISOString(), input.userId);

    return {
      id: String(existing.id),
      email: String(existing.email),
      displayName: String(existing.display_name),
      provider: existing.auth_provider as AuthProviderKind,
      role: input.role,
      handleAt: input.handleAt,
      phone: input.phone,
      address: input.address,
      computeSharePct: share,
      offlineMode: true,
      agentConfig: input.agentConfig,
      sessionToken: String(existing.session_token),
    };
  }

  public getUserCount(): number {
    return (this.db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  }

  public saveProject(input: {
    id?: string;
    ownerId: string;
    name: string;
    presetId: string;
    segment: string;
    paramsJson: string;
    camJson: string;
  }): SavedSqliteProject {
    const id = input.id || `proj-${Date.now()}`;
    const updatedAt = new Date().toISOString();
    const vucHash = computeDeterministicVucHash('SQLITE_PROJECT', {
      id,
      name: input.name,
      presetId: input.presetId,
      paramsJson: input.paramsJson,
      camJson: input.camJson,
    });
    this.db
      .prepare(
        `INSERT INTO projects (id, owner_id, name, preset_id, segment, params_json, cam_json, vuc_hash, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, preset_id=excluded.preset_id, segment=excluded.segment,
           params_json=excluded.params_json, cam_json=excluded.cam_json, vuc_hash=excluded.vuc_hash, updated_at=excluded.updated_at`
      )
      .run(
        id,
        input.ownerId,
        input.name,
        input.presetId,
        input.segment,
        input.paramsJson,
        input.camJson,
        vucHash,
        updatedAt
      );
    this.recordVucProof('PROJECT_SAVE', `Projeto salvo: ${input.name}`, { id, vucHash });
    return {
      id,
      ownerId: input.ownerId,
      name: input.name,
      presetId: input.presetId,
      segment: input.segment,
      paramsJson: input.paramsJson,
      camJson: input.camJson,
      vucHash,
      updatedAt,
    };
  }

  public listProjects(): SavedSqliteProject[] {
    const rows = this.db
      .prepare('SELECT * FROM projects ORDER BY updated_at DESC LIMIT 50')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      ownerId: String(r.owner_id),
      name: String(r.name),
      presetId: String(r.preset_id),
      segment: String(r.segment),
      paramsJson: String(r.params_json),
      camJson: String(r.cam_json),
      vucHash: String(r.vuc_hash),
      updatedAt: String(r.updated_at),
    }));
  }

  public listErpRecords(): ErpCrmRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM erp_records ORDER BY updated_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      kind: r.kind as ErpCrmRecord['kind'],
      title: String(r.title),
      status: r.status as ErpCrmRecord['status'],
      partyName: String(r.party_name),
      segment: r.segment as ErpCrmRecord['segment'],
      amountBrl: Number(r.amount_brl),
      modal: (r.modal ? String(r.modal) : 'road') as LogisticsModal,
      ownerRole: r.owner_role as EcosystemRole,
      vucHash: String(r.vuc_hash),
      updatedAt: String(r.updated_at),
    }));
  }

  public createErpRecord(
    input: Omit<ErpCrmRecord, 'id' | 'vucHash' | 'updatedAt'>
  ): ErpCrmRecord {
    const id = `erp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const updatedAt = new Date().toISOString();
    const vucHash = computeDeterministicVucHash('ERP_RECORD', { id, ...input });
    this.db
      .prepare(
        `INSERT INTO erp_records (id, kind, title, status, party_name, segment, amount_brl, modal, owner_role, vuc_hash, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.kind,
        input.title,
        input.status,
        input.partyName,
        input.segment,
        input.amountBrl,
        input.modal ?? 'road',
        input.ownerRole,
        vucHash,
        updatedAt
      );
    this.recordVucProof('ERP_CRM', `${input.kind.toUpperCase()}: ${input.title}`, { id, vucHash });
    return { ...input, id, vucHash, updatedAt };
  }

  public isRegisteredUser(userId?: string, email?: string): boolean {
    const cleanId = (userId ?? '').trim();
    const cleanEmail = (email ?? '').trim().toLowerCase();
    if (cleanId) {
      const byId = this.db.prepare('SELECT id FROM users WHERE id = ?').get(cleanId) as
        | { id: string }
        | undefined;
      if (byId) return true;
    }
    if (cleanEmail) {
      const byEmail = this.db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail) as
        | { id: string }
        | undefined;
      if (byEmail) return true;
    }
    return false;
  }

  public appendChatMessage(
    input: Omit<EcosystemChatMessage, 'id' | 'vucHash' | 'createdAt'>
  ): EcosystemChatMessage {
    const id = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const createdAt = new Date().toISOString();
    const theme = input.theme ?? input.room;
    const senderEmail = input.senderEmail ?? '';
    const processUrl = input.processUrl ?? '';
    const vucHash = computeDeterministicVucHash('ECOSYSTEM_CHAT', {
      room: input.room,
      theme,
      senderId: input.senderId,
      content: input.content,
      createdAt,
    });
    this.db
      .prepare(
        `INSERT INTO chat_messages (
          id, room, theme, sender_id, sender_email, sender_name, sender_role,
          is_agent, content, process_url, lat, lng, vuc_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.room,
        theme,
        input.senderId,
        senderEmail,
        input.senderName,
        input.senderRole,
        input.isAgent ? 1 : 0,
        input.content,
        processUrl,
        input.lat ?? null,
        input.lng ?? null,
        vucHash,
        createdAt
      );
    return { ...input, theme, senderEmail, processUrl, id, vucHash, createdAt };
  }

  public listChatMessages(room?: string): EcosystemChatMessage[] {
    const rows = (room
      ? this.db
          .prepare('SELECT * FROM chat_messages WHERE room = ? ORDER BY created_at DESC LIMIT 80')
          .all(room)
      : this.db
          .prepare('SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT 80')
          .all()) as Record<string, unknown>[];
    return rows.reverse().map((r) => ({
      id: String(r.id),
      room: String(r.room),
      theme: String(r.theme || r.room),
      senderId: String(r.sender_id),
      senderEmail: r.sender_email ? String(r.sender_email) : undefined,
      senderName: String(r.sender_name),
      senderRole: r.sender_role as EcosystemRole,
      isAgent: Boolean(r.is_agent),
      content: String(r.content),
      processUrl: r.process_url ? String(r.process_url) : undefined,
      lat: r.lat !== null && r.lat !== undefined ? Number(r.lat) : undefined,
      lng: r.lng !== null && r.lng !== undefined ? Number(r.lng) : undefined,
      vucHash: String(r.vuc_hash),
      createdAt: String(r.created_at),
    }));
  }

  public listLogisticsNodes(): LogisticsTelemetryNode[] {
    const rows = this.db
      .prepare('SELECT * FROM logistics_nodes ORDER BY updated_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      driverName: String(r.driver_name),
      serviceTag: r.service_tag as LogisticsTelemetryNode['serviceTag'],
      modal: r.modal as LogisticsModal,
      lat: Number(r.lat),
      lng: Number(r.lng),
      status: r.status as LogisticsTelemetryNode['status'],
      routeLabel: String(r.route_label),
      speedKmh: Number(r.speed_kmh),
      updatedAt: String(r.updated_at),
    }));
  }

  public upsertLogisticsNode(
    node: Omit<LogisticsTelemetryNode, 'updatedAt'>
  ): LogisticsTelemetryNode {
    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO logistics_nodes (id, driver_name, service_tag, modal, lat, lng, status, route_label, speed_kmh, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           driver_name=excluded.driver_name, service_tag=excluded.service_tag, modal=excluded.modal,
           lat=excluded.lat, lng=excluded.lng, status=excluded.status, route_label=excluded.route_label,
           speed_kmh=excluded.speed_kmh, updated_at=excluded.updated_at`
      )
      .run(
        node.id,
        node.driverName,
        node.serviceTag,
        node.modal,
        node.lat,
        node.lng,
        node.status,
        node.routeLabel,
        node.speedKmh,
        updatedAt
      );
    return { ...node, updatedAt };
  }

  public listComputeNodes(): ComputeShareNode[] {
    const rows = this.db
      .prepare('SELECT * FROM compute_nodes ORDER BY updated_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      label: String(r.label),
      osName: String(r.os_name),
      cpuCores: Number(r.cpu_cores),
      gpuName: String(r.gpu_name),
      sharePct: Number(r.share_pct),
      tflopsEst: Number(r.tflops_est),
      active: Boolean(r.active),
      updatedAt: String(r.updated_at),
    }));
  }

  public upsertComputeNode(node: Omit<ComputeShareNode, 'updatedAt'>): ComputeShareNode {
    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO compute_nodes (id, user_id, label, os_name, cpu_cores, gpu_name, share_pct, tflops_est, active, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           label=excluded.label, os_name=excluded.os_name, cpu_cores=excluded.cpu_cores,
           gpu_name=excluded.gpu_name, share_pct=excluded.share_pct, tflops_est=excluded.tflops_est,
           active=excluded.active, updated_at=excluded.updated_at`
      )
      .run(
        node.id,
        node.userId,
        node.label,
        node.osName,
        node.cpuCores,
        node.gpuName,
        node.sharePct,
        node.tflopsEst,
        node.active ? 1 : 0,
        updatedAt
      );
    return { ...node, updatedAt };
  }

  private mapRemoteMachineRow(r: Record<string, unknown>): RemoteMachineTarget {
    return {
      id: String(r.id),
      name: String(r.name),
      machineType: r.machine_type as MachineType,
      protocol: r.protocol as RemoteMachineTarget['protocol'],
      endpointUrl: String(r.endpoint_url),
      status: r.status as RemoteMachineTarget['status'],
      lastJobVuc: String(r.last_job_vuc),
      assignedProgramId: r.assigned_program_id ? String(r.assigned_program_id) : undefined,
      lastProbeLatencyMs:
        r.last_probe_latency_ms !== null && r.last_probe_latency_ms !== undefined
          ? Number(r.last_probe_latency_ms)
          : undefined,
      lastProbeDetail: r.last_probe_detail ? String(r.last_probe_detail) : undefined,
      lastProbeAt: r.last_probe_at ? String(r.last_probe_at) : undefined,
      mqttEnabled: Boolean(r.mqtt_enabled),
      mqttBrokerUrl: String(r.mqtt_broker_url),
      mqttTopic: String(r.mqtt_topic),
      mqttQos: Number(r.mqtt_qos) as 0 | 1 | 2,
      updatedAt: String(r.updated_at),
    };
  }

  public listRemoteMachines(): RemoteMachineTarget[] {
    const rows = this.db
      .prepare('SELECT * FROM remote_machines ORDER BY updated_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapRemoteMachineRow(r));
  }

  public upsertRemoteMachine(input: {
    id?: string;
    name: string;
    machineType: MachineType;
    protocol: RemoteMachineTarget['protocol'];
    endpointUrl: string;
    assignedProgramId?: string;
    mqttEnabled?: boolean;
    mqttBrokerUrl?: string;
    mqttTopic?: string;
    mqttQos?: 0 | 1 | 2;
  }): RemoteMachineTarget {
    const cleanName = input.name.trim();
    const cleanUrl = input.endpointUrl.trim();
    if (!cleanName || !cleanUrl) {
      throw new Error('Nome da máquina e endpoint de código G são obrigatórios.');
    }

    const now = new Date().toISOString();
    const id = input.id?.trim() || `mach-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const mqttEnabled = Boolean(input.mqttEnabled);
    const mqttBrokerUrl = (input.mqttBrokerUrl ?? '').trim();
    const mqttTopic = (input.mqttTopic ?? '').trim();
    const assignedProgramId = (input.assignedProgramId ?? '').trim();
    const mqttQos: 0 | 1 | 2 = input.mqttQos === 0 || input.mqttQos === 2 ? input.mqttQos : 1;
    const vucHash = computeDeterministicVucHash('REMOTE_MACHINE_CONFIG', {
      id,
      name: cleanName,
      protocol: input.protocol,
      endpointUrl: cleanUrl,
      assignedProgramId,
      mqttEnabled,
      mqttBrokerUrl,
      mqttTopic,
      mqttQos,
    });

    this.db
      .prepare(
        `INSERT INTO remote_machines (
          id, name, machine_type, protocol, endpoint_url, status, last_job_vuc,
          assigned_program_id, mqtt_enabled, mqtt_broker_url, mqtt_topic, mqtt_qos, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'standby', ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          machine_type = excluded.machine_type,
          protocol = excluded.protocol,
          endpoint_url = excluded.endpoint_url,
          assigned_program_id = excluded.assigned_program_id,
          mqtt_enabled = excluded.mqtt_enabled,
          mqtt_broker_url = excluded.mqtt_broker_url,
          mqtt_topic = excluded.mqtt_topic,
          mqtt_qos = excluded.mqtt_qos,
          last_job_vuc = excluded.last_job_vuc,
          updated_at = excluded.updated_at`
      )
      .run(
        id,
        cleanName,
        input.machineType,
        input.protocol,
        cleanUrl,
        vucHash,
        assignedProgramId,
        mqttEnabled ? 1 : 0,
        mqttBrokerUrl,
        mqttTopic,
        mqttQos,
        now
      );

    this.recordVucProof(
      'REMOTE_MACHINE_CONFIG',
      `Endpoint remoto salvo: ${cleanName} (${input.protocol})`,
      { id, endpointUrl: cleanUrl, assignedProgramId, mqttEnabled, mqttTopic, vucHash }
    );

    const saved = this.db
      .prepare('SELECT * FROM remote_machines WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return this.mapRemoteMachineRow(saved);
  }

  public updateRemoteMachineProbe(
    machineId: string,
    probe: {
      status: RemoteMachineTarget['status'];
      latencyMs: number;
      detail: string;
      assignedProgramId?: string;
    }
  ): RemoteMachineTarget | null {
    const row = this.db
      .prepare('SELECT * FROM remote_machines WHERE id = ?')
      .get(machineId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const now = new Date().toISOString();
    const programId = probe.assignedProgramId ?? String(row.assigned_program_id || '');
    this.db
      .prepare(
        `UPDATE remote_machines
         SET status = ?, last_probe_latency_ms = ?, last_probe_detail = ?, last_probe_at = ?, assigned_program_id = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(probe.status, probe.latencyMs, probe.detail, now, programId, now, machineId);

    const updated = this.db
      .prepare('SELECT * FROM remote_machines WHERE id = ?')
      .get(machineId) as Record<string, unknown>;
    return this.mapRemoteMachineRow(updated);
  }

  public dispatchRemoteMachineJob(
    machineId: string,
    projectName: string,
    postCodeSnippet: string
  ): RemoteMachineTarget | null {
    const row = this.db
      .prepare('SELECT * FROM remote_machines WHERE id = ?')
      .get(machineId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const now = new Date().toISOString();
    const vucHash = computeDeterministicVucHash('REMOTE_MACHINE_DISPATCH', {
      machineId,
      projectName,
      snippetLen: postCodeSnippet.length,
      now,
    });
    this.db
      .prepare('UPDATE remote_machines SET status = ?, last_job_vuc = ?, updated_at = ? WHERE id = ?')
      .run('executando', vucHash, now, machineId);
    this.recordVucProof('REMOTE_EXEC', `Despacho remoto -> ${String(row.name)} (${projectName})`, {
      machineId,
      endpointUrl: row.endpoint_url,
      vucHash,
    });

    const updated = this.db
      .prepare('SELECT * FROM remote_machines WHERE id = ?')
      .get(machineId) as Record<string, unknown>;
    return this.mapRemoteMachineRow(updated);
  }

  public saveProductionSessionLog(record: ProductionSessionLogRecord): ProductionSessionLogRecord {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO production_session_logs (
          id, session_id, user_id, po_humano, llm_agent, delegated_by_po,
          active_tab, process_machine, process_url, pointer_count, action_count,
          duration_sec, hotzone_label, payload_json, vuc_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.sessionId,
        record.userId,
        record.poHumano,
        record.llmAgent,
        record.delegatedByPo ? 1 : 0,
        record.activeTab,
        record.processMachine,
        record.processUrl,
        record.pointerCount,
        record.actionCount,
        record.durationSec,
        record.hotzoneLabel,
        JSON.stringify(record),
        record.vucHash,
        record.createdAt
      );
    this.recordVucProof('SESSION_PRODUCTION_LOG', `Sessão ${record.sessionId} (${record.hotzoneLabel})`, {
      sessionId: record.sessionId,
      pointerCount: record.pointerCount,
      actionCount: record.actionCount,
      vucHash: record.vucHash,
    });
    return record;
  }

  public listProductionSessionLogs(limit = 25): ProductionSessionLogRecord[] {
    const rows = this.db
      .prepare('SELECT payload_json FROM production_session_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as { payload_json: string }[];
    return rows.map((r) => JSON.parse(r.payload_json) as ProductionSessionLogRecord);
  }

  public recordVucProof(domain: string, summary: string, payload: unknown): VucLedgerEntry {
    const createdAt = new Date().toISOString();
    const payloadJson = JSON.stringify(payload);
    const vucHash = computeDeterministicVucHash(domain, payload);
    const sha256Hex = crypto
      .createHash('sha256')
      .update(`${domain}:${summary}:${payloadJson}`)
      .digest('hex')
      .toUpperCase();

    this.db
      .prepare(
        `INSERT OR REPLACE INTO vuc_ledger (vuc_hash, domain, summary, payload_json, sha256_hex, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(vucHash, domain, summary, payloadJson, sha256Hex, createdAt);

    return {
      vucHash,
      domain,
      summary,
      payloadJson,
      sha256Hex,
      createdAt,
    };
  }

  public listVucLedger(): VucLedgerEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM vuc_ledger ORDER BY created_at DESC LIMIT 40')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      vucHash: String(r.vuc_hash),
      domain: String(r.domain),
      summary: String(r.summary),
      payloadJson: String(r.payload_json),
      sha256Hex: String(r.sha256_hex),
      createdAt: String(r.created_at),
    }));
  }

  private mapCamServiceRow(r: Record<string, unknown>): CamServiceJob {
    return {
      id: String(r.id),
      title: String(r.title),
      targetCategory: r.target_category as CamProgramTargetCategory,
      programId: String(r.program_id),
      sourceKind: r.source_kind as CamServiceSourceKind,
      sourceRef: String(r.source_ref),
      filename: String(r.filename),
      machineType: r.machine_type as MachineType,
      postFormat: r.post_format as PostProcessorFormat,
      status: r.status as CamServiceJob['status'],
      progressPct: Number(r.progress_pct),
      restartCount: Number(r.restart_count),
      estimatedMinutes: Number(r.estimated_minutes),
      cuttingLengthMm: Number(r.cutting_length_mm),
      postCodeSnippet: String(r.post_code_snippet),
      geometrySummary: String(r.geometry_summary),
      vucHash: String(r.vuc_hash),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public listCamServiceJobs(): CamServiceJob[] {
    const rows = this.db
      .prepare('SELECT * FROM cam_service_jobs ORDER BY updated_at DESC LIMIT 50')
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapCamServiceRow(r));
  }

  public createCamServiceJob(input: {
    id?: string;
    title: string;
    targetCategory: CamProgramTargetCategory;
    programId: string;
    sourceKind: CamServiceSourceKind;
    sourceRef: string;
    filename: string;
    machineType: MachineType;
    postFormat: PostProcessorFormat;
    estimatedMinutes: number;
    cuttingLengthMm: number;
    postCodeSnippet: string;
    geometrySummary: string;
  }): CamServiceJob {
    const now = new Date().toISOString();
    const id = input.id || `cam-srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const vucHash = computeDeterministicVucHash('CAM_SERVICE_CREATE', {
      id,
      title: input.title,
      sourceKind: input.sourceKind,
      programId: input.programId,
      machineType: input.machineType,
      cuttingLengthMm: input.cuttingLengthMm,
    });
    this.db
      .prepare(
        `INSERT INTO cam_service_jobs (
          id, title, target_category, program_id, source_kind, source_ref, filename,
          machine_type, post_format, status, progress_pct, restart_count, estimated_minutes,
          cutting_length_mm, post_code_snippet, geometry_summary, vuc_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.title,
        input.targetCategory,
        input.programId,
        input.sourceKind,
        input.sourceRef,
        input.filename,
        input.machineType,
        input.postFormat,
        'executando',
        0,
        0,
        input.estimatedMinutes,
        input.cuttingLengthMm,
        input.postCodeSnippet,
        input.geometrySummary,
        vucHash,
        now,
        now
      );
    this.recordVucProof(
      'CAM_SERVICE_INGEST',
      `Serviço CAM (${input.sourceKind}): ${input.title}`,
      { id, sourceRef: input.sourceRef, vucHash }
    );
    return {
      id,
      title: input.title,
      targetCategory: input.targetCategory,
      programId: input.programId,
      sourceKind: input.sourceKind,
      sourceRef: input.sourceRef,
      filename: input.filename,
      machineType: input.machineType,
      postFormat: input.postFormat,
      status: 'executando',
      progressPct: 0,
      restartCount: 0,
      estimatedMinutes: input.estimatedMinutes,
      cuttingLengthMm: input.cuttingLengthMm,
      postCodeSnippet: input.postCodeSnippet,
      geometrySummary: input.geometrySummary,
      vucHash,
      createdAt: now,
      updatedAt: now,
    };
  }

  public restartCamServiceJob(jobId: string): CamServiceJob | null {
    const existing = this.db
      .prepare('SELECT * FROM cam_service_jobs WHERE id = ?')
      .get(jobId) as Record<string, unknown> | undefined;
    if (!existing) return null;

    const current = this.mapCamServiceRow(existing);
    const nextRestartCount = current.restartCount + 1;
    const now = new Date().toISOString();
    const vucHash = computeDeterministicVucHash('CAM_SERVICE_RESTART', {
      id: current.id,
      restartCount: nextRestartCount,
      programId: current.programId,
      machineType: current.machineType,
    });
    this.db
      .prepare(
        `UPDATE cam_service_jobs
         SET status = ?, progress_pct = 0, restart_count = ?, vuc_hash = ?, updated_at = ?
         WHERE id = ?`
      )
      .run('reiniciado', nextRestartCount, vucHash, now, jobId);

    this.recordVucProof(
      'CAM_SERVICE_RESTART',
      `Reinício completo #${nextRestartCount}: ${current.title}`,
      { jobId, nextRestartCount, vucHash }
    );

    return {
      ...current,
      status: 'reiniciado',
      progressPct: 0,
      restartCount: nextRestartCount,
      vucHash,
      updatedAt: now,
    };
  }

  public resetCamServiceJobs(): { clearedCount: number; jobs: CamServiceJob[]; vucHash: string } {
    const countRow = this.db
      .prepare('SELECT COUNT(*) as total FROM cam_service_jobs')
      .get() as { total: number };
    const clearedCount = countRow.total;
    this.db.prepare('DELETE FROM cam_service_jobs').run();
    const proof = this.recordVucProof(
      'CAM_BASELINE_RESET',
      `Base de produção CAM limpa (${clearedCount} job(s) removidos)`,
      { clearedCount }
    );
    return { clearedCount, jobs: [], vucHash: proof.vucHash };
  }

  public savePrevaylerBatch(state: PrevaylerBatchQueueState): PrevaylerBatchQueueState {
    this.db
      .prepare(
        `INSERT INTO prevayler_batches (
          batch_id, status, sequence_cursor, last_committed_index, snapshot_vuc, payload_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(batch_id) DO UPDATE SET
          status = excluded.status,
          sequence_cursor = excluded.sequence_cursor,
          last_committed_index = excluded.last_committed_index,
          snapshot_vuc = excluded.snapshot_vuc,
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at`
      )
      .run(
        state.batchId,
        state.status,
        state.sequenceCursor,
        state.lastCommittedIndex,
        state.snapshotVucHash,
        JSON.stringify(state),
        state.updatedAtIso
      );
    return state;
  }

  public getPrevaylerBatch(batchId: string): PrevaylerBatchQueueState | null {
    const row = this.db
      .prepare('SELECT payload_json FROM prevayler_batches WHERE batch_id = ?')
      .get(batchId) as { payload_json: string } | undefined;
    return row ? (JSON.parse(row.payload_json) as PrevaylerBatchQueueState) : null;
  }

  public listPrevaylerBatches(limit = 20): PrevaylerBatchQueueState[] {
    const rows = this.db
      .prepare('SELECT payload_json FROM prevayler_batches ORDER BY updated_at DESC LIMIT ?')
      .all(limit) as { payload_json: string }[];
    return rows.map((r) => JSON.parse(r.payload_json) as PrevaylerBatchQueueState);
  }

  private mapColabConfigRow(row: Record<string, unknown>): GCloudColabSessionConfig {
    let replicaNodes: string[] = [...DEFAULT_REPLICA_NODES];
    try {
      const parsed = JSON.parse(String(row.replica_nodes_json)) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        replicaNodes = parsed.map((item) => String(item));
      }
    } catch {
      replicaNodes = [...DEFAULT_REPLICA_NODES];
    }
    const email = String(row.email);
    const provider = String(row.provider);
    return {
      userId: String(row.user_id),
      email,
      provider,
      isGoogleAccount: provider === 'google' || isGoogleEmailDomain(email),
      colabBridgeUrl: String(row.colab_bridge_url),
      gcloudRegion: String(row.gcloud_region),
      gpuTier: normalizeGColabGpuTier(String(row.gpu_tier)),
      llmModel: String(row.llm_model),
      autoRouteHeavyLlm: Number(row.auto_route_heavy_llm) === 1,
      autoRouteGpuCad: Number(row.auto_route_gpu_cad) === 1,
      replicatedQuotaGb: Number(row.replicated_quota_gb),
      replicationMode: '3x-redundant-20gb',
      replicaNodes,
      updatedAt: String(row.updated_at),
    };
  }

  public getOrProvisionColabConfig(input: {
    userId: string;
    email: string;
    provider: string;
  }): GCloudColabSessionConfig {
    const existing = this.db
      .prepare('SELECT * FROM colab_gcloud_configs WHERE user_id = ?')
      .get(input.userId) as Record<string, unknown> | undefined;
    if (existing) {
      return this.mapColabConfigRow(existing);
    }

    const now = new Date().toISOString();
    const cleanEmail = input.email.trim().toLowerCase();
    const isGoogle = input.provider === 'google' || isGoogleEmailDomain(cleanEmail);
    const gpuTier: GColabGpuTier = isGoogle ? 't4-16gb' : 'cpu-edge';
    const replicaNodes = [...DEFAULT_REPLICA_NODES];

    this.db
      .prepare(
        `INSERT INTO colab_gcloud_configs (
          user_id, email, provider, colab_bridge_url, gcloud_region, gpu_tier, llm_model,
          auto_route_heavy_llm, auto_route_gpu_cad, replicated_quota_gb, replication_mode, replica_nodes_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.userId,
        cleanEmail,
        input.provider,
        '',
        'us-west1',
        gpuTier,
        'qwen2.5-coder:7b',
        1,
        1,
        DEFAULT_REPLICATED_QUOTA_GB,
        '3x-redundant-20gb',
        JSON.stringify(replicaNodes),
        now
      );

    return {
      userId: input.userId,
      email: cleanEmail,
      provider: input.provider,
      isGoogleAccount: isGoogle,
      colabBridgeUrl: '',
      gcloudRegion: 'us-west1',
      gpuTier,
      llmModel: 'qwen2.5-coder:7b',
      autoRouteHeavyLlm: true,
      autoRouteGpuCad: true,
      replicatedQuotaGb: DEFAULT_REPLICATED_QUOTA_GB,
      replicationMode: '3x-redundant-20gb',
      replicaNodes,
      updatedAt: now,
    };
  }

  public updateColabConfig(
    userId: string,
    email: string,
    provider: string,
    patch: Partial<{
      colabBridgeUrl: string;
      gcloudRegion: string;
      gpuTier: GColabGpuTier;
      llmModel: string;
      autoRouteHeavyLlm: boolean;
      autoRouteGpuCad: boolean;
      replicatedQuotaGb: number;
    }>
  ): GCloudColabSessionConfig {
    const current = this.getOrProvisionColabConfig({ userId, email, provider });
    const nextTier = patch.gpuTier ? normalizeGColabGpuTier(patch.gpuTier) : current.gpuTier;
    const nextBridge =
      patch.colabBridgeUrl !== undefined ? patch.colabBridgeUrl.trim() : current.colabBridgeUrl;
    const nextRegion =
      patch.gcloudRegion !== undefined && patch.gcloudRegion.trim()
        ? patch.gcloudRegion.trim().slice(0, 48)
        : current.gcloudRegion;
    const nextModel =
      patch.llmModel !== undefined && patch.llmModel.trim()
        ? patch.llmModel.trim().slice(0, 80)
        : current.llmModel;
    const nextHeavy =
      patch.autoRouteHeavyLlm !== undefined
        ? Boolean(patch.autoRouteHeavyLlm)
        : current.autoRouteHeavyLlm;
    const nextGpuCad =
      patch.autoRouteGpuCad !== undefined ? Boolean(patch.autoRouteGpuCad) : current.autoRouteGpuCad;
    const nextQuotaGb =
      patch.replicatedQuotaGb !== undefined && Number.isFinite(patch.replicatedQuotaGb)
        ? Math.max(1, Math.min(200, Number(patch.replicatedQuotaGb)))
        : current.replicatedQuotaGb;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE colab_gcloud_configs
         SET colab_bridge_url = ?, gcloud_region = ?, gpu_tier = ?, llm_model = ?,
             auto_route_heavy_llm = ?, auto_route_gpu_cad = ?, replicated_quota_gb = ?, updated_at = ?
         WHERE user_id = ?`
      )
      .run(
        nextBridge,
        nextRegion,
        nextTier,
        nextModel,
        nextHeavy ? 1 : 0,
        nextGpuCad ? 1 : 0,
        nextQuotaGb,
        now,
        userId
      );

    this.db
      .prepare('UPDATE compute_nodes SET tflops_est = ?, updated_at = ? WHERE user_id = ?')
      .run(getGpuTflopsForTier(nextTier), now, userId);

    this.recordVucProof('GCOLAB_CONFIG_UPDATE', `GColab/GCloud atualizado (${nextTier} · ${nextQuotaGb} GB)`, {
      userId,
      gpuTier: nextTier,
      gcloudRegion: nextRegion,
      replicatedQuotaGb: nextQuotaGb,
    });

    return {
      ...current,
      colabBridgeUrl: nextBridge,
      gcloudRegion: nextRegion,
      gpuTier: nextTier,
      llmModel: nextModel,
      autoRouteHeavyLlm: nextHeavy,
      autoRouteGpuCad: nextGpuCad,
      replicatedQuotaGb: nextQuotaGb,
      updatedAt: now,
    };
  }

  public getSqliteStorageStats(): { sqliteBytes: number; sqliteWalBytes: number } {
    if (this.resolvedPath === ':memory:') {
      const pageStats = this.db
        .prepare('SELECT (SELECT page_count FROM pragma_page_count) * (SELECT page_size FROM pragma_page_size) as total_bytes')
        .get() as { total_bytes: number };
      return {
        sqliteBytes: Math.max(4096, Number(pageStats.total_bytes)),
        sqliteWalBytes: 0,
      };
    }

    const sqliteBytes = fs.existsSync(this.resolvedPath) ? fs.statSync(this.resolvedPath).size : 0;
    const walPath = `${this.resolvedPath}-wal`;
    const sqliteWalBytes = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
    return { sqliteBytes, sqliteWalBytes };
  }

  public checkpointAndCreatePortableSnapshot(userId?: string): {
    manifest: Record<string, unknown>;
    workspaceExport: Record<string, unknown>;
    sqliteSnapshotBuffer: Buffer | null;
  } {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    const projects = this.listProjects();
    const scopedProjects = userId
      ? projects.filter((p) => p.ownerId === userId || p.ownerId === 'local-user' || p.ownerId === 'harness-backend')
      : projects;

    let userSummary: Record<string, unknown> | null = null;
    let colabConfig: GCloudColabSessionConfig | null = null;
    if (userId) {
      const row = this.db
        .prepare('SELECT id, email, display_name, auth_provider, role, handle_at, compute_share_pct, created_at FROM users WHERE id = ?')
        .get(userId) as Record<string, unknown> | undefined;
      if (row) {
        userSummary = {
          id: String(row.id),
          email: String(row.email),
          displayName: String(row.display_name),
          provider: String(row.auth_provider),
          role: String(row.role),
          handleAt: String(row.handle_at),
          computeSharePct: Number(row.compute_share_pct),
          createdAt: String(row.created_at),
        };
        colabConfig = this.getOrProvisionColabConfig({
          userId: String(row.id),
          email: String(row.email),
          provider: String(row.auth_provider),
        });
      }
    }

    let sqliteSnapshotBuffer: Buffer | null = null;
    if (this.resolvedPath !== ':memory:' && fs.existsSync(this.resolvedPath)) {
      sqliteSnapshotBuffer = fs.readFileSync(this.resolvedPath);
    }

    const vucLedger = this.listVucLedger().slice(0, 30);
    const exportedAt = new Date().toISOString();
    const vucProof = computeDeterministicVucHash('SQLITE_PORTABLE_ZIP', {
      exportedAt,
      userId: userId || 'anonymous',
      projectCount: scopedProjects.length,
    });

    return {
      manifest: {
        format: 'parametrix-sqlite-portable-v1',
        exportedAt,
        vucProof,
        includesRawSqlite: Boolean(sqliteSnapshotBuffer),
        replicatedPoolQuotaGb: colabConfig?.replicatedQuotaGb ?? DEFAULT_REPLICATED_QUOTA_GB,
      },
      workspaceExport: {
        user: userSummary,
        colabConfig,
        projects: scopedProjects,
        vucLedger,
      },
      sqliteSnapshotBuffer,
    };
  }

  public upsertGoogleSqlAccount(input: {
    googleUid: string;
    email: string;
    displayName: string;
    role: EcosystemRole;
    workspaceSlug: string;
    firestoreDbId: string;
    syncTarget?: string;
    lastSyncVuc?: string;
  }): GoogleSqlAccountRow {
    const now = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT last_sync_vuc, sync_target FROM google_sql_accounts WHERE google_uid = ?')
      .get(input.googleUid) as { last_sync_vuc?: string; sync_target?: string } | undefined;

    const syncTarget = input.syncTarget || existing?.sync_target || 'colab+gcloud';
    const lastSyncVuc =
      input.lastSyncVuc ||
      existing?.last_sync_vuc ||
      computeDeterministicVucHash('GOOGLE_SQL_ACCOUNT', {
        googleUid: input.googleUid,
        email: input.email,
        workspaceSlug: input.workspaceSlug,
      });

    this.db
      .prepare(
        `INSERT INTO google_sql_accounts (
          google_uid, email, display_name, role, workspace_slug, firestore_db_id, sync_target, last_sync_vuc, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(google_uid) DO UPDATE SET
          email = excluded.email,
          display_name = excluded.display_name,
          role = excluded.role,
          workspace_slug = excluded.workspace_slug,
          firestore_db_id = excluded.firestore_db_id,
          sync_target = excluded.sync_target,
          last_sync_vuc = excluded.last_sync_vuc,
          updated_at = excluded.updated_at`
      )
      .run(
        input.googleUid,
        input.email.toLowerCase(),
        input.displayName,
        input.role,
        input.workspaceSlug,
        input.firestoreDbId,
        syncTarget,
        lastSyncVuc,
        now
      );

    return {
      googleUid: input.googleUid,
      email: input.email.toLowerCase(),
      displayName: input.displayName,
      role: input.role,
      workspaceSlug: input.workspaceSlug,
      firestoreDbId: input.firestoreDbId,
      syncTarget,
      lastSyncVuc,
      updatedAt: now,
    };
  }

  public saveGoogleSqlWorkspaceRecord(input: {
    id?: string;
    googleUid: string;
    recordKey: string;
    category: string;
    payload: unknown;
  }): GoogleSqlWorkspaceRecord {
    const now = new Date().toISOString();
    const id =
      input.id || `gsql-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const payloadJson = JSON.stringify(input.payload ?? {});
    const vucHash = computeDeterministicVucHash('GOOGLE_SQL_RECORD', {
      id,
      googleUid: input.googleUid,
      recordKey: input.recordKey,
      category: input.category,
      payloadJson,
    });

    this.db
      .prepare(
        `INSERT INTO google_sql_workspace_records (
          id, google_uid, record_key, category, payload_json, vuc_hash, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          record_key = excluded.record_key,
          category = excluded.category,
          payload_json = excluded.payload_json,
          vuc_hash = excluded.vuc_hash,
          updated_at = excluded.updated_at`
      )
      .run(id, input.googleUid, input.recordKey, input.category, payloadJson, vucHash, now);

    this.db
      .prepare('UPDATE google_sql_accounts SET last_sync_vuc = ?, updated_at = ? WHERE google_uid = ?')
      .run(vucHash, now, input.googleUid);

    return {
      id,
      googleUid: input.googleUid,
      recordKey: input.recordKey,
      category: input.category,
      payloadJson,
      vucHash,
      updatedAt: now,
    };
  }

  public deleteGoogleSqlWorkspaceRecord(googleUid: string, recordId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM google_sql_workspace_records WHERE id = ? AND google_uid = ?')
      .run(recordId, googleUid);
    return Number(res.changes) > 0;
  }

  public upsertRingBufferSyncTarget(input: {
    targetId: string;
    googleUid: string;
    kind: 'colab' | 'gcloud' | 'docker-shm';
    endpointUrl: string;
    ringCapacity: number;
    lastBatchHash: string;
    status: string;
  }): RingBufferSyncTargetRow {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO ring_buffer_sync_targets (
          target_id, google_uid, kind, endpoint_url, ring_capacity, last_batch_hash, last_sync_at, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(target_id) DO UPDATE SET
          kind = excluded.kind,
          endpoint_url = excluded.endpoint_url,
          ring_capacity = excluded.ring_capacity,
          last_batch_hash = excluded.last_batch_hash,
          last_sync_at = excluded.last_sync_at,
          status = excluded.status`
      )
      .run(
        input.targetId,
        input.googleUid,
        input.kind,
        input.endpointUrl,
        input.ringCapacity,
        input.lastBatchHash,
        now,
        input.status
      );

    return {
      targetId: input.targetId,
      googleUid: input.googleUid,
      kind: input.kind,
      endpointUrl: input.endpointUrl,
      ringCapacity: input.ringCapacity,
      lastBatchHash: input.lastBatchHash,
      lastSyncAt: now,
      status: input.status,
    };
  }

  public getGoogleSqlAccountSummary(googleUid: string): GoogleSqlAccountSummary {
    const accRow = this.db
      .prepare('SELECT * FROM google_sql_accounts WHERE google_uid = ?')
      .get(googleUid) as Record<string, unknown> | undefined;

    const recordRows = this.db
      .prepare(
        'SELECT * FROM google_sql_workspace_records WHERE google_uid = ? ORDER BY updated_at DESC LIMIT 40'
      )
      .all(googleUid) as Record<string, unknown>[];

    const targetRows = this.db
      .prepare(
        'SELECT * FROM ring_buffer_sync_targets WHERE google_uid = ? ORDER BY last_sync_at DESC LIMIT 20'
      )
      .all(googleUid) as Record<string, unknown>[];

    return {
      account: accRow
        ? {
            googleUid: String(accRow.google_uid),
            email: String(accRow.email),
            displayName: String(accRow.display_name),
            role: String(accRow.role) as EcosystemRole,
            workspaceSlug: String(accRow.workspace_slug),
            firestoreDbId: String(accRow.firestore_db_id),
            syncTarget: String(accRow.sync_target),
            lastSyncVuc: String(accRow.last_sync_vuc),
            updatedAt: String(accRow.updated_at),
          }
        : null,
      records: recordRows.map((r) => ({
        id: String(r.id),
        googleUid: String(r.google_uid),
        recordKey: String(r.record_key),
        category: String(r.category),
        payloadJson: String(r.payload_json),
        vucHash: String(r.vuc_hash),
        updatedAt: String(r.updated_at),
      })),
      syncTargets: targetRows.map((t) => ({
        targetId: String(t.target_id),
        googleUid: String(t.google_uid),
        kind: String(t.kind) as 'colab' | 'gcloud' | 'docker-shm',
        endpointUrl: String(t.endpoint_url),
        ringCapacity: Number(t.ring_capacity),
        lastBatchHash: String(t.last_batch_hash),
        lastSyncAt: String(t.last_sync_at),
        status: String(t.status),
      })),
    };
  }

  public saveMultiphysicsRun(input: {
    partName: string;
    segment: string;
    material: string;
    report: MultiphysicsCaeReport;
    formalVucId: string;
  }): { id: string; vucHash: string; formalVucId: string; verdict: VerificationVerdict; createdAt: string } {
    const id = `cae-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO multiphysics_cae_runs (
          id, part_name, segment, material, overall_verdict, payload_json, vuc_hash, formal_vuc_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.partName,
        input.segment,
        input.material,
        input.report.overallVerdict,
        JSON.stringify(input.report),
        input.report.vucHash,
        input.formalVucId,
        createdAt
      );
    this.recordVucProof(
      'MULTIPHYSICS_CAE',
      `CAE Multifísica ${input.partName}: ${input.report.overallVerdict}`,
      { id, vucHash: input.report.vucHash, formalVucId: input.formalVucId }
    );
    return {
      id,
      vucHash: input.report.vucHash,
      formalVucId: input.formalVucId,
      verdict: input.report.overallVerdict,
      createdAt,
    };
  }

  public listMultiphysicsRuns(limit = 20): Array<{
    id: string;
    partName: string;
    segment: string;
    material: string;
    overallVerdict: VerificationVerdict;
    report: MultiphysicsCaeReport;
    formalVucId: string;
    createdAt: string;
  }> {
    const rows = this.db
      .prepare('SELECT * FROM multiphysics_cae_runs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      partName: String(r.part_name),
      segment: String(r.segment),
      material: String(r.material),
      overallVerdict: r.overall_verdict as VerificationVerdict,
      report: JSON.parse(String(r.payload_json)) as MultiphysicsCaeReport,
      formalVucId: String(r.formal_vuc_id),
      createdAt: String(r.created_at),
    }));
  }

  public saveCamCertification(input: {
    report: CamCertificationReport;
    formalVucId: string;
  }): { id: string; certificateId: string; releaseVerdict: CamCertificationReport['releaseVerdict']; createdAt: string } {
    const id = `camcert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO certified_cam_dossiers (
          id, certificate_id, machine_type, post_format, release_verdict, can_execute_on_machine, payload_json, vuc_hash, formal_vuc_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.report.certificateId,
        input.report.machineType,
        input.report.postFormat,
        input.report.releaseVerdict,
        input.report.canExecuteOnMachine ? 1 : 0,
        JSON.stringify(input.report),
        input.report.vucHash,
        input.formalVucId,
        createdAt
      );
    this.recordVucProof(
      'CAM_CERTIFICATION',
      `CAM ${input.report.certificateId}: ${input.report.releaseVerdict}`,
      { id, vucHash: input.report.vucHash, formalVucId: input.formalVucId }
    );
    return {
      id,
      certificateId: input.report.certificateId,
      releaseVerdict: input.report.releaseVerdict,
      createdAt,
    };
  }

  public listCamCertifications(limit = 20): Array<{
    id: string;
    report: CamCertificationReport;
    formalVucId: string;
    createdAt: string;
  }> {
    const rows = this.db
      .prepare('SELECT id, payload_json, formal_vuc_id, created_at FROM certified_cam_dossiers ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      report: JSON.parse(String(r.payload_json)) as CamCertificationReport,
      formalVucId: String(r.formal_vuc_id),
      createdAt: String(r.created_at),
    }));
  }

  public savePlmRevision(revision: PlmRevisionRecord): PlmRevisionRecord {
    this.db
      .prepare(
        `INSERT INTO plm_revisions (
          id, part_number, revision_code, title, segment, lifecycle_state, author_email,
          cad_sha256, vuc_hash, formal_vuc_id, bom_count, standards_pass_count, standards_total_count,
          notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          lifecycle_state = excluded.lifecycle_state,
          vuc_hash = excluded.vuc_hash,
          formal_vuc_id = excluded.formal_vuc_id,
          notes = excluded.notes,
          updated_at = excluded.updated_at`
      )
      .run(
        revision.id,
        revision.partNumber,
        revision.revisionCode,
        revision.title,
        revision.segment,
        revision.lifecycleState,
        revision.authorEmail,
        revision.cadSha256,
        revision.vucHash,
        revision.formalVucId ?? '',
        revision.bomCount,
        revision.standardsPassCount,
        revision.standardsTotalCount,
        revision.notes,
        revision.createdAt,
        revision.updatedAt
      );
    this.recordVucProof(
      'PLM_REVISION',
      `PLM ${revision.partNumber} ${revision.revisionCode} (${revision.lifecycleState})`,
      { id: revision.id, vucHash: revision.vucHash, cadSha256: revision.cadSha256 }
    );
    return revision;
  }

  public listPlmRevisions(limit = 30): PlmRevisionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM plm_revisions ORDER BY updated_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      partNumber: String(r.part_number),
      revisionCode: String(r.revision_code),
      title: String(r.title),
      segment: r.segment as PlmRevisionRecord['segment'],
      lifecycleState: r.lifecycle_state as PlmLifecycleState,
      authorEmail: String(r.author_email),
      cadSha256: String(r.cad_sha256),
      vucHash: String(r.vuc_hash),
      formalVucId: String(r.formal_vuc_id || ''),
      bomCount: Number(r.bom_count),
      standardsPassCount: Number(r.standards_pass_count),
      standardsTotalCount: Number(r.standards_total_count),
      notes: String(r.notes),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  public savePlmEco(eco: PlmChangeOrder): PlmChangeOrder {
    this.db
      .prepare(
        `INSERT INTO plm_ecos (
          id, eco_number, title, reason, target_part_number, from_revision, to_revision,
          status, author_email, affected_component_ids_json, before_vuc_hash, after_vuc_hash,
          vuc_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        eco.id,
        eco.ecoNumber,
        eco.title,
        eco.reason,
        eco.targetPartNumber,
        eco.fromRevision,
        eco.toRevision,
        eco.status,
        eco.authorEmail,
        JSON.stringify(eco.affectedComponentIds),
        eco.beforeVucHash,
        eco.afterVucHash,
        eco.vucHash,
        eco.createdAt,
        eco.updatedAt
      );
    this.recordVucProof(
      'PLM_ECO_CREATE',
      `${eco.ecoNumber}: ${eco.title} (${eco.status})`,
      { id: eco.id, ecoNumber: eco.ecoNumber, vucHash: eco.vucHash }
    );
    return eco;
  }

  public listPlmEcos(limit = 30): PlmChangeOrder[] {
    const rows = this.db
      .prepare('SELECT * FROM plm_ecos ORDER BY updated_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      ecoNumber: String(r.eco_number),
      title: String(r.title),
      reason: String(r.reason),
      targetPartNumber: String(r.target_part_number),
      fromRevision: String(r.from_revision),
      toRevision: String(r.to_revision),
      status: r.status as PlmChangeOrder['status'],
      authorEmail: String(r.author_email),
      affectedComponentIds: JSON.parse(String(r.affected_component_ids_json)) as string[],
      beforeVucHash: String(r.before_vuc_hash),
      afterVucHash: String(r.after_vuc_hash),
      vucHash: String(r.vuc_hash),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  public updatePlmEcoStatus(
    ecoId: string,
    nextStatus: PlmChangeOrder['status'],
    updatedVucHash: string
  ): PlmChangeOrder | null {
    const row = this.db
      .prepare('SELECT * FROM plm_ecos WHERE id = ?')
      .get(ecoId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const updatedAt = new Date().toISOString();
    this.db
      .prepare('UPDATE plm_ecos SET status = ?, vuc_hash = ?, updated_at = ? WHERE id = ?')
      .run(nextStatus, updatedVucHash, updatedAt, ecoId);
    this.recordVucProof(
      'PLM_ECO_TRANSITION',
      `${String(row.eco_number)} -> ${nextStatus}`,
      { id: ecoId, nextStatus, vucHash: updatedVucHash }
    );

    const updated = this.db
      .prepare('SELECT * FROM plm_ecos WHERE id = ?')
      .get(ecoId) as Record<string, unknown>;
    return {
      id: String(updated.id),
      ecoNumber: String(updated.eco_number),
      title: String(updated.title),
      reason: String(updated.reason),
      targetPartNumber: String(updated.target_part_number),
      fromRevision: String(updated.from_revision),
      toRevision: String(updated.to_revision),
      status: updated.status as PlmChangeOrder['status'],
      authorEmail: String(updated.author_email),
      affectedComponentIds: JSON.parse(String(updated.affected_component_ids_json)) as string[],
      beforeVucHash: String(updated.before_vuc_hash),
      afterVucHash: String(updated.after_vuc_hash),
      vucHash: String(updated.vuc_hash),
      createdAt: String(updated.created_at),
      updatedAt: String(updated.updated_at),
    };
  }

  public savePlmRoleAssignment(input: {
    email: string;
    role: PlmUserRole;
    assignedBy: string;
  }): PlmRoleAssignment {
    const email = input.email.trim().toLowerCase();
    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO plm_user_roles (email, role, assigned_by, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET
           role = excluded.role,
           assigned_by = excluded.assigned_by,
           updated_at = excluded.updated_at`
      )
      .run(email, input.role, input.assignedBy, updatedAt);
    this.recordVucProof('PLM_RBAC_ASSIGN', `${email} -> ${input.role}`, {
      email,
      role: input.role,
      assignedBy: input.assignedBy,
    });
    return { email, role: input.role, assignedBy: input.assignedBy, updatedAt };
  }

  public listPlmRoleAssignments(): PlmRoleAssignment[] {
    const rows = this.db
      .prepare('SELECT email, role, assigned_by, updated_at FROM plm_user_roles ORDER BY updated_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      email: String(r.email),
      role: r.role as PlmUserRole,
      assignedBy: String(r.assigned_by),
      updatedAt: String(r.updated_at),
    }));
  }

  public saveVirtualTwinTick(report: VirtualTwinStateReport): { id: string; report: VirtualTwinStateReport } {
    const id = `twin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this.db
      .prepare(
        `INSERT INTO virtual_twin_telemetry (
          id, machine_id, source_protocol, health_status, cumulative_fatigue_damage, payload_json, vuc_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        report.machineId,
        report.sourceProtocol,
        report.healthStatus,
        report.cumulativeFatigueDamage,
        JSON.stringify(report),
        report.vucHash,
        report.evaluatedAt
      );
    this.recordVucProof(
      'VIRTUAL_TWIN_TICK',
      `${report.machineId}: ${report.healthStatus} (D=${report.cumulativeFatigueDamage})`,
      { id, vucHash: report.vucHash }
    );
    return { id, report };
  }

  public getLatestVirtualTwinDamage(machineId: string): number {
    const row = this.db
      .prepare(
        'SELECT cumulative_fatigue_damage FROM virtual_twin_telemetry WHERE machine_id = ? ORDER BY created_at DESC LIMIT 1'
      )
      .get(machineId) as Record<string, unknown> | undefined;
    return row ? Number(row.cumulative_fatigue_damage) : 0;
  }

  public listVirtualTwinTicks(machineId?: string, limit = 25): VirtualTwinStateReport[] {
    const rows = machineId
      ? (this.db
          .prepare('SELECT payload_json FROM virtual_twin_telemetry WHERE machine_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(machineId, limit) as Record<string, unknown>[])
      : (this.db
          .prepare('SELECT payload_json FROM virtual_twin_telemetry ORDER BY created_at DESC LIMIT ?')
          .all(limit) as Record<string, unknown>[]);
    return rows.map((r) => JSON.parse(String(r.payload_json)) as VirtualTwinStateReport);
  }

  public saveAssemblyAnalysis(report: AssemblyAnalysisReport): { id: string; report: AssemblyAnalysisReport } {
    const id = `assy-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this.db
      .prepare(
        `INSERT INTO assembly_analysis_runs (
          id, part_count, collision_count, overall_verdict, payload_json, vuc_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        report.partCount,
        report.collisionCount,
        report.overallVerdict,
        JSON.stringify(report),
        report.vucHash,
        report.generatedAt
      );
    this.recordVucProof(
      'ASSEMBLY_INTERFERENCE',
      `${report.partCount} peças · colisões=${report.collisionCount}`,
      { id, vucHash: report.vucHash }
    );
    return { id, report };
  }

  public listAssemblyAnalyses(limit = 15): AssemblyAnalysisReport[] {
    const rows = this.db
      .prepare('SELECT payload_json FROM assembly_analysis_runs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => JSON.parse(String(r.payload_json)) as AssemblyAnalysisReport);
  }

  public recordHallucinationIncident(
    incident: HallucinationIncidentRecord
  ): HallucinationIncidentRecord {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO hallucination_incidents (
          id, incident_code, provider, model, user_email, prompt,
          hallucinated_output, violation_type, action_taken,
          harness_correction_summary, vuc_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        incident.id,
        incident.incidentCode,
        incident.provider,
        incident.model,
        incident.userEmail,
        incident.prompt,
        incident.hallucinatedOutput,
        incident.violationType,
        incident.actionTaken,
        incident.harnessCorrectionSummary,
        incident.vucHash,
        incident.createdAt
      );
    this.recordVucProof(
      'HARNESS_HALLUCINATION_AUDIT',
      `${incident.incidentCode} (${incident.provider}/${incident.model})`,
      {
        id: incident.id,
        violationType: incident.violationType,
        userEmail: incident.userEmail,
        vucHash: incident.vucHash,
      }
    );
    return incident;
  }

  public listHallucinationIncidents(limit = 30): HallucinationIncidentRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM hallucination_incidents ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      incidentCode: String(r.incident_code),
      provider: String(r.provider),
      model: String(r.model),
      userEmail: String(r.user_email),
      prompt: String(r.prompt),
      hallucinatedOutput: String(r.hallucinated_output),
      violationType: r.violation_type as HallucinationViolationType,
      actionTaken: 'BLOCKED_AND_OVERRIDDEN_BY_HARNESS',
      harnessCorrectionSummary: String(r.harness_correction_summary),
      vucHash: String(r.vuc_hash),
      createdAt: String(r.created_at),
    }));
  }

  public getCd1GpaSurvey(): Cd1GpaSurveyState {
    const row = this.db
      .prepare('SELECT payload_json FROM cd1_gpa_surveys WHERE project_id = ?')
      .get('CD1-GPA-OSASCO') as { payload_json?: string } | undefined;
    if (!row?.payload_json) {
      return createInitialCd1GpaSurveyState();
    }
    return JSON.parse(String(row.payload_json)) as Cd1GpaSurveyState;
  }

  public saveCd1GpaSurvey(state: Cd1GpaSurveyState): {
    state: Cd1GpaSurveyState;
    overallStatus: string;
    vucHash: string;
  } {
    const updatedState: Cd1GpaSurveyState = {
      ...state,
      projectId: 'CD1-GPA-OSASCO',
      updatedAt: state.updatedAt || new Date().toISOString(),
    };
    const audit = evaluateCd1SurveyVuc(updatedState, updatedState.updatedAt);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO cd1_gpa_surveys (
          project_id, payload_json, overall_status, vuc_hash, updated_at
        ) VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        updatedState.projectId,
        JSON.stringify(updatedState),
        audit.overallStatus,
        audit.proof.vucHash,
        updatedState.updatedAt
      );
    this.recordVucProof(
      'CD1_GPA_HVAC_SURVEY',
      `CD1 GPA ${audit.overallStatus} (${audit.ingestionCompletedSlots}/7 ingestão · ${audit.verifiedHvacItems}/${audit.totalHvacItems} HVAC)`,
      {
        projectId: updatedState.projectId,
        overallStatus: audit.overallStatus,
        vucHash: audit.proof.vucHash,
      }
    );
    return {
      state: updatedState,
      overallStatus: audit.overallStatus,
      vucHash: audit.proof.vucHash,
    };
  }

  public resetCd1GpaSurvey(): Cd1GpaSurveyState {
    this.db.prepare('DELETE FROM cd1_gpa_surveys WHERE project_id = ?').run('CD1-GPA-OSASCO');
    return createInitialCd1GpaSurveyState();
  }

  public getCd1VisionState(): Cd1VisionState {
    const row = this.db
      .prepare('SELECT payload_json FROM cd1_vision_states WHERE project_id = ?')
      .get('CD1-GPA-OSASCO') as { payload_json?: string } | undefined;
    if (!row?.payload_json) {
      return createInitialCd1VisionState();
    }
    return JSON.parse(String(row.payload_json)) as Cd1VisionState;
  }

  public saveCd1VisionState(state: Cd1VisionState): {
    state: Cd1VisionState;
    overallStatus: string;
    vucHash: string;
  } {
    const updatedState: Cd1VisionState = {
      ...state,
      projectId: 'CD1-GPA-OSASCO',
      moduleId: 'PARAMETRIX-CD1-VISION',
      updatedAt: state.updatedAt || new Date().toISOString(),
    };
    const audit = evaluateCd1VisionPipelineVuc(updatedState, updatedState.updatedAt);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO cd1_vision_states (
          project_id, payload_json, overall_status, vuc_hash, updated_at
        ) VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        updatedState.projectId,
        JSON.stringify(updatedState),
        audit.overallStatus,
        audit.proof.vucHash,
        updatedState.updatedAt
      );
    this.recordVucProof(
      'PARAMETRIX_CD1_VISION',
      `CD1 Vision ${audit.overallStatus} (${audit.totalPhotos} fotos · ${audit.metricApprovedObjects}/${audit.totalObjects} PASS)`,
      {
        projectId: updatedState.projectId,
        overallStatus: audit.overallStatus,
        vucHash: audit.proof.vucHash,
      }
    );
    return {
      state: updatedState,
      overallStatus: audit.overallStatus,
      vucHash: audit.proof.vucHash,
    };
  }

  public resetCd1VisionState(): Cd1VisionState {
    this.db.prepare('DELETE FROM cd1_vision_states WHERE project_id = ?').run('CD1-GPA-OSASCO');
    return createInitialCd1VisionState();
  }

  private mapEcosystemConnectorRow(r: Record<string, unknown>): EcosystemConnectorSavedConfig {
    const rawToken = String(r.auth_token);
    const checked = String(r.last_checked_at);
    return {
      connectorId: String(r.connector_id) as EcosystemConnectorId,
      webhookUrl: String(r.webhook_url),
      hasAuthToken: rawToken.length > 0,
      authHeaderPreview: maskAuthTokenPreview(rawToken),
      lastStatus: String(r.last_status) as EcosystemConnectorConnectionState,
      lastHttpStatus: r.last_http_status === null ? null : Number(r.last_http_status),
      lastLatencyMs: r.last_latency_ms === null ? null : Number(r.last_latency_ms),
      lastResponsePreview: String(r.last_response_preview),
      lastCheckedAt: checked || null,
      updatedAt: String(r.updated_at),
    };
  }

  public listEcosystemConnectorConfigs(): EcosystemConnectorSavedConfig[] {
    const rows = this.db
      .prepare('SELECT * FROM ecosystem_connector_configs ORDER BY updated_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapEcosystemConnectorRow(r));
  }

  public getEcosystemConnectorSecretConfig(
    connectorId: EcosystemConnectorId
  ): (EcosystemConnectorSavedConfig & { authToken: string }) | null {
    const row = this.db
      .prepare('SELECT * FROM ecosystem_connector_configs WHERE connector_id = ?')
      .get(connectorId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      ...this.mapEcosystemConnectorRow(row),
      authToken: String(row.auth_token),
    };
  }

  public saveEcosystemConnectorConfig(input: {
    connectorId: EcosystemConnectorId;
    webhookUrl: string;
    authToken?: string;
    clearAuthToken?: boolean;
  }): EcosystemConnectorSavedConfig {
    const now = new Date().toISOString();
    const existing = this.getEcosystemConnectorSecretConfig(input.connectorId);
    const cleanUrl = input.webhookUrl.trim();
    const trimmedToken = typeof input.authToken === 'string' ? input.authToken.trim() : '';
    const nextToken = input.clearAuthToken
      ? ''
      : trimmedToken || (existing ? existing.authToken : '');
    const nextStatus: EcosystemConnectorConnectionState = cleanUrl
      ? 'CONNECTED'
      : 'AWAITING_ENDPOINT';

    this.db
      .prepare(
        `INSERT INTO ecosystem_connector_configs (
          connector_id, webhook_url, auth_token, last_status,
          last_http_status, last_latency_ms, last_response_preview, last_checked_at, updated_at
        ) VALUES (?, ?, ?, ?, NULL, NULL, '', '', ?)
        ON CONFLICT(connector_id) DO UPDATE SET
          webhook_url = excluded.webhook_url,
          auth_token = excluded.auth_token,
          last_status = excluded.last_status,
          updated_at = excluded.updated_at`
      )
      .run(input.connectorId, cleanUrl, nextToken, nextStatus, now);

    const saved = this.getEcosystemConnectorSecretConfig(input.connectorId)!;
    const { authToken: _hidden, ...safe } = saved;
    return safe;
  }

  public recordEcosystemConnectorExecution(input: {
    connectorId: EcosystemConnectorId;
    lastStatus: EcosystemConnectorConnectionState;
    lastHttpStatus: number | null;
    lastLatencyMs: number | null;
    lastResponsePreview: string;
  }): EcosystemConnectorSavedConfig {
    const now = new Date().toISOString();
    const existing = this.getEcosystemConnectorSecretConfig(input.connectorId);
    const webhookUrl = existing ? existing.webhookUrl : '';
    const authToken = existing ? existing.authToken : '';

    this.db
      .prepare(
        `INSERT INTO ecosystem_connector_configs (
          connector_id, webhook_url, auth_token, last_status,
          last_http_status, last_latency_ms, last_response_preview, last_checked_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(connector_id) DO UPDATE SET
          last_status = excluded.last_status,
          last_http_status = excluded.last_http_status,
          last_latency_ms = excluded.last_latency_ms,
          last_response_preview = excluded.last_response_preview,
          last_checked_at = excluded.last_checked_at,
          updated_at = excluded.updated_at`
      )
      .run(
        input.connectorId,
        webhookUrl,
        authToken,
        input.lastStatus,
        input.lastHttpStatus,
        input.lastLatencyMs,
        input.lastResponsePreview.slice(0, 800),
        now,
        now
      );

    const saved = this.getEcosystemConnectorSecretConfig(input.connectorId)!;
    const { authToken: _hidden, ...safe } = saved;
    return safe;
  }

  public getEcosystemDatabaseSnapshot(): EcosystemDatabaseSnapshot {
    const countOf = (table: string): number => {
      const row = this.db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number };
      return Number(row.cnt);
    };
    return {
      capturedAt: new Date().toISOString(),
      tables: {
        users: countOf('users'),
        projects: countOf('projects'),
        erpRecords: countOf('erp_records'),
        camJobs: countOf('cam_service_jobs'),
        plmRevisions: countOf('plm_revisions'),
        vucLedger: countOf('vuc_ledger'),
        configuredConnectors: countOf('ecosystem_connector_configs'),
      },
    };
  }
}
