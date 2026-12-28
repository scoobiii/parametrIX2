import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_VUC_REJECTION_CODES,
  ALLOW_PRESETS,
  AuditLogError,
  PHASE_LOCK,
  SI_VERSION,
  canonicalizeVerdictRfc8785,
  computeVerdictSha256,
  evaluateMeshConvergenceV210,
  evaluateNativeBooleanAvailability,
  evaluateStructuralDecisionV210,
  handleAuditWriteError,
  normalizeStepTimestamp,
  validateLoadcaseV210,
} from '../src/kernel/siV210Contract';

const VALID_LOADCASE = {
  material: {
    name: 'Ti-6Al-4V',
    E_mpa: 113800,
    nu: 0.34,
    rho_kg_m3: 4430,
    rp02_mpa: 880,
    rm_mpa: 950,
    source: 'MMPDS-15',
  },
  rpm: 12000,
  temperature_c: 20,
  limit_loads: ['centrifugal-12000rpm'],
  boundary_conditions: ['hub-bore-fixed'],
  sf_basis: 'yield' as const,
  chord_error_max_mm: 0.05,
  deflection_max_mm: 0.5,
  fillet_radius_min_mm: 1.0,
};

afterEach(() => {
  delete process.env['PARAMETRIX_SANDBOX'];
  vi.restoreAllMocks();
});

