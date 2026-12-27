import {
  buildGbArtifact,
  INDUSTRIAL_GB_CATALOG,
  type AntiLegoGateReport,
  type BuiltGbArtifact,
  type GbPartCategory,
  type GbPartSpec,
  type MeshGeometryMetrics,
  type ToleranceClass,
} from './industrialGbLibrary';
import { computeDeterministicVucHash } from './vucHash';

export interface IndustrialGbManifestEntry {
  id: string;
  sku: string;
  name: string;
  category: GbPartCategory;
  tier: 1 | 2 | 3 | 4;
  standard: string;
  isoEquivalent: string;
  material: string;
  tolerance: ToleranceClass;
  supplyChainRegion: string;
  description: string;
  bomCount: number;
  radialSegments: number;
  metrics: MeshGeometryMetrics;
  gate: AntiLegoGateReport;
  vucHash: string;
  stlPath: string;
  stlByteLength: number;
  stlSha256?: string;
  freeCadScriptPath: string;
  stlStatus: 'VERIFIED_BINARY_STL';
  stepStatus: 'GENERATOR_READY_FREECAD_REQUIRED';
}

export interface IndustrialGbManifest {
  schemaVersion: '1.0.0';
  libraryId: 'industrial-gb';
  generation: number;
  updatedAt: string;
  status: 'ACTIVE' | 'CONVERGED';
  catalogTotalCount: number;
  promotedCount: number;
  passedCount: number;
  qualityScore: number;
  honestNote: string;
  manifestVucHash: string;
  previousManifestHash: string | null;
  entries: IndustrialGbManifestEntry[];
}

export interface AutoEvolutionCycleResult {
  generation: number;
  timestamp: string;
  status: 'PROMOTED' | 'REJECTED' | 'CONVERGED';
  beforeCount: number;
  afterCount: number;
  beforeScore: number;
  afterScore: number;
  promotedIds: string[];
  refinedIds: string[];
  rejectedReasons: string[];
  manifest: IndustrialGbManifest;
  artifacts: BuiltGbArtifact[];
}

export interface AutoEvolutionOptions {
  batchSize?: number;
  evolveAll?: boolean;
  maxRadialSegments?: number;
  nowIso?: string;
  catalog?: GbPartSpec[];
}

function toManifestEntry(artifact: BuiltGbArtifact, prevSha?: string): IndustrialGbManifestEntry {
  return {
    id: artifact.spec.id,
    sku: artifact.spec.sku,
    name: artifact.spec.name,
    category: artifact.spec.category,
    tier: artifact.spec.tier,
    standard: artifact.spec.standard,
    isoEquivalent: artifact.spec.isoEquivalent,
    material: artifact.spec.material,
    tolerance: artifact.spec.tolerance,
    supplyChainRegion: artifact.spec.supplyChainRegion,
    description: artifact.spec.description,
    bomCount: artifact.spec.bom.length,
    radialSegments: artifact.radialSegments,
    metrics: artifact.metrics,
    gate: artifact.gate,
    vucHash: artifact.vucHash,
    stlPath: `library/industrial-gb/stl/${artifact.spec.id}.stl`,
    stlByteLength: artifact.stlByteLength,
    ...(prevSha ? { stlSha256: prevSha } : {}),
    freeCadScriptPath: `library/industrial-gb/freecad/${artifact.spec.id}.py`,
    stlStatus: artifact.stlStatus,
    stepStatus: artifact.stepStatus,
  };
}

/** Auto-refines radial resolution up to maxRadialSegments until the Anti-Lego volume/triangle gate passes. */
function buildWithAutoRefinement(
  spec: GbPartSpec,
  startSegments: number,
  maxRadialSegments: number
): { artifact: BuiltGbArtifact; refined: boolean } {
  let segs = startSegments;
  let refined = false;
  let artifact = buildGbArtifact(spec, segs);

  while (
    !artifact.gate.passed &&
    (artifact.gate.failedIds.includes('volumeAccuracy') ||
      artifact.gate.failedIds.includes('minTriangles')) &&
    segs < maxRadialSegments
  ) {
    segs = Math.min(maxRadialSegments, segs + 8);
    refined = true;
    artifact = buildGbArtifact(spec, segs);
  }

  return { artifact, refined };
}

function averageScore(entries: Array<{ gate: AntiLegoGateReport }>): number {
  if (entries.length === 0) return 0;
  const sum = entries.reduce((acc, e) => acc + e.gate.score, 0);
  return Number((sum / entries.length).toFixed(2));
}

export function createEmptyManifest(nowIso = new Date().toISOString()): IndustrialGbManifest {
  const manifestVucHash = computeDeterministicVucHash('INDUSTRIAL_GB_MANIFEST', {
    generation: 0,
    entries: [],
  });
  return {
    schemaVersion: '1.0.0',
    libraryId: 'industrial-gb',
    generation: 0,
    updatedAt: nowIso,
    status: 'ACTIVE',
    catalogTotalCount: INDUSTRIAL_GB_CATALOG.length,
    promotedCount: 0,
    passedCount: 0,
    qualityScore: 0,
    honestNote:
      'Geometria STL binária estanque e BOM GB/T verificados deterministicamente. Arquivos .STEP AP214 requerem execução local do FreeCAD (freecadcmd) com os scripts gerados em library/industrial-gb/freecad/.',
    manifestVucHash,
    previousManifestHash: null,
    entries: [],
  };
}

/**
 * Executes one deterministic, anti-regression auto-evolution cycle:
 * 1. Re-audits & auto-refines existing promoted parts if any gate check degrades.
 * 2. Expands up to `batchSize` (or all remaining) next-tier GB/T specs from the roadmap.
 * 3. Promotes the new generation ONLY if 100% of candidate entries pass the Anti-Lego Gate
 *    and coverage/score strictly improves or remains perfect.
 */
