import { describe, expect, it } from 'vitest';
import {
  BASELINE_BOWL_GEOMETRIES,
  checkCeramicManufacturability,
  evaluateReducedOrderSplash,
  generateCandidateBowls,
  runPoseidonOptimization,
} from '../src/kernel/poseidonSplashOptimizer';

describe('poseidonSplashOptimizer', () => {
  it('enforces ceramic manufacturability VUC gates honestly', () => {
    expect(checkCeramicManufacturability(BASELINE_BOWL_GEOMETRIES[0]).manufacturable).toBe(true);
    expect(
      checkCeramicManufacturability({ ...BASELINE_BOWL_GEOMETRIES[0], wallThicknessMm: 5.0 })
        .reason
    ).toContain('wall < 8.0');
    expect(
      checkCeramicManufacturability({ ...BASELINE_BOWL_GEOMETRIES[0], draftAngleDeg: 1.0 }).reason
    ).toContain('draft angle');
    expect(
      checkCeramicManufacturability({ ...BASELINE_BOWL_GEOMETRIES[0], throatRadiusMm: 20.0 }).reason
    ).toContain('throat radius');
    expect(
      checkCeramicManufacturability({ ...BASELINE_BOWL_GEOMETRIES[0], entrySlopeDeg: 89.0 }).reason
    ).toContain('entry slope');
  });

  it('reduces splash height for grazing shallow-film ribbed geometry versus steep deep pool', () => {
    const cond = {
      dropHeightMm: 260,
      projectileDiameterMm: 28,
      eccentricityMm: 5,
      surfaceTensionScale: 1.0,
    };
    const steep = evaluateReducedOrderSplash(BASELINE_BOWL_GEOMETRIES[2], cond);
    const grazing = evaluateReducedOrderSplash(
      {
        id: 'grazing',
        label: 'Grazing',
        source: 'candidate',
        entrySlopeDeg: 18,
        waterDepthMm: 18,
        throatRadiusMm: 70,
        ribAmplitudeMm: 2.5,
        contactAngleDeg: 22,
        wallThicknessMm: 10,
        draftAngleDeg: 3.5,
      },
      cond
    );
    expect(grazing.splashHeightMm).toBeLessThan(steep.splashHeightMm);
    expect(grazing.weberNumber).toBeGreaterThan(0);
    expect(grazing.bondNumber).toBeGreaterThan(0);
  });

  it('executes exact 6 baseline + 48 candidates + 888 simulations + 120 paired tests deterministically', () => {
    const candidates = generateCandidateBowls(48, 20261219);
    expect(candidates).toHaveLength(48);

    const report = runPoseidonOptimization({
      candidateCount: 48,
      pairedVerificationTests: 120,
      seed: 20261219,
    });
    expect(report.solverFidelity).toBe('REDUCED_ORDER_ANALYTICAL');
    expect(report.externalCfdRequired).toBe(true);
    expect(report.baselineCount).toBe(6);
    expect(report.candidateCount).toBe(48);
    expect(report.totalSimulations).toBe(888);
    expect(report.pairedVerificationTests).toBe(120);
    expect(report.winner.manufacturable).toBe(true);
    expect(report.pairedMeanReductionPct).toBeGreaterThan(0);
    expect(report.pairedWinnerBetterCount).toBeGreaterThan(90);
    expect(report.topCandidates).toHaveLength(5);
  });
});
