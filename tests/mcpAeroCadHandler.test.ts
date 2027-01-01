import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import {
  AERO_BLISK_MCP_TOOLS,
  handleAeroCadMcpToolCall,
  isAeroBliskToolName,
} from '../src/server/mcpAeroCadHandler';
import {
  FORBIDDEN_FIRTREE_MCP_TOOL,
  UGEE1000BR_BLISK_MCP_SEQUENCE,
} from '../src/kernel/turbineArchitecture';

const vucOverride = vi.hoisted(() => ({
  active: false,
  minJacobian: 1,
  maxPartitionUnityResidual: 0,
  safetyFactor: null as number | null,
  omitLpbfProof: false,
}));

vi.mock('../src/kernel/scoobiiiVuc', async () => {
  const actual = await vi.importActual<typeof import('../src/kernel/scoobiiiVuc')>(
    '../src/kernel/scoobiiiVuc'
  );
  return {
    ...actual,
    computeScoobiiiVucProof: (input: Parameters<typeof actual.computeScoobiiiVucProof>[0]) => {
      const report = actual.computeScoobiiiVucProof(input);
      if (!vucOverride.active) return report;
      return {
        ...report,
        nurbsProof: {
          ...report.nurbsProof,
          minJacobian: vucOverride.minJacobian,
          maxPartitionUnityResidual: vucOverride.maxPartitionUnityResidual,
        },
        lpbfProof: vucOverride.omitLpbfProof ? undefined : report.lpbfProof,
      };
    },
  };
});

vi.mock('../src/kernel/structuralFea', async () => {
  const actual = await vi.importActual<typeof import('../src/kernel/structuralFea')>(
    '../src/kernel/structuralFea'
  );
  return {
    ...actual,
    evaluateStructuralFea: (...args: Parameters<typeof actual.evaluateStructuralFea>) => {
      const fea = actual.evaluateStructuralFea(...args);
      if (!vucOverride.active || vucOverride.safetyFactor === null) return fea;
      return {
        ...fea,
        safetyFactor: vucOverride.safetyFactor,
      };
    },
  };
});

