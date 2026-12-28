/**
 * Fuel-Flex (GN / Etanol / Biodiesel / H2) + Termotrigeracao + Barramento 800 VDC
 * Condicao Meta Global Warm: 45 C / 60% UR / 101.325 kPa (vs ISO 3977-2: 15 C / 60% UR).
 *
 * AVISO DE HONESTIDADE TECNICA:
 * Este modulo e estritamente conceitual (`CONCEPTUAL_STUDY_NOT_CERTIFIED`).
 * Nao substitui mapas OEM de compressor/turbina, ensaios de combustao/flashback,
 * datasheets certificados de HRSG/chiller, P&ID, estudo ATEX/NR-20 nem ART.
 * Modulo isolado criado sob liberacao controlada fora de `PHASE_LOCK = "CAD_ONLY"`,
 * sem alterar os bloqueios MCP CAD_ONLY nem modulos CAM/CNC/KUKA/LCA/Frostbite.
 */

export type FuelKey = 'gn' | 'ethanol' | 'biodiesel' | 'h2';

export type LiquidState = 'NONE' | 'ACTIVE_ETHANOL' | 'ACTIVE_BIODIESEL' | 'PURGING';

export type FuelFlexErrorCode =
  | 'INVALID_INPUT'
  | 'MIX_SUM_INVALID'
  | 'RAMP_EXCEEDED'
  | 'INCOMPATIBLE_LIQUID_TRANSITION'
  | 'PURGE_REQUIRED'
  | 'FLASHBACK_LIMIT_EXCEEDED'
  | 'SUPPLY_UNAVAILABLE'
  | 'RESERVE_DEPLETED'
  | 'DWELL_TIME_NOT_MET'
  | 'HYSTERESIS_NOT_MET'
  | 'POWER_BALANCE_FAILED';

export class FuelFlexValidationError extends Error {
  readonly code: FuelFlexErrorCode;

  constructor(code: FuelFlexErrorCode, message: string) {
    super(message);
    this.name = 'FuelFlexValidationError';
    this.code = code;
  }
}

export interface AmbientCondition {
  readonly label: string;
  readonly temperatureC: number;
  readonly relativeHumidityPct: number;
  readonly pressureKpa: number;
}

export const ISO_3977_REFERENCE: AmbientCondition = {
  label: 'ISO_3977_15C_60RH_101KPA',
  temperatureC: 15.0,
  relativeHumidityPct: 60.0,
  pressureKpa: 101.325,
};

export const GLOBAL_WARM_TARGET: AmbientCondition = {
  label: 'GLOBAL_WARM_45C_60RH_101KPA',
  temperatureC: 45.0,
  relativeHumidityPct: 60.0,
  pressureKpa: 101.325,
};

export interface FuelSpec {
  readonly key: FuelKey;
  readonly label: string;
  readonly lhvMjPerKg: number;
  readonly maxRampFracPerSec: number;
  readonly noxIndex: number;
  readonly laminarFlameSpeedRefMs: number;
}

export const FUEL_SPECS: Record<FuelKey, FuelSpec> = {
  gn: {
    key: 'gn',
    label: 'Gas Natural (CH4 ref)',
    lhvMjPerKg: 50.0,
    maxRampFracPerSec: 0.08,
    noxIndex: 1.0,
    laminarFlameSpeedRefMs: 0.38,
  },
  ethanol: {
    key: 'ethanol',
    label: 'Etanol Hidratado (E100)',
    lhvMjPerKg: 24.8,
    maxRampFracPerSec: 0.05,
    noxIndex: 0.9,
    laminarFlameSpeedRefMs: 0.42,
  },
  biodiesel: {
    key: 'biodiesel',
    label: 'Biodiesel (B100 FAME)',
    lhvMjPerKg: 37.2,
    maxRampFracPerSec: 0.04,
    noxIndex: 1.15,
    laminarFlameSpeedRefMs: 0.34,
  },
  h2: {
    key: 'h2',
    label: 'Hidrogenio (H2)',
    lhvMjPerKg: 120.0,
    maxRampFracPerSec: 0.03,
    noxIndex: 1.65,
    laminarFlameSpeedRefMs: 2.8,
  },
};

