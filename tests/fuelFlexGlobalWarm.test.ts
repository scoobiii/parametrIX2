import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  FUEL_SPECS,
  FuelFlexValidationError,
  GLOBAL_WARM_TARGET,
  ISO_3977_REFERENCE,
  computeFlameSpeedProxyMs,
  computePsychrometrics,
  evaluateFuelFlexSwitchStep,
  evaluateGlobalWarmTrigenerationBalance,
  type FuelKey,
  type SwitchConstraints,
  type SwitchState,
} from '../src/kernel/fuelFlexGlobalWarm';
import { validateAeroBliskToolArgs } from '../src/server/mcpJsonRpcSchema';

function makeBaseConstraints(overrides: Partial<SwitchConstraints> = {}): SwitchConstraints {
  return {
    targetElectricKw: 1000,
    auxLoadKw: 80,
    netElectricalEfficiency: 0.3,
    dtSeconds: 10,
    requiredPurgeSeconds: 30,
    minDwellSeconds: 60,
    switchCostCurrency: 2.0,
    hysteresisCurrency: 1.0,
    reserveEnergyKwh: { gn: 0, ethanol: 100, biodiesel: 100, h2: 50 },
    maxAvailableMassFlowKgS: { gn: 0.2, ethanol: 0.3, biodiesel: 0.2, h2: 0.05 },
    fuelPricePerKg: { gn: 5.0, ethanol: 4.0, biodiesel: 6.0, h2: 20.0 },
    riskWeight: { gn: 10, ethanol: 10, biodiesel: 10, h2: 10 },
    riskLambda: 1.0,
    maxLaminarFlameSpeedProxyMs: 1.0,
    maxBatterySupportKw: 1200,
    ...overrides,
  };
}

function makeState(
  mix: Record<FuelKey, number>,
  liquidState: SwitchState['liquidState'] = 'NONE',
  activeSeconds = 120,
  purgeRemainingSeconds = 0
): SwitchState {
  return {
    thermalMix: mix,
    liquidState,
    activeSeconds,
    purgeRemainingSeconds,
    tankEnergyKwh: { gn: 50000, ethanol: 50000, biodiesel: 50000, h2: 50000 },
  };
}

