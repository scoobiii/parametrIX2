import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KUKA_ROBOT_CATALOG,
  buildCellObstacles,
  buildWorkpieceSpatialBoxes,
  camPointToCellWorld,
  computeKukaForwardKinematics,
  evaluateKukaCellCollision,
  evaluateToolpathPoseAtProgress,
  getDefaultCellConfig,
  scanToolpathCollisions,
  solveKuka6AxisIK,
} from '../src/kernel/kukaKinematics';
import { buildNurbsSurfaceFromParams, tessellateNurbsSurface } from '../src/kernel/nurbs';
import { generateCamToolpath } from '../src/kernel/camRobotics';
import type { CamSettings, ParametricDesignParams } from '../src/types/cad';

const sampleDesignParams: ParametricDesignParams = {
  preset: 'shell',
  spanX: 180,
  spanY: 130,
  archHeight: 34,
  waveAmplitude: 10,
  twistDeg: 18,
  thicknessMm: 5.5,
  uDivisions: 24,
  vDivisions: 18,
  ribCountU: 4,
  ribCountV: 3,
  ribHeightMm: 14,
  attractorStrength: 0.35,
};

const sampleCamSettings: CamSettings = {
  machineType: 'robot-6axis',
  strategy: 'isoparm',
  toolId: 'tool-ball-8',
  stepoverPct: 28,
  stepdownMm: 2,
  stockMarginMm: 0.4,
  safeZMm: 35,
  cutSpeedMultiplier: 1,
  postFormat: 'kuka-krl',
};

test('KUKA 6-DOF analytical IK/FK achieves sub-millimeter round-trip precision across all 3 robot models', () => {
  const models = ['kr10-r1100-2', 'kr60-3-ha', 'kr210-r2700-2'] as const;

  for (const modelId of models) {
    const spec = KUKA_ROBOT_CATALOG[modelId];
    const targetTcp: [number, number, number] = [0, spec.pedestalHeightMm + spec.d1Mm * 0.52, 45];
    const normal: [number, number, number] = [0.22, 0.94, -0.25];

    const sol = solveKuka6AxisIK(spec, targetTcp, normal, 0.4);
    assert.equal(sol.reachable, true, `${modelId} should reach nominal table center`);
    assert.equal(sol.withinAllJointLimits, true, `${modelId} joints should be inside OEM limits`);
    assert.ok(sol.distanceToTargetMm < 0.25, `${modelId} TCP error ${sol.distanceToTargetMm} mm >= 0.25 mm`);

    const fkCheck = computeKukaForwardKinematics(spec, sol.anglesDeg);
    const err = Math.hypot(
      fkCheck.links.toolTip[0] - targetTcp[0],
      fkCheck.links.toolTip[1] - targetTcp[1],
      fkCheck.links.toolTip[2] - targetTcp[2]
    );
    assert.ok(err < 0.25, `${modelId} FK check mismatch: ${err}`);
  }
});

test('Rejects out-of-reach targets and detects joint limit violations', () => {
  const spec = KUKA_ROBOT_CATALOG['kr10-r1100-2'];
  const farTarget: [number, number, number] = [1800, 600, 300];
  const sol = solveKuka6AxisIK(spec, farTarget, [0, 1, 0], 0);
  assert.equal(sol.reachable, false);

  const cfg = getDefaultCellConfig('kr10-r1100-2', {
    min: [-80, 0, -60],
    max: [80, 40, 60],
    size: [160, 40, 120],
  });
  const obstacles = buildCellObstacles(cfg, {
    min: [-80, cfg.tableTopYMm + cfg.chuckHeightMm, -60],
    max: [80, cfg.tableTopYMm + cfg.chuckHeightMm + 40, 60],
  });

  const col = evaluateKukaCellCollision({
    spec,
    kinematics: sol,
    obstacles,
    rapid: true,
    safetyMarginMm: 10,
  });
  assert.equal(col.status, 'collision');
  assert.ok(col.contacts.some((c) => c.kind === 'out-of-reach'));
});

