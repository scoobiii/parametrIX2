import { describe, expect, it } from 'vitest';
import {
  M2M_QUICK_TEMPLATES,
  compileMcpToQwenFrame,
  extractVucStatusFromPayload,
} from '../src/kernel/harnessM2mRouter';

describe('harnessM2mRouter', () => {
  it('exposes deterministic quick templates with MCP and Harness routes', () => {
    expect(M2M_QUICK_TEMPLATES.length).toBeGreaterThanOrEqual(4);
    expect(M2M_QUICK_TEMPLATES.some((t) => t.routeTarget === 'mcp')).toBe(true);
    expect(M2M_QUICK_TEMPLATES.some((t) => t.routeTarget === 'harness')).toBe(true);
  });

  it('compiles JSON-RPC 2.0 tools/call with params.name and params.arguments to simpletool-wire', () => {
    const frame = compileMcpToQwenFrame({
      rawInput: JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: {
          name: 'cad_run_structural_fea',
          arguments: { forceN: 4500, material: 'Ti|6Al;4V\n' },
        },
      }),
      protocol: 'simpletool-wire',
      projectId: 'proj-alpha',
    });

    expect(frame.inputKind).toBe('jsonrpc');
    expect(frame.routeTarget).toBe('mcp');
    expect(frame.layer).toBe('cae');
    expect(frame.toolName).toBe('cad_run_structural_fea');
    expect(frame.qwenWirePayload).toBe(
      'STv1|cae|cad_run_structural_fea|forceN=4500;material=Ti_6Al_4V_|p=proj-alpha'
    );
    expect(frame.wireBytes).toBeLessThan(frame.rawBytes);
    expect(frame.speedupFactor).toBeGreaterThan(1);
    expect(frame.estimatedTokensSaved).toBeGreaterThan(0);
    expect(frame.allowPresets).toBe(false);
  });

  it('compiles JSON-RPC 2.0 without params.name or arguments and handles array params', () => {
    const listFrame = compileMcpToQwenFrame({
      rawInput: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: [] }),
      protocol: 'compact-json',
    });
    expect(listFrame.inputKind).toBe('jsonrpc');
    expect(listFrame.toolName).toBe('tools/list');
    expect(listFrame.toolArgs).toEqual({});
    expect(listFrame.qwenWirePayload).toContain('|none|p=active-workspace');
    expect(JSON.parse(listFrame.compactJsonPayload)).toMatchObject({
      v: 1,
      ax: 'cad',
      fn: 'tools/list',
      p: 'active-workspace',
      a: {},
    });

    const badArgsFrame = compileMcpToQwenFrame({
      rawInput: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'cam_generate_gcode', arguments: ['invalid'] },
      }),
      protocol: 'simpletool-wire',
      projectId: ' ',
    });
    expect(badArgsFrame.layer).toBe('cam');
    expect(badArgsFrame.toolArgs).toEqual({});
    expect(badArgsFrame.qwenWirePayload).toContain('p=active-workspace');
  });

  it('infers erp, studio, and fallback layers across tool names', () => {
    const erp = compileMcpToQwenFrame({
      rawInput: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'erp_quote_part' },
      }),
      protocol: 'simpletool-wire',
    });
    expect(erp.layer).toBe('erp');

    const studio = compileMcpToQwenFrame({
      rawInput: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'studio_brand_render' },
      }),
      protocol: 'simpletool-wire',
    });
    expect(studio.layer).toBe('studio');

    const cadFallback = compileMcpToQwenFrame({
      rawInput: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'cad_evaluate_nurbs_metrics', arguments: { a: null } },
      }),
      protocol: 'simpletool-wire',
      fallbackLayer: 'cad',
    });
    expect(cadFallback.layer).toBe('cad');
    expect(cadFallback.qwenWirePayload).toContain('a=|');
  });

  it('compiles compact-json fenced in markdown with protocol/fn/tool/args/axis/layer overrides', () => {
    const frameA = compileMcpToQwenFrame({
      rawInput:
        '```json\n' +
        JSON.stringify({
          axis: 'CAM',
          fn: 'cad_build_part',
          protocol: 'compact-json',
          args: { partType: 'spur-gear-iso53' },
        }) +
        '\n```',
      protocol: 'simpletool-wire',
    });
    expect(frameA.inputKind).toBe('compact-json');
    expect(frameA.routeTarget).toBe('harness');
    expect(frameA.layer).toBe('cam');
    expect(frameA.protocol).toBe('compact-json');
    expect(frameA.toolArgs).toEqual({ partType: 'spur-gear-iso53', allowPresets: false });

    const frameB = compileMcpToQwenFrame({
      rawInput: JSON.stringify({
        layer: 'unknown-axis',
        tool: 'my_tool',
        args: ['not-an-object'],
      }),
      protocol: 'simpletool-wire',
      fallbackLayer: 'cae',
    });
    expect(frameB.layer).toBe('cae');
    expect(frameB.toolName).toBe('my_tool');
    expect(frameB.toolArgs).toEqual({ allowPresets: false });

    const frameC = compileMcpToQwenFrame({
      rawInput: JSON.stringify({
        axis: 42,
        protocol: 'simpletool-wire',
      }),
      protocol: 'compact-json',
      fallbackLayer: 'erp',
    });
    expect(frameC.layer).toBe('erp');
    expect(frameC.protocol).toBe('simpletool-wire');
    expect(frameC.toolName).toBe('cad_dispatch_prompt');
  });

  it('falls back to text route on invalid JSON or plain text prompt', () => {
    const invalidJson = compileMcpToQwenFrame({
      rawInput: '{broken json}',
      protocol: 'simpletool-wire',
    });
    expect(invalidJson.inputKind).toBe('text');
    expect(invalidJson.routeTarget).toBe('harness');
    expect(invalidJson.toolArgs).toEqual({ q: '{broken json}', allowPresets: false });

    const plain = compileMcpToQwenFrame({
      rawInput: 'rodar analise vuc para titanio',
      protocol: 'compact-json',
      fallbackLayer: 'cad',
    });
    expect(plain.inputKind).toBe('text');
    expect(plain.layer).toBe('cae');
  });

  it('extracts VUC statuses accurately from MCP and Harness payloads', () => {
    expect(extractVucStatusFromPayload(null)).toEqual({ status: 'PENDING', vucId: null });
    expect(extractVucStatusFromPayload('str')).toEqual({ status: 'PENDING', vucId: null });
    expect(extractVucStatusFromPayload({})).toEqual({ status: 'PENDING', vucId: null });
    expect(
      extractVucStatusFromPayload({ error: { message: 'VUC_REJECT: jacobian <= 0' } })
    ).toEqual({ status: 'REJECT', vucId: null });
    expect(extractVucStatusFromPayload({ error: { message: 'Internal failure' } })).toEqual({
      status: 'ERROR',
      vucId: null,
    });
    expect(extractVucStatusFromPayload({ vucHash: 'VUC-ABC123DEF' })).toEqual({
      status: 'PASS',
      vucId: 'VUC-ABC123DEF',
    });
    expect(
      extractVucStatusFromPayload({
        result: { content: [{ type: 'text', text: 'VUC_REJECT safety factor 1.1' }] },
      })
    ).toEqual({ status: 'REJECT', vucId: null });
    expect(
      extractVucStatusFromPayload({
        result: { content: [{ type: 'text', text: 'Proof emitted VUC-99AABBCC' }] },
      })
    ).toEqual({ status: 'PASS', vucId: 'VUC-99AABBCC' });
    expect(
      extractVucStatusFromPayload({
        result: { content: [{ type: 'text', text: 'ok without hash' }] },
      })
    ).toEqual({ status: 'PASS', vucId: null });
    expect(extractVucStatusFromPayload({ result: { tools: [] } })).toEqual({
      status: 'PASS',
      vucId: null,
    });
  });
});