describe('fuelFlexGlobalWarm', () => {
  it('calculates real psychrometrics for ISO 3977-2 (15C/60%) vs Global Warm (45C/60% 0m and 800m)', () => {
    const iso15 = computePsychrometrics(ISO_3977_REFERENCE);
    const warm45 = computePsychrometrics(GLOBAL_WARM_TARGET);
    const warm45_800m = computePsychrometrics({
      label: 'GLOBAL_WARM_45C_60RH_800M',
      temperatureC: 45,
      relativeHumidityPct: 60,
      pressureKpa: 92.1,
    });

    expect(iso15.moistAirDensityKgM3).toBeCloseTo(1.2203, 3);
    expect(iso15.wetBulbC).toBeCloseTo(10.52, 1);
    expect(warm45.moistAirDensityKgM3).toBeCloseTo(1.0857, 3);
    expect(warm45.absoluteHumidityGPerKg).toBeCloseTo(37.45, 1);
    expect(warm45.dewPointC).toBeCloseTo(35.43, 1);
    expect(warm45.wetBulbC).toBeCloseTo(37.47, 1);
    expect(warm45_800m.moistAirDensityKgM3).toBeCloseTo(0.9846, 3);
  });

  it('computes pure fuel flows, trigeneration, condenser rejection, and 800 VDC bus currents', () => {
    const pureCases: Array<[FuelKey, number]> = [
      ['gn', 240.0],
      ['ethanol', 483.9],
      ['biodiesel', 322.6],
      ['h2', 100.0],
    ];

    for (const [fuel, expectedKgH] of pureCases) {
      const mix: Record<FuelKey, number> = { gn: 0, ethanol: 0, biodiesel: 0, h2: 0 };
      mix[fuel] = 1;
      const res = evaluateGlobalWarmTrigenerationBalance({
        targetElectricKw: 1000,
        busVoltageVdc: 800,
        netElectricalEfficiency: 0.3,
        casingLossFraction: 0.1,
        hrsgRecoveryFraction: 0.7,
        absorptionCopSingle: 0.7,
        absorptionCopDouble: 1.2,
        ambient: GLOBAL_WARM_TARGET,
        thermalMix: mix,
      });

      expect(res.certificationStatus).toBe('CONCEPTUAL_STUDY_NOT_CERTIFIED');
      expect(res.flatRatedNoLossUpTo45CAtSeaLevel).toBe(false);
      expect(res.altitudeDeratingActive).toBe(false);
      expect(res.densityDropPctVsIso15).toBeCloseTo(11.03, 1);
      expect(res.minDensityOversizingFactor).toBeCloseTo(1.124, 3);
      expect(res.effectiveLhvMixMjPerKg).toBeCloseTo(FUEL_SPECS[fuel].lhvMjPerKg, 6);
      const flow = res.fuelFlows.find((f) => f.fuel === fuel)!;
      expect(flow.massFlowKgPerHour).toBeCloseTo(expectedKgH, 1);
      expect(res.hrsgRecoveredHeatKw).toBeCloseTo(1470.0, 1);
      expect(res.absorptionCoolingSingleKw).toBeCloseTo(1029.0, 1);
      expect(res.absorptionCoolingDoubleKw).toBeCloseTo(1764.0, 1);
      expect(res.condenserRejectSingleKw).toBeCloseTo(2499.0, 1);
      expect(res.wetBulbTowerWarning).toBe(true);
      expect(res.busNominalCurrentA).toBeCloseTo(1250.0, 4);
      expect(res.busContinuous125CurrentA).toBeCloseTo(1562.5, 4);
      expect(res.flashbackRiskElevated).toBe(fuel === 'h2');
    }
  });

  it('flags altitude derating and >45C warnings explicitly', () => {
    const res = evaluateGlobalWarmTrigenerationBalance({
      targetElectricKw: 1000,
      busVoltageVdc: 800,
      netElectricalEfficiency: 0.3,
      casingLossFraction: 0.1,
      hrsgRecoveryFraction: 0.7,
      absorptionCopSingle: 0.7,
      absorptionCopDouble: 1.2,
      ambient: {
        label: 'WARM_48C_800M',
        temperatureC: 48,
        relativeHumidityPct: 60,
        pressureKpa: 92.1,
      },
      thermalMix: { gn: 0.8, ethanol: 0.2, biodiesel: 0, h2: 0 },
    });

    expect(res.flatRatedNoLossUpTo45CAtSeaLevel).toBe(false);
    expect(res.altitudeDeratingActive).toBe(true);
    expect(res.warnings.some((w) => w.includes('altitude'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('45.0 C'))).toBe(true);
  });

  it('fails closed on NaN, out-of-range inputs, and thermal mix sum != 1', () => {
    expect(() =>
      computePsychrometrics({ label: 'BAD', temperatureC: Number.NaN, relativeHumidityPct: 60, pressureKpa: 101.325 })
    ).toThrow(FuelFlexValidationError);
    expect(() =>
      computePsychrometrics({ label: 'BAD', temperatureC: 80, relativeHumidityPct: 60, pressureKpa: 101.325 })
    ).toThrow(FuelFlexValidationError);
    expect(() =>
      evaluateGlobalWarmTrigenerationBalance({
        targetElectricKw: 1000,
        busVoltageVdc: 800,
        netElectricalEfficiency: 0.3,
        casingLossFraction: 0.1,
        hrsgRecoveryFraction: 0.7,
        absorptionCopSingle: 0.7,
        absorptionCopDouble: 1.2,
        ambient: GLOBAL_WARM_TARGET,
        thermalMix: { gn: 0.5, ethanol: 0.2, biodiesel: 0, h2: 0 },
      })
    ).toThrowError(/MIX_SUM_INVALID|Soma das fracoes/);
  });

  it('enforces ramp, mutual exclusion, purge, dwell, hysteresis, and flashback proxy', () => {
    const constraints = makeBaseConstraints({ dtSeconds: 10, minDwellSeconds: 60 });

    // Dwell + hysteresis block premature switch
    const stayState = makeState({ gn: 1, ethanol: 0, biodiesel: 0, h2: 0 }, 'NONE', 10);
    const smallShift = evaluateFuelFlexSwitchStep(
      stayState,
      { gn: 0.9, ethanol: 0.1, biodiesel: 0, h2: 0 },
      constraints
    );
    expect(smallShift.accepted).toBe(false);
    expect(smallShift.rejectionCodes).toContain('DWELL_TIME_NOT_MET');
    expect(smallShift.rejectionCodes).toContain('HYSTERESIS_NOT_MET');

    // Incompatible Ethanol + Biodiesel simultaneously & direct Biodiesel from Ethanol
    const ethState = makeState({ gn: 0, ethanol: 1, biodiesel: 0, h2: 0 }, 'ACTIVE_ETHANOL', 120);
    const directBio = evaluateFuelFlexSwitchStep(
      ethState,
      { gn: 0.5, ethanol: 0.2, biodiesel: 0.3, h2: 0 },
      constraints
    );
    expect(directBio.accepted).toBe(false);
    expect(directBio.rejectionCodes).toContain('INCOMPATIBLE_LIQUID_TRANSITION');
    expect(directBio.rejectionCodes).toContain('PURGE_REQUIRED');
    expect(directBio.rejectionCodes).toContain('RAMP_EXCEEDED');

    // H2 flashback proxy violation
    const h2State = makeState({ gn: 0.75, ethanol: 0, biodiesel: 0, h2: 0.25 }, 'NONE', 120);
    const flashbackTry = evaluateFuelFlexSwitchStep(
      h2State,
      { gn: 0.7, ethanol: 0, biodiesel: 0, h2: 0.3 },
      constraints
    );
    expect(computeFlameSpeedProxyMs({ gn: 0.7, ethanol: 0, biodiesel: 0, h2: 0.3 })).toBeGreaterThan(1.0);
    expect(flashbackTry.accepted).toBe(false);
    expect(flashbackTry.rejectionCodes).toContain('FLASHBACK_LIMIT_EXCEEDED');
  });

  it('handles supply shock emergency override with UPS buffer and produces deterministic SHA-256', () => {
    const shockConstraints = makeBaseConstraints({
      maxAvailableMassFlowKgS: { gn: 0.0, ethanol: 0.3, biodiesel: 0.2, h2: 0.05 },
      fuelPricePerKg: { gn: 50.0, ethanol: 3.0, biodiesel: 6.0, h2: 20.0 },
    });
    const curState = makeState({ gn: 0.5, ethanol: 0.5, biodiesel: 0, h2: 0 }, 'ACTIVE_ETHANOL', 5);
    const nextMix: Record<FuelKey, number> = { gn: 0.0, ethanol: 1.0, biodiesel: 0, h2: 0 };

    const run1 = evaluateFuelFlexSwitchStep(curState, nextMix, shockConstraints);
    const run2 = evaluateFuelFlexSwitchStep(curState, nextMix, shockConstraints);

    expect(run1.emergencyOverride).toBe(true);
    expect(run1.accepted).toBe(true);
    expect(run1.batterySupportKw).toBeCloseTo(0, 6);
    expect(run1.canonicalPayload).toBe(run2.canonicalPayload);

    const sha1 = crypto.createHash('sha256').update(run1.canonicalPayload).digest('hex');
    const sha2 = crypto.createHash('sha256').update(run2.canonicalPayload).digest('hex');
    expect(sha1).toBe(sha2);
  });

  it('progresses liquid purge state cleanly to NONE and rejects ethanol during PURGING', () => {
    const ethState = makeState({ gn: 0.5, ethanol: 0.5, biodiesel: 0, h2: 0 }, 'ACTIVE_ETHANOL', 120);
    const toGasConstraints = makeBaseConstraints({
      dtSeconds: 20,
      requiredPurgeSeconds: 30,
      switchCostCurrency: 0,
      hysteresisCurrency: 0,
      fuelPricePerKg: { gn: 1.0, ethanol: 20.0, biodiesel: 20.0, h2: 30.0 },
    });

    const step1 = evaluateFuelFlexSwitchStep(
      ethState,
      { gn: 1.0, ethanol: 0, biodiesel: 0, h2: 0 },
      toGasConstraints
    );
    expect(step1.accepted).toBe(true);
    expect(step1.nextState.liquidState).toBe('PURGING');
    expect(step1.nextState.purgeRemainingSeconds).toBe(30);

    // Reject liquid restart during PURGING
    const blocked = evaluateFuelFlexSwitchStep(
      step1.nextState,
      { gn: 0.8, ethanol: 0.2, biodiesel: 0, h2: 0 },
      toGasConstraints
    );
    expect(blocked.accepted).toBe(false);
    expect(blocked.rejectionCodes).toContain('PURGE_REQUIRED');

    // Keep gas running until purge finishes (30 -> 10 -> 0/NONE)
    const step2 = evaluateFuelFlexSwitchStep(
      step1.nextState,
      { gn: 1.0, ethanol: 0, biodiesel: 0, h2: 0 },
      toGasConstraints
    );
    expect(step2.nextState.liquidState).toBe('PURGING');
    const step3 = evaluateFuelFlexSwitchStep(
      step2.nextState,
      { gn: 1.0, ethanol: 0, biodiesel: 0, h2: 0 },
      toGasConstraints
    );
    expect(step3.nextState.liquidState).toBe('NONE');
    expect(step3.nextState.purgeRemainingSeconds).toBe(0);
  });

  it('preserves existing CAD_ONLY phase lock on MCP aero handler schema', () => {
    const blocked = validateAeroBliskToolArgs({
      phaseLock: 'CAM_CNC',
      allowPresets: false,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.code).toBe(-32002);
    }
  });
});
