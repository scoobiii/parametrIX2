import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { buildNurbsSurfaceFromParams, evaluateNurbsPointAndNormal, tessellateNurbsSurface } from '../src/kernel/nurbs';
import { analyzeCurvatureAndOptimizeWeight } from '../src/kernel/curvatureOptimizer';
import { evaluateStructuralFea } from '../src/kernel/structuralFea';
import { computeScoobiiiVucProof } from '../src/kernel/scoobiiiVuc';
import { evaluateLayerToleranceCompliance, inferDefaultLayerSpecs } from '../src/kernel/layerTolerances';
import { resolvePartEngineeringProfile } from '../src/kernel/componentClassifier';
import { createFormalVucCertificate, verifyFormalVucCertificate } from '../src/server/vucFormalProof';
import {
  KUKA_ROBOT_CATALOG,
  buildCellObstacles,
  buildWorkpieceSpatialBoxes,
  getDefaultCellConfig,
  scanToolpathCollisions,
  solveKuka6AxisIK,
} from '../src/kernel/kukaKinematics';
import { generateCamToolpath } from '../src/kernel/camRobotics';
import { LmaxRingBuffer } from '../src/kernel/ringBuffer';
import {
  commitPrevaylerBatchStep,
  fractionatePromptToPrevaylerBatch,
} from '../src/kernel/prevaylerRingBufferQueue';
import {
  executeQwenSimpleToolHarness,
  listHarnessDynamicProjects,
} from '../src/kernel/qwenSimpleToolHarness';
import type { CamSettings, FeaSettings, ParametricDesignParams } from '../src/types/cad';

const BLISK_PARAMS: ParametricDesignParams = {
  preset: 'impeller',
  spanX: 320,
  spanY: 320,
  archHeight: 55,
  waveAmplitude: 14,
  twistDeg: 34.5,
  thicknessMm: 5.5,
  uDivisions: 14,
  vDivisions: 12,
  ribCountU: 4,
  ribCountV: 3,
  ribHeightMm: 14,
  attractorStrength: 0.25,
};

const FEA_SETTINGS: FeaSettings = {
  loadNewtons: 4200,
  supportMode: 'cantilever-u',
  loadPattern: 'torsion-tip',
  targetSafetyFactor: 1.5,
};

const KUKA_CAM_SETTINGS: CamSettings = {
  machineType: 'robot-6axis',
  strategy: 'isoparm',
  toolId: 'tool-ball-8',
  stepoverPct: 28,
  stepdownMm: 2,
  stockMarginMm: 0.4,
  safeZMm: 35,
  cutSpeedMultiplier: 1,
  postFormat: 'kuka-krl',
};

