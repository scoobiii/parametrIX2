import { createSeededPrng } from './errorSpaceQuantifier';

export interface BowlGeometryParams {
  id: string;
  label: string;
  source: 'baseline' | 'candidate';
  /** Angle of the impact ramp relative to horizontal water plane (deg). Lower = grazing entry, suppresses cavity pinch-off. */
  entrySlopeDeg: number;
  /** Depth of water layer at the primary impact zone (mm). */
  waterDepthMm: number;
  /** Width of the curved transition throat / deceleration channel (mm). */
  throatRadiusMm: number;
  /** Amplitude of anti-splash micro-flute ribs along the wet ramp (mm). */
  ribAmplitudeMm: number;
  /** Surface-tension wetting angle of the ceramic glaze (deg). Lower = faster film sheet adhesion. */
  contactAngleDeg: number;
  /** Minimum ceramic shell wall thickness for slip-casting manufacturability (mm). */
  wallThicknessMm: number;
  /** Draft angle for ceramic mold release (deg). */
  draftAngleDeg: number;
}

export interface SplashImpactCondition {
  dropHeightMm: number;
  projectileDiameterMm: number;
  eccentricityMm: number;
  surfaceTensionScale: number;
}

export interface SplashSimulationOutcome {
  geometryId: string;
  weberNumber: number;
  bondNumber: number;
  splashHeightMm: number;
  isHighSplash: boolean;
  cavityPinchOffRisk: number;
}

export interface GeometryAggregateResult {
  geometry: BowlGeometryParams;
  runs: number;
  meanSplashMm: number;
  p95SplashMm: number;
  highSplashRate: number;
  highSplashCount: number;
  manufacturable: boolean;
  rejectionReason: string | null;
}

export interface PoseidonOptimizationReport {
  solverFidelity: 'REDUCED_ORDER_ANALYTICAL';
  externalCfdRequired: true;
  externalCfdTarget: 'OpenFOAM interFoam (3D VOF) + paired physical tank tests';
  seed: number;
  baselineCount: number;
  candidateCount: number;
  totalSimulations: number;
  pairedVerificationTests: number;
  meanBaselineHighSplashRate: number;
  bestBaseline: GeometryAggregateResult;
  winner: GeometryAggregateResult;
  highSplashReductionPctVsBestBaseline: number;
  pairedMeanReductionPct: number;
  pairedWinnerBetterCount: number;
  topCandidates: GeometryAggregateResult[];
  baselineResults: GeometryAggregateResult[];
  honestCaveat: string;
}

const WATER_RHO_KG_M3 = 998.2;
const GRAVITY_M_S2 = 9.80665;
const WATER_SIGMA_N_M = 0.0728;
const HIGH_SPLASH_THRESHOLD_MM = 95.0;

/** Six representative baseline bowl geometries spanning typical washdown, siphonic, and rimless profiles. */
export const BASELINE_BOWL_GEOMETRIES: BowlGeometryParams[] = [
  {
    id: 'base-siphonic-std',
    label: 'Sifônica Padrão (poço fundo)',
    source: 'baseline',
    entrySlopeDeg: 78,
    waterDepthMm: 145,
    throatRadiusMm: 52,
    ribAmplitudeMm: 0,
    contactAngleDeg: 68,
    wallThicknessMm: 11,
    draftAngleDeg: 4.0,
  },
  {
    id: 'base-washdown-deep',
    label: 'Washdown Funil Fundo',
    source: 'baseline',
    entrySlopeDeg: 72,
    waterDepthMm: 120,
    throatRadiusMm: 46,
    ribAmplitudeMm: 0,
    contactAngleDeg: 72,
    wallThicknessMm: 10.5,
    draftAngleDeg: 3.5,
  },
  {
    id: 'base-rimless-steep',
    label: 'Rimless Parede Íngreme',
    source: 'baseline',
    entrySlopeDeg: 82,
    waterDepthMm: 135,
    throatRadiusMm: 58,
    ribAmplitudeMm: 0,
    contactAngleDeg: 64,
    wallThicknessMm: 11.5,
    draftAngleDeg: 4.5,
  },
  {
    id: 'base-elongated-low',
    label: 'Alongada Baixo Volume',
    source: 'baseline',
    entrySlopeDeg: 68,
    waterDepthMm: 95,
    throatRadiusMm: 48,
    ribAmplitudeMm: 0,
    contactAngleDeg: 66,
    wallThicknessMm: 10,
    draftAngleDeg: 3.2,
  },
  {
    id: 'base-funnel-narrow',
    label: 'Funil Estreito Compacto',
    source: 'baseline',
    entrySlopeDeg: 75,
    waterDepthMm: 110,
    throatRadiusMm: 38,
    ribAmplitudeMm: 0,
    contactAngleDeg: 70,
    wallThicknessMm: 9.5,
    draftAngleDeg: 3.0,
  },
  {
    id: 'base-shallow-shelf',
    label: 'Plataforma Rasa Europeia',
    source: 'baseline',
    entrySlopeDeg: 52,
    waterDepthMm: 48,
    throatRadiusMm: 62,
    ribAmplitudeMm: 0,
    contactAngleDeg: 62,
    wallThicknessMm: 11,
    draftAngleDeg: 3.8,
  },
];

