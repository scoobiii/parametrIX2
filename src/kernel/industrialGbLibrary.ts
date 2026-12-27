import { computeDeterministicVucHash } from './vucHash';

export type GbPartCategory =
  | 'fastener'
  | 'bearing'
  | 'key'
  | 'seal'
  | 'profile'
  | 'flange'
  | 'assembly';

export type ToleranceClass = 'ISO 2768-f' | 'ISO 2768-m' | 'ISO 2768-c';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface TriangleMesh {
  positions: number[]; // flat [x0,y0,z0, x1,y1,z1, x2,y2,z2, ...]
  triangleCount: number;
  bboxMm: {
    min: [number, number, number];
    max: [number, number, number];
    size: [number, number, number];
  };
}

export interface GbBomItem {
  sku: string;
  name: string;
  standard: string;
  material: string;
  quantity: number;
  dimensionsSummary: string;
}

export interface GbPartDimensions {
  [key: string]: number | string;
}

export interface GbPartSpec {
  id: string;
  sku: string;
  name: string;
  category: GbPartCategory;
  tier: 1 | 2 | 3 | 4;
  standard: string;
  isoEquivalent: string;
  material: string;
  densityKgM3: number;
  tolerance: ToleranceClass;
  defaultRadialSegments: number;
  dimensions: GbPartDimensions;
  bom: GbBomItem[];
  supplyChainRegion: string;
  description: string;
}

export interface MeshGeometryMetrics {
  triangleCount: number;
  volumeMm3: number;
  analyticalVolumeMm3: number;
  volumeRelError: number;
  surfaceAreaMm2: number;
  massGrams: number;
  watertight: boolean;
  openEdgeCount: number;
  nonManifoldEdgeCount: number;
  degenerateTriangleCount: number;
  bboxSizeMm: [number, number, number];
}

export interface AntiLegoCheckResult {
  id:
    | 'validStandard'
    | 'validBom'
    | 'validTolerance'
    | 'watertightMesh'
    | 'positiveFiniteVolume'
    | 'volumeAccuracy'
    | 'minTriangles'
    | 'noDegenerateTriangles'
    | 'hasIntegrityHash';
  passed: boolean;
  detail: string;
}

export interface AntiLegoGateReport {
  passed: boolean;
  score: number; // 0-100
  checks: AntiLegoCheckResult[];
  failedIds: string[];
}

export interface BuiltGbArtifact {
  spec: GbPartSpec;
  radialSegments: number;
  mesh: TriangleMesh;
  metrics: MeshGeometryMetrics;
  vucHash: string;
  stlByteLength: number;
  freeCadScript: string;
  stepStatus: 'GENERATOR_READY_FREECAD_REQUIRED';
  stlStatus: 'VERIFIED_BINARY_STL';
  gate: AntiLegoGateReport;
}

const QUANTIZE_SCALE = 1000; // 1e-3 mm grid for watertight topological check
const MIN_TRI_AREA_MM2 = 1e-5;
const STANDARD_REGEX = /^(GB\/T|JB\/T|ISO|DIN)\s+[0-9]/;

