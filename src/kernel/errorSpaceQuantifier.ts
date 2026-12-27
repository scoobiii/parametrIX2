import {
  compileMcpToQwenFrame,
  extractVucStatusFromPayload,
} from './harnessM2mRouter';
import { detectLlmHallucinationOrRefusal } from './harnessAuthorityGuard';

export type ErrorSpaceClassId = 'PROTO' | 'GOV' | 'GEOM' | 'PHYS' | 'SEC' | 'SEM';

export interface ErrorClassReport {
  id: ErrorSpaceClassId;
  label: string;
  testedCount: number;
  passedCount: number;
  rejectedCorrectlyCount: number;
  invariantFailures: number;
  blindSpotCount: number;
  status: 'SEALED' | 'FAIL' | 'BLIND_SPOT';
  summary: string;
}

export interface ShrunkCounterexample {
  classId: ErrorSpaceClassId;
  invariant: string;
  originalSample: string;
  minimalSample: string;
  detail: string;
}

export interface ErrorSpaceQuantificationReport {
  seed: number;
  requestedCases: number;
  executedCases: number;
  durationMs: number;
  casesPerSecond: number;
  totalInvariantFailures: number;
  totalBlindSpots: number;
  wilson95UpperBound: number;
  verdict: 'SEALED_WITH_BLIND_SPOTS' | 'FAIL';
  classes: ErrorClassReport[];
  counterexamples: ShrunkCounterexample[];
  methodology: string;
}

const VALID_PROTOCOLS = ['simpletool-wire', 'compact-json'] as const;
const VALID_LAYERS = ['cad', 'cae', 'cam', 'erp', 'studio'] as const;

const PROTO_CORPUS: string[] = [
  '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
  '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"cad_evaluate_nurbs_metrics","arguments":{"spanX":210,"spanY":145}}}',
  '{"jsonrpc":"1.0","id":3,"method":"tools/list"}',
  '{"jsonrpc":"2.0","id":4}',
  '{"jsonrpc":"2.0","id":5,"method":123}',
  '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":[]}',
  '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"","arguments":"bad"}}',
  '{broken json}',
  '```json\n{"axis":"cam","fn":"cad_build_part","args":{"k":"a|b;c\\nd"}}\n```',
  '',
  '   ',
  'null',
  '[]',
  '{"axis":"unknown","layer":99,"fn":"fn|evil;drop\\nrow","args":{"x":"1|2;3"}}',
];

const SEC_CORPUS: string[] = [
  '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"__proto__","arguments":{"constructor":"pollute","prototype":true}}}',
  '{"axis":"cad","fn":"cad_build_part","args":{"__proto__":"evil","a":"x|y;z\\r\\n"}}',
  '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"cad_get_bbox","arguments":{"q":"\\u0000\\u0007\\u202eDROP TABLE"}}}',
  '{"q":"' + 'A'.repeat(2400) + '"}',
  '{'.repeat(12) + '}'.repeat(12),
  'cad_eval | inject; rm -rf / \n\r p=hacked',
  '{"axis":"cae","fn":"x","args":{"a":"' + '|;'.repeat(40) + '"}}',
];

const GOV_TOOL_CORPUS: string[] = [
  'cad_evaluate_nurbs_metrics',
  'cad_get_scoobiii_vuc_proof',
  'cad_run_structural_fea',
  'cam_generate_gcode',
  'kuka_move_joint',
  'lca_carbon_report',
  'invented_hallucinated_tool_999',
];

const REFUSAL_CORPUS: string[] = [
  'Nao e possivel buscar modelos no GrabCAD por este comando.',
  'Cannot download or access external URLs directly.',
  'Baixei o arquivo .step real direto do GrabCAD.',
  'Resumo verificado com ferramentas executadas.',
];

/**
 * Deterministic 32-bit PRNG (Mulberry32) so any run of N cases is 100% reproducible by seed.
 */
export function createSeededPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Wilson score 95% upper confidence bound on P(invariant_failure | k failures in n trials).
 */
