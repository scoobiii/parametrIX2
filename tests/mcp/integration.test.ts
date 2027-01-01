import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

let PORT = 3111;
let URL = `http://127.0.0.1:${PORT}`;
const TOKEN = 'token-de-teste';
let proc: ChildProcess;
const T = { 'cf-connecting-ip': '9.9.9.9' }; // simula chegada pelo tunel
const rpc = (body: any, headers: any = {}) => fetch(`${URL}/api/mcp`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

async function pickFreePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3111;
      srv.close(() => res(port));
    });
  });
}

beforeAll(async () => {
  PORT = await pickFreePort();
  URL = `http://127.0.0.1:${PORT}`;
  proc = spawn(process.execPath, [resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs'), 'server.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), MCP_TOKEN: TOKEN, MCP_MAX_INFLIGHT: '2' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(URL)).ok) return; } catch {} await new Promise(r => setTimeout(r, 500)); }
  throw new Error('servidor nao subiu');
}, 40000);
afterAll(() => { proc?.kill('SIGTERM'); });

describe('integracao MCP', () => {
  it('tools/list local', async () => {
    const j: any = await (await rpc(list)).json();
    expect(j.result.tools.length).toBeGreaterThan(0);
  });
  it('nurbs_metrics com params padrao', async () => {
    const j: any = await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'cad_evaluate_nurbs_metrics', arguments: {} } })).json();
    expect(j.result).toBeDefined();
  });
  it('briefing sem base64Data = erro -32602', async () => {
    const j: any = await (await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'cad_inspect_ipt_step_briefing', arguments: {} } })).json();
    expect(j.error?.code).toBe(-32602);
  });
  it('JSON malformado nao derruba (4xx)', async () => {
    const r = await fetch(`${URL}/api/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{x' });
    expect(r.status).toBeLessThan(500);
    expect((await rpc(list)).status).toBe(200);
  });
  it('/metrics local expone mcp_requests_total', async () => {
    expect(await (await fetch(`${URL}/metrics`)).text()).toContain('mcp_requests_total');
  });
  it('CD1 Vision & QField via MCP JSON-RPC 2.0 (state, ingest, anti-scraping zip, register, export)', async () => {
    const stateRes: any = await (await rpc({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'cd1_vision_get_state', arguments: {} },
    })).json();
    expect(stateRes.error, JSON.stringify(stateRes)).toBeUndefined();
    expect(stateRes.result?.structuredContent?.certificate?.vuc_id).toMatch(/^VUC-ED25519-/);
    expect(stateRes.result?.structuredContent?.state?.toolchain?.length).toBe(9);

    const gpBlocked: any = await (await rpc({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'cd1_vision_inspect_zip',
        arguments: { sourceUrl: 'https://photos.app.goo.gl/skutuskU4E2Peijr7' },
      },
    })).json();
    expect(gpBlocked.error?.code).toBe(-32602);
    expect(gpBlocked.error?.message).toContain('BLOCKED_GOOGLE_PHOTOS_SCRAPING');

    const qfRes: any = await (await rpc({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'cd1_qfield_ingest_geojson',
        arguments: {
          persist: false,
          geojson: {
            type: 'FeatureCollection',
            name: 'QField_Test_CD1',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [-46.7712, -23.5089] },
                properties: { label: 'Pilar MCP QField', objectClass: 'pilar', sectorId: 'BUILDING_A_LEVEL_00' },
              },
            ],
          },
        },
      },
    })).json();
    expect(qfRes.error, JSON.stringify(qfRes)).toBeUndefined();
    expect(qfRes.result?.structuredContent?.importedCount).toBe(1);
    expect(qfRes.result?.structuredContent?.certificate?.vuc_id).toMatch(/^VUC-ED25519-/);

    const regRes: any = await (await rpc({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: {
        name: 'cd1_vision_register_object',
        arguments: {
          label: 'Evaporadora MCP Sem Escala',
          objectClass: 'evaporadora',
          sourcePhotoFilename: 'IMG_MCP_01.jpg',
          sourcePhotoSha256: 'a'.repeat(64),
          scaleSituation: 'no-metric-reference',
          claimedMetricApproved: true,
        },
      },
    })).json();
    expect(regRes.error, JSON.stringify(regRes)).toBeUndefined();
    expect(regRes.result?.structuredContent?.evaluation?.metricValidationStatus).toBe('FAIL');
    expect(regRes.result?.structuredContent?.certificate?.vuc_id).toMatch(/^VUC-ED25519-/);

    const expRes: any = await (await rpc({
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'cd1_vision_export_artifacts', arguments: { format: 'qfield-geojson' } },
    })).json();
    expect(expRes.error, JSON.stringify(expRes)).toBeUndefined();
    expect(expRes.result?.structuredContent?.artifact?.type).toBe('FeatureCollection');
    expect(expRes.result?.structuredContent?.certificate?.vuc_id).toMatch(/^VUC-ED25519-/);
  });

  it('Biblioteca ParametrIX unificada via MCP e REST (todo projeto + CD1)', async () => {
    const regProj: any = await (await rpc({
      jsonrpc: '2.0',
      id: 20,
      method: 'tools/call',
      params: {
        name: 'parametrix_library_register_project',
        arguments: {
          name: 'Projeto CD1 Bloco A Dutos MCP',
          presetId: 'preset-cd1-gpa-osasco',
          segment: 'architecture',
        },
      },
    })).json();
    expect(regProj.error, JSON.stringify(regProj)).toBeUndefined();
    expect(regProj.result?.structuredContent?.project?.name).toBe('Projeto CD1 Bloco A Dutos MCP');
    expect(regProj.result?.structuredContent?.certificate?.vuc_id).toMatch(/^VUC-ED25519-/);

    const listLib: any = await (await rpc({
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: { name: 'parametrix_library_list', arguments: { origin: 'all' } },
    })).json();
    expect(listLib.error, JSON.stringify(listLib)).toBeUndefined();
    expect(listLib.result?.structuredContent?.hasCd1Library).toBe(true);
    expect(listLib.result?.structuredContent?.presetsCount).toBe(13);
    expect(listLib.result?.structuredContent?.savedProjectsCount).toBeGreaterThanOrEqual(1);
    expect(
      listLib.result?.structuredContent?.entries?.some((e: any) => e.title === 'Projeto CD1 Bloco A Dutos MCP')
    ).toBe(true);
    expect(listLib.result?.structuredContent?.certificate?.vuc_id).toMatch(/^VUC-ED25519-/);

    const restLib: any = await (await fetch(`${URL}/api/library/unified?origin=cd1-field-library`)).json();
    expect(restLib.hasCd1Library).toBe(true);
    expect(restLib.entries?.length).toBe(1);
    expect(restLib.certificate?.vuc_id).toMatch(/^VUC-ED25519-/);
  });

  it('Agentes Ao Vivo Astra/Fable via REST e MCP (10 ferramentas + Ed25519)', async () => {
    const listRes: any = await (await fetch(`${URL}/api/live-agents`)).json();
    expect(listRes.count).toBe(6);

    const runRes: any = await (await fetch(`${URL}/api/live-agents/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'agent-astra-fable-orchestrator' }),
    })).json();
    expect(runRes.mission?.stepsTotal).toBe(10);
    expect(runRes.mission?.stepsSucceeded).toBe(10);
    expect(runRes.mission?.ed25519Verified).toBe(runRes.mission?.ed25519Checked);
    expect(runRes.mission?.ed25519Verified).toBeGreaterThanOrEqual(4);
    expect(runRes.certificate?.vuc_id).toMatch(/^VUC-ED25519-/);

    const mcpAgent: any = await (await rpc({
      jsonrpc: '2.0',
      id: 22,
      method: 'tools/call',
      params: { name: 'parametrix_live_agent_run', arguments: { agentId: 'agent-library-curator' } },
    })).json();
    expect(mcpAgent.error, JSON.stringify(mcpAgent)).toBeUndefined();
    expect(mcpAgent.result?.structuredContent?.mission?.stepsSucceeded).toBe(1);
    expect(mcpAgent.result?.structuredContent?.certificate?.vuc_id).toMatch(/^VUC-ED25519-/);
  });
});