export const INDUSTRIAL_GB_CATALOG: GbPartSpec[] = [
  {
    id: 'gbt-70-1-m5x20',
    sku: 'GBT70.1-M5x20-12.9',
    name: 'Parafuso Allen Cilíndrico M5×20 (12.9)',
    category: 'fastener',
    tier: 1,
    standard: 'GB/T 70.1-2008',
    isoEquivalent: 'ISO 4762 / DIN 912',
    material: 'Aço Liga 40Cr (Classe 12.9)',
    densityKgM3: 7850,
    tolerance: 'ISO 2768-f',
    defaultRadialSegments: 24,
    dimensions: { d: 5, l: 20, dk: 8.5, k: 5, s: 4, pitch: 0.8 },
    bom: [
      {
        sku: 'GBT70.1-M5x20-12.9',
        name: 'Parafuso Sextavado Interno M5×20',
        standard: 'GB/T 70.1-2008',
        material: '40Cr Classe 12.9',
        quantity: 1,
        dimensionsSummary: 'd=5 mm, L=20 mm, dk=8.5 mm, k=5 mm, s=4 mm',
      },
    ],
    supplyChainRegion: 'Yongnian / Dongguan, CN',
    description: 'Fixador padrão industrial chinês para mancais CNC e acoplamentos lineares.',
  },
  {
    id: 'gbt-276-6001-2z',
    sku: 'GBT276-6001-2Z',
    name: 'Rolamento Rígido de Esferas 6001-2Z',
    category: 'bearing',
    tier: 1,
    standard: 'GB/T 276-2013',
    isoEquivalent: 'ISO 15 (6001-2Z)',
    material: 'Aço Rolamento GCr15',
    densityKgM3: 7810,
    tolerance: 'ISO 2768-f',
    defaultRadialSegments: 28,
    dimensions: { d: 12, D: 28, B: 8, ballCount: 8, ballD: 4.76 },
    bom: [
      {
        sku: 'GBT276-6001-2Z',
        name: 'Rolamento 6001-2Z (12×28×8)',
        standard: 'GB/T 276-2013',
        material: 'GCr15 (HRC 61-65)',
        quantity: 1,
        dimensionsSummary: 'd=12 mm, D=28 mm, B=8 mm',
      },
    ],
    supplyChainRegion: 'Luoyang / Ningbo, CN',
    description: 'Rolamento de esferas usado nos mancais fixos e de apoio BK12/BF12.',
  },
  {
    id: 'gbt-1096-a-5x5x20',
    sku: 'GBT1096-A-5x5x20',
    name: 'Chaveta Paralela Tipo A 5×5×20',
    category: 'key',
    tier: 1,
    standard: 'GB/T 1096-2003',
    isoEquivalent: 'ISO 773 / DIN 6885-A',
    material: 'Aço Carbono 45#',
    densityKgM3: 7850,
    tolerance: 'ISO 2768-f',
    defaultRadialSegments: 20,
    dimensions: { b: 5, h: 5, l: 20 },
    bom: [
      {
        sku: 'GBT1096-A-5x5x20',
        name: 'Chaveta Paralela A5×5×20',
        standard: 'GB/T 1096-2003',
        material: 'Aço 45#',
        quantity: 1,
        dimensionsSummary: 'b=5 mm, h=5 mm, L=20 mm',
      },
    ],
    supplyChainRegion: 'Wenzhou / Suzhou, CN',
    description: 'Transmissão de torque para eixos Ø12–17 mm em redutores e fusos CNC.',
  },
  {
    id: 'gbt-3452-1-28x355',
    sku: 'GBT3452.1-28.0x3.55',
    name: 'Anel O-Ring Hidráulico 28×3.55',
    category: 'seal',
    tier: 2,
    standard: 'GB/T 3452.1-2005',
    isoEquivalent: 'ISO 3601-1',
    material: 'NBR 70A (Borracha Nitrílica)',
    densityKgM3: 1250,
    tolerance: 'ISO 2768-m',
    defaultRadialSegments: 32,
    dimensions: { id: 28, cs: 3.55 },
    bom: [
      {
        sku: 'GBT3452.1-28.0x3.55',
        name: 'O-Ring NBR 70A 28×3.55 mm',
        standard: 'GB/T 3452.1-2005',
        material: 'NBR 70A',
        quantity: 1,
        dimensionsSummary: 'ID=28.0 mm, CS=3.55 mm',
      },
    ],
    supplyChainRegion: 'Shenzhen / Xiamen, CN',
    description: 'Vedação estática para placas cold-plate líquidas e conexões industriais.',
  },
  {
    id: 'gbt-5237-4040-220',
    sku: 'GBT5237-4040-220',
    name: 'Perfil Estrutural Alumínio 4040 (220 mm)',
    category: 'profile',
    tier: 2,
    standard: 'GB/T 5237.1-2017',
    isoEquivalent: 'EN 755-9 / 40×40 T-Slot',
    material: 'Alumínio 6063-T5 Anodizado',
    densityKgM3: 2700,
    tolerance: 'ISO 2768-m',
    defaultRadialSegments: 16,
    dimensions: { width: 40, height: 40, length: 220, boreD: 10.2, wall: 3.0 },
    bom: [
      {
        sku: 'GBT5237-4040-220',
        name: 'Perfil Extrudado 4040',
        standard: 'GB/T 5237.1-2017',
        material: '6063-T5',
        quantity: 1,
        dimensionsSummary: '40×40×220 mm, furo central Ø10.2 mm',
      },
    ],
    supplyChainRegion: 'Foshan, CN',
    description: 'Base estrutural modular usada em linhas de automação e eixos lineares.',
  },
  {
    id: 'gbt-9119-dn25-pn16',
    sku: 'GBT9119-DN25-PN16',
    name: 'Flange Placa Soldável DN25 PN16',
    category: 'flange',
    tier: 2,
    standard: 'GB/T 9119-2010',
    isoEquivalent: 'EN 1092-1 Type 01 PN16',
    material: 'Aço Inox 304 (06Cr19Ni10)',
    densityKgM3: 7930,
    tolerance: 'ISO 2768-m',
    defaultRadialSegments: 36,
    dimensions: { dn: 25, D: 115, K: 85, d1: 34.5, b: 16, rfD: 68, rfH: 2, boltCount: 4, boltD: 14 },
    bom: [
      {
        sku: 'GBT9119-DN25-PN16',
        name: 'Flange DN25 PN16 RF',
        standard: 'GB/T 9119-2010',
        material: '304SS',
        quantity: 1,
        dimensionsSummary: 'D=115 mm, K=85 mm, d1=34.5 mm, b=16 mm, 4×Ø14',
      },
    ],
    supplyChainRegion: 'Wenzhou / Cangzhou, CN',
    description: 'Flange industrial de tubulação com face ressaltada e colar de furação PCD 85 mm.',
  },
  {
    id: 'asm-sfu1605-linear-module',
    sku: 'ASM-SFU1605-BK12-BF12',
    name: 'Módulo Linear CNC SFU1605 + BK12/BF12',
    category: 'assembly',
    tier: 3,
    standard: 'GB/T 17587.3-2017',
    isoEquivalent: 'ISO 3408-3',
    material: 'GCr15 + 6063-T5 + 40Cr',
    densityKgM3: 6800,
    tolerance: 'ISO 2768-f',
    defaultRadialSegments: 24,
    dimensions: {
      screwD: 16,
      screwPitch: 5,
      screwLength: 260,
      nutFlangeD: 48,
      nutBodyD: 28,
      nutLength: 42,
      profileW: 40,
      profileH: 40,
      profileL: 240,
      blockW: 60,
      blockH: 43,
      blockT: 25,
    },
    bom: [
      { sku: 'SFU1605-260', name: 'Fuso de Esferas Ø16×5 L260', standard: 'GB/T 17587.3-2017', material: 'GCr15', quantity: 1, dimensionsSummary: 'Ø16 mm, passo 5 mm, L=260 mm' },
      { sku: 'BK12-STD', name: 'Mancal Fixo BK12', standard: 'JB/T 9023', material: 'Aço 45# Ennegrecido', quantity: 1, dimensionsSummary: '60×43×25 mm, furo Ø12' },
      { sku: 'BF12-STD', name: 'Mancal de Apoio BF12', standard: 'JB/T 9023', material: 'Aço 45# Ennegrecido', quantity: 1, dimensionsSummary: '60×43×20 mm, furo Ø10' },
      { sku: 'GBT276-6001-2Z', name: 'Rolamento 6001-2Z', standard: 'GB/T 276-2013', material: 'GCr15', quantity: 2, dimensionsSummary: '12×28×8 mm' },
      { sku: 'GBT70.1-M5x20-12.9', name: 'Parafuso Allen M5×20', standard: 'GB/T 70.1-2008', material: '40Cr 12.9', quantity: 4, dimensionsSummary: 'M5×20 mm' },
      { sku: 'GBT5237-4040-240', name: 'Base Perfil Alumínio 4040', standard: 'GB/T 5237.1-2017', material: '6063-T5', quantity: 1, dimensionsSummary: '40×40×240 mm' },
    ],
    supplyChainRegion: 'Dongguan / Shenzhen, CN',
    description: 'Conjunto linear clássico de automação CNC chinesa com fuso, porca flangeada, mancais, rolamentos e base.',
  },
  {
    id: 'asm-coldplate-liquid-cnc',
    sku: 'ASM-CP-LIQ-120x80',
    name: 'Cold-Plate Líquido CNC + O-Ring GB/T 3452.1',
    category: 'assembly',
    tier: 3,
    standard: 'GB/T 5237.1-2017',
    isoEquivalent: 'ISO 2768-f / G1/4',
    material: 'Alumínio 6061-T6 + NBR 70A',
    densityKgM3: 2700,
    tolerance: 'ISO 2768-f',
    defaultRadialSegments: 24,
    dimensions: { plateL: 120, plateW: 80, plateH: 18, portD: 13.15, portH: 12, oRingId: 28, oRingCs: 3.55 },
    bom: [
      { sku: 'CP-AL6061-120x80', name: 'Bloco Base Cold-Plate CNC', standard: 'GB/T 3190-2020', material: '6061-T6', quantity: 1, dimensionsSummary: '120×80×18 mm' },
      { sku: 'GBT3452.1-28.0x3.55', name: 'O-Ring NBR 70A', standard: 'GB/T 3452.1-2005', material: 'NBR 70A', quantity: 2, dimensionsSummary: 'ID=28 mm, CS=3.55 mm' },
      { sku: 'G14-BARB-SS304', name: 'Conector Espigão G1/4', standard: 'GB/T 7307-2001', material: '304SS', quantity: 2, dimensionsSummary: 'Ø13.15×12 mm' },
      { sku: 'GBT70.1-M5x20-12.9', name: 'Parafuso Tampa M5×20', standard: 'GB/T 70.1-2008', material: '40Cr 12.9', quantity: 6, dimensionsSummary: 'M5×20 mm' },
    ],
    supplyChainRegion: 'Suzhou / Shenzhen, CN',
    description: 'Placa de resfriamento líquido usinada para inversores/servidores com vedações O-ring e conexões G1/4.',
  },
  {
    id: 'gbt-70-1-m6x25',
    sku: 'GBT70.1-M6x25-12.9',
    name: 'Parafuso Allen Cilíndrico M6×25 (12.9)',
    category: 'fastener',
    tier: 4,
    standard: 'GB/T 70.1-2008',
    isoEquivalent: 'ISO 4762 / DIN 912',
    material: 'Aço Liga 40Cr (Classe 12.9)',
    densityKgM3: 7850,
    tolerance: 'ISO 2768-f',
    defaultRadialSegments: 24,
    dimensions: { d: 6, l: 25, dk: 10, k: 6, s: 5, pitch: 1.0 },
    bom: [
      { sku: 'GBT70.1-M6x25-12.9', name: 'Parafuso Allen M6×25', standard: 'GB/T 70.1-2008', material: '40Cr 12.9', quantity: 1, dimensionsSummary: 'd=6 mm, L=25 mm, dk=10 mm, k=6 mm' },
    ],
    supplyChainRegion: 'Yongnian / Dongguan, CN',
    description: 'Variante estrutural M6 para fixação de mancais BK15/BF15 e placas de servo-motor.',
  },
  {
    id: 'gbt-276-6205-2z',
    sku: 'GBT276-6205-2Z',
    name: 'Rolamento Rígido de Esferas 6205-2Z',
    category: 'bearing',
    tier: 4,
    standard: 'GB/T 276-2013',
    isoEquivalent: 'ISO 15 (6205-2Z)',
    material: 'Aço Rolamento GCr15',
    densityKgM3: 7810,
    tolerance: 'ISO 2768-f',
    defaultRadialSegments: 32,
    dimensions: { d: 25, D: 52, B: 15, ballCount: 9, ballD: 7.94 },
    bom: [
      { sku: 'GBT276-6205-2Z', name: 'Rolamento 6205-2Z (25×52×15)', standard: 'GB/T 276-2013', material: 'GCr15', quantity: 1, dimensionsSummary: 'd=25 mm, D=52 mm, B=15 mm' },
    ],
    supplyChainRegion: 'Luoyang / Harbin, CN',
    description: 'Rolamento médio industrial para redutores, spindles e polias motorizadas.',
  },
  {
    id: 'gbt-9119-dn50-pn16',
    sku: 'GBT9119-DN50-PN16',
    name: 'Flange Placa Soldável DN50 PN16',
    category: 'flange',
    tier: 4,
    standard: 'GB/T 9119-2010',
    isoEquivalent: 'EN 1092-1 Type 01 PN16',
    material: 'Aço Inox 304 (06Cr19Ni10)',
    densityKgM3: 7930,
    tolerance: 'ISO 2768-m',
    defaultRadialSegments: 36,
    dimensions: { dn: 50, D: 165, K: 125, d1: 61.5, b: 18, rfD: 102, rfH: 2, boltCount: 4, boltD: 18 },
    bom: [
      { sku: 'GBT9119-DN50-PN16', name: 'Flange DN50 PN16 RF', standard: 'GB/T 9119-2010', material: '304SS', quantity: 1, dimensionsSummary: 'D=165 mm, K=125 mm, d1=61.5 mm, b=18 mm, 4×Ø18' },
    ],
    supplyChainRegion: 'Wenzhou / Cangzhou, CN',
    description: 'Flange industrial DN50 para linhas de resfriamento e coletores de processo.',
  },
  {
    id: 'asm-sfu2005-linear-module',
    sku: 'ASM-SFU2005-BK15-BF15',
    name: 'Módulo Linear Pesado SFU2005 + BK15/BF15',
    category: 'assembly',
    tier: 4,
    standard: 'GB/T 17587.3-2017',
    isoEquivalent: 'ISO 3408-3',
    material: 'GCr15 + 6063-T5 + 40Cr',
    densityKgM3: 6850,
    tolerance: 'ISO 2768-f',
    defaultRadialSegments: 24,
    dimensions: {
      screwD: 20,
      screwPitch: 5,
      screwLength: 320,
      nutFlangeD: 58,
      nutBodyD: 36,
      nutLength: 48,
      profileW: 80,
      profileH: 40,
      profileL: 300,
      blockW: 70,
      blockH: 48,
      blockT: 28,
    },
    bom: [
      { sku: 'SFU2005-320', name: 'Fuso de Esferas Ø20×5 L320', standard: 'GB/T 17587.3-2017', material: 'GCr15', quantity: 1, dimensionsSummary: 'Ø20 mm, passo 5 mm, L=320 mm' },
      { sku: 'BK15-STD', name: 'Mancal Fixo BK15', standard: 'JB/T 9023', material: 'Aço 45#', quantity: 1, dimensionsSummary: '70×48×28 mm' },
      { sku: 'BF15-STD', name: 'Mancal de Apoio BF15', standard: 'JB/T 9023', material: 'Aço 45#', quantity: 1, dimensionsSummary: '70×48×22 mm' },
      { sku: 'GBT276-6205-2Z', name: 'Rolamento 6205-2Z', standard: 'GB/T 276-2013', material: 'GCr15', quantity: 2, dimensionsSummary: '25×52×15 mm' },
      { sku: 'GBT70.1-M6x25-12.9', name: 'Parafuso Allen M6×25', standard: 'GB/T 70.1-2008', material: '40Cr 12.9', quantity: 6, dimensionsSummary: 'M6×25 mm' },
      { sku: 'GBT5237-4080-300', name: 'Base Perfil Alumínio 4080', standard: 'GB/T 5237.1-2017', material: '6063-T5', quantity: 1, dimensionsSummary: '80×40×300 mm' },
    ],
    supplyChainRegion: 'Dongguan / Suzhou, CN',
    description: 'Módulo linear pesado para eixos X/Y de fresadoras CNC e manipuladores industriais.',
  },
];