export const FUEL_KEYS: readonly FuelKey[] = ['gn', 'ethanol', 'biodiesel', 'h2'];

export interface PsychrometricResult {
  readonly conditionLabel: string;
  readonly temperatureC: number;
  readonly relativeHumidityPct: number;
  readonly pressureKpa: number;
  readonly saturationVaporPressureKpa: number;
  readonly vaporPressureKpa: number;
  readonly moistAirDensityKgM3: number;
  readonly absoluteHumidityGPerKg: number;
  readonly dewPointC: number;
  readonly wetBulbC: number;
}

export interface GlobalWarmBalanceInput {
  readonly targetElectricKw: number;
  readonly busVoltageVdc: number;
  readonly netElectricalEfficiency: number;
  readonly casingLossFraction: number;
  readonly hrsgRecoveryFraction: number;
  readonly absorptionCopSingle: number;
  readonly absorptionCopDouble: number;
  readonly ambient: AmbientCondition;
  readonly thermalMix: Record<FuelKey, number>;
}

export interface FuelFlowBreakdown {
  readonly fuel: FuelKey;
  readonly thermalFraction: number;
  readonly lhvMjPerKg: number;
  readonly fuelInputKw: number;
  readonly massFlowKgPerSec: number;
  readonly massFlowKgPerHour: number;
}

export interface GlobalWarmBalanceResult {
  readonly certificationStatus: 'CONCEPTUAL_STUDY_NOT_CERTIFIED';
  readonly scopeTag: 'FUEL_FLEX_GLOBAL_WARM_CONCEPTUAL';
  readonly isoBaseline: PsychrometricResult;
  readonly designCondition: PsychrometricResult;
  readonly densityDropPctVsIso15: number;
  readonly minDensityOversizingFactor: number;
  readonly flatRatedNoLossUpTo45CAtSeaLevel: boolean;
  readonly altitudeDeratingActive: boolean;
  readonly fuelInputTotalKw: number;
  readonly effectiveLhvMixMjPerKg: number;
  readonly fuelFlows: readonly FuelFlowBreakdown[];
  readonly exhaustHeatAvailableKw: number;
  readonly hrsgRecoveredHeatKw: number;
  readonly absorptionCoolingSingleKw: number;
  readonly absorptionCoolingSingleTr: number;
  readonly absorptionCoolingDoubleKw: number;
  readonly absorptionCoolingDoubleTr: number;
  readonly condenserRejectSingleKw: number;
  readonly condenserRejectDoubleKw: number;
  readonly wetBulbTowerWarning: boolean;
  readonly busVoltageVdc: number;
  readonly busNominalCurrentA: number;
  readonly busContinuous125CurrentA: number;
  readonly flashbackRiskElevated: boolean;
  readonly warnings: readonly string[];
}

export interface SwitchState {
  readonly thermalMix: Record<FuelKey, number>;
  readonly liquidState: LiquidState;
  readonly activeSeconds: number;
  readonly purgeRemainingSeconds: number;
  readonly tankEnergyKwh: Record<FuelKey, number>;
}

export interface SwitchConstraints {
  readonly targetElectricKw: number;
  readonly auxLoadKw: number;
  readonly netElectricalEfficiency: number;
  readonly dtSeconds: number;
  readonly requiredPurgeSeconds: number;
  readonly minDwellSeconds: number;
  readonly switchCostCurrency: number;
  readonly hysteresisCurrency: number;
  readonly reserveEnergyKwh: Record<FuelKey, number>;
  readonly maxAvailableMassFlowKgS: Record<FuelKey, number>;
  readonly fuelPricePerKg: Record<FuelKey, number>;
  readonly riskWeight: Record<FuelKey, number>;
  readonly riskLambda: number;
  readonly maxLaminarFlameSpeedProxyMs: number;
  readonly maxBatterySupportKw: number;
}

