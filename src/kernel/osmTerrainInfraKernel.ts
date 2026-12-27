/**
 * ParametrIX — OpenStreetMap + Open Infrastructure Map + Copernicus DEM Terrain CAD Kernel
 * Pure, deterministic conversion from WGS84 OSM/Overpass/GeoJSON + real DEM elevation grids
 * into terrain-snapped, SIRGAS 2000 UTM 23S-referenced 3D CAD meshes (ImportedCadModel).
 */

import type { CadComponentPart, ImportedCadModel } from '../types/cad';
import { computeBounds, computeTriangleNormals } from './cadFormats';
import { wgs84ToSirgas2000Utm23S } from './cd1GpaHvacSurvey';
import { computeDeterministicVucHash } from './vucHash';

export interface OsmGeoPoint {
  lat: number;
  lon: number;
}

export interface DemElevationGrid {
  centerLat: number;
  centerLon: number;
  radiusM: number;
  cols: number;
  rows: number;
  /** Row-major elevations in meters above sea level (length = cols * rows). North row first or south row first tracked via latMin/latMax. */
  elevationsM: number[];
  minElevationM: number;
  maxElevationM: number;
  source: string;
  isLive: boolean;
}

export type InfraLayerKind =
  | 'building'
  | 'highway'
  | 'power-line'
  | 'power-substation'
  | 'pipeline'
  | 'telecom';

export interface NormalizedGeoFeature {
  id: string;
  kind: InfraLayerKind;
  name: string;
  tags: Record<string, string>;
  /** Local meters relative to site origin (Easting X, Northing Y). */
  pointsLocalM: Array<[number, number]>;
  isClosedPolygon: boolean;
  heightM: number;
  widthM: number;
  source: 'overpass-live' | 'geojson-import' | 'nominatim-live';
}

export interface OsmInfraConversionResult {
  model: ImportedCadModel;
  counts: {
    buildings: number;
    roads: number;
    powerLines: number;
    substations: number;
    pipelines: number;
    telecom: number;
  };
  elevationStats: {
    minM: number;
    maxM: number;
    reliefM: number;
    isLive: boolean;
    source: string;
  };
  vucHash: string;
  externalLinks: ExternalGisMapLinks;
}

export interface ExternalGisMapLinks {
  openStreetMapUrl: string;
  openInfraMapUrl: string;
  overpassTurboUrl: string;
  geoSampaUrl: string;
}

export const CD1_OSASCO_OSM_REFERENCE = {
  label: 'Av. Dr. Alberto Jackson Byington / Via Anhanguera km 17,8 — Osasco/SP',
  lat: -23.4934,
  lon: -46.7745,
  radiusM: 450,
} as const;

export function buildExternalGisMapLinks(lat: number, lon: number): ExternalGisMapLinks {
  const latF = lat.toFixed(6);
  const lonF = lon.toFixed(6);
  const q = encodeURIComponent(buildOverpassInfraQuery(lat, lon, 450));
  return {
    openStreetMapUrl: `https://www.openstreetmap.org/#map=17/${latF}/${lonF}`,
    openInfraMapUrl: `https://openinframap.org/#16/${latF}/${lonF}`,
    overpassTurboUrl: `https://overpass-turbo.eu/?Q=${q}&R`,
    geoSampaUrl: 'https://geosampa.prefeitura.sp.gov.br/',
  };
}

/**
 * Generates an Overpass QL query covering both OpenStreetMap buildings/highways
 * and Open Infrastructure Map layers (power lines/substations, pipelines, telecom).
 */
export function buildOverpassInfraQuery(lat: number, lon: number, radiusM = 450): string {
  const r = Math.min(1500, Math.max(100, Math.round(radiusM)));
  const latS = lat.toFixed(6);
  const lonS = lon.toFixed(6);
  return [
    '[out:json][timeout:18];',
    '(',
    `  way["building"](around:${r},${latS},${lonS});`,
    `  relation["building"](around:${r},${latS},${lonS});`,
    `  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|service|industrial)$"](around:${r},${latS},${lonS});`,
    `  way["power"~"^(line|minor_line|cable|substation|plant|generator)$"](around:${Math.round(r * 1.6)},${latS},${lonS});`,
    `  node["power"~"^(tower|pole|substation|transformer)$"](around:${Math.round(r * 1.6)},${latS},${lonS});`,
    `  way["man_made"="pipeline"](around:${Math.round(r * 1.6)},${latS},${lonS});`,
    `  way["telecom"](around:${Math.round(r * 1.4)},${latS},${lonS});`,
    ');',
    'out geom;',
  ].join('\n');
}

