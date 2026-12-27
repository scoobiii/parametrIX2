import type { CameraPreset } from '../types/cad';

export type QuatTuple = [number, number, number, number];
export type Vec3Tuple = [number, number, number];
export type CubeFaceId = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

export interface CubeFaceDef {
  id: CubeFaceId;
  label: string;
  shortLabel: string;
  normal: Vec3Tuple;
  vertices: [Vec3Tuple, Vec3Tuple, Vec3Tuple, Vec3Tuple];
}

export interface ProjectedCubeFace {
  id: CubeFaceId;
  label: string;
  shortLabel: string;
  pointsAttr: string;
  centerX: number;
  centerY: number;
  normalZ: number;
  depth: number;
  fillHex: string;
  strokeHex: string;
  textHex: string;
}

export interface ProjectedCubeAxis {
  axis: 'X' | 'Y' | 'Z';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  labelX: number;
  labelY: number;
  depth: number;
  strokeHex: string;
}

export interface ViewCubeProjection {
  faces: ProjectedCubeFace[];
  visibleFaces: ProjectedCubeFace[];
  axes: ProjectedCubeAxis[];
  dominantPreset: CameraPreset;
  dominantLabel: string;
}

export const VIEW_CUBE_CYCLE_ORDER: readonly CameraPreset[] = [
  'front',
  'back',
  'right',
  'left',
  'top',
  'bottom',
  'isometric',
];

export const VIEW_CUBE_FACE_DEFS: readonly CubeFaceDef[] = [
  {
    id: 'front',
    label: 'FRONT',
    shortLabel: 'FRONT',
    normal: [0, 0, 1],
    vertices: [
      [-1, -1, 1],
      [1, -1, 1],
      [1, 1, 1],
      [-1, 1, 1],
    ],
  },
  {
    id: 'back',
    label: 'BACK',
    shortLabel: 'BACK',
    normal: [0, 0, -1],
    vertices: [
      [1, -1, -1],
      [-1, -1, -1],
      [-1, 1, -1],
      [1, 1, -1],
    ],
  },
  {
    id: 'right',
    label: 'RIGHT',
    shortLabel: 'RIGHT',
    normal: [1, 0, 0],
    vertices: [
      [1, -1, 1],
      [1, -1, -1],
      [1, 1, -1],
      [1, 1, 1],
    ],
  },
  {
    id: 'left',
    label: 'LEFT',
    shortLabel: 'LEFT',
    normal: [-1, 0, 0],
    vertices: [
      [-1, -1, -1],
      [-1, -1, 1],
      [-1, 1, 1],
      [-1, 1, -1],
    ],
  },
  {
    id: 'top',
    label: 'TOP',
    shortLabel: 'TOP',
    normal: [0, 1, 0],
    vertices: [
      [-1, 1, 1],
      [1, 1, 1],
      [1, 1, -1],
      [-1, 1, -1],
    ],
  },
  {
    id: 'bottom',
    label: 'BOTTOM',
    shortLabel: 'BOT',
    normal: [0, -1, 0],
    vertices: [
      [-1, -1, -1],
      [1, -1, -1],
      [1, -1, 1],
      [-1, -1, 1],
    ],
  },
];

const AXIS_DEFS: readonly {
  axis: 'X' | 'Y' | 'Z';
  dir: Vec3Tuple;
  strokeHex: string;
}[] = [
  { axis: 'X', dir: [1.35, 0, 0], strokeHex: '#f87171' },
  { axis: 'Y', dir: [0, 1.35, 0], strokeHex: '#4ade80' },
  { axis: 'Z', dir: [0, 0, 1.35], strokeHex: '#38bdf8' },
];

const PRESET_LABEL_MAP: Record<CameraPreset, string> = {
  front: 'FRONT',
  back: 'BACK',
  left: 'LEFT',
  right: 'RIGHT',
  top: 'TOP',
  bottom: 'BOTTOM',
  isometric: 'ISO',
  perspective: '3D',
};

export function normalizeQuaternion(q: QuatTuple): QuatTuple {
  const [x, y, z, w] = q;
  const len = Math.hypot(x, y, z, w);
  if (len < 1e-8) {
    return [0, 0, 0, 1];
  }
  return [x / len, y / len, z / len, w / len];
}