export interface SwitchStepResult {
  readonly certificationStatus: 'CONCEPTUAL_STUDY_NOT_CERTIFIED';
  readonly accepted: boolean;
  readonly emergencyOverride: boolean;
  readonly rejectionCodes: readonly FuelFlexErrorCode[];
  readonly nextState: SwitchState;
  readonly batterySupportKw: number;
  readonly effectiveCostCurrentPerHour: number;
  readonly effectiveCostNextPerHour: number;
  readonly riskAdjustedObjectiveCurrent: number;
  readonly riskAdjustedObjectiveNext: number;
  readonly flameSpeedProxyMs: number;
  readonly canonicalPayload: string;
}

function assertFinite(name: string, value: number): number {
  if (!Number.isFinite(value)) {
    throw new FuelFlexValidationError('INVALID_INPUT', `Parametro '${name}' deve ser finito (recebido ${value}).`);
  }
  return value;
}

function assertRange(name: string, value: number, lo: number, hi: number): number {
  assertFinite(name, value);
  if (value < lo || value > hi) {
    throw new FuelFlexValidationError(
      'INVALID_INPUT',
      `Parametro '${name}'=${value} fora da faixa [${lo}, ${hi}].`
    );
  }
  return value;
}

function assertMixValid(mix: Record<FuelKey, number>): void {
  let sum = 0;
  for (const k of FUEL_KEYS) {
    const val = assertRange(`thermalMix.${k}`, mix[k], 0, 1);
    sum += val;
  }
  if (Math.abs(sum - 1.0) > 1e-6) {
    throw new FuelFlexValidationError(
      'MIX_SUM_INVALID',
      `Soma das fracoes termicas deve ser 1.0 (recebido ${sum.toFixed(6)}).`
    );
  }
}

/**
 * Calcula propriedades psicrometricas reais via Magnus-Tetens e Stull (2011).
 */
export function computePsychrometrics(condition: AmbientCondition): PsychrometricResult {
  const tC = assertRange('temperatureC', condition.temperatureC, -20, 60);
  const rhPct = assertRange('relativeHumidityPct', condition.relativeHumidityPct, 5, 99);
  const pKpa = assertRange('pressureKpa', condition.pressureKpa, 50, 120);

  const pPa = pKpa * 1000.0;
  const pSatPa = 610.94 * Math.exp((17.625 * tC) / (tC + 243.04));
  const pVPa = (rhPct / 100.0) * pSatPa;
  const pDPa = pPa - pVPa;
  const tK = tC + 273.15;

  const moistAirDensityKgM3 = pDPa / (287.058 * tK) + pVPa / (461.495 * tK);
  const wKgPerKg = (0.62198 * pVPa) / pDPa;
  const gamma = Math.log(rhPct / 100.0) + (17.625 * tC) / (243.04 + tC);
  const dewPointC = (243.04 * gamma) / (17.625 - gamma);
  const wetBulbC =
    tC * Math.atan(0.151977 * Math.sqrt(rhPct + 8.313659)) +
    Math.atan(tC + rhPct) -
    Math.atan(rhPct - 1.676331) +
    0.00391838 * Math.pow(rhPct, 1.5) * Math.atan(0.023101 * rhPct) -
    4.686035;

  return {
    conditionLabel: condition.label,
    temperatureC: tC,
    relativeHumidityPct: rhPct,
    pressureKpa: pKpa,
    saturationVaporPressureKpa: pSatPa / 1000.0,
    vaporPressureKpa: pVPa / 1000.0,
    moistAirDensityKgM3,
    absoluteHumidityGPerKg: wKgPerKg * 1000.0,
    dewPointC,
    wetBulbC,
  };
}

/**
 * Balanco energetico deterministico preliminar:
 * mix fuel-flex (GN/Etanol/Biodiesel/H2) -> HRSG -> chiller de absorcao -> 800 VDC.
 */