describe('MCP Aero CAD Handler (AS9100 / UGEE1000BR Blisk LPBF / VUC Governance)', () => {
  it('identifies all aero Blisk tools and the forbidden fir-tree tool', () => {
    expect(AERO_BLISK_MCP_TOOLS).toHaveLength(5);
    for (const seqTool of UGEE1000BR_BLISK_MCP_SEQUENCE) {
      expect(isAeroBliskToolName(seqTool)).toBe(true);
    }
    expect(isAeroBliskToolName(FORBIDDEN_FIRTREE_MCP_TOOL)).toBe(true);
    expect(isAeroBliskToolName('cad_evaluate_nurbs_metrics')).toBe(false);
  });

  it('rejects allowPresets=true, presetId, non-CAD_ONLY phaseLock, forbidden fir-tree, and unknown tool', () => {
    const presetErr = handleAeroCadMcpToolCall('cad.create_nurbs_hub', { allowPresets: true });
    expect(presetErr.ok).toBe(false);
    if (!presetErr.ok) expect(presetErr.code).toBe(-32001);

    const presetIdErr = handleAeroCadMcpToolCall('cad.create_nurbs_hub', {
      allowPresets: false,
      presetId: 'preset-aero-titanium',
    });
    expect(presetIdErr.ok).toBe(false);
    if (!presetIdErr.ok) expect(presetIdErr.code).toBe(-32001);

    const phaseErr = handleAeroCadMcpToolCall('cad.create_nurbs_hub', {
      allowPresets: false,
      phaseLock: 'CAM_CNC',
    });
    expect(phaseErr.ok).toBe(false);
    if (!phaseErr.ok) expect(phaseErr.code).toBe(-32002);

    const firTreeErr = handleAeroCadMcpToolCall(FORBIDDEN_FIRTREE_MCP_TOOL, {
      allowPresets: false,
    });
    expect(firTreeErr.ok).toBe(false);
    if (!firTreeErr.ok) {
      expect(firTreeErr.code).toBe(-32601);
      expect(firTreeErr.message).toContain('VUC_REJECT');
    }

    const unknownErr = handleAeroCadMcpToolCall('cad.nonexistent_tool', { allowPresets: false });
    expect(unknownErr.ok).toBe(false);
    if (!unknownErr.ok) expect(unknownErr.code).toBe(-32601);
  });

  it('rejects invalid radial clearance and VUC_REJECT geometry (overhang, trailing edge, fillet, jacobian, partition, SF)', () => {
    const clearanceErr = handleAeroCadMcpToolCall('cad.generate_twisted_blade', {
      allowPresets: false,
      dim_hub_radius_mm: 80,
      dim_tip_radius_mm: 90,
    });
    expect(clearanceErr.ok).toBe(false);
    if (!clearanceErr.ok) expect(clearanceErr.code).toBe(-32003);

    const boolReject = handleAeroCadMcpToolCall('cad.boolean_fuse_blisk', {
      allowPresets: false,
      dim_hub_radius_mm: 65,
      dim_tip_radius_mm: 160,
    });
    expect(boolReject.ok).toBe(false);
    if (!boolReject.ok) {
      expect(boolReject.code).toBe(-32003);
      expect(boolReject.data?.reasonCode).toBe('NATIVE_BOOLEAN_UNAVAILABLE');
    }

    const overhangErr = handleAeroCadMcpToolCall('cad.generate_twisted_blade', {
      allowPresets: false,
      overhang_min_deg: 28,
      trailing_edge_min_mm: 0.25,
      fillet_radius_mm: 0.5,
      axial_length_mm: 2,
      dim_hub_radius_mm: 45,
      dim_tip_radius_mm: 240,
    });
    expect(overhangErr.ok).toBe(false);
    if (!overhangErr.ok) {
      expect(overhangErr.code).toBe(-32003);
      expect(overhangErr.message).toContain('VUC_REJECT');
      expect(overhangErr.message).toContain('Overhang LPBF');
      expect(overhangErr.message).toContain('Bordo de fuga');
      expect(overhangErr.message).toContain('Raio concordância Blisk');
    }

    // Cover Jacobian <= 0, Partition != 1, SF < 1.5, and lpbfProof undefined fallback
    vucOverride.active = true;
    vucOverride.minJacobian = -0.02;
    vucOverride.maxPartitionUnityResidual = 0.05;
    vucOverride.safetyFactor = 1.12;
    vucOverride.omitLpbfProof = true;
    try {
      const mathReject = handleAeroCadMcpToolCall('cad.generate_twisted_blade', {
        allowPresets: false,
        dim_hub_radius_mm: 20,
        dim_tip_radius_mm: 650,
        axial_length_mm: 1,
        overhang_min_deg: 55,
        trailing_edge_min_mm: 0.5,
        fillet_radius_mm: 2.0,
      });
      expect(mathReject.ok).toBe(false);
      if (!mathReject.ok) {
        expect(mathReject.message).toContain('Jacobiano degenerado');
        expect(mathReject.message).toContain('Partição Cox-de Boor');
        expect(mathReject.message).toContain('Fator de Segurança');
      }

      // Pass path when lpbfProof is undefined (covers resultPayload fallback)
      vucOverride.minJacobian = 1;
      vucOverride.maxPartitionUnityResidual = 0;
      vucOverride.safetyFactor = null;
      const fallbackPass = handleAeroCadMcpToolCall('vuc.run_scoobiii_certification', {
        allowPresets: false,
        dim_hub_radius_mm: 65,
        dim_tip_radius_mm: 160,
      });
      expect(fallbackPass.ok).toBe(true);
      if (fallbackPass.ok) expect(fallbackPass.result.lpbfSelfSupporting).toBe(true);
    } finally {
      vucOverride.active = false;
      vucOverride.safetyFactor = null;
      vucOverride.omitLpbfProof = false;
    }
  });

  it('passes full VUC certification across non-boolean AS9100 Blisk LPBF tools and rejects cad.boolean_fuse_blisk per §3.2', () => {
    for (const toolName of UGEE1000BR_BLISK_MCP_SEQUENCE) {
      const res = handleAeroCadMcpToolCall(toolName, {
        allowPresets: false,
        phaseLock: 'CAD_ONLY',
        dim_hub_radius_mm: 65,
        dim_tip_radius_mm: 160,
        axial_length_mm: 55,
        blade_count: 32,
        twist_angle_deg: 34.5,
        fillet_radius_mm: 3.5,
        trailing_edge_min_mm: 0.45,
      });
      if (toolName === 'cad.boolean_fuse_blisk') {
        expect(res.ok).toBe(false);
        if (!res.ok) expect(res.data?.reasonCode).toBe('NATIVE_BOOLEAN_UNAVAILABLE');
        continue;
      }
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.result.normStandard).toBe('Aeroespacial AS9100');
        expect(res.result.toleranceClass).toBe('ISO 2768-f');
        expect(res.result.material).toBe('Titânio');
        expect(res.result.phaseLock).toBe('CAD_ONLY');
        expect(res.result.allowPresets).toBe(false);
        expect(res.result.jacobianPositive).toBe(true);
        expect(res.result.partitionOfUnity).toBe(true);
        expect(res.result.safetyFactorPass).toBe(true);
        expect(res.result.lpbfSelfSupporting).toBe(true);
      }
    }
  });

  it('enforces §1.1: rejects VUC_PASS on EROFS+PARAMETRIX_SANDBOX=1 and throws on EACCES', () => {
    const erofsErr = Object.assign(new Error('EROFS'), { code: 'EROFS' });
    const prevSandbox = process.env['PARAMETRIX_SANDBOX'];
    process.env['PARAMETRIX_SANDBOX'] = '1';
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const spy = vi.spyOn(fs, 'mkdirSync').mockImplementationOnce(() => {
      throw erofsErr;
    });
    const res = handleAeroCadMcpToolCall(
      'vuc.run_scoobiii_certification',
      undefined as unknown as Record<string, unknown>
    );
    spy.mockRestore();
    stderrSpy.mockRestore();
    if (prevSandbox === undefined) delete process.env['PARAMETRIX_SANDBOX'];
    else process.env['PARAMETRIX_SANDBOX'] = prevSandbox;

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe(-32003);
      expect(res.data?.reasonCode).toBe('AUDIT_LOG_UNAVAILABLE');
    }

    const eaccesErr = Object.assign(new Error('EACCES'), { code: 'EACCES' });
    const spyEacces = vi.spyOn(fs, 'mkdirSync').mockImplementationOnce(() => {
      throw eaccesErr;
    });
    expect(() =>
      handleAeroCadMcpToolCall('vuc.run_scoobiii_certification', {
        allowPresets: false,
        dim_hub_radius_mm: 65,
        dim_tip_radius_mm: 160,
      })
    ).toThrow(/Falha ao gravar o audit log/);
    spyEacces.mockRestore();
  });
});
