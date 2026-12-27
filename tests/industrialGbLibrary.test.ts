import { describe, expect, it } from 'vitest';
import {
  INDUSTRIAL_GB_CATALOG,
  buildGbArtifact,
  encodeBinaryStl,
  evaluateAntiLegoGate,
  generateFreeCadStepScript,
  getGbSpecById,
} from '../src/kernel/industrialGbLibrary';
import {
  createEmptyManifest,
  runAutoEvolutionCycle,
} from '../src/kernel/industrialGbAutoEvolve';

describe('industrialGbLibrary — Chinese GB/T real CAD specs & Anti-Lego Gate', () => {
  it('builds every catalog part and assembly as a watertight 2-manifold passing the Anti-Lego Gate', () => {
    expect(INDUSTRIAL_GB_CATALOG.length).toBe(12);

    for (const spec of INDUSTRIAL_GB_CATALOG) {
      const artifact = buildGbArtifact(spec);
      expect(artifact.metrics.watertight, `${spec.id} watertight`).toBe(true);
      expect(artifact.metrics.openEdgeCount, `${spec.id} openEdges`).toBe(0);
      expect(artifact.metrics.nonManifoldEdgeCount, `${spec.id} nonManifold`).toBe(0);
      expect(artifact.metrics.degenerateTriangleCount, `${spec.id} degenerate`).toBe(0);
      expect(artifact.metrics.volumeMm3, `${spec.id} positive volume`).toBeGreaterThan(0);
      expect(artifact.gate.passed, `${spec.id} gate failed: ${artifact.gate.failedIds.join(',')}`).toBe(true);
      expect(artifact.vucHash).toMatch(/^VUC-[0-9A-F]{64}$/);
      expect(artifact.stepStatus).toBe('GENERATOR_READY_FREECAD_REQUIRED');
      expect(artifact.stlStatus).toBe('VERIFIED_BINARY_STL');
    }
  });

  it('encodes valid IEEE-754 binary STL matching exact byte length and triangle count header', () => {
    const spec = getGbSpecById('asm-sfu1605-linear-module')!;
    const artifact = buildGbArtifact(spec);
    const bytes = encodeBinaryStl(artifact.mesh.positions, spec.sku);
    expect(bytes.length).toBe(84 + artifact.metrics.triangleCount * 50);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(80, true)).toBe(artifact.metrics.triangleCount);
  });

  it('generates deterministic FreeCAD AP214 STEP generator scripts referencing exact GB/T standard', () => {
    const flange = getGbSpecById('gbt-9119-dn25-pn16')!;
    const script = generateFreeCadStepScript(flange);
    expect(script).toContain('GB/T 9119-2010');
    expect(script).toContain('solid.exportStep(out_path)');
    expect(script).toContain('boltCount');
  });

  it('rejects toy/lego specs (open mesh, low triangle count, invalid standard, missing BOM)', () => {
    const spec = getGbSpecById('gbt-70-1-m5x20')!;
    const toyReport = evaluateAntiLegoGate(
      { ...spec, standard: 'LEGO-TOY', bom: [] },
      {
        triangleCount: 12,
        volumeMm3: 100,
        analyticalVolumeMm3: 1000,
        volumeRelError: 0.9,
        surfaceAreaMm2: 100,
        massGrams: 1,
        watertight: false,
        openEdgeCount: 4,
        nonManifoldEdgeCount: 0,
        degenerateTriangleCount: 2,
        bboxSizeMm: [10, 10, 10],
      },
      'INVALID-HASH'
    );
    expect(toyReport.passed).toBe(false);
    expect(toyReport.failedIds).toContain('validStandard');
    expect(toyReport.failedIds).toContain('validBom');
    expect(toyReport.failedIds).toContain('watertightMesh');
    expect(toyReport.failedIds).toContain('volumeAccuracy');
    expect(toyReport.failedIds).toContain('minTriangles');
    expect(toyReport.failedIds).toContain('noDegenerateTriangles');
    expect(toyReport.failedIds).toContain('hasIntegrityHash');
  });
});

describe('industrialGbAutoEvolve — closed-loop anti-regression evolution', () => {
  it('progressively promotes generations from empty manifest to CONVERGED', () => {
    const m0 = createEmptyManifest('2026-12-20T00:00:00.000Z');
    const c1 = runAutoEvolutionCycle(m0, { batchSize: 4, nowIso: '2026-12-20T00:01:00.000Z' });
    expect(c1.status).toBe('PROMOTED');
    expect(c1.generation).toBe(1);
    expect(c1.beforeCount).toBe(0);
    expect(c1.afterCount).toBe(4);
    expect(c1.manifest.status).toBe('ACTIVE');

    const c2 = runAutoEvolutionCycle(c1.manifest, { evolveAll: true, nowIso: '2026-12-20T00:02:00.000Z' });
    expect(c2.status).toBe('PROMOTED');
    expect(c2.generation).toBe(2);
    expect(c2.afterCount).toBe(INDUSTRIAL_GB_CATALOG.length);
    expect(c2.manifest.status).toBe('CONVERGED');

    const c3 = runAutoEvolutionCycle(c2.manifest, { batchSize: 2, nowIso: '2026-12-20T00:03:00.000Z' });
    expect(c3.status).toBe('CONVERGED');
    expect(c3.promotedIds).toEqual([]);
  });

  it('rejects promotion when a corrupted spec fails the Anti-Lego Gate', () => {
    const badSpec = {
      ...getGbSpecById('gbt-70-1-m5x20')!,
      id: 'bad-toy-part',
      standard: 'INVALID',
      bom: [],
    };
    const cycle = runAutoEvolutionCycle(null, { catalog: [badSpec], batchSize: 1 });
    expect(cycle.status).toBe('REJECTED');
    expect(cycle.promotedIds).toEqual([]);
    expect(cycle.rejectedReasons[0]).toContain('GATE_FAIL_bad-toy-part');
  });
});