export function evaluateGlobalWarmTrigenerationBalance(
  input: GlobalWarmBalanceInput
): GlobalWarmBalanceResult {
  const targetElectricKw = assertRange('targetElectricKw', input.targetElectricKw, 10, 50000);
  const busVoltageVdc = assertRange('busVoltageVdc', input.busVoltageVdc, 48, 2000);
  const etaEl = assertRange('netElectricalEfficiency', input.netElectricalEfficiency, 0.1, 0.65);
  const casingLoss = assertRange('casingLossFraction', input.casingLossFraction, 0, 0.3);
  const hrsgRecovery = assertRange('hrsgRecoveryFraction', input.hrsgRecoveryFraction, 0, 0.9);
  const copSingle = assertRange('absorptionCopSingle', input.absorptionCopSingle, 0.1, 1.1);
  const copDouble = assertRange('absorptionCopDouble', input.absorptionCopDouble, 0.5, 1.8);
  assertMixValid(input.thermalMix);

  const isoBaseline = computePsychrometrics(ISO_3977_REFERENCE);
  const designCondition = computePsychrometrics(input.ambient);

  const densityDropPctVsIso15 =
    (1.0 - designCondition.moistAirDensityKgM3 / isoBaseline.moistAirDensityKgM3) * 100.0;
  const minDensityOversizingFactor =
    isoBaseline.moistAirDensityKgM3 / designCondition.moistAirDensityKgM3;

  const flatRatedNoLossUpTo45CAtSeaLevel =
    designCondition.temperatureC <= 45.0 &&
    designCondition.relativeHumidityPct <= 60.0 &&
    designCondition.pressureKpa >= 101.325;
  const altitudeDeratingActive = designCondition.pressureKpa < 101.325;

  const fuelInputTotalKw = targetElectricKw / etaEl;

  let invLhvSum = 0;
  const fuelFlows: FuelFlowBreakdown[] = FUEL_KEYS.map((key) => {
    const spec = FUEL_SPECS[key];
    const frac = input.thermalMix[key];
    const fuelInputKw = fuelInputTotalKw * frac;
    const massFlowKgPerSec = fuelInputKw / (spec.lhvMjPerKg * 1000.0);
    invLhvSum += frac / spec.lhvMjPerKg;
    return {
      fuel: key,
      thermalFraction: frac,
      lhvMjPerKg: spec.lhvMjPerKg,
      fuelInputKw,
      massFlowKgPerSec,
      massFlowKgPerHour: massFlowKgPerSec * 3600.0,
    };
  });

  const effectiveLhvMixMjPerKg = 1.0 / invLhvSum;
  const exhaustHeatAvailableKw = fuelInputTotalKw * (1.0 - etaEl) * (1.0 - casingLoss);
  const hrsgRecoveredHeatKw = exhaustHeatAvailableKw * hrsgRecovery;

  const absorptionCoolingSingleKw = hrsgRecoveredHeatKw * copSingle;
  const absorptionCoolingDoubleKw = hrsgRecoveredHeatKw * copDouble;
  const kwPerTr = 3.517;

  const condenserRejectSingleKw = hrsgRecoveredHeatKw + absorptionCoolingSingleKw;
  const condenserRejectDoubleKw = hrsgRecoveredHeatKw + absorptionCoolingDoubleKw;

  const wetBulbTowerWarning = designCondition.wetBulbC >= 32.0;
  const flashbackRiskElevated = input.thermalMix.h2 >= 0.25;

  const warnings: string[] = [];
  if (wetBulbTowerWarning) {
    warnings.push(
      `Bulbo umido elevado (${designCondition.wetBulbC.toFixed(2)} C): torre evaporativa convencional nao atinge 29-32 C; exige rejeicao seca/hibrida ou agua de condensacao de alta temperatura.`
    );
  }
  if (altitudeDeratingActive) {
    warnings.push(
      `Derating de altitude ativo (P=${designCondition.pressureKpa.toFixed(2)} kPa < 101.325 kPa): queda de densidade total vs ISO 15C=${densityDropPctVsIso15.toFixed(2)}%.`
    );
  }
  if (designCondition.temperatureC > 45.0) {
    warnings.push(
      `Temperatura ${designCondition.temperatureC.toFixed(1)} C excede a meta Global Warm (45.0 C): derating adicional obrigatorio.`
    );
  }
  if (flashbackRiskElevated) {
    warnings.push(
      `Fracao termica de H2=${(input.thermalMix.h2 * 100).toFixed(1)}% elevada: exige validacao de flashback e NOx em bancada/Cantera.`
    );
  }

  const busNominalCurrentA = (targetElectricKw * 1000.0) / busVoltageVdc;

  return {
    certificationStatus: 'CONCEPTUAL_STUDY_NOT_CERTIFIED',
    scopeTag: 'FUEL_FLEX_GLOBAL_WARM_CONCEPTUAL',
    isoBaseline,
    designCondition,
    densityDropPctVsIso15,
    minDensityOversizingFactor,
    flatRatedNoLossUpTo45CAtSeaLevel,
    altitudeDeratingActive,
    fuelInputTotalKw,
    effectiveLhvMixMjPerKg,
    fuelFlows,
    exhaustHeatAvailableKw,
    hrsgRecoveredHeatKw,
    absorptionCoolingSingleKw,
    absorptionCoolingSingleTr: absorptionCoolingSingleKw / kwPerTr,
    absorptionCoolingDoubleKw,
    absorptionCoolingDoubleTr: absorptionCoolingDoubleKw / kwPerTr,
    condenserRejectSingleKw,
    condenserRejectDoubleKw,
    wetBulbTowerWarning,
    busVoltageVdc,
    busNominalCurrentA,
    busContinuous125CurrentA: busNominalCurrentA * 1.25,
    flashbackRiskElevated,
    warnings,
  };
}