export function runAutoEvolutionCycle(
  currentManifest: IndustrialGbManifest | null,
  options: AutoEvolutionOptions = {}
): AutoEvolutionCycleResult {
  const catalog = options.catalog ?? INDUSTRIAL_GB_CATALOG;
  const batchSize = Math.max(1, options.batchSize ?? 2);
  const maxRadialSegments = Math.max(24, options.maxRadialSegments ?? 96);
  const nowIso = options.nowIso ?? new Date().toISOString();

  const prev = currentManifest ?? createEmptyManifest(nowIso);
  const existingMap = new Map(prev.entries.map((e) => [e.id, e]));

  const nextArtifacts: BuiltGbArtifact[] = [];
  const refinedIds: string[] = [];
  const promotedIds: string[] = [];
  const rejectedReasons: string[] = [];

  // Step 1: Audit and auto-refine existing entries
  for (const existing of prev.entries) {
    const spec = catalog.find((s) => s.id === existing.id);
    if (!spec) continue;
    const { artifact, refined } = buildWithAutoRefinement(
      spec,
      existing.radialSegments,
      maxRadialSegments
    );
    if (refined) {
      refinedIds.push(spec.id);
    }
    if (!artifact.gate.passed) {
      rejectedReasons.push(`REGRESSION_${spec.id}: ${artifact.gate.failedIds.join(',')}`);
    }
    nextArtifacts.push(artifact);
  }

  // Step 2: Select missing specs ordered by Tier -> catalog order
  const pendingSpecs = catalog
    .filter((s) => !existingMap.has(s.id))
    .sort((a, b) => a.tier - b.tier);

  const targets = options.evolveAll ? pendingSpecs : pendingSpecs.slice(0, batchSize);

  for (const spec of targets) {
    const { artifact, refined } = buildWithAutoRefinement(
      spec,
      spec.defaultRadialSegments,
      maxRadialSegments
    );
    if (refined) {
      refinedIds.push(spec.id);
    }
    if (!artifact.gate.passed) {
      rejectedReasons.push(`GATE_FAIL_${spec.id}: ${artifact.gate.failedIds.join(',')}`);
      continue;
    }
    promotedIds.push(spec.id);
    nextArtifacts.push(artifact);
  }

  const nextScore = averageScore(nextArtifacts);
  const allPassed = nextArtifacts.length > 0 && nextArtifacts.every((a) => a.gate.passed);

  // Determine cycle status with strict anti-regression gate
  if (promotedIds.length === 0 && refinedIds.length === 0 && rejectedReasons.length === 0) {
    const convergedManifest: IndustrialGbManifest = {
      ...prev,
      status: pendingSpecs.length === 0 ? 'CONVERGED' : 'ACTIVE',
      catalogTotalCount: catalog.length,
    };
    return {
      generation: prev.generation,
      timestamp: nowIso,
      status: 'CONVERGED',
      beforeCount: prev.entries.length,
      afterCount: prev.entries.length,
      beforeScore: prev.qualityScore,
      afterScore: prev.qualityScore,
      promotedIds: [],
      refinedIds: [],
      rejectedReasons: [],
      manifest: convergedManifest,
      artifacts: nextArtifacts,
    };
  }

  const improved =
    nextArtifacts.length > prev.entries.length ||
    (nextArtifacts.length === prev.entries.length && nextScore >= prev.qualityScore);

  if (rejectedReasons.length > 0 || !allPassed || !improved) {
    return {
      generation: prev.generation,
      timestamp: nowIso,
      status: 'REJECTED',
      beforeCount: prev.entries.length,
      afterCount: prev.entries.length,
      beforeScore: prev.qualityScore,
      afterScore: prev.qualityScore,
      promotedIds: [],
      refinedIds,
      rejectedReasons:
        rejectedReasons.length > 0
          ? rejectedReasons
          : ['ANTI_REGRESSION_GATE: pontuação ou cobertura não evoluiu.'],
      manifest: prev,
      artifacts: [],
    };
  }

  const entries = nextArtifacts.map((a) => toManifestEntry(a, existingMap.get(a.spec.id)?.stlSha256));
  const generation = prev.generation + 1;
  const manifestVucHash = computeDeterministicVucHash('INDUSTRIAL_GB_MANIFEST', {
    generation,
    previousManifestHash: prev.manifestVucHash,
    entries: entries.map((e) => ({ id: e.id, vucHash: e.vucHash, score: e.gate.score })),
  });
  const remainingCount = catalog.length - entries.length;

  const promotedManifest: IndustrialGbManifest = {
    schemaVersion: '1.0.0',
    libraryId: 'industrial-gb',
    generation,
    updatedAt: nowIso,
    status: remainingCount === 0 ? 'CONVERGED' : 'ACTIVE',
    catalogTotalCount: catalog.length,
    promotedCount: entries.length,
    passedCount: entries.filter((e) => e.gate.passed).length,
    qualityScore: nextScore,
    honestNote:
      'Geometria STL binária estanque e BOM GB/T verificados deterministicamente. Arquivos .STEP AP214 requerem execução local do FreeCAD (freecadcmd) com os scripts gerados em library/industrial-gb/freecad/.',
    manifestVucHash,
    previousManifestHash: prev.manifestVucHash,
    entries,
  };

  return {
    generation,
    timestamp: nowIso,
    status: 'PROMOTED',
    beforeCount: prev.entries.length,
    afterCount: entries.length,
    beforeScore: prev.qualityScore,
    afterScore: nextScore,
    promotedIds,
    refinedIds,
    rejectedReasons: [],
    manifest: promotedManifest,
    artifacts: nextArtifacts,
  };
}