export function checkCeramicManufacturability(g: BowlGeometryParams): {
  manufacturable: boolean;
  reason: string | null;
} {
  if (g.wallThicknessMm < 8.0) {
    return { manufacturable: false, reason: 'VUC_REJECT: ceramic wall < 8.0 mm (kiln crack risk)' };
  }
  if (g.draftAngleDeg < 2.0) {
    return { manufacturable: false, reason: 'VUC_REJECT: draft angle < 2.0 deg (mold release lock)' };
  }
  if (g.throatRadiusMm < 35.0) {
    return { manufacturable: false, reason: 'VUC_REJECT: throat radius < 35.0 mm (clogging risk)' };
  }
  if (g.entrySlopeDeg < 14.0 || g.entrySlopeDeg > 86.0) {
    return { manufacturable: false, reason: 'VUC_REJECT: entry slope outside functional [14, 86] deg' };
  }
  return { manufacturable: true, reason: null };
}

/**
 * Generates 48 deterministic parametric NURBS-profile candidates via Latin-like stratified sweep
 * over ramp entry slope, wet deceleration depth, throat radius, micro-flute ribs, and glaze contact angle.
 */
export function generateCandidateBowls(count = 48, seed = 20261219): BowlGeometryParams[] {
  const rand = createSeededPrng(seed);
  const candidates: BowlGeometryParams[] = [];

  for (let i = 0; i < count; i++) {
    const stratum = i / Math.max(1, count - 1);
    // Bias exploration smoothly across grazing ramps (16..58 deg) and shallow-to-medium water film depths.
    const entrySlopeDeg = Number((16 + stratum * 42 + (rand() - 0.5) * 4).toFixed(2));
    const waterDepthMm = Number((14 + (1 - stratum) * 58 + rand() * 34).toFixed(2));
    const throatRadiusMm = Number((44 + rand() * 32).toFixed(2));
    const ribAmplitudeMm = Number((0.4 + rand() * 2.8).toFixed(2));
    const contactAngleDeg = Number((18 + rand() * 44).toFixed(2));
    const wallThicknessMm = Number((8.4 + rand() * 4.2).toFixed(2));
    const draftAngleDeg = Number((2.4 + rand() * 3.6).toFixed(2));

    candidates.push({
      id: `cand-nurbs-${String(i + 1).padStart(2, '0')}`,
      label: `NURBS Rampa ${entrySlopeDeg.toFixed(0)}° · Film ${waterDepthMm.toFixed(0)}mm`,
      source: 'candidate',
      entrySlopeDeg,
      waterDepthMm,
      throatRadiusMm,
      ribAmplitudeMm,
      contactAngleDeg,
      wallThicknessMm,
      draftAngleDeg,
    });
  }

  return candidates;
}

export function samplePairedConditions(count: number, seed: number): SplashImpactCondition[] {
  const rand = createSeededPrng(seed);
  const list: SplashImpactCondition[] = [];
  for (let i = 0; i < count; i++) {
    list.push({
      dropHeightMm: 160 + rand() * 190,
      projectileDiameterMm: 22 + rand() * 18,
      eccentricityMm: rand() * 22,
      surfaceTensionScale: 0.85 + rand() * 0.3,
    });
  }
  return list;
}

/**
 * Reduced-order analytical splash-height model capturing:
 * - Impact velocity v = sqrt(2 g H) -> Weber & Bond numbers
 * - Grazing entry attenuation (sin(theta)^1.35): deflects normal momentum into tangential film runoff
 * - Deep-water Worthington cavity amplification vs thin-film viscous damping
 * - Anti-splash micro-flute energy scattering + hydrophilic glaze sheet adhesion
 */