function roundSig6(value: unknown): unknown {
  if (typeof value === 'number') {
    return Number(value.toPrecision(6));
  }
  if (Array.isArray(value)) {
    return value.map(roundSig6);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = roundSig6((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/**
 * Proxy linear de velocidade laminar de chama para triagem preliminar.
 * NAO substitui calculo cinetico em Cantera nem ensaio de queimador.
 */
export function computeFlameSpeedProxyMs(mix: Record<FuelKey, number>): number {
  let speed = 0;
  for (const k of FUEL_KEYS) {
    speed += mix[k] * FUEL_SPECS[k].laminarFlameSpeedRefMs;
  }
  return speed;
}

export function computeMixCostAndRisk(
  mix: Record<FuelKey, number>,
  constraints: SwitchConstraints
): { readonly fuelCostPerHour: number; readonly riskAdjustedObjective: number } {
  const qReqKw = (constraints.targetElectricKw + constraints.auxLoadKw) / constraints.netElectricalEfficiency;
  let fuelCostPerHour = 0;
  let riskTerm = 0;
  for (const k of FUEL_KEYS) {
    const massKgPerHour = ((qReqKw * mix[k]) / (FUEL_SPECS[k].lhvMjPerKg * 1000.0)) * 3600.0;
    fuelCostPerHour += massKgPerHour * constraints.fuelPricePerKg[k];
    riskTerm += constraints.riskWeight[k] * mix[k] * mix[k];
  }
  return {
    fuelCostPerHour,
    riskAdjustedObjective: fuelCostPerHour + constraints.riskLambda * riskTerm,
  };
}

/**
 * Avalia um passo discreto de troca de injetores (Economic MPC + travas de seguranca).
 * Bloqueia Etanol <-> Biodiesel direto sem estado PURGING, limita rampas, exige dwell/histerese
 * e permite override de emergencia em caso de corte de fornecimento ou reserva critica.
 */
export function evaluateFuelFlexSwitchStep(
  current: SwitchState,
  proposedMix: Record<FuelKey, number>,
  constraints: SwitchConstraints
): SwitchStepResult {
  assertMixValid(current.thermalMix);
  assertMixValid(proposedMix);
  const dt = assertRange('dtSeconds', constraints.dtSeconds, 0.05, 600);
  const targetKw = assertRange('targetElectricKw', constraints.targetElectricKw, 10, 50000);
  const auxKw = assertRange('auxLoadKw', constraints.auxLoadKw, 0, 10000);
  const etaEl = assertRange('netElectricalEfficiency', constraints.netElectricalEfficiency, 0.1, 0.65);
  const reqPurge = assertRange('requiredPurgeSeconds', constraints.requiredPurgeSeconds, 0, 600);
  const minDwell = assertRange('minDwellSeconds', constraints.minDwellSeconds, 0, 3600);
  const switchCost = assertRange('switchCostCurrency', constraints.switchCostCurrency, 0, 1e6);
  const hysteresis = assertRange('hysteresisCurrency', constraints.hysteresisCurrency, 0, 1e6);
  const maxFlameSpeed = assertRange(
    'maxLaminarFlameSpeedProxyMs',
    constraints.maxLaminarFlameSpeedProxyMs,
    0.2,
    3.0
  );
  const maxBatKw = assertRange('maxBatterySupportKw', constraints.maxBatterySupportKw, 0, 50000);

  const qReqKw = (targetKw + auxKw) / etaEl;
  const rejectionCodes: FuelFlexErrorCode[] = [];

  // 1. Detect emergency on current supply/reserve
  let currentEmergency = false;
  for (const k of FUEL_KEYS) {
    assertRange(`current.tankEnergyKwh.${k}`, current.tankEnergyKwh[k], 0, 1e9);
    assertRange(`constraints.reserveEnergyKwh.${k}`, constraints.reserveEnergyKwh[k], 0, 1e9);
    assertRange(`constraints.maxAvailableMassFlowKgS.${k}`, constraints.maxAvailableMassFlowKgS[k], 0, 1e4);
    assertRange(`constraints.fuelPricePerKg.${k}`, constraints.fuelPricePerKg[k], 0, 1e6);
    assertRange(`constraints.riskWeight.${k}`, constraints.riskWeight[k], 0, 1e6);

    const curMassKgS = (qReqKw * current.thermalMix[k]) / (FUEL_SPECS[k].lhvMjPerKg * 1000.0);
    if (
      current.thermalMix[k] > 1e-6 &&
      (curMassKgS > constraints.maxAvailableMassFlowKgS[k] ||
        current.tankEnergyKwh[k] <= constraints.reserveEnergyKwh[k])
    ) {
      currentEmergency = true;
    }
  }

  // 2. Hard ramp check
  let rampViolated = false;
  let isSwitchAttempt = false;
  for (const k of FUEL_KEYS) {
    const delta = Math.abs(proposedMix[k] - current.thermalMix[k]);
    if (delta > 1e-6) {
      isSwitchAttempt = true;
    }
    if (delta > FUEL_SPECS[k].maxRampFracPerSec * dt + 1e-9) {
      rampViolated = true;
    }
  }
  if (rampViolated) {
    rejectionCodes.push('RAMP_EXCEEDED');
  }

  // 3. Liquid mutual exclusion & purge state machine (Etanol <-> Biodiesel)
  const propEth = proposedMix.ethanol > 1e-6;
  const propBio = proposedMix.biodiesel > 1e-6;
  if (propEth && propBio) {
    rejectionCodes.push('INCOMPATIBLE_LIQUID_TRANSITION');
  }
  if (current.liquidState === 'ACTIVE_ETHANOL' && propBio) {
    rejectionCodes.push('PURGE_REQUIRED');
  }
  if (current.liquidState === 'ACTIVE_BIODIESEL' && propEth) {
    rejectionCodes.push('PURGE_REQUIRED');
  }
  if (current.liquidState === 'PURGING' && (propEth || propBio)) {
    rejectionCodes.push('PURGE_REQUIRED');
  }

  // 4. H2 flashback proxy check
  const flameSpeedProxyMs = computeFlameSpeedProxyMs(proposedMix);
  if (flameSpeedProxyMs > maxFlameSpeed + 1e-9) {
    rejectionCodes.push('FLASHBACK_LIMIT_EXCEEDED');
  }

  // 5. Supply & tank reserve check for proposed mix
  let deliverableKw = 0;
  const nextTankEnergyKwh: Record<FuelKey, number> = { ...current.tankEnergyKwh };
  for (const k of FUEL_KEYS) {
    const reqMassKgS = (qReqKw * proposedMix[k]) / (FUEL_SPECS[k].lhvMjPerKg * 1000.0);
    const stepEnergyKwh = (qReqKw * proposedMix[k] * dt) / 3600.0;
    if (reqMassKgS > constraints.maxAvailableMassFlowKgS[k] + 1e-9) {
      rejectionCodes.push('SUPPLY_UNAVAILABLE');
    }
    if (current.tankEnergyKwh[k] - stepEnergyKwh < constraints.reserveEnergyKwh[k] - 1e-9) {
      if (proposedMix[k] > 1e-6) {
        rejectionCodes.push('RESERVE_DEPLETED');
      }
    }
    const cappedMassKgS = Math.min(reqMassKgS, constraints.maxAvailableMassFlowKgS[k]);
    deliverableKw += cappedMassKgS * FUEL_SPECS[k].lhvMjPerKg * 1000.0 * etaEl;
    nextTankEnergyKwh[k] = Math.max(0, current.tankEnergyKwh[k] - stepEnergyKwh);
  }

  const powerDeficitKw = Math.max(0, targetKw + auxKw - deliverableKw);
  if (powerDeficitKw > maxBatKw + 1e-9) {
    rejectionCodes.push('POWER_BALANCE_FAILED');
  }

  // 6. Economic dwell + hysteresis (bypassed only on emergency)
  const curEval = computeMixCostAndRisk(current.thermalMix, constraints);
  const nextEval = computeMixCostAndRisk(proposedMix, constraints);
  if (isSwitchAttempt && !currentEmergency) {
    if (current.activeSeconds < minDwell) {
      rejectionCodes.push('DWELL_TIME_NOT_MET');
    }
    const projectedSaving = ((curEval.riskAdjustedObjective - nextEval.riskAdjustedObjective) * dt) / 3600.0;
    if (projectedSaving <= switchCost + hysteresis) {
      rejectionCodes.push('HYSTERESIS_NOT_MET');
    }
  }

  const uniqueCodes = Array.from(new Set(rejectionCodes));
  const accepted = uniqueCodes.length === 0;

  let nextLiquidState: LiquidState = current.liquidState;
  let nextPurgeRemaining = current.purgeRemainingSeconds;
  if (accepted) {
    if (propEth) {
      nextLiquidState = 'ACTIVE_ETHANOL';
      nextPurgeRemaining = 0;
    } else if (propBio) {
      nextLiquidState = 'ACTIVE_BIODIESEL';
      nextPurgeRemaining = 0;
    } else if (current.liquidState === 'ACTIVE_ETHANOL' || current.liquidState === 'ACTIVE_BIODIESEL') {
      nextLiquidState = 'PURGING';
      nextPurgeRemaining = reqPurge;
    } else if (current.liquidState === 'PURGING') {
      const rem = Math.max(0, current.purgeRemainingSeconds - dt);
      nextPurgeRemaining = rem;
      nextLiquidState = rem <= 0 ? 'NONE' : 'PURGING';
    } else {
      nextLiquidState = 'NONE';
      nextPurgeRemaining = 0;
    }
  }

  const nextState: SwitchState = accepted
    ? {
        thermalMix: { ...proposedMix },
        liquidState: nextLiquidState,
        activeSeconds: isSwitchAttempt ? dt : current.activeSeconds + dt,
        purgeRemainingSeconds: nextPurgeRemaining,
        tankEnergyKwh: nextTankEnergyKwh,
      }
    : current;

  const payloadObj = {
    accepted,
    batterySupportKw: accepted ? powerDeficitKw : 0,
    certificationStatus: 'CONCEPTUAL_STUDY_NOT_CERTIFIED',
    effectiveCostCurrentPerHour: curEval.fuelCostPerHour,
    effectiveCostNextPerHour: nextEval.fuelCostPerHour,
    emergencyOverride: currentEmergency,
    flameSpeedProxyMs,
    nextLiquidState: nextState.liquidState,
    nextThermalMix: nextState.thermalMix,
    rejectionCodes: uniqueCodes,
  };

  return {
    certificationStatus: 'CONCEPTUAL_STUDY_NOT_CERTIFIED',
    accepted,
    emergencyOverride: currentEmergency,
    rejectionCodes: uniqueCodes,
    nextState,
    batterySupportKw: accepted ? powerDeficitKw : 0,
    effectiveCostCurrentPerHour: curEval.fuelCostPerHour,
    effectiveCostNextPerHour: nextEval.fuelCostPerHour,
    riskAdjustedObjectiveCurrent: curEval.riskAdjustedObjective,
    riskAdjustedObjectiveNext: nextEval.riskAdjustedObjective,
    flameSpeedProxyMs,
    canonicalPayload: JSON.stringify(roundSig6(payloadObj)),
  };
}