export function rotateVec3ByQuaternion(v: Vec3Tuple, q: QuatTuple): Vec3Tuple {
  const [vx, vy, vz] = v;
  const [qx, qy, qz, qw] = q;
  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  // v' = v + qw * t + cross(q.xyz, t)
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

export function projectPoint3DTo2D(
  p: Vec3Tuple,
  centerPx: number,
  radiusPx: number
): { x: number; y: number; z: number } {
  const fov = 5.4;
  const persp = fov / (fov - p[2]);
  return {
    x: centerPx + p[0] * radiusPx * persp,
    y: centerPx - p[1] * radiusPx * persp,
    z: p[2],
  };
}

function getFaceStyle(id: CubeFaceId, normalZ: number, normalY: number): {
  fillHex: string;
  strokeHex: string;
  textHex: string;
} {
  const light = Math.max(0, Math.min(1, 0.45 + normalZ * 0.45 + Math.max(0, normalY) * 0.14));
  if (id === 'back') {
    const r = Math.round(34 + light * 28);
    const g = Math.round(58 + light * 62);
    const b = Math.round(104 + light * 98);
    return {
      fillHex: `rgb(${r},${g},${b})`,
      strokeHex: normalZ > 0.25 ? '#7dd3fc' : '#475569',
      textHex: '#f8fafc',
    };
  }
  if (id === 'front') {
    const r = Math.round(36 + light * 42);
    const g = Math.round(62 + light * 70);
    const b = Math.round(112 + light * 105);
    return {
      fillHex: `rgb(${r},${g},${b})`,
      strokeHex: normalZ > 0.25 ? '#93c5fd' : '#475569',
      textHex: '#ffffff',
    };
  }
  const base = Math.round(28 + light * 44);
  const blueBoost = Math.round(44 + light * 62);
  return {
    fillHex: `rgb(${base},${base + 8},${blueBoost})`,
    strokeHex: normalZ > 0.25 ? '#64748b' : '#334155',
    textHex: normalZ > 0.25 ? '#e2e8f0' : '#94a3b8',
  };
}

export function detectDominantCameraPreset(quat: QuatTuple): {
  preset: CameraPreset;
  label: string;
} {
  const nq = normalizeQuaternion(quat);
  let bestFace: CubeFaceId = 'front';
  let bestNz = -2;

  for (const face of VIEW_CUBE_FACE_DEFS) {
    const rn = rotateVec3ByQuaternion(face.normal, nq);
    if (rn[2] > bestNz) {
      bestNz = rn[2];
      bestFace = face.id;
    }
  }

  if (bestNz >= 0.9) {
    return { preset: bestFace, label: PRESET_LABEL_MAP[bestFace] };
  }

  // Check proximity to standard +X/+Y/+Z isometric direction (camera at [+, +, +])
  const isoInvSqrt3 = 1 / Math.sqrt(3);
  const rIso = rotateVec3ByQuaternion([isoInvSqrt3, isoInvSqrt3, isoInvSqrt3], nq);
  if (rIso[2] >= 0.88) {
    return { preset: 'isometric', label: PRESET_LABEL_MAP.isometric };
  }

  return { preset: 'perspective', label: PRESET_LABEL_MAP.perspective };
}

export function computeViewCubeProjection(
  quat: QuatTuple,
  sizePx = 96
): ViewCubeProjection {
  const nq = normalizeQuaternion(quat);
  const centerPx = sizePx * 0.5;
  const radiusPx = sizePx * 0.22;

  const faces: ProjectedCubeFace[] = VIEW_CUBE_FACE_DEFS.map((def) => {
    const rn = rotateVec3ByQuaternion(def.normal, nq);
    const projectedVerts = def.vertices.map((v) =>
      projectPoint3DTo2D(rotateVec3ByQuaternion(v, nq), centerPx, radiusPx)
    );
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    const pointStrings: string[] = [];
    for (const pv of projectedVerts) {
      sumX += pv.x;
      sumY += pv.y;
      sumZ += pv.z;
      pointStrings.push(`${pv.x.toFixed(1)},${pv.y.toFixed(1)}`);
    }
    const style = getFaceStyle(def.id, rn[2], rn[1]);
    return {
      id: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      pointsAttr: pointStrings.join(' '),
      centerX: Number((sumX / 4).toFixed(1)),
      centerY: Number((sumY / 4).toFixed(1)),
      normalZ: rn[2],
      depth: sumZ / 4,
      fillHex: style.fillHex,
      strokeHex: style.strokeHex,
      textHex: style.textHex,
    };
  });

  faces.sort((a, b) => a.depth - b.depth);
  const visibleFaces = faces.filter((f) => f.normalZ > -0.02);

  const origin2D = projectPoint3DTo2D(rotateVec3ByQuaternion([-1.08, -1.08, -1.08], nq), centerPx, radiusPx);
  const axes: ProjectedCubeAxis[] = AXIS_DEFS.map((axisDef) => {
    const tipWorld: Vec3Tuple = [
      -1.08 + axisDef.dir[0] * 0.82,
      -1.08 + axisDef.dir[1] * 0.82,
      -1.08 + axisDef.dir[2] * 0.82,
    ];
    const labelWorld: Vec3Tuple = [
      -1.08 + axisDef.dir[0] * 0.98,
      -1.08 + axisDef.dir[1] * 0.98,
      -1.08 + axisDef.dir[2] * 0.98,
    ];
    const tipRot = rotateVec3ByQuaternion(tipWorld, nq);
    const tip2D = projectPoint3DTo2D(tipRot, centerPx, radiusPx);
    const label2D = projectPoint3DTo2D(
      rotateVec3ByQuaternion(labelWorld, nq),
      centerPx,
      radiusPx
    );
    return {
      axis: axisDef.axis,
      x1: Number(origin2D.x.toFixed(1)),
      y1: Number(origin2D.y.toFixed(1)),
      x2: Number(tip2D.x.toFixed(1)),
      y2: Number(tip2D.y.toFixed(1)),
      labelX: Number(label2D.x.toFixed(1)),
      labelY: Number(label2D.y.toFixed(1)),
      depth: tipRot[2],
      strokeHex: axisDef.strokeHex,
    };
  });
  axes.sort((a, b) => a.depth - b.depth);

  const dom = detectDominantCameraPreset(nq);
  return {
    faces,
    visibleFaces,
    axes,
    dominantPreset: dom.preset,
    dominantLabel: dom.label,
  };
}

export function getNextViewCubePreset(current: CameraPreset): CameraPreset {
  const idx = VIEW_CUBE_CYCLE_ORDER.indexOf(current);
  if (idx < 0) return VIEW_CUBE_CYCLE_ORDER[0];
  return VIEW_CUBE_CYCLE_ORDER[(idx + 1) % VIEW_CUBE_CYCLE_ORDER.length];
}
