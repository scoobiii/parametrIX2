import type { HarnessLayer, QwenWireProtocol } from './qwenSimpleToolHarness';

export type M2mInputKind = 'jsonrpc' | 'compact-json' | 'text';

export interface M2mCompiledFrame {
  inputKind: M2mInputKind;
  routeTarget: 'mcp' | 'harness';
  layer: HarnessLayer;
  protocol: QwenWireProtocol;
  rpcMethod: string;
  toolName: string;
  toolArgs: Record<string, unknown>;
  mcpEnvelopeJson: string;
  qwenWirePayload: string;
  compactJsonPayload: string;
  rawBytes: number;
  wireBytes: number;
  speedupFactor: number;
  estimatedTokensSaved: number;
  allowPresets: false;
}

export interface M2mQuickTemplate {
  id: string;
  label: string;
  layer: HarnessLayer;
  routeTarget: 'mcp' | 'harness';
  description: string;
  payload: string;
}

export const M2M_QUICK_TEMPLATES: M2mQuickTemplate[] = [
  {
    id: 'mcp-tools-list',
    label: 'tools/list',
    layer: 'cad',
    routeTarget: 'mcp',
    description: 'Lista todas as ferramentas reais registradas em POST /api/mcp',
    payload: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, null, 2),
  },
  {
    id: 'mcp-nurbs-metrics',
    label: 'NURBS Metrics',
    layer: 'cad',
    routeTarget: 'mcp',
    description: 'Avalia área, volume e curvatura NURBS Cox-de Boor no kernel servidor',
    payload: JSON.stringify(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'cad_evaluate_nurbs_metrics',
          arguments: { spanX: 210, spanY: 145, archHeight: 52, thicknessMm: 6 },
        },
      },
      null,
      2
    ),
  },
  {
    id: 'mcp-fea-solve',
    label: 'FEA Von Mises',
    layer: 'cae',
    routeTarget: 'mcp',
    description: 'Executa análise estrutural determinística no servidor',
    payload: JSON.stringify(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'cad_run_structural_fea',
          arguments: { forceN: 4500, material: 'Ti-6Al-4V', thicknessMm: 6 },
        },
      },
      null,
      2
    ),
  },
  {
    id: 'mcp-vuc-proof',
    label: 'VUC Proof',
    layer: 'cae',
    routeTarget: 'mcp',
    description: 'Emite prova matemática determinística SCOOBIII / VUC',
    payload: JSON.stringify(
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'cad_get_scoobiii_vuc_proof',
          arguments: { allowPresets: false, standard: 'AS9100' },
        },
      },
      null,
      2
    ),
  },
  {
    id: 'harness-blisk-lpbf',
    label: 'Blisk UGEE1000BR',
    layer: 'cad',
    routeTarget: 'harness',
    description: 'Gera frame compacto para rotor Blisk monolítico LPBF em Titânio',
    payload: JSON.stringify(
      {
        axis: 'cad',
        fn: 'cad.boolean_fuse_blisk',
        protocol: 'simpletool-wire',
        args: { partType: 'ugee1000br-blisk-lpbf', material: 'Titânio', allowPresets: false },
        demand: 'gerar rotor UGEE1000BR Blisk LPBF',
      },
      null,
      2
    ),
  },
  {
    id: 'harness-gear-m2',
    label: 'Gear M2 Z24',
    layer: 'cam',
    routeTarget: 'harness',
    description: 'Engrenagem ISO 53 M2 Z24 + sincronia CAM CNC',
    payload: JSON.stringify(
      {
        axis: 'cam',
        fn: 'cad_build_part',
        protocol: 'compact-json',
        args: { partType: 'spur-gear-iso53', machineType: 'cnc-3axis', allowPresets: false },
        demand: 'desenha engrenagem m2 z24',
      },
      null,
      2
    ),
  },
];

function utf8Bytes(input: string): number {
  return new TextEncoder().encode(input).length;
}

function sanitizeWireToken(val: unknown): string {
  return String(val ?? '')
    .replace(/[|;\n\r]+/g, '_')
    .trim()
    .slice(0, 48);
}

function inferLayerFromTool(toolName: string, fallback: HarnessLayer): HarnessLayer {
  const lower = toolName.toLowerCase();
  if (lower.includes('fea') || lower.includes('vuc') || lower.includes('multiphysics') || lower.includes('curvature')) {
    return 'cae';
  }
  if (lower.includes('cam') || lower.includes('kuka') || lower.includes('gcode') || lower.includes('certify')) {
    return 'cam';
  }
  if (lower.includes('erp') || lower.includes('plm') || lower.includes('quote')) {
    return 'erp';
  }
  if (lower.includes('studio') || lower.includes('brand')) {
    return 'studio';
  }
  return fallback;
}

function normalizeLayer(raw: unknown, fallback: HarnessLayer): HarnessLayer {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'cad' || cleaned === 'cae' || cleaned === 'cam' || cleaned === 'erp' || cleaned === 'studio') {
    return cleaned;
  }
  return fallback;
}

function toFlatWireArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args).slice(0, 6);
  if (entries.length === 0) return 'none';
  return entries.map(([k, v]) => `${sanitizeWireToken(k)}=${sanitizeWireToken(v)}`).join(';');
}