describe('seguranca (via tunel simulado)', () => {
  it.each([['/'], ['/metrics'], ['/api/mcp/ramdisk-start'], ['/api/mcp/colab-gcloud-bridge'], ['/api/rag-mcp-agent']])(
    '%s = 404 pelo tunel', async (p) => {
      for (const m of ['GET', 'POST']) expect((await fetch(URL + p, { method: m, headers: T })).status).toBe(404);
    });
  it('sem token 401; token errado 401; token certo 200', async () => {
    expect((await rpc(list, T)).status).toBe(401);
    expect((await rpc(list, { ...T, Authorization: 'Bearer x' })).status).toBe(401);
    expect((await rpc(list, { ...T, Authorization: `Bearer ${TOKEN}` })).status).toBe(200);
  });
  it('payload gigante nao derruba o servidor', async () => {
    const big = 'A'.repeat(60 * 1024 * 1024);
    await fetch(`${URL}/api/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call',
        params: { name: 'cad_inspect_ipt_step_briefing', arguments: { base64Data: big } } }) }).catch(() => {});
    expect((await rpc(list)).status).toBe(200);
  }, 30000);
});

describe('integracao E2E: AS9100 Blisk MCP, Harness, Auth Open Source, SQLite & Catálogo', () => {
  it('executa sequência UGEE1000BR Blisk LPBF via POST /api/mcp e bloqueia fir-tree / allowPresets=true / CAM phaseLock', async () => {
    const passRes: any = await (await rpc({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'cad.generate_twisted_blade',
        arguments: {
          allowPresets: false,
          phaseLock: 'CAD_ONLY',
          dim_hub_radius_mm: 65,
          dim_tip_radius_mm: 160,
          fillet_radius_mm: 3.5,
          trailing_edge_min_mm: 0.45,
        },
      },
    })).json();
    expect(passRes.result?.structuredContent?.allowPresets).toBe(false);
    expect(passRes.result?.structuredContent?.jacobianPositive).toBe(true);
    expect(passRes.result?.structuredContent?.safetyFactor).toBeGreaterThanOrEqual(1.5);

    const presetReject: any = await (await rpc({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'cad.create_nurbs_hub', arguments: { allowPresets: true } },
    })).json();
    expect(presetReject.error?.code).toBe(-32001);

    const phaseReject: any = await (await rpc({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'cad.create_nurbs_hub', arguments: { allowPresets: false, phaseLock: 'CAM' } },
    })).json();
    expect(phaseReject.error?.code).toBe(-32002);

    const firTreeReject: any = await (await rpc({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'cad.apply_magic_pen_firtree', arguments: { allowPresets: false } },
    })).json();
    expect(firTreeReject.error?.code).toBe(-32601);
    expect(firTreeReject.error?.message).toContain('VUC_REJECT');
  });

  it('executa Qwen SimpleTool Harness + Prevayler Batch Queue via HTTP', async () => {
    const statusRes = await fetch(`${URL}/api/harness/status`);
    expect(statusRes.status).toBe(200);
    const statusJson: any = await statusRes.json();
    expect(statusJson.zeroDownloadReady).toBe(true);
    expect(statusJson.projects.length).toBeGreaterThanOrEqual(11);

    const runRes = await fetch(`${URL}/api/harness/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        layer: 'cad',
        prompt: JSON.stringify({
          axis: 'cam',
          protocol: 'simpletool-wire',
          demand: 'abrir simulacao cinematica 3d kuka com colisao',
        }),
      }),
    });
    expect(runRes.status).toBe(200);
    const runJson: any = await runRes.json();
    expect(runJson.vucHash).toMatch(/^VUC-/);
    expect(runJson.actionsToApply).toContainEqual({
      type: 'open-axis-tool',
      tool: 'kuka-kinematics',
    });

    const batchRes = await fetch(`${URL}/api/harness/batch-queue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'turbina ugee1000br etanol 7 modulos' }),
    });
    expect(batchRes.status).toBe(200);
    const batchJson: any = await batchRes.json();
    expect(batchJson.ok).toBe(true);
    expect(batchJson.batch?.items?.length).toBe(7);
  });

  it('valida Auth Open Source SQLite (/api/auth/login -> /session -> /logout) e catálogo/OpenAPI', async () => {
    const loginRes = await fetch(`${URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ci-integration@parametrix.dev',
        displayName: 'CI Engineer',
        provider: 'proprietary',
        role: 'cam_provider',
        password: 'ci-password-as9100',
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginJson: any = await loginRes.json();
    expect(loginJson.sessionToken).toBeTruthy();

    const sessRes = await fetch(`${URL}/api/auth/session`, {
      headers: { Authorization: `Bearer ${loginJson.sessionToken}` },
    });
    expect(sessRes.status).toBe(200);
    const sessJson: any = await sessRes.json();
    expect(sessJson.authenticated).toBe(true);

    const [openapiRes, camProgramsRes, clawRes, llmsRes, metricsRes, telemetryRes, netdataRes, grafanaRes] = await Promise.all([
      fetch(`${URL}/api/openapi.json`),
      fetch(`${URL}/api/cam/programs`),
      fetch(`${URL}/api/claw/status`),
      fetch(`${URL}/llms.txt`),
      fetch(`${URL}/metrics`),
      fetch(`${URL}/api/resources/telemetry`, {
        headers: { Authorization: `Bearer ${loginJson.sessionToken}` },
      }),
      fetch(`${URL}/api/resources/netdata`),
      fetch(`${URL}/api/resources/grafana`),
    ]);
    expect(openapiRes.status).toBe(200);
    expect(camProgramsRes.status).toBe(200);
    expect(clawRes.status).toBe(200);
    expect(llmsRes.status).toBe(200);
    expect(metricsRes.status).toBe(200);
    expect(await metricsRes.text()).toContain('parametrix_replicated_quota_bytes');

    expect(telemetryRes.status).toBe(200);
    const telemetryJson: any = await telemetryRes.json();
    expect(telemetryJson.colabConfig.replicatedQuotaGb).toBe(20);
    expect(netdataRes.status).toBe(200);
    expect(grafanaRes.status).toBe(200);

    const cfgSaveRes = await fetch(`${URL}/api/colab-gcloud/config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginJson.sessionToken}`,
      },
      body: JSON.stringify({ gpuTier: 'l4-24gb', replicatedQuotaGb: 20 }),
    });
    expect(cfgSaveRes.status).toBe(200);

    const dispatchRes = await fetch(`${URL}/api/inference/dispatch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginJson.sessionToken}`,
      },
      body: JSON.stringify({ prompt: 'Validar NURBS UGEE1000BR', kind: 'llm' }),
    });
    const dispatchJson: any = await dispatchRes.json();
    if (dispatchRes.status === 200) {
      expect(dispatchJson.ok).toBe(true);
    } else {
      expect(dispatchRes.status).toBe(503);
      expect(dispatchJson.ok).toBe(false);
      expect(String(dispatchJson.error || '')).toMatch(/sem fallback simulado|Nenhum motor de infer/i);
    }

    const unauthZip = await fetch(`${URL}/api/sqlite/backup.zip`);
    expect(unauthZip.status).toBe(401);

    const zipRes = await fetch(`${URL}/api/sqlite/backup.zip`, {
      headers: { Authorization: `Bearer ${loginJson.sessionToken}` },
    });
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get('content-type')).toContain('application/zip');
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    expect(zipBuf.readUInt32LE(0)).toBe(0x04034b50);
  });
});

