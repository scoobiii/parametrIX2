import { describe, expect, it } from 'vitest';
import {
  buildDemGridSamplePoints,
  buildExternalGisMapLinks,
  buildFlatFallbackDemGrid,
  buildOverpassInfraQuery,
  convertOsmInfraToCadModel,
  ensureCcw2D,
  parseGeoJsonFeatures,
  parseOverpassElements,
  sampleDemElevationM,
  triangulatePolygon2D,
  type DemElevationGrid,
} from '../src/kernel/osmTerrainInfraKernel';
import { analyzeTriangleMeshIntegrity } from '../src/kernel/meshIntegrity';

describe('osmTerrainInfraKernel — OpenStreetMap + OpenInfraMap + DEM Terrain', () => {
  it('generates valid Overpass QL, DEM sample grid, and OSM/OpenInfraMap deep links', () => {
    const q = buildOverpassInfraQuery(-23.4934, -46.7745, 450);
    expect(q).toContain('way["building"]');
    expect(q).toContain('power');
    expect(q).toContain('pipeline');
    expect(q).toContain('telecom');

    const gridPts = buildDemGridSamplePoints(-23.4934, -46.7745, 400, 4, 4);
    expect(gridPts.lats).toHaveLength(16);
    expect(gridPts.lons).toHaveLength(16);

    const links = buildExternalGisMapLinks(-23.4934, -46.7745);
    expect(links.openStreetMapUrl).toContain('openstreetmap.org');
    expect(links.openInfraMapUrl).toContain('openinframap.org');
    expect(links.overpassTurboUrl).toContain('overpass-turbo.eu');
  });

  it('triangulates concave L-shaped footprints cleanly and ensures CCW winding', () => {
    const cwLShape: Array<[number, number]> = [
      [0, 0],
      [0, 20],
      [8, 20],
      [8, 8],
      [20, 8],
      [20, 0],
    ];
    const ccw = ensureCcw2D(cwLShape);
    const tris = triangulatePolygon2D(ccw);
    expect(tris.length).toBe(4); // N - 2 triangles for simple 6-gon
  });

  it('parses Overpass & GeoJSON elements and produces watertight terrain-snapped 3D CAD geometry', () => {
    const dem: DemElevationGrid = {
      centerLat: -23.4934,
      centerLon: -46.7745,
      radiusM: 300,
      cols: 4,
      rows: 4,
      // Real sloped terrain rising from 731 m (west) to 755 m (east)
      elevationsM: [
        731, 738, 746, 754,
        732, 739, 747, 755,
        732, 740, 748, 755,
        733, 741, 748, 756,
      ],
      minElevationM: 731,
      maxElevationM: 756,
      source: 'Copernicus GLO-90 (teste)',
      isLive: true,
    };

    expect(sampleDemElevationM(dem, -300, -300)).toBeCloseTo(731, 1);
    expect(sampleDemElevationM(dem, 300, 300)).toBeCloseTo(756, 1);

    const overpassPayload = {
      elements: [
        {
          type: 'way',
          id: 101,
          tags: { building: 'warehouse', name: 'Galpao A', 'building:levels': '3' },
          geometry: [
            { lat: -23.4938, lon: -46.7752 },
            { lat: -23.4938, lon: -46.7740 },
            { lat: -23.4929, lon: -46.7740 },
            { lat: -23.4929, lon: -46.7752 },
            { lat: -23.4938, lon: -46.7752 },
          ],
        },
        {
          type: 'way',
          id: 202,
          tags: { power: 'line', voltage: '138000', name: 'LT 138kV Osasco' },
          geometry: [
            { lat: -23.4945, lon: -46.7760 },
            { lat: -23.4922, lon: -46.7728 },
          ],
        },
        {
          type: 'way',
          id: 303,
          tags: { highway: 'trunk', name: 'Via Anhanguera' },
          geometry: [
            { lat: -23.4948, lon: -46.7750 },
            { lat: -23.4920, lon: -46.7735 },
          ],
        },
      ],
    };

    const geoJsonPayload = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'sub-1',
          properties: { power: 'substation', name: 'SE Osasco Norte' },
          geometry: {
            type: 'Polygon',
            coordinates: [[
              [-46.7738, -23.4936],
              [-46.7733, -23.4936],
              [-46.7733, -23.4932],
              [-46.7738, -23.4932],
              [-46.7738, -23.4936],
            ]],
          },
        },
      ],
    };

    const features = [
      ...parseOverpassElements(overpassPayload, -23.4934, -46.7745),
      ...parseGeoJsonFeatures(geoJsonPayload, -23.4934, -46.7745),
    ];
    expect(features.length).toBe(4);

    const out = convertOsmInfraToCadModel({ grid: dem, features });
    expect(out.counts.buildings).toBe(1);
    expect(out.counts.powerLines).toBe(1);
    expect(out.counts.roads).toBe(1);
    expect(out.counts.substations).toBe(1);
    expect(out.elevationStats.reliefM).toBe(25);
    expect(out.model.notes).toContain('UNVERIFIED');
    expect(out.vucHash).toMatch(/^VUC-/);

    const terrainComp = out.model.components!.find((c) => c.id === 'osm-dem-terrain')!;
    const integrity = analyzeTriangleMeshIntegrity(terrainComp.positions!);
    expect(integrity.boundaryEdgeCount).toBe(0);
    expect(integrity.nonManifoldEdgeCount).toBe(0);
    expect(integrity.isWatertight).toBe(true);
  });

  it('produces honest offline DEM fallback grid when elevation API is unavailable', () => {
    const fb = buildFlatFallbackDemGrid(-23.4934, -46.7745, 300);
    expect(fb.isLive).toBe(false);
    const out = convertOsmInfraToCadModel({ grid: fb, features: [] });
    expect(out.elevationStats.isLive).toBe(false);
    expect(out.model.components?.length).toBe(1);
  });
});