/**
 * Computes evenly spaced WGS84 lat/lon sample points for a single Open-Meteo Copernicus DEM call.
 */
export function buildDemGridSamplePoints(
  centerLat: number,
  centerLon: number,
  radiusM: number,
  cols = 8,
  rows = 8
): { lats: number[]; lons: number[]; dLatDeg: number; dLonDeg: number } {
  const safeR = Math.min(2000, Math.max(100, radiusM));
  const latRad = (centerLat * Math.PI) / 180;
  const metersPerDegLat = 111132.92;
  const metersPerDegLon = Math.max(1000, 111319.49 * Math.cos(latRad));
  const dLatDeg = safeR / metersPerDegLat;
  const dLonDeg = safeR / metersPerDegLon;

  const lats: number[] = [];
  const lons: number[] = [];
  for (let row = 0; row < rows; row++) {
    // row 0 = south (-radiusM), row (rows-1) = north (+radiusM)
    const ty = rows === 1 ? 0 : (row / (rows - 1)) * 2 - 1;
    const lat = centerLat + ty * dLatDeg;
    for (let col = 0; col < cols; col++) {
      // col 0 = west (-radiusM), col (cols-1) = east (+radiusM)
      const tx = cols === 1 ? 0 : (col / (cols - 1)) * 2 - 1;
      const lon = centerLon + tx * dLonDeg;
      lats.push(Number(lat.toFixed(6)));
      lons.push(Number(lon.toFixed(6)));
    }
  }
  return { lats, lons, dLatDeg, dLonDeg };
}

/** Projects a WGS84 point into local meters (Easting X, Northing Y) using SIRGAS 2000 UTM 23S. */
export function projectWgs84ToLocalMeters(
  lat: number,
  lon: number,
  originLat: number,
  originLon: number
): [number, number] {
  const o = wgs84ToSirgas2000Utm23S(originLat, originLon);
  const p = wgs84ToSirgas2000Utm23S(lat, lon);
  return [p.eastingM - o.eastingM, p.northingM - o.northingM];
}

/** Bilinearly samples terrain elevation (meters above sea level) at local (xM, yM). */
export function sampleDemElevationM(grid: DemElevationGrid, xM: number, yM: number): number {
  const r = Math.max(1, grid.radiusM);
  const u = Math.min(1, Math.max(0, (xM + r) / (2 * r)));
  const v = Math.min(1, Math.max(0, (yM + r) / (2 * r)));
  const fx = u * Math.max(1, grid.cols - 1);
  const fy = v * Math.max(1, grid.rows - 1);
  const c0 = Math.min(grid.cols - 1, Math.floor(fx));
  const r0 = Math.min(grid.rows - 1, Math.floor(fy));
  const c1 = Math.min(grid.cols - 1, c0 + 1);
  const r1 = Math.min(grid.rows - 1, r0 + 1);
  const tx = fx - c0;
  const ty = fy - r0;

  const at = (col: number, row: number) =>
    grid.elevationsM[row * grid.cols + col] ?? grid.minElevationM;
  const h00 = at(c0, r0);
  const h10 = at(c1, r0);
  const h01 = at(c0, r1);
  const h11 = at(c1, r1);
  const h0 = h00 * (1 - tx) + h10 * tx;
  const h1 = h01 * (1 - tx) + h11 * tx;
  return h0 * (1 - ty) + h1 * ty;
}

function parseTagHeightM(tags: Record<string, string>, fallbackM: number): number {
  const rawH = tags.height ?? tags['building:height'];
  if (rawH) {
    const m = rawH.trim().match(/^(\d+(?:\.\d+)?)/);
    if (m) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 1 && val < 300) return val;
    }
  }
  const rawLevels = tags['building:levels'];
  if (rawLevels) {
    const val = Number(rawLevels);
    if (Number.isFinite(val) && val >= 1 && val <= 80) return val * 4.0;
  }
  return fallbackM;
}

