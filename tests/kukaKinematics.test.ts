import { describe, expect, it } from 'vitest';
import {
  KUKA_ROBOT_CATALOG,
  buildCellObstacles,
  buildRobotLinkCapsules,
  buildWorkpieceSpatialBoxes,
  camPointToCellWorld,
  closestDistanceSegmentAabb,
  closestPointsSegmentSegment,
  computeKukaForwardKinematics,
  evaluateKukaCellCollision,
  evaluateToolpathPoseAtProgress,
  getDefaultCellConfig,
  scanToolpathCollisions,
  solveKuka6AxisIK,
} from '../src/kernel/kukaKinematics';
import { buildNurbsSurfaceFromParams, tessellateNurbsSurface } from '../src/kernel/nurbs';
import { generateCamToolpath } from '../src/kernel/camRobotics';
import type { CamSettings, ImportedCadModel, ParametricDesignParams, ToolpathResult } from '../src/types/cad';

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

describe('KUKA 6-DOF Kinematics & Real-Time Collision Detection', () => {
  it('achieves sub-millimeter IK/FK round-trip precision across KR 10, KR 60, and KR 210', () => {
    const models = ['kr10-r1100-2', 'kr60-3-ha', 'kr210-r2700-2'] as const;

    for (const modelId of models) {
      const spec = KUKA_ROBOT_CATALOG[modelId];
      const targetTcp: [number, number, number] = [0, spec.pedestalHeightMm + spec.d1Mm * 0.52, 45];
      const normal: [number, number, number] = [0.22, 0.94, -0.25];

      const sol = solveKuka6AxisIK(spec, targetTcp, normal, 0.4);
      expect(sol.reachable).toBe(true);
      expect(sol.withinAllJointLimits).toBe(true);
      expect(sol.distanceToTargetMm).toBeLessThan(0.25);

      const fkCheck = computeKukaForwardKinematics(spec, sol.anglesDeg);
      const err = Math.hypot(
        fkCheck.links.toolTip[0] - targetTcp[0],
        fkCheck.links.toolTip[1] - targetTcp[1],
        fkCheck.links.toolTip[2] - targetTcp[2]
      );
      expect(err).toBeLessThan(0.25);
    }
  });

  it('handles segment-segment and segment-AABB distance edge cases (degenerate & clamped branches)', () => {
    // Degenerate zero-length segments
    const bothZero = closestPointsSegmentSegment([0, 0, 0], [0, 0, 0], [3, 4, 0], [3, 4, 0]);
    expect(bothZero.distMm).toBeCloseTo(5, 4);

    const firstZero = closestPointsSegmentSegment([0, 0, 0], [0, 0, 0], [0, 2, 0], [10, 2, 0]);
    expect(firstZero.distMm).toBeCloseTo(2, 4);

    const secondZero = closestPointsSegmentSegment([0, 5, 0], [10, 5, 0], [5, 1, 0], [5, 1, 0]);
    expect(secondZero.distMm).toBeCloseTo(4, 4);

    // Parallel segments (denom === 0) and t < 0 / t > 1 clamping
    const parallel = closestPointsSegmentSegment([0, 0, 0], [10, 0, 0], [0, 3, 0], [10, 3, 0]);
    expect(parallel.distMm).toBeCloseTo(3, 4);

    const tNeg = closestPointsSegmentSegment([0, 0, 0], [2, 0, 0], [5, 0, 0], [10, 0, 0]);
    expect(tNeg.distMm).toBeCloseTo(3, 4);

    const tOver = closestPointsSegmentSegment([8, 0, 0], [12, 0, 0], [0, 0, 0], [3, 0, 0]);
    expect(tOver.distMm).toBeCloseTo(5, 4);

    const aabb = closestDistanceSegmentAabb([-5, 10, 0], [5, 10, 0], [-2, 0, -2], [2, 4, 2]);
    expect(aabb.distMm).toBeCloseTo(6, 4);
  });

  it('detects out-of-reach targets, joint limit violations, wrist singularity, self-collision, and floor impacts', () => {
    const spec = KUKA_ROBOT_CATALOG['kr10-r1100-2'];
    const farTarget: [number, number, number] = [1800, 600, 300];
    const sol = solveKuka6AxisIK(spec, farTarget, [0, 1, 0], 0);
    expect(sol.reachable).toBe(false);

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
    expect(col.status).toBe('collision');
    expect(col.contacts.some((c) => c.kind === 'out-of-reach')).toBe(true);

    // Self-collision + floor impact + joint limit + wrist singularity via synthetic kinematics
    const badFk = computeKukaForwardKinematics(spec, [0, 35, 150, 0, 1, 0]);
    const syntheticKin = {
      ...sol,
      reachable: true,
      wristSingularity: true,
      withinAllJointLimits: false,
      joints: sol.joints.map((j, i) => ({
        ...j,
        angleDeg: i === 0 ? 190 : i === 1 ? 80 : 170,
        inLimit: i > 2,
      })),
      links: {
        ...badFk.links,
        // Force wrist & cutter straight into pedestal & below y=0 floor
        wristCenter: [spec.baseOffsetXMm, 120, 0] as [number, number, number],
        flangeCenter: [spec.baseOffsetXMm, 20, 0] as [number, number, number],
        spindleCollet: [spec.baseOffsetXMm, -30, 0] as [number, number, number],
        toolTip: [spec.baseOffsetXMm, -90, 0] as [number, number, number],
      },
    };
    const multiCol = evaluateKukaCellCollision({
      spec,
      kinematics: syntheticKin,
      obstacles,
      rapid: false,
      safetyMarginMm: 10,
    });
    expect(multiCol.contacts.some((c) => c.kind === 'joint-limit')).toBe(true);
    expect(multiCol.contacts.some((c) => c.kind === 'self-collision')).toBe(true);
    expect(multiCol.offendingObstacleIds).toContain('cell-floor');

    // Pure wrist singularity warning with zero physical contacts
    const cleanLinks = computeKukaForwardKinematics(spec, [0, -85, 85, 0, 1, 0]).links;
    const singularityOnly = evaluateKukaCellCollision({
      spec,
      kinematics: {
        ...sol,
        reachable: true,
        withinAllJointLimits: true,
        wristSingularity: true,
        joints: sol.joints.map((j) => ({ ...j, inLimit: true })),
        links: {
          ...cleanLinks,
          wristCenter: [0, 900, 0],
          flangeCenter: [0, 820, 0],
          spindleCollet: [0, 740, 0],
          toolTip: [0, 680, 0],
        },
      },
      obstacles: [],
      rapid: false,
      safetyMarginMm: 10,
    });
    expect(singularityOnly.status).toBe('warning');
    expect(singularityOnly.summaryText).toContain('singularidade');
  });

  it('covers A4/A5 branch wrapping, zero-normal fallback, spatial voxels with ImportedCadModel & empty mesh, and null empty toolpath', () => {
    const spec = KUKA_ROBOT_CATALOG['kr10-r1100-2'];
    // Exercise negative/positive A4 wrapping branches using opposing normals
    const solPos = solveKuka6AxisIK(spec, [0, 500, 0], [0, -1, 0.2], 0);
    const solNeg = solveKuka6AxisIK(spec, [0, 500, 0], [0, -1, -0.2], 0);
    const solZeroNormal = solveKuka6AxisIK(spec, [0, 500, 0], [0, 0, 0], 0);
    const fkZeroWrist = computeKukaForwardKinematics(spec, [0, -70, 95, 0, 0, 0]);
    const solExactCollinear = solveKuka6AxisIK(
      spec,
      fkZeroWrist.links.toolTip,
      [-fkZeroWrist.flangeAxisWorld[0], -fkZeroWrist.flangeAxisWorld[1], -fkZeroWrist.flangeAxisWorld[2]],
      0
    );
    expect(solPos.joints).toHaveLength(6);
    expect(solNeg.joints).toHaveLength(6);
    expect(solZeroNormal.joints).toHaveLength(6);
    expect(solExactCollinear.joints[3]?.angleDeg).toBe(0);

    const surface = buildNurbsSurfaceFromParams(sampleDesignParams);
    const mesh = tessellateNurbsSurface(surface, 4, 3, 14);
    const cfg = getDefaultCellConfig('kr10-r1100-2', mesh.boundingBox);

    const emptyImported = {
      filename: 'empty.stl',
      format: 'stl',
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      triangleCount: 0,
      boundingBox: { min: [-10, 0, -10], max: [10, 10, 10], size: [20, 10, 20] },
    } as unknown as ImportedCadModel;
    const emptyVoxels = buildWorkpieceSpatialBoxes({ ...mesh, positions: new Float32Array(0) }, emptyImported, [0, 0, 0]);
    expect(emptyVoxels.subBoxes[0]?.id).toBe('active-workpiece');

    const imported = {
      ...emptyImported,
      positions: mesh.positions,
      normals: mesh.normals,
      triangleCount: mesh.triangleCount,
      boundingBox: mesh.boundingBox,
    };
    const importedVoxels = buildWorkpieceSpatialBoxes(mesh, imported, cfg.workpieceOffsetMm);
    expect(importedVoxels.subBoxes.length).toBeGreaterThan(1);

    const emptyToolpath: ToolpathResult = {
      points: [],
      cuttingLengthMm: 0,
      rapidLengthMm: 0,
      estimatedMinutes: 0,
      spindleRpm: 12000,
      feedRateMmMin: 1200,
      removedVolumeCm3: 0,
      postCode: '',
      manualSteps: [],
    };
    expect(
      evaluateToolpathPoseAtProgress({
        toolpath: emptyToolpath,
        progress: 0.5,
        spec,
        cellConfig: cfg,
        obstacles: [],
      })
    ).toBeNull();

    const emptyScan = scanToolpathCollisions({
      toolpath: emptyToolpath,
      spec,
      cellConfig: cfg,
      obstacles: [],
    });
    expect(emptyScan.summary.minClearanceMm).toBe(999);
    expect(buildRobotLinkCapsules(spec, solPos.links)).toHaveLength(7);
  });

  it('detects rapid G00 workpiece gouge, near-miss warnings, fixture clamp interference, and clean nominal scan', () => {
    const spec = KUKA_ROBOT_CATALOG['kr10-r1100-2'];
    const surface = buildNurbsSurfaceFromParams(sampleDesignParams);
    const mesh = tessellateNurbsSurface(surface, 4, 3, 14);
    const cfg = getDefaultCellConfig('kr10-r1100-2', mesh.boundingBox);
    const { worldBox, subBoxes } = buildWorkpieceSpatialBoxes(mesh, null, cfg.workpieceOffsetMm);
    const obstacles = buildCellObstacles(cfg, worldBox, subBoxes);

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
    expect(rapidResult.status).toBe('collision');
    expect(rapidResult.contacts.some((c) => c.kind === 'rapid-gouge' || c.kind === 'spindle-gouge')).toBe(true);

    const toolpath = generateCamToolpath(surface, mesh, sampleCamSettings, null);
    const clampTestCfg = getDefaultCellConfig('kr10-r1100-2', mesh.boundingBox, {
      collisionTestMode: true,
    });
    const clampObs = buildCellObstacles(clampTestCfg, worldBox, subBoxes);
    const clampScan = scanToolpathCollisions({
      toolpath,
      spec,
      cellConfig: clampTestCfg,
      obstacles: clampObs,
    });
    expect(clampScan.summary.collisionCount).toBeGreaterThan(0);
    expect(clampScan.summary.overallStatus).toBe('collision');

    const nominalScan = scanToolpathCollisions({
      toolpath,
      spec,
      cellConfig: cfg,
      obstacles,
    });
    expect(nominalScan.pointStatuses).toHaveLength(toolpath.points.length);
    expect(nominalScan.summary.unreachableCount).toBe(0);
    expect(nominalScan.summary.jointViolationCount).toBe(0);
    expect(nominalScan.summary.collisionCount).toBe(0);

    const midPose = evaluateToolpathPoseAtProgress({
      toolpath,
      progress: 0.42,
      spec,
      cellConfig: cfg,
      obstacles,
    });
    expect(midPose).not.toBeNull();
    const expectedWorld = camPointToCellWorld(toolpath.points[midPose!.index], cfg);
    expect(Number.isFinite(expectedWorld.tcpWorld[0])).toBe(true);

    // Collinear forearm normal triggers radialTransverse <= 1e-4 branch (a4Rad = 0)
    const fkMid = computeKukaForwardKinematics(spec, [0, -80, 95, 0, 20, 0]);
    const collinearSol = solveKuka6AxisIK(
      spec,
      [0, spec.pedestalHeightMm + spec.d1Mm * 0.45, 0],
      [-fkMid.forearmAxisWorld[0], -fkMid.forearmAxisWorld[1], -fkMid.forearmAxisWorld[2]],
      0
    );
    expect(collinearSol.joints).toHaveLength(6);

    // Default clampRadialOffsetMm fallback + spindle-gouge + floor a[1] < b[1] + empty obstacles floor minY
    const defaultObs = buildCellObstacles(
      { ...cfg, clampRadialOffsetMm: undefined },
      worldBox
    );
    expect(defaultObs.some((o) => o.id === 'active-workpiece')).toBe(true);

    const floorCheck = evaluateKukaCellCollision({
      spec,
      kinematics: {
        ...collinearSol,
        reachable: true,
        withinAllJointLimits: true,
        wristSingularity: false,
        joints: collinearSol.joints.map((j) => ({ ...j, inLimit: true })),
        links: {
          ...collinearSol.links,
          shoulderPivot: [0, -40, 0],
          elbowPivot: [0, 80, 0],
          wristCenter: [0, 200, 0],
          flangeCenter: [0, 220, 0],
          spindleCollet: [0, 240, 0],
          toolTip: [0, 260, 0],
        },
      },
      obstacles: [
        {
          id: 'wp-spindle',
          label: 'Workpiece',
          category: 'workpiece',
          min: [-50, 190, -50],
          max: [50, 250, 50],
        },
      ],
      rapid: false,
      safetyMarginMm: 10,
    });
    expect(floorCheck.contacts.some((c) => c.kind === 'spindle-gouge')).toBe(true);
    expect(floorCheck.offendingObstacleIds).toContain('cell-floor');

    // Single-point scan + unreachable/joint-limit scan branches
    const singleScan = scanToolpathCollisions({
      toolpath: { ...toolpath, points: [toolpath.points[0]] },
      spec,
      cellConfig: cfg,
      obstacles,
    });
    expect(singleScan.summary.totalPoints).toBe(1);

    const outOfReachScan = scanToolpathCollisions({
      toolpath: {
        ...toolpath,
        points: [
          { x: 5000, y: 0, z: 5000, nx: 0, ny: 0, nz: 1, rapid: true, feedMmMin: 1000, lineNumber: 1 },
          { x: 0, y: 0, z: -200, nx: 0, ny: 0, nz: 1, rapid: false, feedMmMin: 1000, lineNumber: 2 },
        ],
      },
      spec,
      cellConfig: cfg,
      obstacles,
    });
    expect(outOfReachScan.summary.unreachableCount).toBeGreaterThan(0);
    expect(outOfReachScan.summary.jointViolationCount).toBeGreaterThan(0);
  }, 15_000);
});
