import crypto from 'node:crypto';
import { z } from 'zod';

export const JSON_RPC_ERROR_CODES = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  PRESET_FORBIDDEN: -32001,
  PHASE_LOCK_VIOLATION: -32002,
  VUC_REJECT: -32003,
} as const;

export const ALLOWED_MCP_METHODS = [
  'initialize',
  'notifications/initialized',
  'ping',
  'tools/list',
  'tools/call',
] as const;

export type JsonRpcId = string | number | null;

export const JsonRpcIdSchema = z.union([z.string(), z.number().finite(), z.null()]);

export const JsonRpcRequestEnvelopeSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: JsonRpcIdSchema.optional(),
  method: z.string().min(1).max(128),
  params: z.record(z.string(), z.unknown()).optional(),
});

export type ValidJsonRpcRequestEnvelope = z.infer<typeof JsonRpcRequestEnvelopeSchema>;

export const ToolsCallParamsSchema = z.object({
  name: z.string().min(1).max(128),
  arguments: z.record(z.string(), z.unknown()).optional(),
});

export type ValidToolsCallParams = z.infer<typeof ToolsCallParamsSchema>;

export const AeroBliskOptionalArgsSchema = z.object({
  allowPresets: z.boolean().optional(),
  presetId: z.string().optional(),
  phaseLock: z.string().optional(),
  architecture: z.literal('Peça Única (Blisk)').optional(),
  manufacturing_process: z.literal('LPBF').optional(),
  dim_hub_radius_mm: z.number().finite().positive().optional(),
  dim_tip_radius_mm: z.number().finite().positive().optional(),
  axial_length_mm: z.number().finite().positive().optional(),
  blade_count: z.number().finite().int().positive().optional(),
  twist_angle_deg: z.number().finite().optional(),
  fillet_radius_mm: z.number().finite().positive().optional(),
  trailing_edge_min_mm: z.number().finite().positive().optional(),
  overhang_min_deg: z.number().finite().optional(),
});

export type ValidAeroBliskArgs = z.infer<typeof AeroBliskOptionalArgsSchema>;

export type JsonRpcParseResult =
  | {
      ok: true;
      id: JsonRpcId;
      method: string;
      params: Record<string, unknown>;
    }
  | {
      ok: false;
      id: JsonRpcId;
      code: number;
      message: string;
      issues: string[];
    };

export type AeroBliskArgsValidationResult =
  | {
      ok: true;
      args: ValidAeroBliskArgs;
    }
  | {
      ok: false;
      code: number;
      message: string;
      issues: string[];
    };

function extractSafeId(raw: unknown): JsonRpcId {
  if (raw && typeof raw === 'object' && 'id' in raw) {
    const candidate = (raw as Record<string, unknown>).id;
    const parsed = JsonRpcIdSchema.safeParse(candidate);
    if (parsed.success) return parsed.data;
  }
  return null;
}

function formatZodIssues(err: z.ZodError): string[] {
  return err.issues.map((issue) => {
    const pathStr = issue.path.length > 0 ? issue.path.join('.') : 'root';
    return `${pathStr}: ${issue.message}`;
  });
}

/**
 * Validates a raw HTTP body as a strict JSON-RPC 2.0 request envelope.
 * Rejects missing/invalid `jsonrpc: "2.0"`, non-finite IDs, or non-object `params`.
 */
export function parseJsonRpcRequest(rawBody: unknown): JsonRpcParseResult {
  const safeId = extractSafeId(rawBody);
  const envelope = JsonRpcRequestEnvelopeSchema.safeParse(rawBody);
  if (!envelope.success) {
    const issues = formatZodIssues(envelope.error);
    return {
      ok: false,
      id: safeId,
      code: JSON_RPC_ERROR_CODES.INVALID_REQUEST,
      message: `INVALID_REQUEST: Envelope JSON-RPC 2.0 inválido (${issues.join('; ')}).`,
      issues,
    };
  }

  return {
    ok: true,
    id: envelope.data.id ?? null,
    method: envelope.data.method,
    params: envelope.data.params ?? {},
  };
}

/**
 * Validates `params` for a JSON-RPC `tools/call` invocation.
 */
export function parseToolsCallParams(
  rawParams: Record<string, unknown>
):
  | { ok: true; name: string; arguments: Record<string, unknown> }
  | { ok: false; code: number; message: string; issues: string[] } {
  const parsed = ToolsCallParamsSchema.safeParse(rawParams);
  if (!parsed.success) {
    const issues = formatZodIssues(parsed.error);
    return {
      ok: false,
      code: JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      message: `INVALID_PARAMS: Parâmetros de tools/call inválidos (${issues.join('; ')}).`,
      issues,
    };
  }
  return {
    ok: true,
    name: parsed.data.name,
    arguments: parsed.data.arguments ?? {},
  };
}

/**
 * Enforces CAD_ONLY / AS9100 / allowPresets=false governance rules before
 * evaluating any aero-Blisk NURBS tool, preserving distinct JSON-RPC error codes.
 */
export function validateAeroBliskToolArgs(rawArgs: unknown): AeroBliskArgsValidationResult {
  const normalized = rawArgs === undefined || rawArgs === null ? {} : rawArgs;
  if (typeof normalized !== 'object' || Array.isArray(normalized)) {
    return {
      ok: false,
      code: JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      message: 'INVALID_PARAMS: arguments deve ser um objeto JSON.',
      issues: ['arguments: expected object'],
    };
  }

  const record = normalized as Record<string, unknown>;

  if (record.allowPresets === true || typeof record.presetId === 'string') {
    return {
      ok: false,
      code: JSON_RPC_ERROR_CODES.PRESET_FORBIDDEN,
      message:
        'PRESET_FORBIDDEN: É estritamente proibido carregar presets prontos ou modelos externos (allowPresets deve ser false).',
      issues: ['allowPresets/presetId forbidden by AS9100 CAD_ONLY policy'],
    };
  }

  if (typeof record.phaseLock === 'string' && record.phaseLock !== 'CAD_ONLY') {
    return {
      ok: false,
      code: JSON_RPC_ERROR_CODES.PHASE_LOCK_VIOLATION,
      message: `PHASE_LOCK_VIOLATION: Fase travada em CAD_ONLY (recebido '${record.phaseLock}'). Não acione CAM CNC, KUKA ou LCA.`,
      issues: [`phaseLock: expected 'CAD_ONLY', received '${record.phaseLock}'`],
    };
  }

  const parsed = AeroBliskOptionalArgsSchema.safeParse(record);
  if (!parsed.success) {
    const issues = formatZodIssues(parsed.error);
    return {
      ok: false,
      code: JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      message: `INVALID_PARAMS: Argumentos Blisk inválidos (${issues.join('; ')}).`,
      issues,
    };
  }

  return { ok: true, args: parsed.data };
}

/**
 * Computes a deterministic SHA-256 hex digest over any canonical verdict payload.
 */
export function computeMcpVerdictHash(payload: Record<string, unknown>): string {
  const canonical = JSON.stringify(payload, Object.keys(payload).sort());
  return crypto.createHash('sha256').update(canonical).digest('hex');
}