function classifyTags(tags: Record<string, string>): {
  kind: InfraLayerKind | null;
  heightM: number;
  widthM: number;
} {
  if (tags.power === 'substation' || tags.power === 'plant' || tags.power === 'generator') {
    return { kind: 'power-substation', heightM: parseTagHeightM(tags, 6.5), widthM: 8 };
  }
  if (tags.power === 'line' || tags.power === 'minor_line' || tags.power === 'cable') {
    const kv = Number(String(tags.voltage ?? '').split(';')[0]) / 1000;
    const isHv = Number.isFinite(kv) && kv >= 69;
    return { kind: 'power-line', heightM: isHv ? 22 : 11, widthM: isHv ? 4.5 : 2.5 };
  }
  if (tags.man_made === 'pipeline') {
    return { kind: 'pipeline', heightM: 2.8, widthM: 2.6 };
  }
  if (tags.telecom) {
    return { kind: 'telecom', heightM: 12, widthM: 2.0 };
  }
  if (tags.building) {
    const isWarehouse = tags.building === 'warehouse' || tags.building === 'industrial';
    return { kind: 'building', heightM: parseTagHeightM(tags, isWarehouse ? 12 : 8), widthM: 1 };
  }
  if (tags.highway) {
    const w =
      tags.highway === 'motorway'
        ? 18
        : tags.highway === 'trunk' || tags.highway === 'primary'
          ? 12
          : tags.highway === 'secondary' || tags.highway === 'tertiary'
            ? 9
            : 6;
    return { kind: 'highway', heightM: 0.55, widthM: w };
  }
  return { kind: null, heightM: 0, widthM: 0 };
}

function cleanRing(pts: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const pt of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.25) {
      out.push(pt);
    }
  }
  if (out.length >= 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 0.25) {
      out.pop();
    }
  }
  return out;
}

/**
 * Parses raw Overpass API JSON (`{ elements: [...] }`) into normalized local-meter features.
 */
export function parseOverpassElements(
  payload: unknown,
  originLat: number,
  originLon: number
): NormalizedGeoFeature[] {
  if (!payload || typeof payload !== 'object') return [];
  const elements = (payload as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) return [];

  const features: NormalizedGeoFeature[] = [];
  for (const el of elements) {
    if (!el || typeof el !== 'object') continue;
    const rec = el as {
      type?: string;
      id?: number | string;
      tags?: Record<string, string>;
      geometry?: Array<{ lat: number; lon: number }>;
    };
    const tags = rec.tags && typeof rec.tags === 'object' ? rec.tags : {};
    if (!Array.isArray(rec.geometry) || rec.geometry.length < 2) continue;
    const cls = classifyTags(tags);
    if (!cls.kind) continue;

    const rawPts = rec.geometry
      .filter((g) => Number.isFinite(g?.lat) && Number.isFinite(g?.lon))
      .map((g) => projectWgs84ToLocalMeters(g.lat, g.lon, originLat, originLon));
    if (rawPts.length < 2) continue;

    const first = rawPts[0];
    const last = rawPts[rawPts.length - 1];
    const closedByCoords =
      rawPts.length >= 4 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.8;
    const isClosedPolygon =
      (cls.kind === 'building' || cls.kind === 'power-substation') && closedByCoords;
    const pts = isClosedPolygon ? cleanRing(rawPts) : rawPts;
    if (isClosedPolygon && pts.length < 3) continue;

    features.push({
      id: `osm-${rec.type ?? 'way'}-${String(rec.id ?? features.length + 1)}`,
      kind: cls.kind,
      name:
        tags.name ||
        tags.ref ||
        (cls.kind === 'building'
          ? `Edificação OSM (${tags.building})`
          : cls.kind === 'power-line'
            ? `Linha Energia ${tags.voltage ? `${tags.voltage}V` : 'OSM/OIM'}`
            : cls.kind === 'power-substation'
              ? 'Subestação Energia (OIM)'
              : cls.kind === 'pipeline'
                ? 'Duto / Pipeline (OIM)'
                : cls.kind === 'telecom'
                  ? 'Telecom (OIM)'
                  : `Via OSM (${tags.highway})`),
      tags,
      pointsLocalM: pts,
      isClosedPolygon,
      heightM: cls.heightM,
      widthM: cls.widthM,
      source: 'overpass-live',
    });
  }
  return features;
}

/**
 * Parses standard GeoJSON FeatureCollection (from QGIS, QField, Overpass Turbo, or Nominatim).
 */
