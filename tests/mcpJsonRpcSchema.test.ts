import { describe, expect, it } from 'vitest';
import {
  JSON_RPC_ERROR_CODES,
  computeMcpVerdictHash,
  parseJsonRpcRequest,
  parseToolsCallParams,
  validateAeroBliskToolArgs,
} from '../src/server/mcpJsonRpcSchema';
import { handleAeroCadMcpToolCall } from '../src/server/mcpAeroCadHandler';

describe('mcpJsonRpcSchema (Zod strict JSON-RPC 2.0 + CAD_ONLY)', () => {
  it('accepts valid JSON-RPC 2.0 envelopes', () => {
    const res = parseJsonRpcRequest({
      jsonrpc: '2.0',
      id: 42,
      method: 'tools/call',
      params: { name: 'cad.create_nurbs_hub', arguments: { allowPresets: false } },
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.id).toBe(42);
      expect(res.method).toBe('tools/call');
    }
  });

  it('rejects missing or invalid jsonrpc version with -32600', () => {
    const missing = parseJsonRpcRequest({ id: 1, method: 'tools/list' });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.code).toBe(JSON_RPC_ERROR_CODES.INVALID_REQUEST);
      expect(missing.id).toBe(1);
    }

    const wrong = parseJsonRpcRequest({ jsonrpc: '1.0', id: 'abc', method: 'ping' });
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) {
      expect(wrong.code).toBe(JSON_RPC_ERROR_CODES.INVALID_REQUEST);
      expect(wrong.id).toBe('abc');
    }
  });

  it('rejects invalid params in tools/call with -32602', () => {
    const emptyName = parseToolsCallParams({ name: '' });
    expect(emptyName.ok).toBe(false);
    if (!emptyName.ok) {
      expect(emptyName.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);
    }

    const badArgs = parseToolsCallParams({ name: 'cad.create_nurbs_hub', arguments: ['bad'] });
    expect(badArgs.ok).toBe(false);
    if (!badArgs.ok) {
      expect(badArgs.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);
    }
  });

  it('enforces allowPresets=false, CAD_ONLY phaseLock, and finite bounds', () => {
    const presetErr = validateAeroBliskToolArgs({ allowPresets: true });
    expect(presetErr.ok).toBe(false);
    if (!presetErr.ok) expect(presetErr.code).toBe(JSON_RPC_ERROR_CODES.PRESET_FORBIDDEN);

    const presetIdErr = validateAeroBliskToolArgs({ presetId: 'preset-iae-ugee1000br' });
    expect(presetIdErr.ok).toBe(false);
    if (!presetIdErr.ok) expect(presetIdErr.code).toBe(JSON_RPC_ERROR_CODES.PRESET_FORBIDDEN);

    const phaseErr = validateAeroBliskToolArgs({ allowPresets: false, phaseLock: 'CAM' });
    expect(phaseErr.ok).toBe(false);
    if (!phaseErr.ok) expect(phaseErr.code).toBe(JSON_RPC_ERROR_CODES.PHASE_LOCK_VIOLATION);

    const nonPositive = validateAeroBliskToolArgs({
      allowPresets: false,
      phaseLock: 'CAD_ONLY',
      dim_hub_radius_mm: -10,
    });
    expect(nonPositive.ok).toBe(false);
    if (!nonPositive.ok) expect(nonPositive.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

    const nonFinite = validateAeroBliskToolArgs({
      allowPresets: false,
      phaseLock: 'CAD_ONLY',
      dim_tip_radius_mm: Number.POSITIVE_INFINITY,
    });
    expect(nonFinite.ok).toBe(false);
    if (!nonFinite.ok) expect(nonFinite.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

    const nonIntBlades = validateAeroBliskToolArgs({
      allowPresets: false,
      phaseLock: 'CAD_ONLY',
      blade_count: 24.5,
    });
    expect(nonIntBlades.ok).toBe(false);
    if (!nonIntBlades.ok) expect(nonIntBlades.code).toBe(JSON_RPC_ERROR_CODES.INVALID_PARAMS);

    const ok = validateAeroBliskToolArgs({
      allowPresets: false,
      phaseLock: 'CAD_ONLY',
      dim_hub_radius_mm: 65,
      dim_tip_radius_mm: 160,
    });
    expect(ok.ok).toBe(true);
  });

  it('emits deterministic 64-hex SHA-256 verdict hash on VUC_PASS and VUC_REJECT', () => {
    const h1 = computeMcpVerdictHash({ b: 2, a: 1 });
    const h2 = computeMcpVerdictHash({ a: 1, b: 2 });
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[a-f0-9]{64}$/);

    const pass = handleAeroCadMcpToolCall('cad.generate_twisted_blade', {
      allowPresets: false,
      phaseLock: 'CAD_ONLY',
      dim_hub_radius_mm: 65,
      dim_tip_radius_mm: 160,
      fillet_radius_mm: 3.5,
      trailing_edge_min_mm: 0.5,
    });
    expect(pass.ok).toBe(true);
    if (pass.ok) {
      expect(String(pass.result.verdictSha256)).toMatch(/^[a-f0-9]{64}$/);
      expect(pass.result.jacobianPositive).toBe(true);
      expect(pass.result.partitionOfUnity).toBe(true);
      expect(Number(pass.result.safetyFactor)).toBeGreaterThanOrEqual(1.5);
    }

    const reject = handleAeroCadMcpToolCall('cad.generate_twisted_blade', {
      allowPresets: false,
      phaseLock: 'CAD_ONLY',
      dim_hub_radius_mm: 65,
      dim_tip_radius_mm: 75,
    });
    expect(reject.ok).toBe(false);
    if (!reject.ok) {
      expect(reject.code).toBe(JSON_RPC_ERROR_CODES.VUC_REJECT);
      expect(String(reject.data?.verdictSha256)).toMatch(/^[a-f0-9]{64}$/);
    }
  });
});