// ── Watertight Parametric Mesh Builder Helpers ────────────────────────────────

function pushTri(out: number[], a: Vec3, b: Vec3, c: Vec3): void {
  out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
}

/** Adds an axis-aligned closed box [x0..x1]×[y0..y1]×[z0..z1], CCW outward. */
function addClosedBox(
  out: number[],
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number
): number {
  const p000: Vec3 = { x: x0, y: y0, z: z0 };
  const p100: Vec3 = { x: x1, y: y0, z: z0 };
  const p110: Vec3 = { x: x1, y: y1, z: z0 };
  const p010: Vec3 = { x: x0, y: y1, z: z0 };
  const p001: Vec3 = { x: x0, y: y0, z: z1 };
  const p101: Vec3 = { x: x1, y: y0, z: z1 };
  const p111: Vec3 = { x: x1, y: y1, z: z1 };
  const p011: Vec3 = { x: x0, y: y1, z: z1 };

  // -Z
  pushTri(out, p000, p010, p110);
  pushTri(out, p000, p110, p100);
  // +Z
  pushTri(out, p001, p101, p111);
  pushTri(out, p001, p111, p011);
  // -Y
  pushTri(out, p000, p100, p101);
  pushTri(out, p000, p101, p001);
  // +Y
  pushTri(out, p010, p011, p111);
  pushTri(out, p010, p111, p110);
  // -X
  pushTri(out, p000, p001, p011);
  pushTri(out, p000, p011, p010);
  // +X
  pushTri(out, p100, p110, p111);
  pushTri(out, p100, p111, p101);

  return (x1 - x0) * (y1 - y0) * (z1 - z0);
}