export function parseGeoJsonFeatures(
  payload: unknown,
  originLat: number,
  originLon: number,
  source: NormalizedGeoFeature['source'] = 'geojson-import'
): NormalizedGeoFeature[] {
  if (!payload || typeof payload !== 'object') return [];
  const rawFeatures = (payload as { features?: unknown }).features;
  if (!Array.isArray(rawFeatures)) return [];

  const features: NormalizedGeoFeature[] = [];
  for (let i = 0; i < rawFeatures.length; i++) {
    const f = rawFeatures[i] as {
      id?: string | number;
      properties?: Record<string, unknown>;
      geometry?: { type?: string; coordinates?: unknown };
    };
    const geom = f?.geometry;
    if (!geom || !geom.type) continue;
    const tags: Record<string, string> = {};
    if (f.properties && typeof f.properties === 'object') {
      for (const [k, v] of Object.entries(f.properties)) {
        if (v !== null && v !== undefined && (typeof v === 'string' || typeof v === 'number')) {
          tags[k] = String(v);
        }
      }
    }
    if (!tags.building && !tags.highway && !tags.power && !tags.man_made && !tags.telecom) {
      // Default imported GeoJSON polygons to building footprints
      if (geom.type === 'Polygon' || geom.type === 'MultiPolygon') {
        tags.building = 'yes';
      } else {
        tags.highway = 'unclassified';
      }
    }
    const cls = classifyTags(tags);
    if (!cls.kind) continue;

    const pushRing = (coords: unknown, closed: boolean, suffix: string) => {
      if (!Array.isArray(coords)) return;
      const pts: Array<[number, number]> = [];
      for (const c of coords) {
        if (Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])) {
          pts.push(projectWgs84ToLocalMeters(Number(c[1]), Number(c[0]), originLat, originLon));
        }
      }
      const cleaned = closed ? cleanRing(pts) : pts;
      if ((closed && cleaned.length < 3) || (!closed && cleaned.length < 2)) return;
      features.push({
        id: `geo-${String(f.id ?? i + 1)}${suffix}`,
        kind: cls.kind!,
        name: tags.name || tags.ref || `${cls.kind} GeoJSON #${i + 1}`,
        tags,
        pointsLocalM: cleaned,
        isClosedPolygon: closed,
        heightM: cls.heightM,
        widthM: cls.widthM,
        source,
      });
    };

    if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
      pushRing(geom.coordinates[0], true, '');
    } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
      geom.coordinates.forEach((poly, idx) => {
        if (Array.isArray(poly)) pushRing(poly[0], true, `-${idx}`);
      });
    } else if (geom.type === 'LineString') {
      pushRing(geom.coordinates, false, '');
    } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
      geom.coordinates.forEach((line, idx) => pushRing(line, false, `-${idx}`));
    }
  }
  return features;
}

/** Ensures 2D polygon signed area > 0 (CCW in Easting-Northing plane). */
export function ensureCcw2D(pts: Array<[number, number]>): Array<[number, number]> {
  let area2 = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  return area2 < 0 ? [...pts].reverse() : [...pts];
}

function pointInTriangle2D(
  p: [number, number],
  a: [number, number],
  b: [number, number],
  c: [number, number]
): boolean {
  const cross = (o: [number, number], u: [number, number], v: [number, number]) =>
    (u[0] - o[0]) * (v[1] - o[1]) - (u[1] - o[1]) * (v[0] - o[0]);
  const d1 = cross(a, b, p);
  const d2 = cross(b, c, p);
  const d3 = cross(c, a, p);
  return d1 >= -1e-9 && d2 >= -1e-9 && d3 >= -1e-9;
}

/**
 * Pure ear-clipping 2D polygon triangulation (supports convex & concave OSM footprints).
 * Returns index triples into the CCW vertex array.
 */
export function triangulatePolygon2D(pts: Array<[number, number]>): Array<[number, number, number]> {
  const n = pts.length;
  if (n < 3) return [];
  if (n === 3) return [[0, 1, 2]];

  const indices = Array.from({ length: n }, (_, i) => i);
  const tris: Array<[number, number, number]> = [];
  let guard = n * n;

  while (indices.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < indices.length; i++) {
      const iPrev = indices[(i + indices.length - 1) % indices.length];
      const iCurr = indices[i];
      const iNext = indices[(i + 1) % indices.length];
      const a = pts[iPrev];
      const b = pts[iCurr];
      const c = pts[iNext];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-8) continue;

      let containsOther = false;
      for (let k = 0; k < indices.length; k++) {
        const idx = indices[k];
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        if (pointInTriangle2D(pts[idx], a, b, c)) {
          containsOther = true;
          break;
        }
      }
      if (containsOther) continue;

      tris.push([iPrev, iCurr, iNext]);
      indices.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (indices.length === 3) {
    tris.push([indices[0], indices[1], indices[2]]);
  }
  return tris;
}

/**
 * Appends a closed, watertight Y-up terrain slab whose top surface tracks real DEM elevation.
 * Coordinates mapped to viewport: X = Easting * scale, Y = (elev - minElev) * vExag * scale, Z = -Northing * scale.
 */