describe('siV210Contract', () => {
  it('exposes locked version, phase, presets flag, and all 13 rejection codes', () => {
    expect(SI_VERSION).toBe('2.2.0');
    expect(PHASE_LOCK).toBe('CAD_ONLY');
    expect(ALLOW_PRESETS).toBe(false);
    expect(ALL_VUC_REJECTION_CODES).toHaveLength(13);
    expect(ALL_VUC_REJECTION_CODES).toContain('AUDIT_LOG_UNAVAILABLE');
    expect(ALL_VUC_REJECTION_CODES).toContain('NATIVE_BOOLEAN_UNAVAILABLE');
  });

  it('handles AuditLogError strictly per §1.1 (EROFS + PARAMETRIX_SANDBOX=1 only)', () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

    const erofs = Object.assign(new Error('read-only fs'), { code: 'EROFS' });
    process.env['PARAMETRIX_SANDBOX'] = '1';
    expect(handleAuditWriteError(erofs)).toBe(false);
    expect(stderrSpy).toHaveBeenCalledWith('AUDIT_LOG_SKIPPED: EROFS em sandbox\n');

    delete process.env['PARAMETRIX_SANDBOX'];
    expect(() => handleAuditWriteError(erofs)).toThrowError(AuditLogError);

    process.env['PARAMETRIX_SANDBOX'] = '1';
    const eacces = Object.assign(new Error('denied'), { code: 'EACCES' });
    expect(() => handleAuditWriteError(eacces)).toThrowError(AuditLogError);

    const eperm = Object.assign(new Error('perm'), { code: 'EPERM' });
    expect(() => handleAuditWriteError(eperm)).toThrowError(AuditLogError);

    expect(() => handleAuditWriteError('non-error')).toThrowError(AuditLogError);

    try {
      handleAuditWriteError(eacces);
    } catch (err) {
      expect(err).toBeInstanceOf(AuditLogError);
      expect((err as AuditLogError).code).toBe('AUDIT_LOG_WRITE_FAILED');
    }
  });

  it('guards native boolean availability per §3.2', () => {
    expect(evaluateNativeBooleanAvailability(true)).toEqual({ allowed: true });
    expect(evaluateNativeBooleanAvailability(false)).toEqual({
      allowed: false,
      verdict: 'VUC_REJECT',
      reason_code: 'NATIVE_BOOLEAN_UNAVAILABLE',
    });
  });

  it('validates loadcase.json strictly with zero defaults per §5.3', () => {
    expect(validateLoadcaseV210(null).ok).toBe(false);
    expect(validateLoadcaseV210(undefined)).toMatchObject({ reason_code: 'LOADCASE_MISSING' });
    expect(validateLoadcaseV210([]).ok).toBe(false);
    expect(validateLoadcaseV210({})).toMatchObject({ reason_code: 'LOADCASE_INVALID' });
    expect(validateLoadcaseV210({ ...VALID_LOADCASE, material: [] })).toMatchObject({
      reason_code: 'LOADCASE_INVALID',
    });
    expect(
      validateLoadcaseV210({
        ...VALID_LOADCASE,
        material: { ...VALID_LOADCASE.material, nu: 0.5 },
      })
    ).toMatchObject({ reason_code: 'LOADCASE_INVALID' });
    expect(
      validateLoadcaseV210({
        ...VALID_LOADCASE,
        material: { ...VALID_LOADCASE.material, E_mpa: -10 },
      })
    ).toMatchObject({ reason_code: 'LOADCASE_INVALID' });
    expect(
      validateLoadcaseV210({
        ...VALID_LOADCASE,
        limit_loads: [],
      })
    ).toMatchObject({ reason_code: 'LOADCASE_INVALID' });
    expect(
      validateLoadcaseV210({
        ...VALID_LOADCASE,
        sf_basis: 'invalid',
      })
    ).toMatchObject({ reason_code: 'LOADCASE_INVALID' });

    const okRes = validateLoadcaseV210(VALID_LOADCASE);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.loadcase.material.name).toBe('Ti-6Al-4V');
      expect(okRes.loadcase.sf_basis).toBe('yield');
    }

    const ultimateOk = validateLoadcaseV210({ ...VALID_LOADCASE, sf_basis: 'ultimate' });
    expect(ultimateOk.ok).toBe(true);
  });

  it('validates C3D10 quadratic mesh and 3-level convergence per §5.4', () => {
    expect(
      evaluateMeshConvergenceV210({
        elementType: 'C3D4',
        sigmaH1Mpa: 100,
        sigmaH2Mpa: 105,
        sigmaH3Mpa: 106,
      })
    ).toEqual({
      passed: false,
      reason_code: 'MESH_NOT_CONVERGED',
      mesh_convergence_pct: null,
    });

    expect(
      evaluateMeshConvergenceV210({
        elementType: 'C3D10',
        sigmaH1Mpa: 100,
        sigmaH2Mpa: 100,
        sigmaH3Mpa: 120,
      }).reason_code
    ).toBe('MESH_NOT_CONVERGED');

    const ok = evaluateMeshConvergenceV210({
      elementType: 'C3D10',
      sigmaH1Mpa: 90,
      sigmaH2Mpa: 98,
      sigmaH3Mpa: 100,
    });
    expect(ok.passed).toBe(true);
    expect(ok.reason_code).toBeNull();
    expect(ok.mesh_convergence_pct).toBeCloseTo(2, 6);
  });

  it('evaluates structural decision for heuristic-not-fem and fem per §5.5', () => {
    expect(
      evaluateStructuralDecisionV210({
        internalSolverKind: 'heuristic-not-fem',
        internalSf: 1.0,
        ccxSf: 0,
        maxDeflectionMm: 0.1,
        deflectionMaxMm: 0.5,
      }).reason_code
    ).toBe('EXTERNAL_VALIDATION_UNAVAILABLE');

    expect(
      evaluateStructuralDecisionV210({
        internalSolverKind: 'heuristic-not-fem',
        internalSf: 3.0,
        ccxSf: 1.4,
        maxDeflectionMm: 0.1,
        deflectionMaxMm: 0.5,
      })
    ).toEqual({
      verdict: 'VUC_REJECT',
      reason_code: 'SF_BELOW_MIN',
      sf_divergence_pct: null,
    });

    expect(
      evaluateStructuralDecisionV210({
        internalSolverKind: 'heuristic-not-fem',
        internalSf: 3.0,
        ccxSf: 1.8,
        maxDeflectionMm: 0.6,
        deflectionMaxMm: 0.5,
      }).reason_code
    ).toBe('TOLERANCE_EXCEEDED');

    expect(
      evaluateStructuralDecisionV210({
        internalSolverKind: 'heuristic-not-fem',
        internalSf: 0.5,
        ccxSf: 1.8,
        maxDeflectionMm: 0.2,
        deflectionMaxMm: 0.5,
      })
    ).toEqual({
      verdict: 'VUC_PASS',
      reason_code: null,
      sf_divergence_pct: null,
    });

    expect(
      evaluateStructuralDecisionV210({
        internalSolverKind: 'fem',
        internalSf: 0,
        ccxSf: 2.0,
        maxDeflectionMm: 0.2,
        deflectionMaxMm: 0.5,
      }).reason_code
    ).toBe('SF_BELOW_MIN');

    expect(
      evaluateStructuralDecisionV210({
        internalSolverKind: 'fem',
        internalSf: 1.4,
        ccxSf: 2.0,
        maxDeflectionMm: 0.2,
        deflectionMaxMm: 0.5,
      }).reason_code
    ).toBe('SF_BELOW_MIN');

    expect(
      evaluateStructuralDecisionV210({
        internalSolverKind: 'fem',
        internalSf: 2.5,
        ccxSf: 2.0,
        maxDeflectionMm: 0.2,
        deflectionMaxMm: 0.5,
      }).reason_code
    ).toBe('SF_DIVERGENCE');

    expect(
      evaluateStructuralDecisionV210({
        internalSolverKind: 'fem',
        internalSf: 2.05,
        ccxSf: 2.0,
        maxDeflectionMm: 0.8,
        deflectionMaxMm: 0.5,
      }).reason_code
    ).toBe('TOLERANCE_EXCEEDED');

    const femPass = evaluateStructuralDecisionV210({
      internalSolverKind: 'fem',
      internalSf: 2.05,
      ccxSf: 2.0,
      maxDeflectionMm: 0.2,
      deflectionMaxMm: 0.5,
    });
    expect(femPass.verdict).toBe('VUC_PASS');
    expect(femPass.sf_divergence_pct).toBeCloseTo(2.5, 6);
  });

  it('normalizes STEP timestamps and canonicalizes verdict SHA-256 per §5.6', () => {
    const step = "HEADER;\nFILE_NAME('blisk.step', '2026-12-28T12:00:00', ('a'));\nENDSEC;";
    expect(normalizeStepTimestamp(step)).toContain("'1970-01-01T00:00:00'");

    const a = { z: 1.23456789, a: [Number.POSITIVE_INFINITY, { c: 2, b: 1 }], n: null };
    const b = { a: [null, { b: 1, c: 2 }], n: null, z: 1.23456789 };
    expect(canonicalizeVerdictRfc8785(a)).toBe(canonicalizeVerdictRfc8785(b));
    expect(computeVerdictSha256(a)).toBe(computeVerdictSha256(b));
    expect(computeVerdictSha256(a)).toMatch(/^[0-9A-F]{64}$/);
  });
});