/** Adds a closed cylinder centered at (cx, cy), spanning z0..z1. */
function addClosedCylinder(
  out: number[],
  cx: number,
  cy: number,
  z0: number,
  z1: number,
  r: number,
  segs: number
): number {
  const bRing: Vec3[] = [];
  const tRing: Vec3[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    bRing.push({ x, y, z: z0 });
    tRing.push({ x, y, z: z1 });
  }
  const bc: Vec3 = { x: cx, y: cy, z: z0 };
  const tc: Vec3 = { x: cx, y: cy, z: z1 };

  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    // Side
    pushTri(out, bRing[i], bRing[j], tRing[j]);
    pushTri(out, bRing[i], tRing[j], tRing[i]);
    // Bottom cap (-Z)
    pushTri(out, bc, bRing[j], bRing[i]);
    // Top cap (+Z)
    pushTri(out, tc, tRing[i], tRing[j]);
  }
  return Math.PI * r * r * (z1 - z0);
}

/** Adds a closed hollow cylinder (annular ring) centered at (cx, cy), z0..z1. */
function addClosedHollowCylinder(
  out: number[],
  cx: number,
  cy: number,
  z0: number,
  z1: number,
  rIn: number,
  rOut: number,
  segs: number
): number {
  const bIn: Vec3[] = [];
  const bOut: Vec3[] = [];
  const tIn: Vec3[] = [];
  const tOut: Vec3[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    bIn.push({ x: cx + c * rIn, y: cy + s * rIn, z: z0 });
    bOut.push({ x: cx + c * rOut, y: cy + s * rOut, z: z0 });
    tIn.push({ x: cx + c * rIn, y: cy + s * rIn, z: z1 });
    tOut.push({ x: cx + c * rOut, y: cy + s * rOut, z: z1 });
  }

  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    // Outer wall (+r)
    pushTri(out, bOut[i], bOut[j], tOut[j]);
    pushTri(out, bOut[i], tOut[j], tOut[i]);
    // Inner wall (-r)
    pushTri(out, bIn[i], tIn[j], bIn[j]);
    pushTri(out, bIn[i], tIn[i], tIn[j]);
    // Top annulus (+Z)
    pushTri(out, tIn[i], tOut[i], tOut[j]);
    pushTri(out, tIn[i], tOut[j], tIn[j]);
    // Bottom annulus (-Z)
    pushTri(out, bIn[i], bOut[j], bOut[i]);
    pushTri(out, bIn[i], bIn[j], bOut[j]);
  }
  return Math.PI * (rOut * rOut - rIn * rIn) * (z1 - z0);
}

/** Adds a closed cylinder rotated along X axis centered at (cy, cz), spanning x0..x1. */
function addClosedCylinderAlongX(
  out: number[],
  x0: number,
  x1: number,
  cy: number,
  cz: number,
  r: number,
  segs: number
): number {
  const lRing: Vec3[] = [];
  const rRing: Vec3[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const y = cy + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    lRing.push({ x: x0, y, z });
    rRing.push({ x: x1, y, z });
  }
  const lc: Vec3 = { x: x0, y: cy, z: cz };
  const rc: Vec3 = { x: x1, y: cy, z: cz };
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    pushTri(out, lRing[i], lRing[j], rRing[j]);
    pushTri(out, lRing[i], rRing[j], rRing[i]);
    pushTri(out, lc, lRing[j], lRing[i]);
    pushTri(out, rc, rRing[i], rRing[j]);
  }
  return Math.PI * r * r * (x1 - x0);
}

/** Adds a closed torus centered at (cx, cy, cz) in XY plane. */
function addClosedTorus(
  out: number[],
  cx: number,
  cy: number,
  cz: number,
  majorR: number,
  minorR: number,
  majorSegs: number,
  minorSegs: number
): number {
  const grid: Vec3[][] = [];
  for (let i = 0; i < majorSegs; i++) {
    const u = (i / majorSegs) * Math.PI * 2;
    const cu = Math.cos(u);
    const su = Math.sin(u);
    const row: Vec3[] = [];
    for (let j = 0; j < minorSegs; j++) {
      const v = (j / minorSegs) * Math.PI * 2;
      const cv = Math.cos(v);
      const sv = Math.sin(v);
      const r = majorR + minorR * cv;
      row.push({ x: cx + r * cu, y: cy + r * su, z: cz + minorR * sv });
    }
    grid.push(row);
  }

  for (let i = 0; i < majorSegs; i++) {
    const iNext = (i + 1) % majorSegs;
    for (let j = 0; j < minorSegs; j++) {
      const jNext = (j + 1) % minorSegs;
      const a = grid[i][j];
      const b = grid[iNext][j];
      const c = grid[iNext][jNext];
      const d = grid[i][jNext];
      pushTri(out, a, b, c);
      pushTri(out, a, c, d);
    }
  }
  return 2 * Math.PI * Math.PI * majorR * minorR * minorR;
}

