import type { EvaluatedMesh, ImportedCadModel, ToolpathPoint, ToolpathResult } from '../types/cad';

export type KukaRobotModelId = 'kr10-r1100-2' | 'kr60-3-ha' | 'kr210-r2700-2';

export interface KukaJointLimit {
  axis: 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6';
  minDeg: number;
  maxDeg: number;
  maxSpeedDegS: number;
}

export interface KukaRobotSpec {
  id: KukaRobotModelId;
  name: string;
  family: string;
  isoStandard: string;
  flangeStandard: string;
  payloadKg: number;
  reachMm: number;
  repeatabilityMm: number;
  pedestalHeightMm: number;
  baseOffsetXMm: number;
  /** Y-up kinematic link geometry in mm */
  d1Mm: number; // Floor of carousel pedestal to A2 shoulder height (above pedestal)
  a1Mm: number; // Forward offset from A1 vertical axis to A2 shoulder pivot
  a2Mm: number; // Upper arm length (A2 -> A3)
  a3Mm: number; // Elbow vertical drop/offset (A3 -> forearm centerline)
  d4Mm: number; // Forearm length (A3 -> wrist center A4/A5)
  d6Mm: number; // Wrist center A5 to ISO flange face A6
  spindleLengthMm: number; // ISO flange face to collet nose
  toolLengthMm: number; // Collet nose to cutter tip
  linkRadiiMm: {
    pedestal: number;
    baseTurret: number;
    upperArm: number;
    forearm: number;
    wrist: number;
    spindleBody: number;
    toolHolder: number;
    cutter: number;
  };
  jointLimits: KukaJointLimit[];
}

export const KUKA_ROBOT_CATALOG: Record<KukaRobotModelId, KukaRobotSpec> = {
  'kr10-r1100-2': {
    id: 'kr10-r1100-2',
    name: 'KUKA KR 10 R1100-2 AGILUS',
    family: 'KR AGILUS (Alta Precisão)',
    isoStandard: 'ISO 9283 · ISO 10218-1',
    flangeStandard: 'ISO 9409-1-50-4-M6',
    payloadKg: 10,
    reachMm: 1101,
    repeatabilityMm: 0.02,
    pedestalHeightMm: 220,
    baseOffsetXMm: -620,
    d1Mm: 400,
    a1Mm: 25,
    a2Mm: 560,
    a3Mm: 25,
    d4Mm: 515,
    d6Mm: 90,
    spindleLengthMm: 135,
    toolLengthMm: 72,
    linkRadiiMm: {
      pedestal: 130,
      baseTurret: 115,
      upperArm: 68,
      forearm: 54,
      wrist: 44,
      spindleBody: 34,
      toolHolder: 18,
      cutter: 6,
    },
    jointLimits: [
      { axis: 'A1', minDeg: -170, maxDeg: 170, maxSpeedDegS: 300 },
      { axis: 'A2', minDeg: -190, maxDeg: 45, maxSpeedDegS: 225 },
      { axis: 'A3', minDeg: -120, maxDeg: 156, maxSpeedDegS: 225 },
      { axis: 'A4', minDeg: -185, maxDeg: 185, maxSpeedDegS: 381 },
      { axis: 'A5', minDeg: -120, maxDeg: 120, maxSpeedDegS: 311 },
      { axis: 'A6', minDeg: -350, maxDeg: 350, maxSpeedDegS: 492 },
    ],
  },
  'kr60-3-ha': {
    id: 'kr60-3-ha',
    name: 'KUKA KR 60-3 HA (High Accuracy)',
    family: 'KR 60 Usinagem 6-Eixos',
    isoStandard: 'ISO 9283 · ISO 10218-1',
    flangeStandard: 'ISO 9409-1-80-6-M8',
    payloadKg: 60,
    reachMm: 2033,
    repeatabilityMm: 0.05,
    pedestalHeightMm: 260,
    baseOffsetXMm: -1180,
    d1Mm: 815,
    a1Mm: 350,
    a2Mm: 850,
    a3Mm: 145,
    d4Mm: 820,
    d6Mm: 170,
    spindleLengthMm: 195,
    toolLengthMm: 84,
    linkRadiiMm: {
      pedestal: 215,
      baseTurret: 185,
      upperArm: 112,
      forearm: 88,
      wrist: 66,
      spindleBody: 46,
      toolHolder: 24,
      cutter: 8,
    },
    jointLimits: [
      { axis: 'A1', minDeg: -185, maxDeg: 185, maxSpeedDegS: 128 },
      { axis: 'A2', minDeg: -135, maxDeg: 35, maxSpeedDegS: 102 },
      { axis: 'A3', minDeg: -120, maxDeg: 158, maxSpeedDegS: 128 },
      { axis: 'A4', minDeg: -350, maxDeg: 350, maxSpeedDegS: 260 },
      { axis: 'A5', minDeg: -119, maxDeg: 119, maxSpeedDegS: 245 },
      { axis: 'A6', minDeg: -350, maxDeg: 350, maxSpeedDegS: 322 },
    ],
  },
  'kr210-r2700-2': {
    id: 'kr210-r2700-2',
    name: 'KUKA KR 210 R2700-2 QUANTEC',
    family: 'KR QUANTEC Extra Heavy',
    isoStandard: 'ISO 9283 · ISO 10218-1',
    flangeStandard: 'ISO 9409-1-125-6-M10',
    payloadKg: 210,
    reachMm: 2700,
    repeatabilityMm: 0.05,
    pedestalHeightMm: 300,
    baseOffsetXMm: -1580,
    d1Mm: 675,
    a1Mm: 350,
    a2Mm: 1150,
    a3Mm: 41,
    d4Mm: 1200,
    d6Mm: 215,
    spindleLengthMm: 230,
    toolLengthMm: 94,
    linkRadiiMm: {
      pedestal: 265,
      baseTurret: 225,
      upperArm: 138,
      forearm: 108,
      wrist: 78,
      spindleBody: 54,
      toolHolder: 28,
      cutter: 10,
    },
    jointLimits: [
      { axis: 'A1', minDeg: -185, maxDeg: 185, maxSpeedDegS: 105 },
      { axis: 'A2', minDeg: -140, maxDeg: -5, maxSpeedDegS: 101 },
      { axis: 'A3', minDeg: -120, maxDeg: 168, maxSpeedDegS: 107 },
      { axis: 'A4', minDeg: -350, maxDeg: 350, maxSpeedDegS: 136 },
      { axis: 'A5', minDeg: -125, maxDeg: 125, maxSpeedDegS: 129 },
      { axis: 'A6', minDeg: -350, maxDeg: 350, maxSpeedDegS: 206 },
    ],
  },
};