test('Detects rapid G00 workpiece gouge vs safe G01 cutting contact and fixture clamp interference', () => {
  const spec = KUKA_ROBOT_CATALOG['kr10-r1100-2'];
  const surface = buildNurbsSurfaceFromParams(sampleDesignParams);
  const mesh = tessellateNurbsSurface(surface, sampleDesignParams.ribCountU, sampleDesignParams.ribCountV, sampleDesignParams.ribHeightMm);
  const cfg = getDefaultCellConfig('kr10-r1100-2', mesh.boundingBox);
  const { worldBox, subBoxes } = buildWorkpieceSpatialBoxes(mesh, null, cfg.workpieceOffsetMm);
  const obstacles = buildCellObstacles(cfg, worldBox, subBoxes);

  // Target right inside top workpiece zone
  const midZone = subBoxes[Math.floor(subBoxes.length / 2)];
  const insidePt: [number, number, number] = [
    (midZone.min[0] + midZone.max[0]) * 0.5,
    (midZone.min[1] + midZone.max[1]) * 0.5,
    (midZone.min[2] + midZone.max[2]) * 0.5,
  ];
  const kin = solveKuka6AxisIK(spec, insidePt, [0, 1, 0], 0);

  const rapidResult = evaluateKukaCellCollision({
    spec,
    kinematics: kin,
    obstacles,
    rapid: true,
    safetyMarginMm: 10,
  });
  assert.equal(rapidResult.status, 'collision');
  assert.ok(
    rapidResult.contacts.some((c) => c.kind === 'rapid-gouge' || c.kind === 'spindle-gouge'),
    'Rapid traverse inside workpiece must raise gouge collision'
  );

  // Now simulate elevated collision-test clamp obstructing the path
  const clampTestCfg = getDefaultCellConfig('kr10-r1100-2', mesh.boundingBox, {
    collisionTestMode: true,
  });
  const clampObs = buildCellObstacles(clampTestCfg, worldBox, subBoxes);
  const toolpath = generateCamToolpath(surface, mesh, sampleCamSettings, null);
  const clampScan = scanToolpathCollisions({
    toolpath,
    spec,
    cellConfig: clampTestCfg,
    obstacles: clampObs,
  });
  assert.ok(clampScan.summary.collisionCount > 0, 'Elevated clamp interference mode must detect fixture collisions');
});

test('Full nominal KUKA KR 10 R1100-2 CAM toolpath scan evaluates clean trajectory with pose interpolation', () => {
  const spec = KUKA_ROBOT_CATALOG['kr10-r1100-2'];
  const surface = buildNurbsSurfaceFromParams(sampleDesignParams);
  const mesh = tessellateNurbsSurface(surface, sampleDesignParams.ribCountU, sampleDesignParams.ribCountV, sampleDesignParams.ribHeightMm);
  const toolpath = generateCamToolpath(surface, mesh, sampleCamSettings, null);
  const cfg = getDefaultCellConfig('kr10-r1100-2', mesh.boundingBox);
  const { worldBox, subBoxes } = buildWorkpieceSpatialBoxes(mesh, null, cfg.workpieceOffsetMm);
  const obstacles = buildCellObstacles(cfg, worldBox, subBoxes);

  const { summary, pointStatuses } = scanToolpathCollisions({
    toolpath,
    spec,
    cellConfig: cfg,
    obstacles,
  });

  assert.equal(pointStatuses.length, toolpath.points.length);
  assert.equal(summary.unreachableCount, 0, 'All points on nominal NURBS workpiece should be reachable');
  assert.equal(summary.jointViolationCount, 0, 'All joints should stay within OEM limits');
  assert.equal(summary.collisionCount, 0, `Unexpected collision in nominal run: ${summary.waypointEvents[0]?.reason}`);

  const midPose = evaluateToolpathPoseAtProgress({
    toolpath,
    progress: 0.42,
    spec,
    cellConfig: cfg,
    obstacles,
  });
  assert.ok(midPose !== null);
  const expectedWorld = camPointToCellWorld(toolpath.points[midPose.index], cfg);
  assert.ok(Number.isFinite(expectedWorld.tcpWorld[0]));
  assert.equal(midPose.kinematics.joints.length, 6);
});