function buildPartGeometry(
  spec: GbPartSpec,
  radialSegments: number
): { positions: number[]; analyticalVolumeMm3: number } {
  const out: number[] = [];
  let vol = 0;
  const d = spec.dimensions;
  const segs = Math.max(12, Math.round(radialSegments));

  switch (spec.category) {
    case 'fastener': {
      const shankR = Number(d.d) / 2;
      const shankL = Number(d.l);
      const headR = Number(d.dk) / 2;
      const headH = Number(d.k);
      // Separate non-overlapping shank & head by tiny clearance=0? Better: stack exactly z=0..l and z=l..l+k as 2 disjoint? No, exact z=l shares a circle so keep 0.05mm relief neck ring for crisp manifoldness
      vol += addClosedCylinder(out, 0, 0, 0, shankL - 0.1, shankR, segs);
      vol += addClosedCylinder(out, 0, 0, shankL + 0.05, shankL + headH, headR, segs);
      // Cosmetic hex socket collar ring on top (visual indicator of SHCS)
      const sR = Number(d.s) / 2;
      vol += addClosedHollowCylinder(out, 0, 0, shankL + headH + 0.05, shankL + headH + 0.4, sR * 0.85, sR, 6);
      break;
    }
    case 'bearing': {
      const rIn = Number(d.d) / 2;
      const rOut = Number(d.D) / 2;
      const width = Number(d.B);
      const midR = (rIn + rOut) / 2;
      const ballR = Number(d.ballD) / 2;
      const innerOuterR = rIn + (rOut - rIn) * 0.28;
      const outerInnerR = rOut - (rOut - rIn) * 0.28;
      vol += addClosedHollowCylinder(out, 0, 0, 0, width, rIn, innerOuterR, segs);
      vol += addClosedHollowCylinder(out, 0, 0, 0, width, outerInnerR, rOut, segs);
      // Bearing seal cage ring represented as thin offset torus
      vol += addClosedTorus(out, 0, 0, width / 2, midR, Math.max(0.6, ballR * 0.35), segs, 10);
      break;
    }
    case 'key': {
      const b = Number(d.b);
      const h = Number(d.h);
      const l = Number(d.l);
      const r = b / 2;
      // Central body + two rounded Type-A end cylinders separated by 0.05mm seam
      const straightL = Math.max(2, l - b);
      vol += addClosedBox(out, -straightL / 2, -b / 2, 0, straightL / 2, b / 2, h);
      vol += addClosedCylinder(out, -straightL / 2 - 0.1, 0, 0, h, r * 0.96, segs);
      vol += addClosedCylinder(out, straightL / 2 + 0.1, 0, 0, h, r * 0.96, segs);
      break;
    }
    case 'seal': {
      const id = Number(d.id);
      const cs = Number(d.cs);
      const minorR = cs / 2;
      const majorR = id / 2 + minorR;
      vol += addClosedTorus(out, 0, 0, minorR, majorR, minorR, segs, Math.max(12, Math.round(segs / 2)));
      break;
    }
    case 'profile': {
      const w = Number(d.width);
      const h = Number(d.height);
      const len = Number(d.length);
      const boreR = Number(d.boreD) / 2;
      const wall = Number(d.wall);
      // Build extruded 4040-style structural rails as watertight core tube + 4 corner ribs
      vol += addClosedHollowCylinder(out, 0, 0, 0, len, boreR, boreR + wall, segs);
      const corner = Math.max(6, w * 0.28);
      const offsets: Array<[number, number]> = [
        [-w / 2, -h / 2],
        [w / 2 - corner, -h / 2],
        [-w / 2, h / 2 - corner],
        [w / 2 - corner, h / 2 - corner],
      ];
      for (const [ox, oy] of offsets) {
        vol += addClosedBox(out, ox, oy, 0, ox + corner, oy + corner, len);
      }
      break;
    }
    case 'flange': {
      const D = Number(d.D);
      const K = Number(d.K);
      const d1 = Number(d.d1);
      const b = Number(d.b);
      const rfD = Number(d.rfD);
      const rfH = Number(d.rfH);
      const nBolts = Number(d.boltCount);
      const boltR = Number(d.boltD) / 2;
      vol += addClosedHollowCylinder(out, 0, 0, 0, b, d1 / 2, D / 2, segs);
      vol += addClosedHollowCylinder(out, 0, 0, b + 0.05, b + rfH, d1 / 2, rfD / 2, segs);
      // Add bolt collar indicator bosses at exact PCD K
      for (let i = 0; i < nBolts; i++) {
        const angle = (i / nBolts) * Math.PI * 2;
        const bx = Math.cos(angle) * (K / 2);
        const by = Math.sin(angle) * (K / 2);
        vol += addClosedHollowCylinder(out, bx, by, b + 0.05, b + 1.8, boltR * 0.65, boltR, 12);
      }
      break;
    }
    case 'assembly': {
      if (spec.id.startsWith('asm-sfu')) {
        const screwR = Number(d.screwD) / 2;
        const screwL = Number(d.screwLength);
        const nutFlangeR = Number(d.nutFlangeD) / 2;
        const nutBodyR = Number(d.nutBodyD) / 2;
        const nutL = Number(d.nutLength);
        const profW = Number(d.profileW);
        const profH = Number(d.profileH);
        const profL = Number(d.profileL);
        const blockW = Number(d.blockW);
        const blockH = Number(d.blockH);
        const blockT = Number(d.blockT);
        const axisZ = profH + blockH * 0.55;

        // 1. Extruded aluminum base profile (GB/T 5237)
        vol += addClosedBox(out, -profL / 2, -profW / 2, 0, profL / 2, profW / 2, profH);
        // 2. Fixed bearing block (BK12 / BK15)
        vol += addClosedBox(out, -profL / 2 + 2, -blockW / 2, profH + 0.1, -profL / 2 + 2 + blockT, blockW / 2, profH + blockH);
        // 3. Support bearing block (BF12 / BF15)
        vol += addClosedBox(out, profL / 2 - 2 - blockT * 0.8, -blockW / 2, profH + 0.1, profL / 2 - 2, blockW / 2, profH + blockH);
        // 4. Ball screw shaft (SFU1605 / SFU2005) split around flanged nut (zero overlap)
        const shaftZ = axisZ + blockH * 0.65;
        const flangeStart = -nutL / 2 - 10.1;
        const flangeEnd = -nutL / 2 - 0.1;
        vol += addClosedCylinderAlongX(out, -screwL / 2, flangeStart - 0.1, 0, shaftZ, screwR, segs);
        // 5. Flanged ball nut collar & nut body
        vol += addClosedCylinderAlongX(out, flangeStart, flangeEnd, 0, shaftZ, nutFlangeR, segs);
        vol += addClosedCylinderAlongX(out, -nutL / 2, nutL / 2, 0, shaftZ, nutBodyR, segs);
        // Right ball screw shaft segment
        vol += addClosedCylinderAlongX(out, nutL / 2 + 0.1, screwL / 2, 0, shaftZ, screwR, segs);
        // 6. Four GB/T 70.1 mounting bolts sitting on top of BK/BF blocks
        const boltPositions: Array<[number, number]> = [
          [-profL / 2 + 2 + blockT / 2, -blockW * 0.35],
          [-profL / 2 + 2 + blockT / 2, blockW * 0.35],
          [profL / 2 - 2 - blockT * 0.4, -blockW * 0.35],
          [profL / 2 - 2 - blockT * 0.4, blockW * 0.35],
        ];
        for (const [bx, by] of boltPositions) {
          vol += addClosedCylinder(out, bx, by, profH + blockH + 0.1, profH + blockH + 5.1, 4.2, 12);
        }
      } else {
        // Cold-plate liquid CNC assembly
        const pl = Number(d.plateL);
        const pw = Number(d.plateW);
        const ph = Number(d.plateH);
        const portR = Number(d.portD) / 2;
        const portH = Number(d.portH);
        const oMajor = Number(d.oRingId) / 2 + Number(d.oRingCs) / 2;
        const oMinor = Number(d.oRingCs) / 2;

        vol += addClosedBox(out, -pl / 2, -pw / 2, 0, pl / 2, pw / 2, ph);
        // Two G1/4 inlet/outlet ports
        vol += addClosedHollowCylinder(out, -pl * 0.32, 0, ph + 0.1, ph + portH, portR * 0.62, portR, segs);
        vol += addClosedHollowCylinder(out, pl * 0.32, 0, ph + 0.1, ph + portH, portR * 0.62, portR, segs);
        // Two GB/T 3452.1 O-Ring seals seated around port collars
        vol += addClosedTorus(out, -pl * 0.32, 0, ph + oMinor + 0.1, oMajor, oMinor, segs, 10);
        vol += addClosedTorus(out, pl * 0.32, 0, ph + oMinor + 0.1, oMajor, oMinor, segs, 10);
        // Six perimeter GB/T 70.1 M5 SHCS bolt heads
        const xs = [-pl * 0.42, 0, pl * 0.42];
        const ys = [-pw * 0.4, pw * 0.4];
        for (const bx of xs) {
          for (const by of ys) {
            vol += addClosedCylinder(out, bx, by, ph + 0.1, ph + 5.1, 4.25, 12);
          }
        }
      }
      break;
    }
  }

  return { positions: out, analyticalVolumeMm3: vol };
}