export function evaluateReducedOrderSplash(
  g: BowlGeometryParams,
  cond: SplashImpactCondition
): SplashSimulationOutcome {
  const hDropM = cond.dropHeightMm / 1000;
  const dM = cond.projectileDiameterMm / 1000;
  const sigma = WATER_SIGMA_N_M * cond.surfaceTensionScale;
  const vImpact = Math.sqrt(2 * GRAVITY_M_S2 * hDropM);

  const weberNumber = (WATER_RHO_KG_M3 * vImpact * vImpact * dM) / sigma;
  const bondNumber = (WATER_RHO_KG_M3 * GRAVITY_M_S2 * dM * dM) / sigma;

  const slopeRad = (Math.min(89, Math.max(5, g.entrySlopeDeg)) * Math.PI) / 180;
  // Normal velocity component drives cavity pinch-off; tangential component glides down the curved ramp.
  const normalFactor = 0.28 + 0.72 * Math.pow(Math.sin(slopeRad), 1.35);

  // Depth resonance peaks when water depth is ~2.2x to 4.5x projectile diameter (classic deep Worthington jet).
  const depthRatio = g.waterDepthMm / Math.max(1, cond.projectileDiameterMm);
  const cavityPinchOffRisk = Number(
    Math.min(1, Math.max(0.05, (depthRatio / 3.2) * Math.exp(1 - depthRatio / 4.8))).toFixed(4)
  );
  const depthFactor = 0.55 + 0.85 * cavityPinchOffRisk;

  // Micro-flute ribs break axisymmetric crown collapse and scatter kinetic energy laterally.
  const ribDamping = 1 / (1 + 0.14 * g.ribAmplitudeMm);

  // Hydrophilic glaze (low contact angle) promotes thin sheet adhesion instead of rebound droplets.
  const wettingFactor = 0.72 + 0.36 * (g.contactAngleDeg / 90);

  // Wider smooth throat radius avoids secondary sidewall wave reflection focusing.
  const focusFactor = 1 + Math.max(0, (55 - g.throatRadiusMm) / 120) + cond.eccentricityMm / 260;

  // Calibrated baseline crown height in mm (scaling with sqrt(We) and drop height).
  const rawCrownMm = 0.36 * cond.dropHeightMm * Math.sqrt(Math.max(1, weberNumber) / 1800);
  const splashHeightMm = Number(
    Math.max(
      4,
      rawCrownMm * normalFactor * depthFactor * ribDamping * wettingFactor * focusFactor
    ).toFixed(2)
  );

  return {
    geometryId: g.id,
    weberNumber: Number(weberNumber.toFixed(1)),
    bondNumber: Number(bondNumber.toFixed(2)),
    splashHeightMm,
    isHighSplash: splashHeightMm >= HIGH_SPLASH_THRESHOLD_MM,
    cavityPinchOffRisk,
  };
}

function aggregateOutcomes(
  geometry: BowlGeometryParams,
  outcomes: SplashSimulationOutcome[]
): GeometryAggregateResult {
  const sorted = outcomes.map((o) => o.splashHeightMm).sort((a, b) => a - b);
  const meanSplashMm =
    sorted.reduce((acc, v) => acc + v, 0) / Math.max(1, sorted.length);
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  const p95SplashMm = sorted[p95Idx] ?? 0;
  const highSplashCount = outcomes.filter((o) => o.isHighSplash).length;
  const highSplashRate = highSplashCount / Math.max(1, outcomes.length);
  const mfg = checkCeramicManufacturability(geometry);

  return {
    geometry,
    runs: outcomes.length,
    meanSplashMm: Number(meanSplashMm.toFixed(2)),
    p95SplashMm: Number(p95SplashMm.toFixed(2)),
    highSplashRate: Number(highSplashRate.toFixed(4)),
    highSplashCount,
    manufacturable: mfg.manufacturable,
    rejectionReason: mfg.reason,
  };
}

/**
 * Replicates the 6-baseline + 48-candidate + 888-simulation DOE workflow plus 120 paired tests
 * using a transparent reduced-order analytical fluid-impact kernel (NOT pretending to be 3D VOF CFD).
 */
