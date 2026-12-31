import crypto from 'node:crypto';

/**
 * ParametrIX2 — System Instruction v2.1.0 strict contracts.
 * Enforces:
 * - §1.1 AuditLogError & handleAuditWriteError (EROFS + PARAMETRIX_SANDBOX=1 only)
 * - §2 PHASE_LOCK = 'CAD_ONLY'
 * - §3 ALLOW_PRESETS = false
 * - §3.2 NATIVE_BOOLEAN_UNAVAILABLE guard
 * - §5.3 Strict loadcase.json validation with ZERO defaults
 * - §5.4 Quadratic C3D10 mesh convergence check (C3D4 forbidden)
 * - §5.5 Structural decision for `fem` vs `heuristic-not-fem`
 * - §5.6 Deterministic STEP FILE_NAME timestamp normalization + RFC 8785 verdict SHA-256
 * - §5.7 Complete set of 13 rejection codes
 */

export const SI_VERSION = '2.2.0' as const;
export const PHASE_LOCK = 'CAD_ONLY' as const;
export const ALLOW_PRESETS = false as const;

export const PARTITION_UNITY_MAX_RESIDUAL = 1e-10 as const;
export const EPSILON_GEO_MM = 0.01 as const;
export const MIN_SAFETY_FACTOR = 1.5 as const;
export const MAX_SF_DIVERGENCE_PCT = 10 as const;
export const MAX_MESH_CONVERGENCE_PCT = 5 as const;
export const STEP_DETERMINISTIC_TIMESTAMP = '1970-01-01T00:00:00' as const;

export type VucRejectionCode =
  | 'EXTERNAL_VALIDATION_UNAVAILABLE'
  | 'NURBS_GATE_FAILED'
  | 'NATIVE_BOOLEAN_UNAVAILABLE'
  | 'BREP_INVALID'
  | 'GEOMETRY_MISMATCH'
  | 'LOADCASE_MISSING'
  | 'LOADCASE_INVALID'
  | 'MESH_NOT_CONVERGED'
  | 'SF_BELOW_MIN'
  | 'SF_DIVERGENCE'
  | 'TOLERANCE_EXCEEDED'
  | 'NON_REPRODUCIBLE'
  | 'AUDIT_LOG_UNAVAILABLE';

export const ALL_VUC_REJECTION_CODES: readonly VucRejectionCode[] = [
  'EXTERNAL_VALIDATION_UNAVAILABLE',
  'NURBS_GATE_FAILED',
  'NATIVE_BOOLEAN_UNAVAILABLE',
  'BREP_INVALID',
  'GEOMETRY_MISMATCH',
  'LOADCASE_MISSING',
  'LOADCASE_INVALID',
  'MESH_NOT_CONVERGED',
  'SF_BELOW_MIN',
  'SF_DIVERGENCE',
  'TOLERANCE_EXCEEDED',
  'NON_REPRODUCIBLE',
  'AUDIT_LOG_UNAVAILABLE',
] as const;

export type InternalSolverKind = 'fem' | 'heuristic-not-fem';
export type SfBasis = 'yield' | 'ultimate';

export class AuditLogError extends Error {
  readonly code = 'AUDIT_LOG_WRITE_FAILED' as const;

  constructor(cause: unknown) {
    super('Falha ao gravar o audit log', { cause });
    this.name = 'AuditLogError';
  }
}

/**
 * §1.1: Returns false ONLY when errno === 'EROFS' AND PARAMETRIX_SANDBOX === '1'.
 * Any other error (including EACCES and EPERM) throws AuditLogError.
 */
export function handleAuditWriteError(err: unknown): false {
  const errno = err instanceof Error && 'code' in err ? err.code : undefined;
  if (errno === 'EROFS' && process.env['PARAMETRIX_SANDBOX'] === '1') {
    process.stderr.write('AUDIT_LOG_SKIPPED: EROFS em sandbox\n');
    return false;
  }
  throw new AuditLogError(err);
}

/**
 * §3.2: While native boolean/trim/fillet is not implemented in src/kernel/nurbs.ts,
 * the operation must explicitly reject with NATIVE_BOOLEAN_UNAVAILABLE.
 */
export function evaluateNativeBooleanAvailability(
  nativeImplemented: false
): { allowed: false; verdict: 'VUC_REJECT'; reason_code: 'NATIVE_BOOLEAN_UNAVAILABLE' };
export function evaluateNativeBooleanAvailability(
  nativeImplemented: true
): { allowed: true };
export function evaluateNativeBooleanAvailability(implemented: boolean):
  | { allowed: true }
  | { allowed: false; verdict: 'VUC_REJECT'; reason_code: 'NATIVE_BOOLEAN_UNAVAILABLE' } {
  if (implemented) {
    return { allowed: true };
  }
  return {
    allowed: false,
    verdict: 'VUC_REJECT',
    reason_code: 'NATIVE_BOOLEAN_UNAVAILABLE',
  };
}