function appendTerrainSlabMesh(
  out: number[],
  grid: DemElevationGrid,
  scale: number,
  verticalExaggeration: number,
  baseThicknessM: number
): void {
  const { cols, rows, radiusM, minElevationM } = grid;
  const toVX = (xM: number) => xM * scale;
  const toVZ = (yM: number) => -yM * scale;
  const toVY = (elevM: number) => (elevM - minElevationM) * verticalExaggeration * scale;
  const baseY = -baseThicknessM * scale;

  const topAt = (c: number, r: number): [number, number, number] => {
    const xM = -radiusM + (c / Math.max(1, cols - 1)) * 2 * radiusM;
    const yM = -radiusM + (r / Math.max(1, rows - 1)) * 2 * radiusM;
    const elev = grid.elevationsM[r * cols + c] ?? minElevationM;
    return [toVX(xM), toVY(elev), toVZ(yM)];
  };
  const botAt = (c: number, r: number): [number, number, number] => {
    const t = topAt(c, r);
    return [t[0], baseY, t[2]];
  };

  // Top & bottom grids (outward CCW in Y-up: +Y on top, -Y on bottom)
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const t00 = topAt(c, r);
      const t10 = topAt(c + 1, r);
      const t11 = topAt(c + 1, r + 1);
      const t01 = topAt(c, r + 1);
      out.push(...t00, ...t10, ...t11, ...t00, ...t11, ...t01);

      const b00 = botAt(c, r);
      const b10 = botAt(c + 1, r);
      const b11 = botAt(c + 1, r + 1);
      const b01 = botAt(c, r + 1);
      out.push(...b00, ...b11, ...b10, ...b00, ...b01, ...b11);
    }
  }
  // 4 perimeter skirt walls
  for (let c = 0; c < cols - 1; c++) {
    // South wall (r=0, outward +Z)
    out.push(...botAt(c, 0), ...botAt(c + 1, 0), ...topAt(c + 1, 0));
    out.push(...botAt(c, 0), ...topAt(c + 1, 0), ...topAt(c, 0));
    // North wall (r=rows-1, outward -Z)
    out.push(...botAt(c + 1, rows - 1), ...botAt(c, rows - 1), ...topAt(c, rows - 1));
    out.push(...botAt(c + 1, rows - 1), ...topAt(c, rows - 1), ...topAt(c + 1, rows - 1));
  }
  for (let r = 0; r < rows - 1; r++) {
    // West wall (c=0, outward -X)
    out.push(...botAt(0, r + 1), ...botAt(0, r), ...topAt(0, r));
    out.push(...botAt(0, r + 1), ...topAt(0, r), ...topAt(0, r + 1));
    // East wall (c=cols-1, outward +X)
    out.push(...botAt(cols - 1, r), ...botAt(cols - 1, r + 1), ...topAt(cols - 1, r + 1));
    out.push(...botAt(cols - 1, r), ...topAt(cols - 1, r + 1), ...topAt(cols - 1, r));
  }
}

/**
 * Extrudes an arbitrary 2D polygon footprint anchored cleanly into the sloped DEM terrain
 * (`foundationY` below lowest vertex terrain elevation; `roofY` above highest vertex elevation).
 */
function appendTerrainSnappedPolygon(
  out: number[],
  ptsM: Array<[number, number]>,
  grid: DemElevationGrid,
  heightM: number,
  scale: number,
  verticalExaggeration: number,
  skirtBelowMinM = 1.6
): void {
  if (ptsM.length < 3) return;
  const ccw = ensureCcw2D(ptsM);
  const tris2d = triangulatePolygon2D(ccw);
  if (tris2d.length === 0) return;

  let minE = Infinity;
  let maxE = -Infinity;
  for (const [xM, yM] of ccw) {
    const e = sampleDemElevationM(grid, xM, yM);
    if (e < minE) minE = e;
    if (e > maxE) maxE = e;
  }
  const toVX = (xM: number) => xM * scale;
  const toVZ = (yM: number) => -yM * scale;
  const botY = (minE - grid.minElevationM - skirtBelowMinM) * verticalExaggeration * scale;
  const topY = (maxE - grid.minElevationM) * verticalExaggeration * scale + heightM * scale;

  // Top & bottom caps
  for (const [ia, ib, ic] of tris2d) {
    const a = ccw[ia];
    const b = ccw[ib];
    const c = ccw[ic];
    out.push(
      toVX(a[0]), topY, toVZ(a[1]),
      toVX(b[0]), topY, toVZ(b[1]),
      toVX(c[0]), topY, toVZ(c[1])
    );
    out.push(
      toVX(a[0]), botY, toVZ(a[1]),
      toVX(c[0]), botY, toVZ(c[1]),
      toVX(b[0]), botY, toVZ(b[1])
    );
  }
  // Vertical side walls
  for (let i = 0; i < ccw.length; i++) {
    const a = ccw[i];
    const b = ccw[(i + 1) % ccw.length];
    const aB: [number, number, number] = [toVX(a[0]), botY, toVZ(a[1])];
    const bB: [number, number, number] = [toVX(b[0]), botY, toVZ(b[1])];
    const bT: [number, number, number] = [toVX(b[0]), topY, toVZ(b[1])];
    const aT: [number, number, number] = [toVX(a[0]), topY, toVZ(a[1])];
    out.push(...aB, ...bB, ...bT, ...aB, ...bT, ...aT);
  }
}