export type Vec3Tuple = [number, number, number];

export interface KukaCellConfig {
  robotId: KukaRobotModelId;
  tableTopYMm: number;
  tableRadiusMm: number;
  chuckHeightMm: number;
  workpieceOffsetMm: Vec3Tuple;
  safetyMarginMm: number;
  clampRadialOffsetMm?: number;
  /** Optional simulated obstruction offset for testing real-time collision alert */
  collisionTestMode?: boolean;
}

export interface KukaJointTelemetry {
  axis: 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6';
  angleDeg: number;
  minDeg: number;
  maxDeg: number;
  utilizationPct: number;
  inLimit: boolean;
}

export interface KukaLinkPositions {
  baseFoot: Vec3Tuple;
  pedestalTop: Vec3Tuple;
  shoulderPivot: Vec3Tuple; // A2
  elbowPivot: Vec3Tuple; // A3
  wristCenter: Vec3Tuple; // A4 / A5 intersection
  flangeCenter: Vec3Tuple; // A6 ISO flange
  spindleCollet: Vec3Tuple; // Collet nose
  toolTip: Vec3Tuple; // TCP
}

export interface KukaKinematicsSolution {
  anglesDeg: [number, number, number, number, number, number];
  anglesRad: [number, number, number, number, number, number];
  joints: KukaJointTelemetry[];
  links: KukaLinkPositions;
  reachable: boolean;
  withinAllJointLimits: boolean;
  wristSingularity: boolean;
  reachRatioPct: number;
  distanceToTargetMm: number;
  toolAxisWorld: Vec3Tuple;
}

export interface OrientedCapsule {
  id: string;
  label: string;
  category: 'robot-base' | 'robot-arm' | 'robot-wrist' | 'spindle-body' | 'tool-holder' | 'cutter';
  a: Vec3Tuple;
  b: Vec3Tuple;
  radiusMm: number;
}

export interface CellObstacleBox {
  id: string;
  label: string;
  category: 'table' | 'clamp' | 'workpiece' | 'safety-floor';
  min: Vec3Tuple;
  max: Vec3Tuple;
}

export interface CollisionContact {
  severity: 'collision' | 'warning';
  kind:
    | 'fixture-collision'
    | 'self-collision'
    | 'spindle-gouge'
    | 'rapid-gouge'
    | 'joint-limit'
    | 'out-of-reach'
    | 'near-miss';
  pairLabel: string;
  robotPartId: string;
  obstacleId: string;
  clearanceMm: number;
  contactPointWorld: Vec3Tuple;
  obstaclePointWorld: Vec3Tuple;
  description: string;
}

export interface CollisionCheckResult {
  status: 'ok' | 'warning' | 'collision';
  minClearanceMm: number;
  contacts: CollisionContact[];
  offendingRobotPartIds: string[];
  offendingObstacleIds: string[];
  summaryText: string;
}

export interface TrajectoryWaypointReport {
  index: number;
  progress: number;
  rapid: boolean;
  tcpWorld: Vec3Tuple;
  kinematics: KukaKinematicsSolution;
  collision: CollisionCheckResult;
}

