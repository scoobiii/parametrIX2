import { describe, expect, it } from 'vitest';
import {
  VIEW_CUBE_CYCLE_ORDER,
  VIEW_CUBE_FACE_DEFS,
  computeViewCubeProjection,
  detectDominantCameraPreset,
  getNextViewCubePreset,
  normalizeQuaternion,
  projectPoint3DTo2D,
  rotateVec3ByQuaternion,
  type QuatTuple,
} from '../src/kernel/viewCubeMath';

describe('viewCubeMath 3D perspective cube kernel', () => {
  it('normalizes valid and degenerate quaternions safely', () => {
    expect(normalizeQuaternion([0, 0, 0, 0])).toEqual([0, 0, 0, 1]);
    const n = normalizeQuaternion([0, 2, 0, 2]);
    expect(n[1]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(n[3]).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it('rotates vectors accurately with unit quaternions', () => {
    // 180 deg around Y maps +Z (front) -> -Z and -Z (back) -> +Z
    const q180Y: QuatTuple = [0, 1, 0, 0];
    const rotatedBack = rotateVec3ByQuaternion([0, 0, -1], q180Y);
    expect(rotatedBack[0]).toBeCloseTo(0, 6);
    expect(rotatedBack[1]).toBeCloseTo(0, 6);
    expect(rotatedBack[2]).toBeCloseTo(1, 6);

    // 90 deg around X maps +Y (top) -> +Z (facing camera)
    const s = Math.SQRT1_2;
    const q90X: QuatTuple = [s, 0, 0, s];
    const rotatedTop = rotateVec3ByQuaternion([0, 1, 0], q90X);
    expect(rotatedTop[2]).toBeCloseTo(1, 6);
  });

  it('projects 3D coordinates to 2D SVG viewport with perspective', () => {
    const pNear = projectPoint3DTo2D([1, 0, 1], 48, 20);
    const pFar = projectPoint3DTo2D([1, 0, -1], 48, 20);
    expect(pNear.x).toBeGreaterThan(pFar.x);
    expect(pNear.y).toBe(48);
  });

  it('detects all orthogonal, isometric, and general perspective orientations including BACK', () => {
    const s = Math.SQRT1_2;
    expect(detectDominantCameraPreset([0, 0, 0, 1])).toEqual({
      preset: 'front',
      label: 'FRONT',
    });
    expect(detectDominantCameraPreset([0, 1, 0, 0])).toEqual({
      preset: 'back',
      label: 'BACK',
    });
    expect(detectDominantCameraPreset([0, -s, 0, s])).toEqual({
      preset: 'right',
      label: 'RIGHT',
    });
    expect(detectDominantCameraPreset([0, s, 0, s])).toEqual({
      preset: 'left',
      label: 'LEFT',
    });
    expect(detectDominantCameraPreset([s, 0, 0, s])).toEqual({
      preset: 'top',
      label: 'TOP',
    });
    expect(detectDominantCameraPreset([-s, 0, 0, s])).toEqual({
      preset: 'bottom',
      label: 'BOTTOM',
    });

    // Camera at +X/+Y/+Z looking at origin => inverse camera orientation maps (1/sqrt3, 1/sqrt3, 1/sqrt3) to +Z
    // Approximate isometric quaternion rotating (+1,+1,+1)/sqrt(3) toward +Z:
    // Yaw -45 deg around Y then pitch +35.264 deg around X
    const yaw = -Math.PI / 8; // half of -45 deg
    const pitch = Math.asin(1 / Math.sqrt(3)) / 2;
    const qy: QuatTuple = [0, Math.sin(yaw), 0, Math.cos(yaw)];
    const qx: QuatTuple = [Math.sin(pitch), 0, 0, Math.cos(pitch)];
    // q = qx * qy
    const isoQuat: QuatTuple = [
      qx[3] * qy[0] + qx[0] * qy[3] + qx[1] * qy[2] - qx[2] * qy[1],
      qx[3] * qy[1] - qx[0] * qy[2] + qx[1] * qy[3] + qx[2] * qy[0],
      qx[3] * qy[2] + qx[0] * qy[1] - qx[1] * qy[0] + qx[2] * qy[3],
      qx[3] * qy[3] - qx[0] * qy[0] - qx[1] * qy[1] - qx[2] * qy[2],
    ];
    expect(detectDominantCameraPreset(isoQuat)).toEqual({
      preset: 'isometric',
      label: 'ISO',
    });

    // Arbitrary diagonal non-iso quaternion falls back to general perspective
    expect(detectDominantCameraPreset([0.28, 0.35, -0.18, 0.87])).toEqual({
      preset: 'perspective',
      label: '3D',
    });
  });

  it('computes sorted faces, visible back-face culling, and axes in real time', () => {
    expect(VIEW_CUBE_FACE_DEFS).toHaveLength(6);

    const frontProj = computeViewCubeProjection([0, 0, 0, 1], 96);
    expect(frontProj.faces).toHaveLength(6);
    expect(frontProj.axes).toHaveLength(3);
    expect(frontProj.dominantPreset).toBe('front');
    expect(frontProj.visibleFaces.some((f) => f.id === 'front')).toBe(true);
    expect(frontProj.visibleFaces.some((f) => f.id === 'back')).toBe(false);

    // Verify back-to-front depth order
    for (let i = 1; i < frontProj.faces.length; i++) {
      expect(frontProj.faces[i].depth).toBeGreaterThanOrEqual(frontProj.faces[i - 1].depth);
    }

    // Rotate 180 deg around Y -> BACK face becomes dominant and front-facing
    const backProj = computeViewCubeProjection([0, 1, 0, 0]);
    expect(backProj.dominantPreset).toBe('back');
    expect(backProj.dominantLabel).toBe('BACK');
    const backFace = backProj.visibleFaces.find((f) => f.id === 'back');
    expect(backFace).toBeDefined();
    expect(backFace!.normalZ).toBeCloseTo(1, 5);
    expect(backProj.visibleFaces.some((f) => f.id === 'front')).toBe(false);

    // Slight tilt where both front/right/top are partially visible hits both >0.25 and <=0.25 normalZ branches
    const tiltedProj = computeViewCubeProjection([0.18, -0.52, 0.1, 0.83], 96);
    expect(tiltedProj.visibleFaces.length).toBeGreaterThanOrEqual(2);
    expect(tiltedProj.visibleFaces.length).toBeLessThanOrEqual(4);
  });

  it('cycles through standard views explicitly including back', () => {
    expect(VIEW_CUBE_CYCLE_ORDER).toContain('back');
    expect(getNextViewCubePreset('front')).toBe('back');
    expect(getNextViewCubePreset('back')).toBe('right');
    expect(getNextViewCubePreset('isometric')).toBe('front');
    expect(getNextViewCubePreset('perspective')).toBe('front');
  });
});