/**
 * Drapes a linear corridor (road, power line, pipeline, telecom) as closed 3D prism segments
 * conforming directly to the local DEM terrain elevation at each segment endpoint.
 */
function appendDrapedLineCorridor(
  out: number[],
  ptsM: Array<[number, number]>,
  grid: DemElevationGrid,
  widthM: number,
  heightAboveTerrainM: number,
  thicknessM: number,
  scale: number,
  verticalExaggeration: number
): void {
  const halfW = widthM / 2;
  const toVX = (xM: number) => xM * scale;
  const toVZ = (yM: number) => -yM * scale;
  const toTopY = (xM: number, yM: number) => {
    const e = sampleDemElevationM(grid, xM, yM);
    return (e - grid.minElevationM) * verticalExaggeration * scale + heightAboveTerrainM * scale;
  };
  const thickV = Math.max(0.25, thicknessM * scale);

  for (let i = 0; i < ptsM.length - 1; i++) {
    const [x0, y0] = ptsM[i];
    const [x1, y1] = ptsM[i + 1];
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) continue;
    const nx = (-dy / len) * halfW;
    const ny = (dx / len) * halfW;

    const z0 = toTopY(x0, y0);
    const z1 = toTopY(x1, y1);
    const t0L: [number, number, number] = [toVX(x0 + nx), z0, toVZ(y0 + ny)];
    const t0R: [number, number, number] = [toVX(x0 - nx), z0, toVZ(y0 - ny)];
    const t1R: [number, number, number] = [toVX(x1 - nx), z1, toVZ(y1 - ny)];
    const t1L: [number, number, number] = [toVX(x1 + nx), z1, toVZ(y1 + ny)];
    const b0L: [number, number, number] = [t0L[0], z0 - thickV, t0L[2]];
    const b0R: [number, number, number] = [t0R[0], z0 - thickV, t0R[2]];
    const b1R: [number, number, number] = [t1R[0], z1 - thickV, t1R[2]];
    const b1L: [number, number, number] = [t1L[0], z1 - thickV, t1L[2]];

    out.push(...t0L, ...t0R, ...t1R, ...t0L, ...t1R, ...t1L); // top
    out.push(...b0L, ...b1R, ...b0R, ...b0L, ...b1L, ...b1R); // bottom
    out.push(...b0L, ...b1L, ...t1L, ...b0L, ...t1L, ...t0L); // left
    out.push(...b0R, ...t1R, ...b1R, ...b0R, ...t0R, ...t1R); // right
    out.push(...b0L, ...b0R, ...t0R, ...b0L, ...t0R, ...t0L); // cap start
    out.push(...b1R, ...b1L, ...t1L, ...b1R, ...t1L, ...t1R); // cap end
  }
}

/**
 * Generates a realistic flat fallback grid only when live DEM is offline (explicitly marked isLive=false).
 */
export function buildFlatFallbackDemGrid(
  centerLat: number,
  centerLon: number,
  radiusM: number,
  elevationM = 740,
  cols = 6,
  rows = 6
): DemElevationGrid {
  return {
    centerLat,
    centerLon,
    radiusM,
    cols,
    rows,
    elevationsM: Array.from({ length: cols * rows }, () => elevationM),
    minElevationM: elevationM,
    maxElevationM: elevationM,
    source: 'flat-fallback-offline (DEM indisponível)',
    isLive: false,
  };
}

/**
 * Converts a real DEM elevation grid + normalized OSM/OpenInfraMap features into
 * a single terrain-snapped, multi-component ParametrIX ImportedCadModel.
 */
