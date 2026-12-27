import { describe, expect, it } from 'vitest';
import {
  checkGeometryBoundaryOracle,
  checkPhysicsSafetyOracle,
  createSeededPrng,
  runErrorSpaceQuantification,
  shrinkFailingInput,
  wilsonUpperBound95,
} from '../src/kernel/errorSpaceQuantifier';

describe('errorSpaceQuantifier', () => {
  it('generates reproducible sequences with createSeededPrng', () => {
    const a = createSeededPrng(42);
    const b = createSeededPrng(42);
    const seqA = [a(), a(), a()];
    const seqB = [b(), b(), b()];
    expect(seqA).toEqual(seqB);
    expect(seqA.every((n) => n >= 0 && n < 1)).toBe(true);
  });

  it('shrinks failing inputs recursively to a minimal counterexample', () => {
    const min = shrinkFailingInput('abcdef|ghijklmn', (s) => s.includes('|'));
    expect(min).toBe('|');

    const alreadyMin = shrinkFailingInput('x', (s) => s === 'x');
    expect(alreadyMin).toBe('x');

    const shortStop = shrinkFailingInput('abcde', (s) => s.includes('a'), 1);
    expect(shortStop.length).toBeLessThanOrEqual(5);
  });

  it('enforces geometric boundary and partition-of-unity oracles', () => {
    expect(
      checkGeometryBoundaryOracle({
        spanX: 200,
        spanZ: 150,
        thicknessMm: 6,
        kappaMax: 0.01,
        uDivisions: 24,
        jacobianNorm: 1.5,
        partitionSum: 1,
      }).valid
    ).toBe(true);

    expect(
      checkGeometryBoundaryOracle({
        spanX: Number.NaN,
        spanZ: 150,
        thicknessMm: 6,
        kappaMax: 0.01,
        uDivisions: 24,
        jacobianNorm: 1.5,
        partitionSum: 1,
      }).reason
    ).toContain('non-finite');

    expect(
      checkGeometryBoundaryOracle({
        spanX: -1,
        spanZ: 150,
        thicknessMm: 6,
        kappaMax: 0.01,
        uDivisions: 24,
        jacobianNorm: 1.5,
        partitionSum: 1,
      }).reason
    ).toContain('non-positive');

    expect(
      checkGeometryBoundaryOracle({
        spanX: 200,
        spanZ: 150,
        thicknessMm: 6,
        kappaMax: 0.01,
        uDivisions: 24,
        jacobianNorm: 0,
        partitionSum: 1,
      }).reason
    ).toContain('Jacobian');

    expect(
      checkGeometryBoundaryOracle({
        spanX: 200,
        spanZ: 150,
        thicknessMm: 6,
        kappaMax: 0.01,
        uDivisions: 24,
        jacobianNorm: 1.5,
        partitionSum: 1.1,
      }).reason
    ).toContain('partition-of-unity');

    expect(
      checkGeometryBoundaryOracle({
        spanX: 1e200,
        spanZ: 1e200,
        thicknessMm: 6,
        kappaMax: 1e200,
        uDivisions: 1,
        jacobianNorm: 1.5,
        partitionSum: 1,
      }).reason
    ).toContain('chordal');
  });

  it('enforces physics safety-factor oracle (SF >= 1.50)', () => {
    expect(
      checkPhysicsSafetyOracle({
        forceN: 4500,
        yieldStrengthMpa: 310,
        maxStressMpa: 120,
      }).valid
    ).toBe(true);

    expect(
      checkPhysicsSafetyOracle({
        forceN: 0,
        yieldStrengthMpa: 310,
        maxStressMpa: 0,
      }).safetyFactor
    ).toBe(Number.POSITIVE_INFINITY);

    expect(
      checkPhysicsSafetyOracle({
        forceN: Number.POSITIVE_INFINITY,
        yieldStrengthMpa: 310,
        maxStressMpa: 100,
      }).reason
    ).toContain('non-finite');

    expect(
      checkPhysicsSafetyOracle({
        forceN: -10,
        yieldStrengthMpa: 310,
        maxStressMpa: 100,
      }).reason
    ).toContain('invalid sign');

    expect(
      checkPhysicsSafetyOracle({
        forceN: 9000,
        yieldStrengthMpa: 310,
        maxStressMpa: 280,
      }).reason
    ).toContain('safetyFactor < 1.50');
  });

  it('runs deterministic multi-class quantification and reports SEM blind spots honestly', () => {
    const rep = runErrorSpaceQuantification({ iterations: 600, seed: 1337 });
    expect(rep.executedCases).toBe(600);
    expect(rep.totalInvariantFailures).toBe(0);
    expect(rep.totalBlindSpots).toBeGreaterThan(0);
    expect(rep.verdict).toBe('SEALED_WITH_BLIND_SPOTS');
    expect(rep.classes).toHaveLength(6);
    expect(rep.classes.find((c) => c.id === 'PROTO')?.status).toBe('SEALED');
    expect(rep.classes.find((c) => c.id === 'GOV')?.status).toBe('SEALED');
    expect(rep.classes.find((c) => c.id === 'GEOM')?.status).toBe('SEALED');
    expect(rep.classes.find((c) => c.id === 'PHYS')?.status).toBe('SEALED');
    expect(rep.classes.find((c) => c.id === 'SEC')?.status).toBe('SEALED');
    expect(rep.classes.find((c) => c.id === 'SEM')?.status).toBe('BLIND_SPOT');
    expect(rep.casesPerSecond).toBeGreaterThan(0);

    const def = runErrorSpaceQuantification();
    expect(def.executedCases).toBe(10000);
    expect(def.totalInvariantFailures).toBe(0);
    expect(def.wilson95UpperBound).toBeLessThan(4e-4);

    expect(wilsonUpperBound95(0, 0)).toBe(1.0);
    expect(wilsonUpperBound95(0, 100000)).toBeLessThan(4e-5);
    expect(wilsonUpperBound95(10, 1000)).toBeGreaterThan(0.01);
  });
});