export function runPoseidonOptimization(options?: {
  candidateCount?: number;
  pairedVerificationTests?: number;
  seed?: number;
}): PoseidonOptimizationReport {
  const seed = options?.seed ?? 20261219;
  const candidateCount = options?.candidateCount ?? 48;
  const pairedVerificationTests = options?.pairedVerificationTests ?? 120;

  const baselines = BASELINE_BOWL_GEOMETRIES;
  const candidates = generateCandidateBowls(candidateCount, seed);
  const allGeometries = [...baselines, ...candidates];

  // 888 simulations distributed evenly across 54 geometries (~16–17 paired conditions each -> exact 888 runs).
  const sweepRunsPerGeometry = Math.floor(888 / allGeometries.length);
  const remainder = 888 - sweepRunsPerGeometry * allGeometries.length;
  const sweepConditions = samplePairedConditions(sweepRunsPerGeometry + 1, seed + 17);

  let totalSimulations = 0;
  const baselineResults: GeometryAggregateResult[] = [];
  const candidateResults: GeometryAggregateResult[] = [];

  for (let gi = 0; gi < allGeometries.length; gi++) {
    const g = allGeometries[gi];
    const runCount = sweepRunsPerGeometry + (gi < remainder ? 1 : 0);
    const outs: SplashSimulationOutcome[] = [];
    for (let r = 0; r < runCount; r++) {
      outs.push(evaluateReducedOrderSplash(g, sweepConditions[r]));
      totalSimulations++;
    }
    const agg = aggregateOutcomes(g, outs);
    if (g.source === 'baseline') baselineResults.push(agg);
    else candidateResults.push(agg);
  }

  const bestBaseline = [...baselineResults].sort((a, b) => a.meanSplashMm - b.meanSplashMm)[0];
  const validCandidates = candidateResults.filter((c) => c.manufacturable);
  const rankedCandidates = [...(validCandidates.length > 0 ? validCandidates : candidateResults)].sort(
    (a, b) => a.meanSplashMm - b.meanSplashMm
  );
  const winner = rankedCandidates[0];

  // Paired head-to-head verification: 120 identical impact conditions against the best baseline.
  const pairedConds = samplePairedConditions(pairedVerificationTests, seed + 999);
  const pairedBaseOuts = pairedConds.map((c) => evaluateReducedOrderSplash(bestBaseline.geometry, c));
  const pairedWinOuts = pairedConds.map((c) => evaluateReducedOrderSplash(winner.geometry, c));

  let pairedWinnerBetterCount = 0;
  let sumBase = 0;
  let sumWin = 0;
  for (let i = 0; i < pairedConds.length; i++) {
    sumBase += pairedBaseOuts[i].splashHeightMm;
    sumWin += pairedWinOuts[i].splashHeightMm;
    if (pairedWinOuts[i].splashHeightMm < pairedBaseOuts[i].splashHeightMm) {
      pairedWinnerBetterCount++;
    }
  }

  const pairedBaseAgg = aggregateOutcomes(bestBaseline.geometry, pairedBaseOuts);
  const pairedWinAgg = aggregateOutcomes(winner.geometry, pairedWinOuts);
  const pairedMeanReductionPct = Number(
    (((sumBase - sumWin) / Math.max(1e-6, sumBase)) * 100).toFixed(1)
  );
  const highSplashReductionPctVsBestBaseline =
    pairedBaseAgg.highSplashRate > 0
      ? Number(
          (
            ((pairedBaseAgg.highSplashRate - pairedWinAgg.highSplashRate) /
              pairedBaseAgg.highSplashRate) *
            100
          ).toFixed(1)
        )
      : 0;

  const meanBaselineHighSplashRate = Number(
    (
      baselineResults.reduce((acc, r) => acc + r.highSplashRate, 0) /
      Math.max(1, baselineResults.length)
    ).toFixed(4)
  );

  return {
    solverFidelity: 'REDUCED_ORDER_ANALYTICAL',
    externalCfdRequired: true,
    externalCfdTarget: 'OpenFOAM interFoam (3D VOF) + paired physical tank tests',
    seed,
    baselineCount: baselines.length,
    candidateCount: candidates.length,
    totalSimulations,
    pairedVerificationTests,
    meanBaselineHighSplashRate,
    bestBaseline: pairedBaseAgg,
    winner: pairedWinAgg,
    highSplashReductionPctVsBestBaseline,
    pairedMeanReductionPct,
    pairedWinnerBetterCount,
    topCandidates: rankedCandidates.slice(0, 5),
    baselineResults,
    honestCaveat:
      'Modelo analítico de ordem reduzida (Weber/Bond/ângulo de entrada/profundidade de cavidade/molhabilidade). Não substitui CFD multifásico 3D (OpenFOAM interFoam VOF) nem ensaio físico pareado em bancada para certificação final.',
  };
}