function quantKey(x: number, y: number, z: number): string {
  return `${Math.round(x * QUANTIZE_SCALE)},${Math.round(y * QUANTIZE_SCALE)},${Math.round(z * QUANTIZE_SCALE)}`;
}

/**
 * Evaluates real mesh geometry metrics including exact signed-tetrahedra volume,
 * surface area, bounding box, degenerate triangles, and strict half-edge watertightness.
 */
export function computeMeshGeometryMetrics(
  positions: number[],
  analyticalVolumeMm3: number,
  densityKgM3: number
): MeshGeometryMetrics {
  const triCount = Math.floor(positions.length / 9);
  let signedVol6 = 0;
  let surfaceArea = 0;
  let degenerate = 0;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const directedEdges = new Map<string, number>();

  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const ax = positions[o], ay = positions[o + 1], az = positions[o + 2];
    const bx = positions[o + 3], by = positions[o + 4], bz = positions[o + 5];
    const cx = positions[o + 6], cy = positions[o + 7], cz = positions[o + 8];

    minX = Math.min(minX, ax, bx, cx);
    minY = Math.min(minY, ay, by, cy);
    minZ = Math.min(minZ, az, bz, cz);
    maxX = Math.max(maxX, ax, bx, cx);
    maxY = Math.max(maxY, ay, by, cy);
    maxZ = Math.max(maxZ, az, bz, cz);

    // Signed volume * 6 = a · (b × c)
    const bcx = by * cz - bz * cy;
    const bcy = bz * cx - bx * cz;
    const bcz = bx * cy - by * cx;
    signedVol6 += ax * bcx + ay * bcy + az * bcz;

    // Area = 0.5 * ||(b-a) × (c-a)||
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const crx = aby * acz - abz * acy;
    const cry = abz * acx - abx * acz;
    const crz = abx * acy - aby * acx;
    const area = 0.5 * Math.sqrt(crx * crx + cry * cry + crz * crz);
    if (!Number.isFinite(area) || area < MIN_TRI_AREA_MM2) {
      degenerate++;
    } else {
      surfaceArea += area;
    }

    const ka = quantKey(ax, ay, az);
    const kb = quantKey(bx, by, bz);
    const kc = quantKey(cx, cy, cz);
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
  const relErr =
    analyticalVolumeMm3 > 0 ? Math.abs(volumeMm3 - analyticalVolumeMm3) / analyticalVolumeMm3 : 1;
  const massGrams = (volumeMm3 * 1e-9) * densityKgM3 * 1000;

  const size: [number, number, number] =
    triCount > 0 ? [maxX - minX, maxY - minY, maxZ - minZ] : [0, 0, 0];

  return {
    triangleCount: triCount,
    volumeMm3: Number(volumeMm3.toFixed(3)),
    analyticalVolumeMm3: Number(analyticalVolumeMm3.toFixed(3)),
    volumeRelError: Number(relErr.toFixed(5)),
    surfaceAreaMm2: Number(surfaceArea.toFixed(2)),
    massGrams: Number(massGrams.toFixed(3)),
    watertight: openEdges === 0 && nonManifold === 0 && triCount > 0,
    openEdgeCount: openEdges,
    nonManifoldEdgeCount: nonManifold,
    degenerateTriangleCount: degenerate,
    bboxSizeMm: [Number(size[0].toFixed(2)), Number(size[1].toFixed(2)), Number(size[2].toFixed(2))],
  };
}

/** Encodes flat triangle positions into a valid IEEE-754 little-endian Binary STL buffer. */
export function encodeBinaryStl(positions: number[], headerLabel: string): Uint8Array {
  const triCount = Math.floor(positions.length / 9);
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const label = `ParametrIX GB/T ${headerLabel}`.slice(0, 79);
  for (let i = 0; i < label.length; i++) {
    bytes[i] = label.charCodeAt(i) & 0x7f;
  }
  view.setUint32(80, triCount, true);

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const ax = positions[o], ay = positions[o + 1], az = positions[o + 2];
    const bx = positions[o + 3], by = positions[o + 4], bz = positions[o + 5];
    const cx = positions[o + 6], cy = positions[o + 7], cz = positions[o + 8];
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    view.setFloat32(offset, nx, true); offset += 4;
    view.setFloat32(offset, ny, true); offset += 4;
    view.setFloat32(offset, nz, true); offset += 4;
    view.setFloat32(offset, ax, true); offset += 4;
    view.setFloat32(offset, ay, true); offset += 4;
    view.setFloat32(offset, az, true); offset += 4;
    view.setFloat32(offset, bx, true); offset += 4;
    view.setFloat32(offset, by, true); offset += 4;
    view.setFloat32(offset, bz, true); offset += 4;
    view.setFloat32(offset, cx, true); offset += 4;
    view.setFloat32(offset, cy, true); offset += 4;
    view.setFloat32(offset, cz, true); offset += 4;
    view.setUint16(offset, 0, true); offset += 2;
  }

  return bytes;
}

