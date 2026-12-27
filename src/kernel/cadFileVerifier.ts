import { computeDeterministicVucHash } from './vucHash';

export type SupportedVerifyFormat = 'STEP' | 'IGES' | 'BREP' | 'STL';

export interface CadVerifyOptions {
  strict?: boolean;
  maxOpenEdges?: number;
  minTriangles?: number;
  /** Optional tolerance label used for audit report metadata. */
  toleranceClass?: 'ISO 2768-f' | 'ISO 2768-m' | 'ISO 2768-c';
  /** Quantization grid scale (1000 = 1e-3 mm) for topological half-edge checks. */
  quantizeScale?: number;
}

export interface CadVerifyCheck {
  id:
    | 'hasGeometry'
    | 'finiteCoordinates'
    | 'positiveVolume'
    | 'watertightMesh'
    | 'noNonManifoldEdges'
    | 'noDegenerateTriangles'
    | 'reasonableDimensions'
    | 'minTriangles';
  severity: 'error' | 'warning';
  passed: boolean;
  detail: string;
}

export interface CadVerifyMetrics {
  triangleCount: number;
  volumeMm3: number;
  volumeCm3: number;
  surfaceAreaMm2: number;
  bboxMinMm: [number, number, number];
  bboxMaxMm: [number, number, number];
  bboxSizeMm: [number, number, number];
  watertight: boolean;
  openEdgeCount: number;
  nonManifoldEdgeCount: number;
  degenerateTriangleCount: number;
  nonFiniteCoordinateCount: number;
  overhangGt45Pct: number;
}

export interface CadVerificationReport {
  schema: 'parametrix-cad-verify/0.1';
  fileName: string;
  format: SupportedVerifyFormat;
  engine: string;
  partCount: number;
  status: 'PASS' | 'FAIL';
  passed: boolean;
  metrics: CadVerifyMetrics;
  checks: CadVerifyCheck[];
  failedChecks: string[];
  vucHash: string;
  fileSha256?: string;
  toleranceClass: string;
  notes: string[];
}

const MIN_TRI_AREA_MM2 = 1e-6;