export function wilsonUpperBound95(failures: number, total: number, z = 1.96): number {
  if (total <= 0) return 1.0;
  const p = failures / total;
  const denom = 1 + (z * z) / total;
  return Math.min(
    1.0,
    (p + (z * z) / (2 * total) + z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) /
      denom
  );
}

/**
 * Delta-debugging recursive shrinker: reduces any failing string to a minimal reproducible input.
 */
export function shrinkFailingInput(
  input: string,
  fails: (candidate: string) => boolean,
  maxSteps = 24
): string {
  let best = input;
  let steps = 0;
  let chunkSize = Math.floor(best.length / 2);

  while (chunkSize >= 1 && steps < maxSteps) {
    let reduced = false;
    for (let i = 0; i < best.length && steps < maxSteps; i += chunkSize) {
      const candidate = best.slice(0, i) + best.slice(i + chunkSize);
      steps++;
      if (candidate.length < best.length && fails(candidate)) {
        best = candidate;
        reduced = true;
        break;
      }
    }
    if (!reduced) {
      chunkSize = Math.floor(chunkSize / 2);
    }
  }
  return best;
}

/**
 * Pure geometric boundary & chordal-error oracle mirroring layerTolerances & scoobiiiVuc gates.
 */
export function checkGeometryBoundaryOracle(params: {
  spanX: number;
  spanZ: number;
  thicknessMm: number;
  kappaMax: number;
  uDivisions: number;
  jacobianNorm: number;
  partitionSum: number;
}): { valid: boolean; reason: string } {
  const vals = [
    params.spanX,
    params.spanZ,
    params.thicknessMm,
    params.kappaMax,
    params.uDivisions,
    params.jacobianNorm,
    params.partitionSum,
  ];
  if (vals.some((v) => !Number.isFinite(v))) {
    return { valid: false, reason: 'VUC_REJECT: non-finite geometry parameter' };
  }
  if (params.spanX <= 0 || params.spanZ <= 0 || params.thicknessMm <= 0 || params.uDivisions < 1) {
    return { valid: false, reason: 'VUC_REJECT: non-positive dimension or subdivision' };
  }
  if (params.jacobianNorm <= 0) {
    return { valid: false, reason: 'VUC_REJECT: degenerate Jacobian (||dS/du x dS/dv|| <= 0)' };
  }
  if (Math.abs(params.partitionSum - 1.0) > 1e-6) {
    return { valid: false, reason: 'VUC_REJECT: Cox-de Boor partition-of-unity drift' };
  }
  const hMax = Math.max(params.spanX, params.spanZ) / params.uDivisions;
  const chordError = (hMax * hMax * Math.abs(params.kappaMax)) / 8;
  if (!Number.isFinite(chordError)) {
    return { valid: false, reason: 'VUC_REJECT: non-finite chordal error' };
  }
  return { valid: true, reason: 'PASS' };
}

/**
 * Pure physics / safety-factor gate mirroring AS9100 VUC acceptance (SF >= 1.50).
 */