export function convertOsmInfraToCadModel(params: {
  grid: DemElevationGrid;
  features: NormalizedGeoFeature[];
  verticalExaggeration?: number;
  label?: string;
}): OsmInfraConversionResult {
  const { grid, features } = params;
  const vExag = params.verticalExaggeration ?? 1.5;
  const scale = 220 / Math.max(200, grid.radiusM * 2); // Fits site cleanly into ~220 viewport units

  const allCoords: number[] = [];
  const components: CadComponentPart[] = [];
  let totalTris = 0;

  const pushLayer = (
    id: string,
    name: string,
    sourceLayer: string,
    family: string,
    subFamily: string,
    maskColorHex: string,
    inferredMaterial: CadComponentPart['inferredMaterial'],
    coords: number[]
  ) => {
    if (coords.length < 9) return;
    allCoords.push(...coords);
    const tris = coords.length / 9;
    totalTris += tris;
    const pos = new Float32Array(coords);
    const b = computeBounds(pos);
    components.push({
      id,
      name,
      sourceLayer,
      family,
      subFamily,
      maskColorHex,
      inferredMaterial,
      positions: pos,
      normals: computeTriangleNormals(pos),
      triangleCount: tris,
      center: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2],
      size: b.size,
    });
  };

  // 1. Watertight DEM Terrain Slab
  const terrainCoords: number[] = [];
  appendTerrainSlabMesh(terrainCoords, grid, scale, vExag, 16);
  const reliefM = Number((grid.maxElevationM - grid.minElevationM).toFixed(2));
  pushLayer(
    'osm-dem-terrain',
    `Terreno DEM Real (${grid.minElevationM.toFixed(1)}–${grid.maxElevationM.toFixed(1)} m · Δ${reliefM} m)`,
    'GIS_DEM_TERRAIN',
    'Topografia DEM',
    grid.isLive ? `${grid.source} (exag. ${vExag}×)` : 'Fallback plano offline',
    '#334155',
    'matte-plastic',
    terrainCoords
  );

  // 2. Group features into CAD/GIS layers
  const buckets: Record<InfraLayerKind, number[]> = {
    building: [],
    highway: [],
    'power-line': [],
    'power-substation': [],
    pipeline: [],
    telecom: [],
  };
  const counts = {
    buildings: 0,
    roads: 0,
    powerLines: 0,
    substations: 0,
    pipelines: 0,
    telecom: 0,
  };

  for (const feat of features) {
    const insidePts = feat.pointsLocalM.filter(
      ([x, y]) => Math.abs(x) <= grid.radiusM * 1.15 && Math.abs(y) <= grid.radiusM * 1.15
    );
    if (feat.isClosedPolygon && insidePts.length >= 3) {
      appendTerrainSnappedPolygon(
        buckets[feat.kind],
        feat.pointsLocalM,
        grid,
        feat.heightM,
        scale,
        vExag
      );
      if (feat.kind === 'building') counts.buildings++;
      if (feat.kind === 'power-substation') counts.substations++;
    } else if (!feat.isClosedPolygon && insidePts.length >= 2) {
      const clearance = feat.kind === 'power-line' ? feat.heightM : feat.kind === 'pipeline' ? 2.2 : 0.75;
      const thick = feat.kind === 'highway' ? 1.1 : 1.4;
      appendDrapedLineCorridor(
        buckets[feat.kind],
        feat.pointsLocalM,
        grid,
        feat.widthM,
        clearance,
        thick,
        scale,
        vExag
      );
      if (feat.kind === 'highway') counts.roads++;
      if (feat.kind === 'power-line') counts.powerLines++;
      if (feat.kind === 'pipeline') counts.pipelines++;
      if (feat.kind === 'telecom') counts.telecom++;
    }
  }

  pushLayer(
    'osm-buildings',
    `Edificações OSM (${counts.buildings} polígono(s) · encostadas no relevo)`,
    'OSM_BUILDINGS',
    'Estrutura BIM',
    'Footprints reais OpenStreetMap / GeoJSON',
    '#38bdf8',
    'matte-plastic',
    buckets.building
  );
  pushLayer(
    'osm-highways',
    `Malha Viária OSM (${counts.roads} trecho(s) · colados no relevo)`,
    'OSM_HIGHWAYS',
    'Infraestrutura Viária',
    'Rodovias e acessos OpenStreetMap',
    '#64748b',
    'matte-plastic',
    buckets.highway
  );
  pushLayer(
    'oim-power-lines',
    `Linhas de Energia — OpenInfraMap (${counts.powerLines})`,
    'OIM_POWER_LINES',
    'Energia (OIM)',
    'Corredores de transmissão/distribuição',
    '#f59e0b',
    'aluminum',
    buckets['power-line']
  );
  pushLayer(
    'oim-substations',
    `Subestações — OpenInfraMap (${counts.substations})`,
    'OIM_SUBSTATIONS',
    'Energia (OIM)',
    'Subestações e pátios elétricos',
    '#ef4444',
    'aluminum',
    buckets['power-substation']
  );
  pushLayer(
    'oim-pipelines',
    `Dutos / Pipelines — OpenInfraMap (${counts.pipelines})`,
    'OIM_PIPELINES',
    'Dutos (OIM)',
    'Linhas de utilidades e dutos',
    '#06b6d4',
    'aluminum',
    buckets.pipeline
  );
  pushLayer(
    'oim-telecom',
    `Telecom — OpenInfraMap (${counts.telecom})`,
    'OIM_TELECOM',
    'Telecom (OIM)',
    'Torres e rotas de telecomunicação',
    '#a855f7',
    'aluminum',
    buckets.telecom
  );

  const positions = new Float32Array(allCoords);
  const normals = computeTriangleNormals(positions);
  const boundingBox = computeBounds(positions);
  const vucHash = computeDeterministicVucHash('OSM_OIM_DEM_TERRAIN', {
    lat: Number(grid.centerLat.toFixed(5)),
    lon: Number(grid.centerLon.toFixed(5)),
    radiusM: grid.radiusM,
    elevMin: grid.minElevationM,
    elevMax: grid.maxElevationM,
    counts,
    totalTris,
  });

  const externalLinks = buildExternalGisMapLinks(grid.centerLat, grid.centerLon);
  const siteLabel = params.label || `OSM + OpenInfraMap (${grid.centerLat.toFixed(4)}, ${grid.centerLon.toFixed(4)})`;

  const model: ImportedCadModel = {
    id: `osm-infra-${vucHash.slice(4, 12).toLowerCase()}`,
    filename: `osm_openinframap_dem_${grid.centerLat.toFixed(4)}_${grid.centerLon.toFixed(4)}.ifc`,
    format: 'IFC',
    positions,
    normals,
    triangleCount: totalTris,
    entityCount: components.length,
    layers: components.map((c) => c.sourceLayer),
    boundingBox,
    notes: `${siteLabel} · DEM ${grid.isLive ? 'LIVE' : 'OFFLINE'} (${grid.minElevationM.toFixed(1)}–${grid.maxElevationM.toFixed(1)} m, Δ${reliefM} m) · Edifícios=${counts.buildings}, Vias=${counts.roads}, Energia=${counts.powerLines + counts.substations}, Dutos=${counts.pipelines}, Telecom=${counts.telecom} · UNVERIFIED (referência aberta OSM/OIM/DEM, não substitui RTK/as-built) · VUC ${vucHash}`,
    components,
    detectedProfile: {
      partName: `${siteLabel} · Terreno DEM + OSM/OpenInfraMap (UNVERIFIED)`,
      manufacturer: 'OpenStreetMap / Open Infrastructure Map / Copernicus DEM',
      modelCode: `SIRGAS23S-${Math.round(grid.radiusM)}M`,
      segment: 'arquitetura-bim',
      primaryMaterial: 'matte-plastic',
      specifications: [
        `Relevo real (${grid.source}): ${grid.minElevationM.toFixed(1)} m a ${grid.maxElevationM.toFixed(1)} m (desnível ${reliefM} m)`,
        `Exagero vertical visual: ${vExag}× | Raio: ${grid.radiusM} m`,
        `Camadas: Edifícios=${counts.buildings}, Vias=${counts.roads}, Energia=${counts.powerLines}, Subestações=${counts.substations}, Dutos=${counts.pipelines}, Telecom=${counts.telecom}`,
        'Projeção de engenharia: SIRGAS 2000 / UTM 23S (EPSG:31983)',
      ],
      certifications: ['OpenStreetMap ODbL', 'OpenInfraMap', 'Copernicus GLO-90', 'SIRGAS 2000 EPSG:31983'],
      intendedUse: 'Contextualização topográfica e infraestrutura urbana real no CAD 3D (pré-levantamento RTK/topográfico).',
      safetyCriteria: {
        recommendedLoadN: 5000,
        supportMode: 'four-corner-pins',
        loadPattern: 'uniform-pressure',
        minSafetyFactor: 2.0,
        maxDeflectionMm: 15,
        criticalInspectionNote:
          'Dados abertos (OSM / Open Infrastructure Map / DEM). Sempre UNVERIFIED para obra/engenharia executiva até validação topográfica RTK e planta as-built.',
      },
      detectedFrom: `OSM/OIM/DEM Kernel (${grid.isLive ? 'DEM LIVE' : 'DEM OFFLINE'})`,
    },
  };

  return {
    model,
    counts,
    elevationStats: {
      minM: grid.minElevationM,
      maxM: grid.maxElevationM,
      reliefM,
      isLive: grid.isLive,
      source: grid.source,
    },
    vucHash,
    externalLinks,
  };
}