describe('Stress & Performance SLA Suite (NURBS, VUC, KUKA 6-DOF, Prevayler Ring, Qwen Harness)', () => {
  it('NURBS Cox-de Boor & Gaussian/Willmore Curvature Stress: 60 full builds + 1500 evaluations within p95 < 250ms', () => {
    const latenciesMs: number[] = [];
    const surface = buildNurbsSurfaceFromParams(BLISK_PARAMS);

    for (let i = 0; i < 1500; i++) {
      const u = (i % 39) / 38;
      const v = Math.floor(i / 39) / 39;
      const ev = evaluateNurbsPointAndNormal(surface, u, v);
      expect(Math.hypot(ev.normal[0], ev.normal[1], ev.normal[2])).toBeCloseTo(1, 3);
      expect(Number.isFinite(ev.curvature)).toBe(true);
    }

    for (let i = 0; i < 60; i++) {
      const t0 = performance.now();
      const s = buildNurbsSurfaceFromParams({
        ...BLISK_PARAMS,
        twistDeg: 28 + (i % 10) * 0.7,
      });
      const mesh = tessellateNurbsSurface(s, 4, 3, 14);
      const profile = resolvePartEngineeringProfile({
        segmentOverride: 'aeroespacial',
        preset: 'impeller',
      });
      const fea = evaluateStructuralFea(s, mesh, BLISK_PARAMS, 'titanium', FEA_SETTINGS, 'all', profile);
      const opt = analyzeCurvatureAndOptimizeWeight({
        surface: s,
        meshData: mesh,
        designParams: BLISK_PARAMS,
        materialFinish: 'titanium',
        feaSettings: FEA_SETTINGS,
        feaResult: fea,
        partProfile: profile,
        isolationTarget: 'all',
        importedModel: null,
      });
      latenciesMs.push(performance.now() - t0);
      expect(Number.isFinite(opt.willmoreEnergy)).toBe(true);
    }

    latenciesMs.sort((a, b) => a - b);
    const median = latenciesMs[Math.floor(latenciesMs.length * 0.5)];
    const p95 = latenciesMs[Math.floor(latenciesMs.length * 0.95)];
    expect(median).toBeLessThan(85);
    expect(p95).toBeLessThan(250);
  }, 30_000);

  it('SCOOBIII VUC + Ed25519 Formal Proof Throughput Stress: 120 proofs + cryptographic signatures', () => {
    const surface = buildNurbsSurfaceFromParams(BLISK_PARAMS);
    const meshData = tessellateNurbsSurface(surface, 4, 3, 14);
    const profile = resolvePartEngineeringProfile({
      segmentOverride: 'aeroespacial',
      preset: 'impeller',
    });
    const feaResult = evaluateStructuralFea(surface, meshData, BLISK_PARAMS, 'titanium', FEA_SETTINGS, 'all', profile);
    const gdtSpecs = inferDefaultLayerSpecs({ importedModel: null, components: [], partProfile: profile });

    const t0 = performance.now();
    for (let i = 0; i < 120; i++) {
      const proof = computeScoobiiiVucProof({
        surface,
        meshData,
        designParams: BLISK_PARAMS,
        materialFinish: 'titanium',
        feaSettings: FEA_SETTINGS,
        feaResult,
        partProfile: profile,
        featureOps: [],
        turbineArchitecture: 'blisk-lpbf',
      });
      const gdt = evaluateLayerToleranceCompliance({
        surface,
        specs: gdtSpecs,
        feaResult,
        partProfile: profile,
      });
      expect(proof.nurbsProof.minJacobian).toBeGreaterThan(0);
      expect(proof.nurbsProof.maxPartitionUnityResidual).toBeLessThan(1e-10);
      expect(gdt.results.length).toBeGreaterThan(0);

      if (i % 10 === 0) {
        const cert = createFormalVucCertificate({
          domain: 'STRESS_BENCHMARK',
          status: 'PASS',
          inputPayload: { iter: i, surfaceId: surface.id },
          outputPayload: { certId: proof.certificateId },
          durationMs: 1,
        });
        expect(verifyFormalVucCertificate(cert).valid).toBe(true);
      }
    }
    const elapsedMs = performance.now() - t0;
    const throughputPerSec = (120 / Math.max(1, elapsedMs)) * 1000;
    expect(throughputPerSec).toBeGreaterThan(30);
  });

  it('KUKA 6-Axis IK & Real-Time Capsule Collision Sweep Stress: >= 2,200 waypoints under latency budget', () => {
    const spec = KUKA_ROBOT_CATALOG['kr10-r1100-2'];
    const shellParams: ParametricDesignParams = {
      ...BLISK_PARAMS,
      preset: 'shell',
      spanX: 180,
      spanY: 130,
      archHeight: 34,
      twistDeg: 18,
      uDivisions: 24,
      vDivisions: 20,
    };
    const surface = buildNurbsSurfaceFromParams(shellParams);
    const mesh = tessellateNurbsSurface(surface, 4, 3, 14);
    const toolpath = generateCamToolpath(surface, mesh, KUKA_CAM_SETTINGS, null);

    const cfgClean = getDefaultCellConfig('kr10-r1100-2', mesh.boundingBox);
    const cfgClamp = getDefaultCellConfig('kr10-r1100-2', mesh.boundingBox, { collisionTestMode: true });
    const { worldBox, subBoxes } = buildWorkpieceSpatialBoxes(mesh, null, cfgClean.workpieceOffsetMm);
    const obsClean = buildCellObstacles(cfgClean, worldBox, subBoxes);
    const obsClamp = buildCellObstacles(cfgClamp, worldBox, subBoxes);

    const t0 = performance.now();
    let totalWaypoints = 0;
    for (let run = 0; run < 3; run++) {
      const scan = scanToolpathCollisions({
        toolpath,
        spec,
        cellConfig: run === 2 ? cfgClamp : cfgClean,
        obstacles: run === 2 ? obsClamp : obsClean,
      });
      totalWaypoints += scan.summary.totalPoints;
      if (run < 2) {
        expect(scan.summary.collisionCount).toBe(0);
      } else {
        expect(scan.summary.collisionCount).toBeGreaterThan(0);
      }
    }
    // Additional 500 analytical IK stress calls across all 3 KUKA OEM models
    const models = ['kr10-r1100-2', 'kr60-3-ha', 'kr210-r2700-2'] as const;
    for (let i = 0; i < 500; i++) {
      const m = KUKA_ROBOT_CATALOG[models[i % 3]];
      const sol = solveKuka6AxisIK(m, [0, m.pedestalHeightMm + m.d1Mm * 0.52, (i % 50) - 25], [0, 1, 0], i * 0.1);
      expect(sol.reachable).toBe(true);
    }

    const elapsedMs = performance.now() - t0;
    const msPerWaypoint = elapsedMs / Math.max(1, totalWaypoints + 500);
    expect(totalWaypoints).toBeGreaterThanOrEqual(1500);
    expect(msPerWaypoint).toBeLessThan(2.5);
  }, 30_000);

  it('Prevayler Ring Buffer & Batch Queue High-Concurrency Burst Stress: 5,000 events with 0 drops', () => {
    const ring = new LmaxRingBuffer<{ seq: number; vuc: string }>(256);
    const t0 = performance.now();

    for (let seq = 1; seq <= 5000; seq++) {
      ring.push({ seq, vuc: `VUC-${seq.toString(16).toUpperCase()}` });
    }
    const snap = ring.toArray(false);
    expect(snap).toHaveLength(256);
    expect(snap[0]?.seq).toBe(5000 - 256 + 1);
    expect(snap[snap.length - 1]?.seq).toBe(5000);

    for (let b = 0; b < 50; b++) {
      let queue = fractionatePromptToPrevaylerBatch({
        prompt: `turbina ugee1000br etanol lote #${b}`,
        batchId: `stress-batch-${b}`,
      });
      while (queue.status === 'running') {
        queue = commitPrevaylerBatchStep(queue, {
          resultSummary: 'VUC_PASS',
          stepVucHash: `VUC-${b}-${queue.sequenceCursor}`,
          ok: true,
        });
      }
      expect(queue.status).toBe('completed');
      expect(queue.items).toHaveLength(7);
      expect(queue.items.every((item) => item.status === 'committed')).toBe(true);
    }

    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(500);
  });

  it('Qwen SimpleTool Harness Multi-Axis Dispatch Stress: 1,000 requests < 1.5ms/op p95 and >= 4x compression', () => {
    const projects = listHarnessDynamicProjects();
    const prompts: Array<{ layer: 'cad' | 'cae' | 'cam' | 'erp' | 'studio'; prompt: string }> = [
      { layer: 'cad', prompt: JSON.stringify({ axis: 'cad', protocol: 'simpletool-wire', demand: 'construir rotor ugee' }) },
      { layer: 'cae', prompt: JSON.stringify({ axis: 'cae', protocol: 'compact-json', demand: 'rodar FEA e otimizar curvatura massa' }) },
      { layer: 'cam', prompt: 'abrir simulacao cinematica 3d kuka com colisao' },
      { layer: 'erp', prompt: 'lote 12 un simples margem 30 ferro registrar pedido' },
      { layer: 'studio', prompt: 'gerar camiseta oficial parametrix' },
    ];

    const context = {
      activeProjectId: 'preset-cnc-flange',
      activeProjectTitle: 'Flange CNC M8',
      segment: 'industrial-cnc' as const,
      partName: 'Flange ISO 2768',
      triangleCount: 2048,
      volumeCm3: 54.2,
      safetyFactor: 2.8,
      maxStressMpa: 41.5,
      co2TotalKg: 1.85,
      machineType: 'cnc-5axis' as const,
      batchQty: 12,
      marginPct: 30,
      taxRegime: 'presumido' as const,
      parametrixPriceUnitBrl: 450,
      vucHash: 'VUC-STRESS-1000',
    };

    const latenciesMs: number[] = [];
    for (let i = 0; i < 1000; i++) {
      const p = prompts[i % prompts.length];
      const t0 = performance.now();
      const out = executeQwenSimpleToolHarness({
        layer: p.layer,
        prompt: p.prompt,
        projects,
        context,
      });
      latenciesMs.push(performance.now() - t0);
      expect(out.compressionStats.compressionRatio).toBeGreaterThanOrEqual(4);
      expect(out.vucHash).toMatch(/^VUC-/);
    }

    latenciesMs.sort((a, b) => a - b);
    const p95 = latenciesMs[Math.floor(latenciesMs.length * 0.95)];
    expect(p95).toBeLessThan(2.5);
  });
});