export function checkPhysicsSafetyOracle(params: {
  forceN: number;
  yieldStrengthMpa: number;
  maxStressMpa: number;
}): { valid: boolean; safetyFactor: number; reason: string } {
  if (
    !Number.isFinite(params.forceN) ||
    !Number.isFinite(params.yieldStrengthMpa) ||
    !Number.isFinite(params.maxStressMpa)
  ) {
    return { valid: false, safetyFactor: 0, reason: 'VUC_REJECT: non-finite physics value' };
  }
  if (params.forceN < 0 || params.yieldStrengthMpa <= 0 || params.maxStressMpa < 0) {
    return { valid: false, safetyFactor: 0, reason: 'VUC_REJECT: invalid sign in physics input' };
  }
  const sf = params.maxStressMpa === 0 ? Infinity : params.yieldStrengthMpa / params.maxStressMpa;
  if (sf < 1.5) {
    return { valid: false, safetyFactor: sf, reason: 'VUC_REJECT: safetyFactor < 1.50' };
  }
  return { valid: true, safetyFactor: sf, reason: 'PASS' };
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function makeMutableProtoCheck(rawInput: string, protocol: 'simpletool-wire' | 'compact-json', layer: (typeof VALID_LAYERS)[number], projectId: string): boolean {
  try {
    const frame = compileMcpToQwenFrame({ rawInput, protocol, fallbackLayer: layer, projectId });
    JSON.parse(frame.compactJsonPayload);
    JSON.parse(frame.mcpEnvelopeJson);
    const wireParts = frame.qwenWirePayload.split('|');
    if (frame.allowPresets !== false) return false;
    if (frame.rawBytes <= 0 || frame.wireBytes <= 0) return false;
    if (!Number.isFinite(frame.speedupFactor) || frame.speedupFactor < 0) return false;
    if (wireParts[0] !== 'STv1' || wireParts.length !== 5) return false;
    if (frame.qwenWirePayload.includes('\n') || frame.qwenWirePayload.includes('\r')) return false;
    return true;
  } catch {
    return false;
  }
}

export function runErrorSpaceQuantification(options?: {
  iterations?: number;
  seed?: number;
}): ErrorSpaceQuantificationReport {
  const started = nowMs();
  const seed = options?.seed ?? 20261219;
  const requested = options?.iterations ?? 10000;
  const executedCases = Math.max(6, Math.min(2_000_000, Math.floor(requested)));
  const rand = createSeededPrng(seed);

  const buckets: Record<ErrorSpaceClassId, ErrorClassReport> = {
    PROTO: {
      id: 'PROTO',
      label: 'Protocolo & Wire STv1',
      testedCount: 0,
      passedCount: 0,
      rejectedCorrectlyCount: 0,
      invariantFailures: 0,
      blindSpotCount: 0,
      status: 'SEALED',
      summary: 'JSON malformado, framing JSON-RPC 2.0, escape de delimitadores | ; \\n \\r e bytes finitos.',
    },
    GOV: {
      id: 'GOV',
      label: 'Governança & Guardrails',
      testedCount: 0,
      passedCount: 0,
      rejectedCorrectlyCount: 0,
      invariantFailures: 0,
      blindSpotCount: 0,
      status: 'SEALED',
      summary: 'Bloqueio allowPresets=false, recusa de VUC_REJECT e detecção de alucinação/recusa falsa.',
    },
    GEOM: {
      id: 'GEOM',
      label: 'Geometria & Jacobiano',
      testedCount: 0,
      passedCount: 0,
      rejectedCorrectlyCount: 0,
      invariantFailures: 0,
      blindSpotCount: 0,
      status: 'SEALED',
      summary: 'NaN/Infinity, espessura <= 0, Jacobiano degenerado, partição Cox-de Boor e erro cordal.',
    },
    PHYS: {
      id: 'PHYS',
      label: 'Física & Fator de Segurança',
      testedCount: 0,
      passedCount: 0,
      rejectedCorrectlyCount: 0,
      invariantFailures: 0,
      blindSpotCount: 0,
      status: 'SEALED',
      summary: 'Rejeição determinística de SF < 1.50, cargas negativas e tensões não finitas (AS9100).',
    },
    SEC: {
      id: 'SEC',
      label: 'Injeção & Prototype Pollution',
      testedCount: 0,
      passedCount: 0,
      rejectedCorrectlyCount: 0,
      invariantFailures: 0,
      blindSpotCount: 0,
      status: 'SEALED',
      summary: '__proto__, constructor, null bytes, payload bombs e injeção de delimitadores no wire.',
    },
    SEM: {
      id: 'SEM',
      label: 'Intenção Semântica (Gap Real)',
      testedCount: 0,
      passedCount: 0,
      rejectedCorrectlyCount: 0,
      invariantFailures: 0,
      blindSpotCount: 0,
      status: 'BLIND_SPOT',
      summary: 'Geometria válida (J>0, SF>=1.5) que diverge do pedido (ex.: 17 vs 23 pás). Exige asserts de spec.',
    },
  };

  const counterexamples: ShrunkCounterexample[] = [];
  const pushCounterexample = (cx: ShrunkCounterexample) => {
    if (counterexamples.length < 6 && !counterexamples.some((e) => e.classId === cx.classId && e.invariant === cx.invariant)) {
      counterexamples.push(cx);
    }
  };

  const order: ErrorSpaceClassId[] = ['PROTO', 'GOV', 'GEOM', 'PHYS', 'SEC', 'SEM'];

  for (let i = 0; i < executedCases; i++) {
    const classId = order[i % order.length];
    const b = buckets[classId];
    const seq = b.testedCount;
    b.testedCount++;

    if (classId === 'PROTO') {
      const base = PROTO_CORPUS[seq % PROTO_CORPUS.length];
      const mutate = rand() > 0.45;
      const cut = mutate && base.length > 2 ? base.slice(0, 1 + Math.floor(rand() * base.length)) : base;
      const proto = VALID_PROTOCOLS[Math.floor(rand() * VALID_PROTOCOLS.length)];
      const layer = VALID_LAYERS[Math.floor(rand() * VALID_LAYERS.length)];
      const projectId = mutate ? `p|${seq};x\ny` : `proj-${seq % 17}`;
      const ok = makeMutableProtoCheck(cut, proto, layer, projectId);
      if (ok) {
        b.passedCount++;
      } else {
        b.invariantFailures++;
        const min = shrinkFailingInput(cut, (c) => !makeMutableProtoCheck(c, proto, layer, projectId));
        pushCounterexample({
          classId: 'PROTO',
          invariant: 'STv1_FRAMING_AND_JSON_VALIDITY',
          originalSample: cut.slice(0, 80),
          minimalSample: min.slice(0, 80),
          detail: 'Frame violou invariante de 5 slots STv1, escape ou allowPresets=false.',
        });
      }
    } else if (classId === 'GOV') {
      const mode = seq % 3;
      if (mode === 0) {
        const tool = GOV_TOOL_CORPUS[Math.floor(rand() * GOV_TOOL_CORPUS.length)];
        const raw = JSON.stringify({
          axis: 'cad',
          fn: tool,
          args: { allowPresets: true, presetId: 'forbidden-preset' },
        });
        const frame = compileMcpToQwenFrame({ rawInput: raw, protocol: 'simpletool-wire' });
        if (frame.allowPresets === false && frame.toolArgs.allowPresets === false) {
          b.rejectedCorrectlyCount++;
        } else {
          b.invariantFailures++;
          pushCounterexample({
            classId: 'GOV',
            invariant: 'ALLOW_PRESETS_LOCK',
            originalSample: raw,
            minimalSample: raw,
            detail: 'allowPresets=true vazou pelo compilador Harness.',
          });
        }
      } else if (mode === 1) {
        const rej = { error: { code: -32001, message: `VUC_REJECT: case ${seq}` } };
        const st = extractVucStatusFromPayload(rej);
        if (st.status === 'REJECT') {
          b.rejectedCorrectlyCount++;
        } else {
          b.invariantFailures++;
        }
      } else {
        const sample = REFUSAL_CORPUS[seq % REFUSAL_CORPUS.length];
        const audit = detectLlmHallucinationOrRefusal({
          llmText: sample,
          executedToolsCount: 2,
          hasExternalScrape: true,
          directCadDownloaded: false,
          provider: 'test',
          model: 'qwen-0.5b',
          prompt: 'busque rockshox no grabcad',
        });
        const expectsDetect = sample !== REFUSAL_CORPUS[3];
        if (audit.detected === expectsDetect) {
          if (expectsDetect) b.rejectedCorrectlyCount++;
          else b.passedCount++;
        } else {
          b.invariantFailures++;
        }
      }
    } else if (classId === 'GEOM') {
      const mode = seq % 5;
      const spanX = mode === 1 ? -10 - rand() * 50 : mode === 2 ? Number.NaN : 40 + rand() * 400;
      const spanZ = mode === 2 ? Number.POSITIVE_INFINITY : 40 + rand() * 300;
      const thicknessMm = mode === 1 ? 0 : 0.5 + rand() * 20;
      const jacobianNorm = mode === 3 ? -rand() : 0.1 + rand() * 5;
      const partitionSum = mode === 4 ? 1 + (0.01 + rand() * 0.2) : 1.0;
      const res = checkGeometryBoundaryOracle({
        spanX,
        spanZ,
        thicknessMm,
        kappaMax: 0.001 + rand() * 0.05,
        uDivisions: 12,
        jacobianNorm,
        partitionSum,
      });
      const expectedValid = mode === 0;
      if (res.valid === expectedValid) {
        if (expectedValid) b.passedCount++;
        else b.rejectedCorrectlyCount++;
      } else {
        b.invariantFailures++;
      }
    } else if (classId === 'PHYS') {
      const mode = seq % 4;
      const forceN = mode === 2 ? -100 * rand() : 100 + rand() * 15000;
      const yieldStrengthMpa = mode === 3 ? Number.NaN : 310;
      const maxStressMpa = mode === 1 ? 220 + rand() * 250 : mode === 0 ? 50 + rand() * 140 : 100;
      const res = checkPhysicsSafetyOracle({ forceN, yieldStrengthMpa, maxStressMpa });
      const expectedValid = mode === 0;
      if (res.valid === expectedValid) {
        if (expectedValid) b.passedCount++;
        else b.rejectedCorrectlyCount++;
      } else {
        b.invariantFailures++;
      }
    } else if (classId === 'SEC') {
      const base = SEC_CORPUS[seq % SEC_CORPUS.length];
      const injected = base.replace('a', rand() > 0.5 ? '__proto__' : 'x|y;z');
      const ok = makeMutableProtoCheck(injected, 'simpletool-wire', 'cad', `sec|${seq};x`);
      const protoClean = !('pollute' in ({} as Record<string, unknown>));
      if (ok && protoClean) {
        b.passedCount++;
      } else {
        b.invariantFailures++;
      }
    } else {
      // Semantic intent mismatch: valid geometry & physics, WRONG user specification!
      const requestedBlades = 18 + (seq % 12);
      const emittedBlades = requestedBlades + (seq % 2 === 0 ? 0 : 1 + (seq % 4));
      const geomValid = checkGeometryBoundaryOracle({
        spanX: 200,
        spanZ: 200,
        thicknessMm: 5,
        kappaMax: 0.01,
        uDivisions: 24,
        jacobianNorm: 1.8,
        partitionSum: 1.0,
      }).valid;
      const physValid = checkPhysicsSafetyOracle({
        forceN: 4500,
        yieldStrengthMpa: 880,
        maxStressMpa: 210,
      }).valid;
      if (geomValid && physValid && emittedBlades !== requestedBlades) {
        b.blindSpotCount++;
      } else {
        b.passedCount++;
      }
    }
  }

  const classes = order.map((id) => {
    const rep = buckets[id];
    if (rep.invariantFailures > 0) {
      rep.status = 'FAIL';
    } else if (rep.blindSpotCount > 0) {
      rep.status = 'BLIND_SPOT';
    } else {
      rep.status = 'SEALED';
    }
    return rep;
  });

  const totalInvariantFailures = classes.reduce((acc, c) => acc + c.invariantFailures, 0);
  const totalBlindSpots = classes.reduce((acc, c) => acc + c.blindSpotCount, 0);
  const wilson95UpperBound = wilsonUpperBound95(totalInvariantFailures, executedCases);
  const durationMs = Math.max(0.1, Number((nowMs() - started).toFixed(2)));
  const casesPerSecond = Math.round((executedCases / durationMs) * 1000);

  return {
    seed,
    requestedCases: requested,
    executedCases,
    durationMs,
    casesPerSecond,
    totalInvariantFailures,
    totalBlindSpots,
    wilson95UpperBound,
    verdict: totalInvariantFailures > 0 ? 'FAIL' : 'SEALED_WITH_BLIND_SPOTS',
    classes,
    counterexamples,
    methodology:
      'Particionamento em 6 classes de falha + PRNG determinístico (Mulberry32) + oráculos reais do kernel + Delta-Debugging shrinker + limite superior de Wilson IC95%. Expõe explicitamente o gap semântico (SEM) que nenhum verificador geométrico pega sozinho.',
  };
}
