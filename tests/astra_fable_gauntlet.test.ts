import { describe, expect, it } from 'vitest';
import { buildNurbsSurfaceFromParams, tessellateNurbsSurface } from '../src/kernel/nurbs';
import { resolvePartEngineeringProfile } from '../src/kernel/componentClassifier';
import { evaluateStructuralFea } from '../src/kernel/structuralFea';
import { computeScoobiiiVucProof } from '../src/kernel/scoobiiiVuc';
import {
  SPUR_GEAR_SPEC,
  buildSpurGearMesh,
  computeSpurGearMetrics,
  validateSpurGearSpec,
} from '../src/kernel/spurGear';
import type { FeaSettings, ParametricDesignParams } from '../src/types/cad';

const BASE_PARAMS: ParametricDesignParams = {
  preset: 'shell',
  spanX: 200,
  spanY: 160,
  archHeight: 50,
  waveAmplitude: 14,
  twistDeg: 10,
  thicknessMm: 6,
  uDivisions: 24,
  vDivisions: 24,
  ribCountU: 4,
  ribCountV: 3,
  ribHeightMm: 14,
  attractorStrength: 0.4,
};

const BASE_FEA: FeaSettings = {
  loadNewtons: 4500,
  supportMode: 'edge-clamped',
  loadPattern: 'center-point',
  targetSafetyFactor: 1.5,
};

function runKernelProof(params: ParametricDesignParams) {
  const surface = buildNurbsSurfaceFromParams(params);
  const meshData = tessellateNurbsSurface(
    surface,
    params.ribCountU,
    params.ribCountV,
    params.ribHeightMm
  );
  const partProfile = resolvePartEngineeringProfile({ preset: params.preset });
  const feaResult = evaluateStructuralFea(
    surface,
    meshData,
    params,
    'titanium',
    BASE_FEA,
    'all',
    partProfile
  );
  return {
    feaResult,
    proof: computeScoobiiiVucProof({
      surface,
      meshData,
      designParams: params,
      materialFinish: 'titanium',
      feaSettings: BASE_FEA,
      feaResult,
      partProfile,
      featureOps: [],
    }),
  };
}

describe('Astra/Fable Gauntlet — Gates Determinísticos onde LLMs falham', () => {
  it('1. Determinismo absoluto: mesmas entradas geram certificateId e invariantes idênticos', () => {
    const a = runKernelProof(BASE_PARAMS);
    const b = runKernelProof(BASE_PARAMS);

    expect(a.proof.certificateId).toBe(b.proof.certificateId);
    expect(a.proof.nurbsProof.clampedKnotsValid).toBe(true);
    expect(a.proof.nurbsProof.maxPartitionUnityResidual).toBeLessThan(1e-10);
    expect(a.proof.nurbsProof.minJacobian).toBeGreaterThan(0);
    expect(a.proof.nurbsProof.netVolumeCm3).toBe(b.proof.nurbsProof.netVolumeCm3);
  });

  it('2. Varredura paramétrica extrema (torção, altura e espessura) sem degeneração NURBS', () => {
    const cases: Array<Partial<ParametricDesignParams>> = [
      { twistDeg: -35, archHeight: 80, thicknessMm: 4 },
      { twistDeg: 0, archHeight: 10, thicknessMm: 2 },
      { twistDeg: 40, archHeight: 65, thicknessMm: 12 },
      { spanX: 320, spanY: 90, waveAmplitude: 25, ribCountU: 6, ribCountV: 2 },
    ];

    for (const override of cases) {
      const { proof } = runKernelProof({ ...BASE_PARAMS, ...override });
      expect(proof.nurbsProof.clampedKnotsValid).toBe(true);
      expect(proof.nurbsProof.maxPartitionUnityResidual).toBeLessThan(1e-10);
      expect(proof.nurbsProof.minJacobian).toBeGreaterThan(0);
      expect(Number.isFinite(proof.nurbsProof.netVolumeCm3)).toBe(true);
      expect(proof.nurbsProof.netVolumeCm3).toBeGreaterThan(0);
    }
  });

  it('3. Monotonicidade física: aumentar espessura deve aumentar volume líquido e reduzir tensão/manter SF', () => {
    const thin = runKernelProof({ ...BASE_PARAMS, thicknessMm: 3 });
    const thick = runKernelProof({ ...BASE_PARAMS, thicknessMm: 10 });

    expect(thick.proof.nurbsProof.netVolumeCm3).toBeGreaterThan(
      thin.proof.nurbsProof.netVolumeCm3
    );
    expect(thick.feaResult.safetyFactor).toBeGreaterThanOrEqual(
      thin.feaResult.safetyFactor
    );
  });

  it('4. Engrenagem ISO 53 / 21771: geometria fechada + recusa explícita de spec fisicamente impossível', () => {
    expect(() => validateSpurGearSpec(SPUR_GEAR_SPEC)).not.toThrow();
    const metrics = computeSpurGearMetrics(SPUR_GEAR_SPEC);
    const mesh = buildSpurGearMesh(SPUR_GEAR_SPEC);
    expect(mesh.positions.length).toBeGreaterThan(0);
    expect(metrics.volumeMm3).toBeGreaterThan(0);

    // Adversarial: furo central maior que o diâmetro de raiz / módulo <= 0 / z inválido
    expect(() =>
      validateSpurGearSpec({ ...SPUR_GEAR_SPEC, moduleMm: 0 })
    ).toThrow();
    expect(() =>
      validateSpurGearSpec({ ...SPUR_GEAR_SPEC, teeth: 2 })
    ).toThrow();
    expect(() =>
      validateSpurGearSpec({ ...SPUR_GEAR_SPEC, boreDiameterMm: 200 })
    ).toThrow();
  });
});