export function compileMcpToQwenFrame(params: {
  rawInput: string;
  protocol: QwenWireProtocol;
  fallbackLayer?: HarnessLayer;
  projectId?: string;
}): M2mCompiledFrame {
  const fallbackLayer: HarnessLayer = params.fallbackLayer ?? 'cad';
  const projectId = params.projectId?.trim() || 'active-workspace';
  const trimmed = params.rawInput.trim();

  let inputKind: M2mInputKind = 'text';
  let routeTarget: 'mcp' | 'harness' = 'harness';
  let rpcMethod = 'tools/call';
  let toolName = 'cad_dispatch_prompt';
  let toolArgs: Record<string, unknown> = { allowPresets: false };
  let layer: HarnessLayer = fallbackLayer;
  let protocol: QwenWireProtocol = params.protocol;
  let mcpEnvelopeJson = '';

  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (stripped.startsWith('{') && stripped.endsWith('}')) {
    try {
      const parsed = JSON.parse(stripped) as Record<string, unknown>;
      if (parsed.jsonrpc === '2.0' && typeof parsed.method === 'string') {
        inputKind = 'jsonrpc';
        routeTarget = 'mcp';
        rpcMethod = parsed.method;
        const p =
          parsed.params && typeof parsed.params === 'object' && !Array.isArray(parsed.params)
            ? (parsed.params as Record<string, unknown>)
            : {};
        toolName = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : parsed.method;
        toolArgs =
          p.arguments && typeof p.arguments === 'object' && !Array.isArray(p.arguments)
            ? (p.arguments as Record<string, unknown>)
            : {};
        layer = inferLayerFromTool(toolName, fallbackLayer);
        mcpEnvelopeJson = JSON.stringify(parsed, null, 2);
      } else {
        inputKind = 'compact-json';
        routeTarget = 'harness';
        layer = normalizeLayer(parsed.axis ?? parsed.layer, fallbackLayer);
        if (parsed.protocol === 'simpletool-wire' || parsed.protocol === 'compact-json') {
          protocol = parsed.protocol;
        }
        const fnCandidate =
          typeof parsed.fn === 'string'
            ? parsed.fn.trim()
            : typeof parsed.tool === 'string'
              ? parsed.tool.trim()
              : '';
        if (fnCandidate) toolName = fnCandidate;
        const argCandidate =
          parsed.args && typeof parsed.args === 'object' && !Array.isArray(parsed.args)
            ? (parsed.args as Record<string, unknown>)
            : {};
        toolArgs = { ...argCandidate, allowPresets: false };
        mcpEnvelopeJson = JSON.stringify(
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: toolName, arguments: toolArgs },
          },
          null,
          2
        );
      }
    } catch {
      inputKind = 'text';
    }
  }

  if (inputKind === 'text') {
    routeTarget = 'harness';
    layer = inferLayerFromTool(trimmed, fallbackLayer);
    toolArgs = { q: trimmed.slice(0, 96), allowPresets: false };
    mcpEnvelopeJson = JSON.stringify(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: toolName, arguments: toolArgs },
      },
      null,
      2
    );
  }

  const compactJsonPayload = JSON.stringify({
    v: 1,
    ax: layer,
    fn: toolName,
    p: projectId,
    a: toolArgs,
  });

  const qwenWirePayload = `STv1|${layer}|${sanitizeWireToken(toolName)}|${toFlatWireArgs(toolArgs)}|p=${sanitizeWireToken(projectId)}`;

  const selectedWire = protocol === 'compact-json' ? compactJsonPayload : qwenWirePayload;
  const rawBytes = utf8Bytes(mcpEnvelopeJson);
  const wireBytes = utf8Bytes(selectedWire);
  const speedupFactor = Number((rawBytes / Math.max(1, wireBytes)).toFixed(2));
  const estimatedTokensSaved = Math.max(0, Math.round((rawBytes - wireBytes) / 3.8));

  return {
    inputKind,
    routeTarget,
    layer,
    protocol,
    rpcMethod,
    toolName,
    toolArgs,
    mcpEnvelopeJson,
    qwenWirePayload,
    compactJsonPayload,
    rawBytes,
    wireBytes,
    speedupFactor,
    estimatedTokensSaved,
    allowPresets: false,
  };
}

export function extractVucStatusFromPayload(payload: unknown): {
  status: 'PASS' | 'REJECT' | 'PENDING' | 'ERROR';
  vucId: string | null;
} {
  if (!payload || typeof payload !== 'object') {
    return { status: 'PENDING', vucId: null };
  }
  const obj = payload as Record<string, unknown>;
  if (obj.error) {
    const errStr = JSON.stringify(obj.error);
    if (errStr.includes('VUC_REJECT')) {
      return { status: 'REJECT', vucId: null };
    }
    return { status: 'ERROR', vucId: null };
  }
  const vucHash = typeof obj.vucHash === 'string' && obj.vucHash ? obj.vucHash : null;
  if (vucHash) {
    return { status: 'PASS', vucId: vucHash };
  }
  const result = obj.result as Record<string, unknown> | undefined;
  if (result) {
    const text = Array.isArray(result.content)
      ? (result.content[0] as { text?: string } | undefined)?.text
      : undefined;
    if (typeof text === 'string' && text.includes('VUC_REJECT')) {
      return { status: 'REJECT', vucId: null };
    }
    if (typeof text === 'string') {
      const m = /VUC-[A-F0-9]{6,}/i.exec(text);
      if (m) return { status: 'PASS', vucId: m[0] };
    }
    return { status: 'PASS', vucId: null };
  }
  return { status: 'PENDING', vucId: null };
}