export interface LoadcaseMaterialV210 {
  name: string;
  E_mpa: number;
  nu: number;
  rho_kg_m3: number;
  rp02_mpa: number;
  rm_mpa: number;
  source: string;
}

export interface LoadcaseV210 {
  material: LoadcaseMaterialV210;
  rpm: number;
  temperature_c: number;
  limit_loads: string[];
  boundary_conditions: string[];
  sf_basis: SfBasis;
  chord_error_max_mm: number;
  deflection_max_mm: number;
  fillet_radius_min_mm: number;
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNonEmptyStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(isNonEmptyString);
}

/**
 * §5.3: Strict loadcase.json validator with zero defaults.
 */
export function validateLoadcaseV210(raw: unknown):
  | { ok: true; loadcase: LoadcaseV210 }
  | { ok: false; verdict: 'VUC_REJECT'; reason_code: 'LOADCASE_MISSING' | 'LOADCASE_INVALID'; detail: string } {
  if (raw === null || raw === undefined) {
    return {
      ok: false,
      verdict: 'VUC_REJECT',
      reason_code: 'LOADCASE_MISSING',
      detail: 'loadcase.json ausente.',
    };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      verdict: 'VUC_REJECT',
      reason_code: 'LOADCASE_INVALID',
      detail: 'loadcase.json deve ser um objeto JSON.',
    };
  }

  const obj = raw as Record<string, unknown>;
  const mat = obj['material'];
  if (mat === null || mat === undefined || typeof mat !== 'object' || Array.isArray(mat)) {
    return {
      ok: false,
      verdict: 'VUC_REJECT',
      reason_code: 'LOADCASE_INVALID',
      detail: 'Campo material obrigatório ausente ou inválido.',
    };
  }

  const m = mat as Record<string, unknown>;
  if (
    !isNonEmptyString(m['name']) ||
    !isPositiveFiniteNumber(m['E_mpa']) ||
    typeof m['nu'] !== 'number' ||
    !Number.isFinite(m['nu']) ||
    m['nu'] <= 0 ||
    m['nu'] >= 0.5 ||
    !isPositiveFiniteNumber(m['rho_kg_m3']) ||
    !isPositiveFiniteNumber(m['rp02_mpa']) ||
    !isPositiveFiniteNumber(m['rm_mpa']) ||
    !isNonEmptyString(m['source'])
  ) {
    return {
      ok: false,
      verdict: 'VUC_REJECT',
      reason_code: 'LOADCASE_INVALID',
      detail: 'Propriedades de material incompletas ou inválidas (sem valores default).',
    };
  }

  const sfBasis = obj['sf_basis'];
  if (
    !isNonNegativeFiniteNumber(obj['rpm']) ||
    typeof obj['temperature_c'] !== 'number' ||
    !Number.isFinite(obj['temperature_c']) ||
    !isNonEmptyStringArray(obj['limit_loads']) ||
    !isNonEmptyStringArray(obj['boundary_conditions']) ||
    (sfBasis !== 'yield' && sfBasis !== 'ultimate') ||
    !isPositiveFiniteNumber(obj['chord_error_max_mm']) ||
    !isPositiveFiniteNumber(obj['deflection_max_mm']) ||
    !isPositiveFiniteNumber(obj['fillet_radius_min_mm'])
  ) {
    return {
      ok: false,
      verdict: 'VUC_REJECT',
      reason_code: 'LOADCASE_INVALID',
      detail: 'Campos de carga, contorno, sf_basis ou limites geométricos inválidos.',
    };
  }

  return {
    ok: true,
    loadcase: {
      material: {
        name: m['name'].trim(),
        E_mpa: m['E_mpa'],
        nu: m['nu'],
        rho_kg_m3: m['rho_kg_m3'],
        rp02_mpa: m['rp02_mpa'],
        rm_mpa: m['rm_mpa'],
        source: m['source'].trim(),
      },
      rpm: obj['rpm'],
      temperature_c: obj['temperature_c'],
      limit_loads: obj['limit_loads'].map((entry) => entry.trim()),
      boundary_conditions: obj['boundary_conditions'].map((entry) => entry.trim()),
      sf_basis: sfBasis,
      chord_error_max_mm: obj['chord_error_max_mm'],
      deflection_max_mm: obj['deflection_max_mm'],
      fillet_radius_min_mm: obj['fillet_radius_min_mm'],
    },
  };
}

/**
 * §5.4: Validates quadratic C3D10 mesh requirement (C3D4 forbidden) and 3-level convergence.
 */