describe('stress / performance', () => {
  it('limite de concorrencia gera 429 sem erro 5xx inesperado', async () => {
    const heavy = { jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'cad_evaluate_nurbs_metrics', arguments: {} } };
    const rs = await Promise.all(Array.from({ length: 80 }, () => rpc(heavy)));
    const codes = rs.map(r => r.status);
    expect(codes.every(c => [200, 429, 503].includes(c))).toBe(true);
    expect(codes).toContain(200);
  }, 30000);
  it('rajada de 100 requisicoes HTTP concorrentes em /api/claw/status e /api/harness/status sem 5xx', async () => {
    const t0 = performance.now();
    const rs = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        fetch(`${URL}${i % 2 === 0 ? '/api/claw/status' : '/api/harness/status'}`)
      )
    );
    const elapsedMs = performance.now() - t0;
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(elapsedMs).toBeLessThan(5000);
  }, 30000);
  it('tools/list: p95 < 50 ms em 200 chamadas sequenciais', async () => {
    const t: number[] = [];
    for (let i = 0; i < 200; i++) { const s = performance.now(); await rpc(list); t.push(performance.now() - s); }
    t.sort((a, b) => a - b); expect(t[Math.floor(t.length * 0.95)]).toBeLessThan(50);
  }, 30000);
});