/** Parses binary (IEEE-754 LE) or ASCII STL bytes into flat triangle positions [x0,y0,z0,...]. */
export function parseStlTriangles(bytes: Uint8Array): {
  positions: number[];
  encoding: 'binary' | 'ascii';
} {
  if (bytes.byteLength >= 84) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const triCount = view.getUint32(80, true);
    if (84 + triCount * 50 === bytes.byteLength) {
      const positions = new Array<number>(triCount * 9);
      let off = 84;
      for (let t = 0; t < triCount; t++) {
        off += 12; // skip facet normal
        const p = t * 9;
        for (let v = 0; v < 9; v++) {
          positions[p + v] = view.getFloat32(off, true);
          off += 4;
        }
        off += 2; // attribute byte count
      }
      return { positions, encoding: 'binary' };
    }
  }

  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const positions: number[] = [];
  const vertexRe = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/gi;
  let match: RegExpExecArray | null;
  while ((match = vertexRe.exec(text)) !== null) {
    positions.push(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  if (positions.length === 0 || positions.length % 9 !== 0) {
    throw new Error('Arquivo STL inválido: nenhuma faceta triangular completa encontrada.');
  }
  return { positions, encoding: 'ascii' };
}

function quantKey(x: number, y: number, z: number, scale: number): string {
  return `${Math.round(x * scale)},${Math.round(y * scale)},${Math.round(z * scale)}`;
}

/**
 * Verifies raw flat triangle coordinates [x,y,z,...] for watertightness, signed volume,
 * surface area, finiteness, degenerate facets, bounding box sanity, and overhang heuristic.
 */
export function verifyTriangleMeshGeometry(
  params: {
    fileName: string;
    format: SupportedVerifyFormat;
    engine: string;
    partCount: number;
    positions: number[];
    fileSha256?: string;
    notes?: string[];
  },
  options: CadVerifyOptions = {}
): CadVerificationReport {
  const strict = Boolean(options.strict);
  const maxOpenEdges = Math.max(0, options.maxOpenEdges ?? 0);
  const minTriangles = Math.max(1, options.minTriangles ?? 4);
  const scale = options.quantizeScale ?? 1000;
  const toleranceClass = options.toleranceClass ?? 'ISO 2768-m';

  const { positions } = params;
  const triCount = Math.floor(positions.length / 9);
  let nonFinite = 0;
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) nonFinite++;
  }

  let signedVol6 = 0;
  let surfaceArea = 0;
  let overhangArea = 0;
  let degenerate = 0;

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  const directedEdges = new Map<string, number>();

  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const ax = positions[o], ay = positions[o + 1], az = positions[o + 2];
    const bx = positions[o + 3], by = positions[o + 4], bz = positions[o + 5];
    const cx = positions[o + 6], cy = positions[o + 7], cz = positions[o + 8];

    if (
      !Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az) ||
      !Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz) ||
      !Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)
    ) {
      degenerate++;
      continue;
    }

    minX = Math.min(minX, ax, bx, cx);
    minY = Math.min(minY, ay, by, cy);
    minZ = Math.min(minZ, az, bz, cz);
    maxX = Math.max(maxX, ax, bx, cx);
    maxY = Math.max(maxY, ay, by, cy);
    maxZ = Math.max(maxZ, az, bz, cz);

    const bcx = by * cz - bz * cy;
    const bcy = bz * cx - bx * cz;
    const bcz = bx * cy - by * cx;
    signedVol6 += ax * bcx + ay * bcy + az * bcz;

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const crx = aby * acz - abz * acy;
    const cry = abz * acx - abx * acz;
    const crz = abx * acy - aby * acx;
    const crLen = Math.sqrt(crx * crx + cry * cry + crz * crz);
    const area = 0.5 * crLen;

    if (area < MIN_TRI_AREA_MM2) {
      degenerate++;
    } else {
      surfaceArea += area;
      // Normal Z component < -sin(45°) means downward overhang > 45° relative to Z-up build plate
      const nz = crz / crLen;
      if (nz < -Math.SQRT1_2) {
        overhangArea += area;
      }
    }

    const ka = quantKey(ax, ay, az, scale);
    const kb = quantKey(bx, by, bz, scale);
    const kc = quantKey(cx, cy, cz, scale);
    if (ka === kb || kb === kc || kc === ka) continue;
    const e1 = `${ka}|${kb}`;
    const e2 = `${kb}|${kc}`;
    const e3 = `${kc}|${ka}`;
    directedEdges.set(e1, (directedEdges.get(e1) ?? 0) + 1);
    directedEdges.set(e2, (directedEdges.get(e2) ?? 0) + 1);
    directedEdges.set(e3, (directedEdges.get(e3) ?? 0) + 1);
  }

  let openEdges = 0;
  let nonManifold = 0;
  for (const [edge, count] of directedEdges.entries()) {
    const sep = edge.indexOf('|');
    const rev = `${edge.slice(sep + 1)}|${edge.slice(0, sep)}`;
    const revCount = directedEdges.get(rev) ?? 0;
    if (count !== 1) nonManifold++;
    if (revCount !== count) openEdges++;
  }

  const volumeMm3 = Math.abs(signedVol6) / 6;
  const volumeCm3 = volumeMm3 / 1000;
  const size: [number, number, number] =
    triCount > 0 && Number.isFinite(minX)
      ? [maxX - minX, maxY - minY, maxZ - minZ]
      : [0, 0, 0];
  const minArr: [number, number, number] =
    triCount > 0 && Number.isFinite(minX) ? [minX, minY, minZ] : [0, 0, 0];
  const maxArr: [number, number, number] =
    triCount > 0 && Number.isFinite(maxX) ? [maxX, maxY, maxZ] : [0, 0, 0];

  const overhangPct = surfaceArea > 0 ? (overhangArea / surfaceArea) * 100 : 0;

  const metrics: CadVerifyMetrics = {
    triangleCount: triCount,
    volumeMm3: Number(volumeMm3.toFixed(3)),
    volumeCm3: Number(volumeCm3.toFixed(4)),
    surfaceAreaMm2: Number(surfaceArea.toFixed(2)),
    bboxMinMm: [Number(minArr[0].toFixed(2)), Number(minArr[1].toFixed(2)), Number(minArr[2].toFixed(2))],
    bboxMaxMm: [Number(maxArr[0].toFixed(2)), Number(maxArr[1].toFixed(2)), Number(maxArr[2].toFixed(2))],
    bboxSizeMm: [Number(size[0].toFixed(2)), Number(size[1].toFixed(2)), Number(size[2].toFixed(2))],
    watertight: openEdges === 0 && nonManifold === 0 && triCount > 0,
    openEdgeCount: openEdges,
    nonManifoldEdgeCount: nonManifold,
    degenerateTriangleCount: degenerate,
    nonFiniteCoordinateCount: nonFinite,
    overhangGt45Pct: Number(overhangPct.toFixed(2)),
  };

  const dimsOk =
    size.every((axis) => Number.isFinite(axis) && axis >= 0.01 && axis <= 100_000);

  const checks: CadVerifyCheck[] = [
    {
      id: 'hasGeometry',
      severity: 'error',
      passed: triCount > 0,
      detail: `triangulos=${triCount}`,
    },
    {
      id: 'minTriangles',
      severity: 'error',
      passed: triCount >= minTriangles,
      detail: `triangulos=${triCount} (min ${minTriangles})`,
    },
    {
      id: 'finiteCoordinates',
      severity: 'error',
      passed: nonFinite === 0,
      detail: `nao_finitos=${nonFinite}`,
    },
    {
      id: 'positiveVolume',
      severity: 'error',
      passed: Number.isFinite(volumeMm3) && volumeMm3 > 0,
      detail: `volume_mm3=${metrics.volumeMm3}`,
    },
    {
      id: 'watertightMesh',
      severity: 'error',
      passed: openEdges <= maxOpenEdges,
      detail: `arestas_abertas=${openEdges} (max ${maxOpenEdges})`,
    },
    {
      id: 'noNonManifoldEdges',
      severity: strict ? 'error' : 'warning',
      passed: nonManifold === 0,
      detail: `nao_manifold=${nonManifold}`,
    },
    {
      id: 'noDegenerateTriangles',
      severity: strict ? 'error' : 'warning',
      passed: degenerate === 0,
      detail: `degenerados=${degenerate}`,
    },
    {
      id: 'reasonableDimensions',
      severity: 'error',
      passed: dimsOk,
      detail: `bbox_mm=[${metrics.bboxSizeMm.join(' x ')}]`,
    },
  ];

  const failedChecks = checks
    .filter((c) => !c.passed && c.severity === 'error')
    .map((c) => c.id);

  const vucHash = computeDeterministicVucHash('CAD_FILE_VERIFY', {
    fileName: params.fileName,
    format: params.format,
    fileSha256: params.fileSha256 ?? null,
    triangleCount: metrics.triangleCount,
    volumeMm3: metrics.volumeMm3,
    openEdgeCount: metrics.openEdgeCount,
    nonManifoldEdgeCount: metrics.nonManifoldEdgeCount,
    failedChecks,
  });

  const notes = [
    ...(params.notes ?? []),
    'overhangGt45Pct é uma estimativa geométrica assumindo eixo +Z como direção de construção (AM/LPBF).',
  ];

  return {
    schema: 'parametrix-cad-verify/0.1',
    fileName: params.fileName,
    format: params.format,
    engine: params.engine,
    partCount: params.partCount,
    status: failedChecks.length === 0 ? 'PASS' : 'FAIL',
    passed: failedChecks.length === 0,
    metrics,
    checks,
    failedChecks,
    vucHash,
    ...(params.fileSha256 ? { fileSha256: params.fileSha256 } : {}),
    toleranceClass,
    notes,
  };
}