export function evaluateMeshConvergenceV210(params: {
  elementType: string;
  sigmaH1Mpa: number;
  sigmaH2Mpa: number;
  sigmaH3Mpa: number;
}): {
  passed: boolean;
  reason_code: VucRejectionCode | null;
  mesh_convergence_pct: number | null;
} {
  if (
    params.elementType !== 'C3D10' ||
    !isPositiveFiniteNumber(params.sigmaH1Mpa) ||
    !isPositiveFiniteNumber(params.sigmaH2Mpa) ||
    !isPositiveFiniteNumber(params.sigmaH3Mpa)
  ) {
    return {
      passed: false,
      reason_code: 'MESH_NOT_CONVERGED',
      mesh_convergence_pct: null,
    };
  }

  const convergencePct =
    (Math.abs(params.sigmaH3Mpa - params.sigmaH2Mpa) / params.sigmaH3Mpa) * 100;
  if (convergencePct > MAX_MESH_CONVERGENCE_PCT) {
    return {
      passed: false,
      reason_code: 'MESH_NOT_CONVERGED',
      mesh_convergence_pct: convergencePct,
    };
  }

  return {
    passed: true,
    reason_code: null,
    mesh_convergence_pct: convergencePct,
  };
}

/**
 * §5.5: Evaluates structural pass/reject using ccx as reference SF.
 * For `heuristic-not-fem`, internal_sf is informational only and sf_divergence_pct is null.
 */
export function evaluateStructuralDecisionV210(params: {
  internalSolverKind: InternalSolverKind;
  internalSf: number;
  ccxSf: number;
  maxDeflectionMm: number;
  deflectionMaxMm: number;
}): {
  verdict: 'VUC_PASS' | 'VUC_REJECT';
  reason_code: VucRejectionCode | null;
  sf_divergence_pct: number | null;
} {
  if (
    !isPositiveFiniteNumber(params.ccxSf) ||
    !isNonNegativeFiniteNumber(params.maxDeflectionMm) ||
    !isPositiveFiniteNumber(params.deflectionMaxMm)
  ) {
    return {
      verdict: 'VUC_REJECT',
      reason_code: 'EXTERNAL_VALIDATION_UNAVAILABLE',
      sf_divergence_pct: null,
    };
  }

  if (params.internalSolverKind === 'heuristic-not-fem') {
    if (params.ccxSf < MIN_SAFETY_FACTOR) {
      return {
        verdict: 'VUC_REJECT',
        reason_code: 'SF_BELOW_MIN',
        sf_divergence_pct: null,
      };
    }
    if (params.maxDeflectionMm > params.deflectionMaxMm) {
      return {
        verdict: 'VUC_REJECT',
        reason_code: 'TOLERANCE_EXCEEDED',
        sf_divergence_pct: null,
      };
    }
    return {
      verdict: 'VUC_PASS',
      reason_code: null,
      sf_divergence_pct: null,
    };
  }

  if (!isPositiveFiniteNumber(params.internalSf)) {
    return {
      verdict: 'VUC_REJECT',
      reason_code: 'SF_BELOW_MIN',
      sf_divergence_pct: null,
    };
  }

  const divergencePct = (Math.abs(params.internalSf - params.ccxSf) / params.ccxSf) * 100;
  if (Math.min(params.internalSf, params.ccxSf) < MIN_SAFETY_FACTOR) {
    return {
      verdict: 'VUC_REJECT',
      reason_code: 'SF_BELOW_MIN',
      sf_divergence_pct: divergencePct,
    };
  }
  if (divergencePct > MAX_SF_DIVERGENCE_PCT) {
    return {
      verdict: 'VUC_REJECT',
      reason_code: 'SF_DIVERGENCE',
      sf_divergence_pct: divergencePct,
    };
  }
  if (params.maxDeflectionMm > params.deflectionMaxMm) {
    return {
      verdict: 'VUC_REJECT',
      reason_code: 'TOLERANCE_EXCEEDED',
      sf_divergence_pct: divergencePct,
    };
  }

  return {
    verdict: 'VUC_PASS',
    reason_code: null,
    sf_divergence_pct: divergencePct,
  };
}

/**
 * §5.6: Normalizes FILE_NAME timestamp in a STEP file to 1970-01-01T00:00:00.
 */
export function normalizeStepTimestamp(stepContent: string): string {
  return stepContent.replace(
    /(FILE_NAME\([^,]+,\s*')[^']+(')/,
    `$1${STEP_DETERMINISTIC_TIMESTAMP}$2`
  );
}

function normalizeJsonValue(value: unknown): unknown {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return null;
    }
    return Number(value.toPrecision(6));
  }
  if (Array.isArray(value)) {
    return value.map(normalizeJsonValue);
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = normalizeJsonValue(record[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * §5.6: RFC 8785-style canonical JSON serialization with floats rounded to 6 significant digits.
 */
export function canonicalizeVerdictRfc8785(payload: unknown): string {
  return JSON.stringify(normalizeJsonValue(payload));
}

export function computeVerdictSha256(payload: unknown): string {
  return crypto
    .createHash('sha256')
    .update(canonicalizeVerdictRfc8785(payload), 'utf8')
    .digest('hex')
    .toUpperCase();
}