export interface TrajectoryScanSummary {
  totalPoints: number;
  collisionCount: number;
  warningCount: number;
  safeCount: number;
  unreachableCount: number;
  jointViolationCount: number;
  minClearanceMm: number;
  overallStatus: 'ok' | 'warning' | 'collision';
  waypointEvents: Array<{
    index: number;
    progress: number;
    status: 'warning' | 'collision';
    clearanceMm: number;
    reason: string;
  }>;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function add3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale3(v: Vec3Tuple, s: number): Vec3Tuple {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function dot3(a: Vec3Tuple, b: Vec3Tuple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function len3(v: Vec3Tuple): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function norm3(v: Vec3Tuple, fallback: Vec3Tuple = [0, 1, 0]): Vec3Tuple {
  const l = len3(v);
  if (l < 1e-8) return fallback;
  return [v[0] / l, v[1] / l, v[2] / l];
}

export function getDefaultCellConfig(
  robotId: KukaRobotModelId,
  workpieceBox: { min: Vec3Tuple; max: Vec3Tuple; size: Vec3Tuple },
  overrides?: Partial<KukaCellConfig>
): KukaCellConfig {
  const spec = KUKA_ROBOT_CATALOG[robotId];
  const partDiagonal = Math.hypot(workpieceBox.size[0], workpieceBox.size[2]);
  const partFootprint = Math.max(workpieceBox.size[0], workpieceBox.size[2], 120);
  const tableRadiusMm = Math.max(210, Math.min(480, partDiagonal * 0.72));
  const tableTopYMm = Math.max(280, Math.round(spec.pedestalHeightMm + spec.d1Mm * 0.42));
  const chuckHeightMm = 26;
  const cx = (workpieceBox.min[0] + workpieceBox.max[0]) * 0.5;
  const cz = (workpieceBox.min[2] + workpieceBox.max[2]) * 0.5;

  return {
    robotId,
    tableTopYMm,
    tableRadiusMm,
    chuckHeightMm,
    workpieceOffsetMm: [-cx, tableTopYMm + chuckHeightMm + 8 - workpieceBox.min[1], -cz],
    safetyMarginMm: 10,
    clampRadialOffsetMm: Math.min(tableRadiusMm - 28, partFootprint * 0.54 + 34),
    collisionTestMode: false,
    ...overrides,
  };
}

/**
 * Converts a CAM ToolpathPoint (CNC frame: x, y=-worldZ, z=worldY_up) into Three.js Y-up Cell coordinates (mm)
 */
export function camPointToCellWorld(
  pt: ToolpathPoint,
  cfg: KukaCellConfig
): { tcpWorld: Vec3Tuple; surfaceNormalWorld: Vec3Tuple } {
  const rawX = pt.x + cfg.workpieceOffsetMm[0];
  const rawY = pt.z + cfg.workpieceOffsetMm[1];
  const rawZ = -pt.y + cfg.workpieceOffsetMm[2];
  const n = norm3([pt.nx, pt.nz, -pt.ny], [0, 1, 0]);
  return {
    tcpWorld: [rawX, rawY, rawZ],
    surfaceNormalWorld: n,
  };
}

/**
 * Exact Y-up Forward Kinematics matching KUKA KR standard joint convention:
 * - A1 (deg): Rotation around vertical +Y axis (0° faces +X towards rotary table)
 * - A2 (deg): Shoulder tilt in radial plane; -90° points straight UP (+Y), 0° points forward (+r)
 * - A3 (deg): Elbow pitch relative to upper arm; +90° points forearm horizontally forward (+r) when A2=-90°
 * - A4 (deg): Forearm roll around forearm centerline
 * - A5 (deg): Wrist pitch in wrist plane (0° = straight along forearm)
 * - A6 (deg): Flange roll around tool axis
 */
export function computeKukaForwardKinematics(
  spec: KukaRobotSpec,
  anglesDeg: [number, number, number, number, number, number]
): {
  links: KukaLinkPositions;
  flangeAxisWorld: Vec3Tuple;
  forearmAxisWorld: Vec3Tuple;
  upperArmAxisWorld: Vec3Tuple;
} {
  const [a1Deg, a2Deg, a3Deg, a4Deg, a5Deg] = anglesDeg;
  const yaw = a1Deg * DEG2RAD;
  const rHat: Vec3Tuple = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const yHat: Vec3Tuple = [0, 1, 0];
  // Side vector perpendicular to (rHat, yHat) -> right-handed rHat x yHat
  const sHat: Vec3Tuple = cross3(rHat, yHat);

  const baseFoot: Vec3Tuple = [spec.baseOffsetXMm, 0, 0];
  const pedestalTop: Vec3Tuple = [spec.baseOffsetXMm, spec.pedestalHeightMm, 0];

  const shoulderY = spec.pedestalHeightMm + spec.d1Mm;
  const shoulderPivot: Vec3Tuple = [
    spec.baseOffsetXMm + rHat[0] * spec.a1Mm,
    shoulderY,
    rHat[2] * spec.a1Mm,
  ];

  // Upper arm angle from horizontal +rHat toward +Y:
  // A2 = -90° => theta2 = +90° (vertical up)
  // A2 = 0°   => theta2 = 0° (horizontal forward)
  const theta2 = -a2Deg * DEG2RAD;
  const upperDir: Vec3Tuple = norm3(
    add3(scale3(rHat, Math.cos(theta2)), scale3(yHat, Math.sin(theta2)))
  );
  const elbowPivot = add3(shoulderPivot, scale3(upperDir, spec.a2Mm));

  // Forearm angle: at A2=-90°, A3=90° gives horizontal forward (theta3 = 0)
  // In general theta3 = theta2 - (a3Deg * DEG2RAD) -> when a2=-90 (theta2=pi/2), a3=90 gives theta3=0!
  const theta3 = theta2 - a3Deg * DEG2RAD;
  const forearmDir: Vec3Tuple = norm3(
    add3(scale3(rHat, Math.cos(theta3)), scale3(yHat, Math.sin(theta3)))
  );
  const forearmPerpInPlane: Vec3Tuple = norm3(
    add3(scale3(rHat, -Math.sin(theta3)), scale3(yHat, Math.cos(theta3)))
  );

  // Offset elbow-to-wrist accounting for a3 radial flange offset perpendicular to forearm
  const wristCenter = add3(
    add3(elbowPivot, scale3(forearmDir, spec.d4Mm)),
    scale3(forearmPerpInPlane, spec.a3Mm)
  );

  // Spherical wrist (A4 roll around forearmDir, A5 pitch around local sHat_rot)
  const a4 = a4Deg * DEG2RAD;
  const a5 = a5Deg * DEG2RAD;

  // Orthonormal basis at forearm tip before A4/A5:
  // u = forearmDir, v = forearmPerpInPlane, w = sHat (note u x v = sHat)
  const vRot = add3(scale3(forearmPerpInPlane, Math.cos(a4)), scale3(sHat, Math.sin(a4)));
  // Pitch by A5 in plane (forearmDir, vRot): when A5 = 0, flangeAxis = forearmDir; positive A5 bends toward -vRot (downward when A4=0)
  const flangeAxisWorld = norm3(
    add3(scale3(forearmDir, Math.cos(a5)), scale3(vRot, -Math.sin(a5)))
  );

  const flangeCenter = add3(wristCenter, scale3(flangeAxisWorld, spec.d6Mm));
  const spindleCollet = add3(flangeCenter, scale3(flangeAxisWorld, spec.spindleLengthMm));
  const toolTip = add3(spindleCollet, scale3(flangeAxisWorld, spec.toolLengthMm));

  return {
    links: {
      baseFoot,
      pedestalTop,
      shoulderPivot,
      elbowPivot,
      wristCenter,
      flangeCenter,
      spindleCollet,
      toolTip,
    },
    flangeAxisWorld,
    forearmAxisWorld: forearmDir,
    upperArmAxisWorld: upperDir,
  };
}

/**
 * Analytical 6-DOF Inverse Kinematics for KUKA KR serial manipulators
 * Aligns tool axis along (-surfaceNormalWorld) into the cut point tcpWorld.
 */
export function solveKuka6AxisIK(
  spec: KukaRobotSpec,
  tcpWorld: Vec3Tuple,
  surfaceNormalWorld: Vec3Tuple,
  spindleAngleRad = 0
): KukaKinematicsSolution {
  // Desired tool direction points opposite the surface outward normal (spindle tip points down into cut)
  const outwardNormal = norm3(surfaceNormalWorld, [0, 1, 0]);
  const desiredFlangeDir: Vec3Tuple = [-outwardNormal[0], -outwardNormal[1], -outwardNormal[2]];

  const totalToolExtension = spec.d6Mm + spec.spindleLengthMm + spec.toolLengthMm;
  const targetWc = sub3(tcpWorld, scale3(desiredFlangeDir, totalToolExtension));

  const relFromBase = sub3(targetWc, [spec.baseOffsetXMm, 0, 0]);
  const rawYaw = Math.atan2(-relFromBase[2], relFromBase[0]);
  const a1Deg = rawYaw * RAD2DEG;

  const rHat: Vec3Tuple = [Math.cos(rawYaw), 0, -Math.sin(rawYaw)];
  const yHat: Vec3Tuple = [0, 1, 0];
  const sHat: Vec3Tuple = cross3(rHat, yHat);

  const rWc = Math.hypot(relFromBase[0], relFromBase[2]) - spec.a1Mm;
  const yWc = relFromBase[1] - (spec.pedestalHeightMm + spec.d1Mm);

  const l1 = spec.a2Mm;
  const l2 = Math.hypot(spec.d4Mm, spec.a3Mm);
  const elbowAngleCorrection = Math.atan2(spec.a3Mm, spec.d4Mm);

  const rawDist = Math.hypot(rWc, yWc);
  const maxArmSpan = l1 + l2 - 4;
  const minArmSpan = Math.abs(l1 - l2) + 12;
  const reachableBySpan = rawDist <= maxArmSpan && rawDist >= minArmSpan;
  const clampedDist = clamp(rawDist, minArmSpan, maxArmSpan);

  const cosShoulderOffset = clamp(
    (l1 * l1 + clampedDist * clampedDist - l2 * l2) / (2 * l1 * clampedDist),
    -1,
    1
  );
  const beta = Math.acos(cosShoulderOffset);
  const phi = Math.atan2(yWc, rWc);
  // Elbow-up configuration (standard industrial milling posture)
  const theta2 = phi + beta;
  const a2Deg = -theta2 * RAD2DEG;

  const cosElbow = clamp((l1 * l1 + l2 * l2 - clampedDist * clampedDist) / (2 * l1 * l2), -1, 1);
  const interior = Math.acos(cosElbow);
  // theta3 = phi_elbow_offset: at straight arm interior=pi -> theta3 = theta2; bent down -> theta3 = theta2 - (pi - interior)
  const theta3 = theta2 - (Math.PI - interior) - elbowAngleCorrection;
  const a3Deg = (theta2 - theta3) * RAD2DEG;

  // Forearm local frame before wrist A4/A5
  const forearmDir: Vec3Tuple = norm3(
    add3(scale3(rHat, Math.cos(theta3)), scale3(yHat, Math.sin(theta3)))
  );
  const forearmPerpInPlane: Vec3Tuple = norm3(
    add3(scale3(rHat, -Math.sin(theta3)), scale3(yHat, Math.cos(theta3)))
  );

  // Decompose desiredFlangeDir in (forearmDir, forearmPerpInPlane, sHat)
  const du = clamp(dot3(desiredFlangeDir, forearmDir), -1, 1);
  const dv = dot3(desiredFlangeDir, forearmPerpInPlane);
  const dw = dot3(desiredFlangeDir, sHat);

  // From FK: flangeAxis = cos(a5)*u - sin(a5)*(cos(a4)*v + sin(a4)*w)
  // Using positive a5 in [0..pi] when possible:
  const radialTransverse = Math.hypot(dv, dw);
  let a5Rad = Math.acos(du); // [0..pi]
  let a4Rad = radialTransverse > 1e-4 ? Math.atan2(-dw, -dv) : 0;

  // Keep A4/A5 within smooth branch near 0 when possible
  if (a4Rad > Math.PI / 2) {
    a4Rad -= Math.PI;
    a5Rad = -a5Rad;
  } else if (a4Rad < -Math.PI / 2) {
    a4Rad += Math.PI;
    a5Rad = -a5Rad;
  }

  const a4Deg = a4Rad * RAD2DEG;
  const a5Deg = a5Rad * RAD2DEG;
  const a6Deg = ((spindleAngleRad * RAD2DEG) % 360 + 360) % 360 - 180;

  const anglesDeg: [number, number, number, number, number, number] = [
    a1Deg,
    a2Deg,
    a3Deg,
    a4Deg,
    a5Deg,
    a6Deg,
  ];

  const fk = computeKukaForwardKinematics(spec, anglesDeg);
  const distanceToTargetMm = len3(sub3(fk.links.toolTip, tcpWorld));

  const joints: KukaJointTelemetry[] = spec.jointLimits.map((lim, idx) => {
    const angle = anglesDeg[idx];
    const inLimit = angle >= lim.minDeg && angle <= lim.maxDeg;
    const mid = (lim.minDeg + lim.maxDeg) * 0.5;
    const halfSpan = Math.max(1, (lim.maxDeg - lim.minDeg) * 0.5);
    const utilizationPct = Number(Math.min(125, (Math.abs(angle - mid) / halfSpan) * 100).toFixed(1));
    return {
      axis: lim.axis,
      angleDeg: Number(angle.toFixed(2)),
      minDeg: lim.minDeg,
      maxDeg: lim.maxDeg,
      utilizationPct,
      inLimit,
    };
  });

  const withinAllJointLimits = joints.every((j) => j.inLimit);
  const wristSingularity = Math.abs(a5Deg) < 2.5;
  const reachable = reachableBySpan && distanceToTargetMm <= 12;

  return {
    anglesDeg,
    anglesRad: [
      a1Deg * DEG2RAD,
      a2Deg * DEG2RAD,
      a3Deg * DEG2RAD,
      a4Deg * DEG2RAD,
      a5Deg * DEG2RAD,
      a6Deg * DEG2RAD,
    ],
    joints,
    links: fk.links,
    reachable,
    withinAllJointLimits,
    wristSingularity,
    reachRatioPct: Number(((rawDist / Math.max(1, maxArmSpan)) * 100).toFixed(1)),
    distanceToTargetMm: Number(distanceToTargetMm.toFixed(2)),
    toolAxisWorld: fk.flangeAxisWorld,
  };
}

/**
 * Exact closest distance between segment AB and segment CD in 3D space (Ericson Real-Time Collision Detection)
 */
export function closestPointsSegmentSegment(
  p1: Vec3Tuple,
  q1: Vec3Tuple,
  p2: Vec3Tuple,
  q2: Vec3Tuple
): { distMm: number; c1: Vec3Tuple; c2: Vec3Tuple } {
  const d1 = sub3(q1, p1);
  const d2 = sub3(q2, p2);
  const r = sub3(p1, p2);
  const a = dot3(d1, d1);
  const e = dot3(d2, d2);
  const f = dot3(d2, r);

  let s = 0;
  let t = 0;
  const EPS = 1e-6;

  if (a <= EPS && e <= EPS) {
    return { distMm: len3(sub3(p1, p2)), c1: p1, c2: p2 };
  }
  if (a <= EPS) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = dot3(d1, r);
    if (e <= EPS) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = dot3(d1, d2);
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }

  const c1 = add3(p1, scale3(d1, s));
  const c2 = add3(p2, scale3(d2, t));
  return { distMm: len3(sub3(c1, c2)), c1, c2 };
}

/**
 * Closest distance from capsule segment AB (with radius R) to axis-aligned bounding box [min, max]
 */
export function closestDistanceSegmentAabb(
  a: Vec3Tuple,
  b: Vec3Tuple,
  boxMin: Vec3Tuple,
  boxMax: Vec3Tuple
): { distMm: number; segPt: Vec3Tuple; boxPt: Vec3Tuple } {
  const dir = sub3(b, a);
  let bestDist = Infinity;
  let bestSegPt = a;
  let bestBoxPt = a;

  const evalAt = (t: number) => {
    const pt = add3(a, scale3(dir, clamp(t, 0, 1)));
    const clamped: Vec3Tuple = [
      clamp(pt[0], boxMin[0], boxMax[0]),
      clamp(pt[1], boxMin[1], boxMax[1]),
      clamp(pt[2], boxMin[2], boxMax[2]),
    ];
    const d = len3(sub3(pt, clamped));
    if (d < bestDist) {
      bestDist = d;
      bestSegPt = pt;
      bestBoxPt = clamped;
    }
    return d;
  };

  // Sample + Golden-section refinement along segment for exact segment-AABB distance
  const samples = 8;
  let bestT = 0;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const prev = bestDist;
    const d = evalAt(t);
    if (d <= prev) bestT = t;
  }

  let lo = Math.max(0, bestT - 1 / samples);
  let hi = Math.min(1, bestT + 1 / samples);
  const phi = 0.6180339887498949;
  for (let iter = 0; iter < 10; iter++) {
    const m1 = hi - (hi - lo) * phi;
    const m2 = lo + (hi - lo) * phi;
    if (evalAt(m1) < evalAt(m2)) hi = m2;
    else lo = m1;
  }
  evalAt((lo + hi) * 0.5);

  return { distMm: bestDist, segPt: bestSegPt, boxPt: bestBoxPt };
}

export function buildRobotLinkCapsules(
  spec: KukaRobotSpec,
  links: KukaLinkPositions
): OrientedCapsule[] {
  return [
    {
      id: 'robot-pedestal',
      label: 'Pedestal & Base (J0)',
      category: 'robot-base',
      a: links.baseFoot,
      b: [links.pedestalTop[0], links.pedestalTop[1] + spec.d1Mm * 0.65, links.pedestalTop[2]],
      radiusMm: spec.linkRadiiMm.baseTurret,
    },
    {
      id: 'robot-upper-arm',
      label: 'Braço Inferior (A2)',
      category: 'robot-arm',
      a: links.shoulderPivot,
      b: links.elbowPivot,
      radiusMm: spec.linkRadiiMm.upperArm,
    },
    {
      id: 'robot-forearm',
      label: 'Antebraço (A3/A4)',
      category: 'robot-arm',
      a: links.elbowPivot,
      b: links.wristCenter,
      radiusMm: spec.linkRadiiMm.forearm,
    },
    {
      id: 'robot-wrist',
      label: 'Punho Esférico (A5/A6)',
      category: 'robot-wrist',
      a: links.wristCenter,
      b: links.flangeCenter,
      radiusMm: spec.linkRadiiMm.wrist,
    },
    {
      id: 'spindle-body',
      label: 'Eletromandril HSK-A63',
      category: 'spindle-body',
      a: links.flangeCenter,
      b: links.spindleCollet,
      radiusMm: spec.linkRadiiMm.spindleBody,
    },
    {
      id: 'tool-holder',
      label: 'Cone / Pinça Porta-Fresa',
      category: 'tool-holder',
      a: links.spindleCollet,
      b: add3(
        links.spindleCollet,
        scale3(sub3(links.toolTip, links.spindleCollet), 0.28)
      ),
      radiusMm: spec.linkRadiiMm.toolHolder,
    },
    {
      id: 'cutter-flutes',
      label: 'Haste & Ponta Cortante da Fresa',
      category: 'cutter',
      a: add3(
        links.spindleCollet,
        scale3(sub3(links.toolTip, links.spindleCollet), 0.32)
      ),
      b: add3(
        links.toolTip,
        scale3(norm3(sub3(links.spindleCollet, links.toolTip)), spec.linkRadiiMm.cutter)
      ),
      radiusMm: spec.linkRadiiMm.cutter,
    },
  ];
}

export function buildCellObstacles(
  cfg: KukaCellConfig,
  workpieceWorldBox: { min: Vec3Tuple; max: Vec3Tuple },
  subWorkpieceBoxes?: CellObstacleBox[]
): CellObstacleBox[] {
  const r = cfg.tableRadiusMm;
  const obstacles: CellObstacleBox[] = [
    {
      id: 'cell-rotary-table',
      label: 'Mesa Rotativa & Placa T-Slot',
      category: 'table',
      min: [-r, 0, -r],
      max: [r, cfg.tableTopYMm, r],
    },
    {
      id: 'cell-chuck-plate',
      label: 'Placa Zero-Point / Base Fixação',
      category: 'table',
      min: [-r * 0.52, cfg.tableTopYMm, -r * 0.52],
      max: [r * 0.52, cfg.tableTopYMm + cfg.chuckHeightMm, r * 0.52],
    },
  ];

  // 4 radial step clamps around the workpiece perimeter
  const clampDist = cfg.clampRadialOffsetMm ?? r * 0.64;
  const clampAngles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
  const clampHeight = cfg.collisionTestMode ? 128 : 34;
  const clampTopY = cfg.tableTopYMm + cfg.chuckHeightMm + clampHeight;
  const clampRadialCenter = cfg.collisionTestMode ? clampDist * 0.52 : clampDist;

  clampAngles.forEach((ang, idx) => {
    const cx = Math.cos(ang) * clampRadialCenter;
    const cz = Math.sin(ang) * clampRadialCenter;
    obstacles.push({
      id: `fixture-clamp-${idx + 1}`,
      label: `Grampo de Fixação #${idx + 1}`,
      category: 'clamp',
      min: [cx - 22, cfg.tableTopYMm, cz - 22],
      max: [cx + 22, clampTopY, cz + 22],
    });
  });

  if (subWorkpieceBoxes && subWorkpieceBoxes.length > 0) {
    obstacles.push(...subWorkpieceBoxes);
  } else {
    obstacles.push({
      id: 'active-workpiece',
      label: 'Peça CAD Ativa',
      category: 'workpiece',
      min: workpieceWorldBox.min,
      max: workpieceWorldBox.max,
    });
  }

  return obstacles;
}

/**
 * Splits active workpiece mesh into spatial AABB voxels (up to 4x4x3 grid cells that contain triangles/vertices)
 * so concave cavities & channels do not produce false bounding-box gouge alarms.
 */
export function buildWorkpieceSpatialBoxes(
  mesh: EvaluatedMesh,
  importedModel: ImportedCadModel | null | undefined,
  offsetMm: Vec3Tuple
): { worldBox: { min: Vec3Tuple; max: Vec3Tuple }; subBoxes: CellObstacleBox[] } {
  const pos =
    importedModel && importedModel.positions.length >= 9
      ? importedModel.positions
      : mesh.positions;
  const bbox =
    importedModel && importedModel.positions.length >= 9
      ? importedModel.boundingBox
      : mesh.boundingBox;

  const worldBox = {
    min: [
      bbox.min[0] + offsetMm[0],
      bbox.min[1] + offsetMm[1],
      bbox.min[2] + offsetMm[2],
    ] as Vec3Tuple,
    max: [
      bbox.max[0] + offsetMm[0],
      bbox.max[1] + offsetMm[1],
      bbox.max[2] + offsetMm[2],
    ] as Vec3Tuple,
  };

  const gx = 4;
  const gy = 3;
  const gz = 4;
  const sx = Math.max(1, bbox.size[0]);
  const sy = Math.max(1, bbox.size[1]);
  const sz = Math.max(1, bbox.size[2]);

  const cellMins = new Array<Vec3Tuple | null>(gx * gy * gz).fill(null);
  const cellMaxs = new Array<Vec3Tuple | null>(gx * gy * gz).fill(null);

  const stride = Math.max(3, Math.floor(pos.length / (3 * 1200)) * 3);
  for (let i = 0; i + 2 < pos.length; i += stride) {
    const wx = pos[i] + offsetMm[0];
    const wy = pos[i + 1] + offsetMm[1];
    const wz = pos[i + 2] + offsetMm[2];

    const ix = clamp(Math.floor(((pos[i] - bbox.min[0]) / sx) * gx), 0, gx - 1);
    const iy = clamp(Math.floor(((pos[i + 1] - bbox.min[1]) / sy) * gy), 0, gy - 1);
    const iz = clamp(Math.floor(((pos[i + 2] - bbox.min[2]) / sz) * gz), 0, gz - 1);
    const idx = (ix * gy + iy) * gz + iz;

    const curMin = cellMins[idx];
    const curMax = cellMaxs[idx];
    if (!curMin || !curMax) {
      cellMins[idx] = [wx, wy, wz];
      cellMaxs[idx] = [wx, wy, wz];
    } else {
      if (wx < curMin[0]) curMin[0] = wx;
      if (wy < curMin[1]) curMin[1] = wy;
      if (wz < curMin[2]) curMin[2] = wz;
      if (wx > curMax[0]) curMax[0] = wx;
      if (wy > curMax[1]) curMax[1] = wy;
      if (wz > curMax[2]) curMax[2] = wz;
    }
  }

  const subBoxes: CellObstacleBox[] = [];
  for (let i = 0; i < cellMins.length; i++) {
    const cMin = cellMins[i];
    const cMax = cellMaxs[i];
    if (cMin && cMax) {
      subBoxes.push({
        id: `workpiece-zone-${i}`,
        label: 'Volume Peça CAD',
        category: 'workpiece',
        min: cMin,
        max: cMax,
      });
    }
  }

  return {
    worldBox,
    subBoxes: subBoxes.length > 0 ? subBoxes : [
      {
        id: 'active-workpiece',
        label: 'Peça CAD Ativa',
        category: 'workpiece',
        min: worldBox.min,
        max: worldBox.max,
      },
    ],
  };
}

/**
 * Evaluates all real-time mechanical, fixture, workpiece-gouge, self-collision, and joint-limit checks.
 */
export function evaluateKukaCellCollision(params: {
  spec: KukaRobotSpec;
  kinematics: KukaKinematicsSolution;
  obstacles: CellObstacleBox[];
  rapid: boolean;
  safetyMarginMm: number;
}): CollisionCheckResult {
  const { spec, kinematics, obstacles, rapid, safetyMarginMm } = params;
  const capsules = buildRobotLinkCapsules(spec, kinematics.links);

  const contacts: CollisionContact[] = [];
  let minClearanceMm = Infinity;
  const offendingRobotSet = new Set<string>();
  const offendingObstacleSet = new Set<string>();

  // 1) Reachability & Joint Limit Checks
  if (!kinematics.reachable) {
    offendingRobotSet.add('robot-wrist');
    contacts.push({
      severity: 'collision',
      kind: 'out-of-reach',
      pairLabel: `${spec.name} → Alcance Máximo`,
      robotPartId: 'robot-wrist',
      obstacleId: 'reach-envelope',
      clearanceMm: -Number(kinematics.distanceToTargetMm.toFixed(1)),
      contactPointWorld: kinematics.links.toolTip,
      obstaclePointWorld: kinematics.links.wristCenter,
      description: `Ponto fora do envelope útil (${kinematics.reachRatioPct}% de ${spec.reachMm} mm; erro ${kinematics.distanceToTargetMm} mm).`,
    });
  }

  for (const j of kinematics.joints) {
    if (!j.inLimit) {
      offendingRobotSet.add('robot-upper-arm');
      contacts.push({
        severity: 'collision',
        kind: 'joint-limit',
        pairLabel: `Eixo ${j.axis} (${j.angleDeg.toFixed(1)}°)`,
        robotPartId: j.axis === 'A1' ? 'robot-pedestal' : j.axis === 'A2' ? 'robot-upper-arm' : 'robot-wrist',
        obstacleId: `limit-${j.axis}`,
        clearanceMm: -1,
        contactPointWorld: kinematics.links.shoulderPivot,
        obstaclePointWorld: kinematics.links.shoulderPivot,
        description: `Limite mecânico violado em ${j.axis}: ${j.angleDeg.toFixed(1)}° (faixa ${j.minDeg}°..${j.maxDeg}°).`,
      });
    }
  }

  // 2) Self-Collision (Arm/Wrist/Spindle vs Robot Pedestal & Base, and Spindle vs Upper Arm)
  const baseCap = capsules[0];
  for (const movingCap of capsules.slice(2)) {
    const { distMm, c1, c2 } = closestPointsSegmentSegment(
      baseCap.a,
      baseCap.b,
      movingCap.a,
      movingCap.b
    );
    const clearance = distMm - (baseCap.radiusMm + movingCap.radiusMm);
    if (clearance < minClearanceMm) minClearanceMm = clearance;
    if (clearance < 0) {
      offendingRobotSet.add(movingCap.id);
      offendingRobotSet.add(baseCap.id);
      contacts.push({
        severity: 'collision',
        kind: 'self-collision',
        pairLabel: `${movingCap.label} × ${baseCap.label}`,
        robotPartId: movingCap.id,
        obstacleId: baseCap.id,
        clearanceMm: Number(clearance.toFixed(1)),
        contactPointWorld: c2,
        obstaclePointWorld: c1,
        description: `Auto-colisão entre ${movingCap.label} e pedestal (${clearance.toFixed(1)} mm).`,
      });
    }
  }

  // 3) Robot Links & Tooling vs Cell Obstacles (Table, Clamps, Workpiece)
  for (const cap of capsules) {
    if (cap.id === 'robot-pedestal') continue;

    for (const obs of obstacles) {
      // Cutting flutes are EXPECTED to contact/cut the workpiece during cutting moves (rapid === false)
      if (cap.category === 'cutter' && obs.category === 'workpiece' && !rapid) {
        continue;
      }

      const { distMm, segPt, boxPt } = closestDistanceSegmentAabb(cap.a, cap.b, obs.min, obs.max);
      const clearance = distMm - cap.radiusMm;
      if (clearance < minClearanceMm) minClearanceMm = clearance;

      if (clearance < 0) {
        offendingRobotSet.add(cap.id);
        offendingObstacleSet.add(obs.id);
        const kind: CollisionContact['kind'] =
          obs.category === 'workpiece'
            ? cap.category === 'cutter'
              ? 'rapid-gouge'
              : 'spindle-gouge'
            : 'fixture-collision';
        contacts.push({
          severity: 'collision',
          kind,
          pairLabel: `${cap.label} × ${obs.label}`,
          robotPartId: cap.id,
          obstacleId: obs.id,
          clearanceMm: Number(clearance.toFixed(1)),
          contactPointWorld: segPt,
          obstaclePointWorld: boxPt,
          description:
            kind === 'rapid-gouge'
              ? `Colisão em avanço rápido G00 da fresa contra a peça (${clearance.toFixed(1)} mm).`
              : kind === 'spindle-gouge'
                ? `Interferência de ${cap.label} contra ${obs.label} (${clearance.toFixed(1)} mm).`
                : `Colisão de ${cap.label} com ${obs.label} (${clearance.toFixed(1)} mm).`,
        });
      } else if (clearance < safetyMarginMm && cap.category !== 'cutter') {
        contacts.push({
          severity: 'warning',
          kind: 'near-miss',
          pairLabel: `${cap.label} ↔ ${obs.label}`,
          robotPartId: cap.id,
          obstacleId: obs.id,
          clearanceMm: Number(clearance.toFixed(1)),
          contactPointWorld: segPt,
          obstaclePointWorld: boxPt,
          description: `Folga reduzida (${clearance.toFixed(1)} mm < ${safetyMarginMm} mm) entre ${cap.label} e ${obs.label}.`,
        });
      }
    }
  }

  // 4) Floor impact check (any moving link below floor y=0)
  for (const cap of capsules.slice(1)) {
    const minY = Math.min(cap.a[1], cap.b[1]) - cap.radiusMm;
    if (minY < minClearanceMm) minClearanceMm = minY;
    if (minY < 0) {
      offendingRobotSet.add(cap.id);
      offendingObstacleSet.add('cell-floor');
      contacts.push({
        severity: 'collision',
        kind: 'fixture-collision',
        pairLabel: `${cap.label} × Piso da Célula`,
        robotPartId: cap.id,
        obstacleId: 'cell-floor',
        clearanceMm: Number(minY.toFixed(1)),
        contactPointWorld: cap.a[1] < cap.b[1] ? cap.a : cap.b,
        obstaclePointWorld: [cap.a[0], 0, cap.a[2]],
        description: `${cap.label} abaixo do plano do piso (${minY.toFixed(1)} mm).`,
      });
    }
  }

  contacts.sort((a, b) => a.clearanceMm - b.clearanceMm);
  const hasCollision = contacts.some((c) => c.severity === 'collision');
  const hasWarning = contacts.some((c) => c.severity === 'warning') || kinematics.wristSingularity;
  const status: CollisionCheckResult['status'] = hasCollision
    ? 'collision'
    : hasWarning
      ? 'warning'
      : 'ok';

  const safeClearance = Number(minClearanceMm.toFixed(1));

  let summaryText = `Célula livre · folga mínima ${safeClearance.toFixed(1)} mm`;
  if (hasCollision) {
    summaryText = contacts[0].description;
  } else if (kinematics.wristSingularity) {
    summaryText = `Alerta de singularidade de punho (|A5| < 2.5°) · folga ${safeClearance.toFixed(1)} mm`;
  } else if (hasWarning) {
    summaryText = contacts[0].description;
  }

  return {
    status,
    minClearanceMm: safeClearance,
    contacts,
    offendingRobotPartIds: Array.from(offendingRobotSet),
    offendingObstacleIds: Array.from(offendingObstacleSet),
    summaryText,
  };
}

/**
 * Evaluates a single interpolated progress [0..1] along a CAM ToolpathResult
 */
export function evaluateToolpathPoseAtProgress(params: {
  toolpath: ToolpathResult;
  progress: number;
  spec: KukaRobotSpec;
  cellConfig: KukaCellConfig;
  obstacles: CellObstacleBox[];
}): TrajectoryWaypointReport | null {
  const pts = params.toolpath.points;
  if (pts.length === 0) return null;

  const pClamped = clamp(params.progress, 0, 1);
  const fIdx = pClamped * (pts.length - 1);
  const i0 = Math.floor(fIdx);
  const i1 = Math.min(pts.length - 1, i0 + 1);
  const alpha = fIdx - i0;

  const pt0 = pts[i0];
  const pt1 = pts[i1];

  const interp: ToolpathPoint = {
    x: pt0.x + (pt1.x - pt0.x) * alpha,
    y: pt0.y + (pt1.y - pt0.y) * alpha,
    z: pt0.z + (pt1.z - pt0.z) * alpha,
    nx: pt0.nx + (pt1.nx - pt0.nx) * alpha,
    ny: pt0.ny + (pt1.ny - pt0.ny) * alpha,
    nz: pt0.nz + (pt1.nz - pt0.nz) * alpha,
    rapid: pt0.rapid || pt1.rapid,
    feedMmMin: pt1.feedMmMin,
    lineNumber: pt1.lineNumber,
  };

  const { tcpWorld, surfaceNormalWorld } = camPointToCellWorld(interp, params.cellConfig);
  const spindleSpin = pClamped * Math.PI * 12;
  const kinematics = solveKuka6AxisIK(params.spec, tcpWorld, surfaceNormalWorld, spindleSpin);
  const collision = evaluateKukaCellCollision({
    spec: params.spec,
    kinematics,
    obstacles: params.obstacles,
    rapid: interp.rapid,
    safetyMarginMm: params.cellConfig.safetyMarginMm,
  });

  return {
    index: i0,
    progress: pClamped,
    rapid: interp.rapid,
    tcpWorld,
    kinematics,
    collision,
  };
}

/**
 * Scans the entire toolpath deterministically for collisions, joint limits, and minimum clearance.
 */
export function scanToolpathCollisions(params: {
  toolpath: ToolpathResult;
  spec: KukaRobotSpec;
  cellConfig: KukaCellConfig;
  obstacles: CellObstacleBox[];
}): { summary: TrajectoryScanSummary; pointStatuses: Array<'ok' | 'warning' | 'collision'> } {
  const pts = params.toolpath.points;
  const pointStatuses: Array<'ok' | 'warning' | 'collision'> = new Array(pts.length).fill('ok');
  const waypointEvents: TrajectoryScanSummary['waypointEvents'] = [];

  let collisionCount = 0;
  let warningCount = 0;
  let safeCount = 0;
  let unreachableCount = 0;
  let jointViolationCount = 0;
  let minClearanceMm = Infinity;

  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    const progress = pts.length > 1 ? i / (pts.length - 1) : 0;
    const { tcpWorld, surfaceNormalWorld } = camPointToCellWorld(pt, params.cellConfig);
    const kin = solveKuka6AxisIK(params.spec, tcpWorld, surfaceNormalWorld, 0);
    const col = evaluateKukaCellCollision({
      spec: params.spec,
      kinematics: kin,
      obstacles: params.obstacles,
      rapid: pt.rapid,
      safetyMarginMm: params.cellConfig.safetyMarginMm,
    });

    pointStatuses[i] = col.status;
    if (col.minClearanceMm < minClearanceMm) minClearanceMm = col.minClearanceMm;
    if (!kin.reachable) unreachableCount++;
    if (!kin.withinAllJointLimits) jointViolationCount++;

    if (col.status === 'collision') {
      collisionCount++;
      if (waypointEvents.length < 48) {
        waypointEvents.push({
          index: i,
          progress,
          status: 'collision',
          clearanceMm: col.minClearanceMm,
          reason: col.summaryText,
        });
      }
    } else if (col.status === 'warning') {
      warningCount++;
      if (waypointEvents.length < 48) {
        waypointEvents.push({
          index: i,
          progress,
          status: 'warning',
          clearanceMm: col.minClearanceMm,
          reason: col.summaryText,
        });
      }
    } else {
      safeCount++;
    }
  }

  const overallStatus: 'ok' | 'warning' | 'collision' =
    collisionCount > 0 ? 'collision' : warningCount > 0 ? 'warning' : 'ok';

  return {
    summary: {
      totalPoints: pts.length,
      collisionCount,
      warningCount,
      safeCount,
      unreachableCount,
      jointViolationCount,
      minClearanceMm: Number.isFinite(minClearanceMm) ? Number(minClearanceMm.toFixed(1)) : 999,
      overallStatus,
      waypointEvents,
    },
    pointStatuses,
  };
}