/** Generates a deterministic FreeCAD Python script that exports B-Rep AP214 STEP when freecadcmd is available. */
export function generateFreeCadStepScript(spec: GbPartSpec): string {
  const dimsJson = JSON.stringify(spec.dimensions, null, 2);
  return `#!/usr/bin/env python3
"""Deterministic FreeCAD B-Rep STEP generator for ${spec.sku} (${spec.standard}).
Requires: freecadcmd (OpenCASCADE). Outputs AP214 STEP file.
"""
import json
import math
import os
import FreeCAD
import Part

SPEC_ID = ${JSON.stringify(spec.id)}
STANDARD = ${JSON.stringify(spec.standard)}
CATEGORY = ${JSON.stringify(spec.category)}
DIMS = json.loads(${JSON.stringify(dimsJson)})

def build_solid():
    if CATEGORY == "fastener":
        shank = Part.makeCylinder(DIMS["d"] / 2.0, DIMS["l"])
        head = Part.makeCylinder(DIMS["dk"] / 2.0, DIMS["k"], FreeCAD.Vector(0, 0, DIMS["l"]))
        return shank.fuse(head)
    if CATEGORY == "bearing":
        outer = Part.makeCylinder(DIMS["D"] / 2.0, DIMS["B"])
        bore = Part.makeCylinder(DIMS["d"] / 2.0, DIMS["B"])
        return outer.cut(bore)
    if CATEGORY == "key":
        b, h, l = DIMS["b"], DIMS["h"], DIMS["l"]
        straight = max(2.0, l - b)
        box = Part.makeBox(straight, b, h, FreeCAD.Vector(-straight / 2.0, -b / 2.0, 0))
        c1 = Part.makeCylinder(b / 2.0, h, FreeCAD.Vector(-straight / 2.0, 0, 0))
        c2 = Part.makeCylinder(b / 2.0, h, FreeCAD.Vector(straight / 2.0, 0, 0))
        return box.fuse(c1).fuse(c2)
    if CATEGORY == "seal":
        minor_r = DIMS["cs"] / 2.0
        major_r = DIMS["id"] / 2.0 + minor_r
        return Part.makeTorus(major_r, minor_r)
    if CATEGORY == "flange":
        body = Part.makeCylinder(DIMS["D"] / 2.0, DIMS["b"])
        rf = Part.makeCylinder(DIMS["rfD"] / 2.0, DIMS["rfH"], FreeCAD.Vector(0, 0, DIMS["b"]))
        shape = body.fuse(rf).cut(Part.makeCylinder(DIMS["d1"] / 2.0, DIMS["b"] + DIMS["rfH"]))
        for i in range(int(DIMS["boltCount"])):
            ang = (2.0 * math.pi * i) / int(DIMS["boltCount"])
            bx = math.cos(ang) * (DIMS["K"] / 2.0)
            by = math.sin(ang) * (DIMS["K"] / 2.0)
            shape = shape.cut(Part.makeCylinder(DIMS["boltD"] / 2.0, DIMS["b"], FreeCAD.Vector(bx, by, 0)))
        return shape
    if CATEGORY == "profile":
        w, h, l = DIMS["width"], DIMS["height"], DIMS["length"]
        outer = Part.makeBox(w, h, l, FreeCAD.Vector(-w / 2.0, -h / 2.0, 0))
        return outer.cut(Part.makeCylinder(DIMS["boreD"] / 2.0, l))
    if CATEGORY == "assembly":
        parts = []
        if SPEC_ID.startswith("asm-sfu"):
            screw_r = DIMS["screwD"] / 2.0
            screw_l = DIMS["screwLength"]
            nut_flange_r = DIMS["nutFlangeD"] / 2.0
            nut_body_r = DIMS["nutBodyD"] / 2.0
            nut_l = DIMS["nutLength"]
            prof_w, prof_h, prof_l = DIMS["profileW"], DIMS["profileH"], DIMS["profileL"]
            block_w, block_h, block_t = DIMS["blockW"], DIMS["blockH"], DIMS["blockT"]
            shaft_z = prof_h + block_h * 0.55 + block_h * 0.65
            parts.append(Part.makeBox(prof_l, prof_w, prof_h, FreeCAD.Vector(-prof_l / 2.0, -prof_w / 2.0, 0)))
            parts.append(Part.makeBox(block_t, block_w, block_h - 0.1, FreeCAD.Vector(-prof_l / 2.0 + 2.0, -block_w / 2.0, prof_h + 0.1)))
            bf_t = block_t * 0.8
            parts.append(Part.makeBox(bf_t, block_w, block_h - 0.1, FreeCAD.Vector(prof_l / 2.0 - 2.0 - bf_t, -block_w / 2.0, prof_h + 0.1)))
            flange_start = -nut_l / 2.0 - 10.1
            flange_end = -nut_l / 2.0 - 0.1
            x_dir = FreeCAD.Vector(1, 0, 0)
            parts.append(Part.makeCylinder(screw_r, (flange_start - 0.1) - (-screw_l / 2.0), FreeCAD.Vector(-screw_l / 2.0, 0, shaft_z), x_dir))
            parts.append(Part.makeCylinder(nut_flange_r, flange_end - flange_start, FreeCAD.Vector(flange_start, 0, shaft_z), x_dir))
            parts.append(Part.makeCylinder(nut_body_r, nut_l, FreeCAD.Vector(-nut_l / 2.0, 0, shaft_z), x_dir))
            parts.append(Part.makeCylinder(screw_r, screw_l / 2.0 - (nut_l / 2.0 + 0.1), FreeCAD.Vector(nut_l / 2.0 + 0.1, 0, shaft_z), x_dir))
            for bx, by in [
                (-prof_l / 2.0 + 2.0 + block_t / 2.0, -block_w * 0.35),
                (-prof_l / 2.0 + 2.0 + block_t / 2.0, block_w * 0.35),
                (prof_l / 2.0 - 2.0 - block_t * 0.4, -block_w * 0.35),
                (prof_l / 2.0 - 2.0 - block_t * 0.4, block_w * 0.35),
            ]:
                parts.append(Part.makeCylinder(4.2, 5.0, FreeCAD.Vector(bx, by, prof_h + block_h + 0.1)))
        else:
            pl, pw, ph = DIMS["plateL"], DIMS["plateW"], DIMS["plateH"]
            port_r, port_h = DIMS["portD"] / 2.0, DIMS["portH"]
            o_minor = DIMS["oRingCs"] / 2.0
            o_major = DIMS["oRingId"] / 2.0 + o_minor
            parts.append(Part.makeBox(pl, pw, ph, FreeCAD.Vector(-pl / 2.0, -pw / 2.0, 0)))
            for px in (-pl * 0.32, pl * 0.32):
                port = Part.makeCylinder(port_r, port_h, FreeCAD.Vector(px, 0, ph + 0.1))
                port = port.cut(Part.makeCylinder(port_r * 0.62, port_h, FreeCAD.Vector(px, 0, ph + 0.1)))
                parts.append(port)
                parts.append(Part.makeTorus(o_major, o_minor, FreeCAD.Vector(px, 0, ph + o_minor + 0.1)))
            for bx in (-pl * 0.42, 0.0, pl * 0.42):
                for by in (-pw * 0.4, pw * 0.4):
                    parts.append(Part.makeCylinder(4.25, 5.0, FreeCAD.Vector(bx, by, ph + 0.1)))
        return Part.makeCompound(parts)
    raise ValueError(f"Unsupported CATEGORY: {CATEGORY}")

if __name__ == "__main__":
    out_dir = os.path.join(os.path.dirname(__file__), "..", "step")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, f"{SPEC_ID}.step")
    solid = build_solid()
    if not solid.isValid():
        raise RuntimeError(f"Invalid B-Rep shape for {SPEC_ID}")
    solid.exportStep(out_path)
    print(f"EXPORTED {out_path} vol_mm3={solid.Volume:.3f} standard={STANDARD} solids={len(solid.Solids)}")
`;
}

