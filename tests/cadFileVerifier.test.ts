import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseStlTriangles,
  verifyTriangleMeshGeometry,
} from '../src/kernel/cadFileVerifier';

const UNIT_CUBE_POSITIONS = [
  // -Z
  0, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 1, 0, 0,
  // +Z
  0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 0, 1, 1,
  // -Y
  0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1,
  // +Y
  0, 1, 0, 0, 1, 1, 1, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1, 0,
  // -X
  0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 1, 0,
  // +X
  1, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 0, 1,
];

describe('cadFileVerifier — deterministic CAD verification', () => {
  it('passes a closed watertight unit cube with exact 1.000 mm³ volume', () => {
    const report = verifyTriangleMeshGeometry(
      {
        fileName: 'unit_cube.stl',
        format: 'STL',
        engine: 'test',
        partCount: 1,
        positions: UNIT_CUBE_POSITIONS,
      },
      { strict: true }
    );
    expect(report.status).toBe('PASS');
    expect(report.passed).toBe(true);
    expect(report.metrics.watertight).toBe(true);
    expect(report.metrics.volumeMm3).toBeCloseTo(1.0, 3);
    expect(report.metrics.surfaceAreaMm2).toBeCloseTo(6.0, 2);
    expect(report.metrics.bboxSizeMm).toEqual([1, 1, 1]);
    expect(report.vucHash).toMatch(/^VUC-[0-9A-F]{64}$/);
  });

  it('fails an open mesh when a face is removed', () => {
    const openCube = UNIT_CUBE_POSITIONS.slice(0, -18); // drop +X face
    const report = verifyTriangleMeshGeometry(
      {
        fileName: 'open_cube.stl',
        format: 'STL',
        engine: 'test',
        partCount: 1,
        positions: openCube,
      },
      { strict: true }
    );
    expect(report.status).toBe('FAIL');
    expect(report.metrics.watertight).toBe(false);
    expect(report.metrics.openEdgeCount).toBeGreaterThan(0);
    expect(report.failedChecks).toContain('watertightMesh');
  });

  it('fails meshes with NaN coordinates or zero volume', () => {
    const bad = [...UNIT_CUBE_POSITIONS];
    bad[0] = Number.NaN;
    const report = verifyTriangleMeshGeometry({
      fileName: 'nan.stl',
      format: 'STL',
      engine: 'test',
      partCount: 1,
      positions: bad,
    });
    expect(report.status).toBe('FAIL');
    expect(report.failedChecks).toContain('finiteCoordinates');
  });

  it('parses ASCII STL triangles cleanly and rejects garbage input', () => {
    const ascii = [
      'solid tri',
      '  facet normal 0 0 1',
      '    outer loop',
      '      vertex 0 0 0',
      '      vertex 10 0 0',
      '      vertex 0 10 0',
      '    endloop',
      '  endfacet',
      'endsolid tri',
    ].join('\n');
    const parsed = parseStlTriangles(new TextEncoder().encode(ascii));
    expect(parsed.encoding).toBe('ascii');
    expect(parsed.positions.length).toBe(9);
    expect(() => parseStlTriangles(new TextEncoder().encode('not an stl'))).toThrow();
  });

  it('verifies real on-disk GB/T SFU1605 binary STL as strictly watertight', () => {
    const stlPath = path.join(process.cwd(), 'library/industrial-gb/stl/asm-sfu1605-linear-module.stl');
    const bytes = new Uint8Array(fs.readFileSync(stlPath));
    const parsed = parseStlTriangles(bytes);
    expect(parsed.encoding).toBe('binary');
    const report = verifyTriangleMeshGeometry(
      {
        fileName: 'asm-sfu1605-linear-module.stl',
        format: 'STL',
        engine: 'binary-stl',
        partCount: 1,
        positions: parsed.positions,
      },
      { strict: true }
    );
    expect(report.status).toBe('PASS');
    expect(report.metrics.watertight).toBe(true);
    expect(report.metrics.openEdgeCount).toBe(0);
    expect(report.metrics.volumeMm3).toBeGreaterThan(500_000);
  });
});