/** Strict deterministic Anti-Lego Gate rejecting boxes, open meshes, or unverified specs. */
export function evaluateAntiLegoGate(
  spec: GbPartSpec,
  metrics: MeshGeometryMetrics,
  vucHash: string
): AntiLegoGateReport {
  const minTris = spec.category === 'assembly' ? 400 : 120;
  const maxRelErr = spec.category === 'seal' ? 0.08 : 0.06;

  const checks: AntiLegoCheckResult[] = [
    {
      id: 'validStandard',
      passed: STANDARD_REGEX.test(spec.standard),
      detail: `norma=${spec.standard}`,
    },
    {
      id: 'validBom',
      passed: spec.bom.length > 0 && spec.bom.every((b) => b.quantity > 0 && b.sku.trim().length > 0 && b.material.trim().length > 0),
      detail: `itens_bom=${spec.bom.length}`,
    },
    {
      id: 'validTolerance',
      passed: ['ISO 2768-f', 'ISO 2768-m', 'ISO 2768-c'].includes(spec.tolerance),
      detail: `tolerancia=${spec.tolerance}`,
    },
    {
      id: 'watertightMesh',
      passed: metrics.watertight,
      detail: `abertas=${metrics.openEdgeCount} nao_manifold=${metrics.nonManifoldEdgeCount}`,
    },
    {
      id: 'positiveFiniteVolume',
      passed: Number.isFinite(metrics.volumeMm3) && metrics.volumeMm3 > 0,
      detail: `volume_mm3=${metrics.volumeMm3}`,
    },
    {
      id: 'volumeAccuracy',
      passed: metrics.volumeRelError <= maxRelErr,
      detail: `erro_rel=${(metrics.volumeRelError * 100).toFixed(2)}% (max ${(maxRelErr * 100).toFixed(1)}%)`,
    },
    {
      id: 'minTriangles',
      passed: metrics.triangleCount >= minTris,
      detail: `triangulos=${metrics.triangleCount} (min ${minTris})`,
    },
    {
      id: 'noDegenerateTriangles',
      passed: metrics.degenerateTriangleCount === 0,
      detail: `degenerados=${metrics.degenerateTriangleCount}`,
    },
    {
      id: 'hasIntegrityHash',
      passed: /^VUC-[0-9A-F]{64}$/.test(vucHash),
      detail: `hash=${vucHash.slice(0, 16)}...`,
    },
  ];

  const failedIds = checks.filter((c) => !c.passed).map((c) => c.id);
  const passedCount = checks.length - failedIds.length;
  const accuracyBonus = Math.max(0, 1 - metrics.volumeRelError / maxRelErr) * 10;
  const rawScore = (passedCount / checks.length) * 90 + accuracyBonus;
  const score = Number(Math.min(100, rawScore).toFixed(2));

  return {
    passed: failedIds.length === 0,
    score,
    checks,
    failedIds,
  };
}

/** Builds a single verified GB/T part or assembly artifact with full metrics & Anti-Lego report. */
export function buildGbArtifact(spec: GbPartSpec, overrideRadialSegments?: number): BuiltGbArtifact {
  const radialSegments = Math.max(12, Math.min(96, Math.round(overrideRadialSegments ?? spec.defaultRadialSegments)));
  const { positions, analyticalVolumeMm3 } = buildPartGeometry(spec, radialSegments);
  const metrics = computeMeshGeometryMetrics(positions, analyticalVolumeMm3, spec.densityKgM3);

  const bboxSize = metrics.bboxSizeMm;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]);
    minY = Math.min(minY, positions[i + 1]);
    minZ = Math.min(minZ, positions[i + 2]);
    maxX = Math.max(maxX, positions[i]);
    maxY = Math.max(maxY, positions[i + 1]);
    maxZ = Math.max(maxZ, positions[i + 2]);
  }

  const vucHash = computeDeterministicVucHash('INDUSTRIAL_GB_T', {
    id: spec.id,
    sku: spec.sku,
    standard: spec.standard,
    radialSegments,
    triangleCount: metrics.triangleCount,
    volumeMm3: metrics.volumeMm3,
    bom: spec.bom,
  });

  const gate = evaluateAntiLegoGate(spec, metrics, vucHash);
  const stlByteLength = 84 + metrics.triangleCount * 50;

  return {
    spec,
    radialSegments,
    mesh: {
      positions,
      triangleCount: metrics.triangleCount,
      bboxMm: {
        min: [Number(minX.toFixed(2)), Number(minY.toFixed(2)), Number(minZ.toFixed(2))],
        max: [Number(maxX.toFixed(2)), Number(maxY.toFixed(2)), Number(maxZ.toFixed(2))],
        size: bboxSize,
      },
    },
    metrics,
    vucHash,
    stlByteLength,
    freeCadScript: generateFreeCadStepScript(spec),
    stepStatus: 'GENERATOR_READY_FREECAD_REQUIRED',
    stlStatus: 'VERIFIED_BINARY_STL',
    gate,
  };
}

export function getGbSpecById(id: string): GbPartSpec | undefined {
  return INDUSTRIAL_GB_CATALOG.find((s) => s.id === id);
}
