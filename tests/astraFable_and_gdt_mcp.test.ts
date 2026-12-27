import { describe, expect, it, vi } from 'vitest';
import {
  ASTRA_FABLE_DESIGN_BRIEF,
  buildAstraFableAgentInstruction,
  formatAgentMcpToolSynthesis,
  isAstraFableGenerativePrompt,
} from '../src/kernel/astraFableDoctrine';
import { buildNurbsSurfaceFromParams, tessellateNurbsSurface } from '../src/kernel/nurbs';
import { generateCamToolpath } from '../src/kernel/camRobotics';
import { resolvePartEngineeringProfile } from '../src/kernel/componentClassifier';
import { buildFeaComparisonReport, evaluateStructuralFea } from '../src/kernel/structuralFea';
import { computeScoobiiiVucProof } from '../src/kernel/scoobiiiVuc';
import {
  MCP_TOOLS_CATALOG,
  executeMcpToolCall,
  type McpRuntimeContext,
} from '../src/kernel/mcpServer';
import type {
  CamSettings,
  FeaSettings,
  LayerToleranceSpec,
  ParametricDesignParams,
  ViewportDisplayState,
} from '../src/types/cad';

function buildMcpTestContext(overrides?: Partial<McpRuntimeContext>): {
  ctx: McpRuntimeContext;
  onUpdateDesignParams: ReturnType<typeof vi.fn>;
  onUpdateLayerTolerance: ReturnType<typeof vi.fn>;
} {
  const designParams: ParametricDesignParams = {
    preset: 'shell',
    spanX: 200,
    spanY: 160,
    archHeight: 50,
    waveAmplitude: 14,
    twistDeg: 10,
    thicknessMm: 6,
    uDivisions: 24,
    vDivisions: 24,
    ribCountU: 4,
    ribCountV: 3,
    ribHeightMm: 14,
    attractorStrength: 0.4,
  };
  const feaSettings: FeaSettings = {
    loadNewtons: 4500,
    supportMode: 'edge-clamped',
    loadPattern: 'center-point',
    targetSafetyFactor: 2.0,
  };
  const camSettings: CamSettings = {
    machineType: 'cnc-5axis',
    strategy: 'isoparm',
    toolId: 'tool-ball-8',
    stepoverPct: 24,
    stepdownMm: 2,
    stockMarginMm: 0.5,
    safeZMm: 25,
    cutSpeedMultiplier: 1.0,
    postFormat: 'fanuc-nc',
  };
  const surface = buildNurbsSurfaceFromParams(designParams);
  const meshData = tessellateNurbsSurface(surface, 4, 3, 14);
  const toolpath = generateCamToolpath(surface, meshData, camSettings);
  const partProfile = resolvePartEngineeringProfile({ preset: 'shell' });
  const feaResult = evaluateStructuralFea(
    surface,
    meshData,
    designParams,
    'aluminum',
    feaSettings,
    'all',
    partProfile
  );
  const scoobiiiProof = computeScoobiiiVucProof({
    surface,
    meshData,
    designParams,
    materialFinish: 'aluminum',
    feaSettings,
    feaResult,
    partProfile,
    featureOps: [],
  });
  const display: ViewportDisplayState = {
    mode: 'solid',
    materialFinish: 'aluminum',
    showIsocurves: true,
    showControlCage: false,
    showBimRibs: true,
    showToolpath: false,
    showMachine: false,
    showImportedOverlay: true,
    cameraPreset: 'isometric',
    cameraTrigger: 0,
    fitViewTrigger: 0,
    isolationTarget: 'all',
    stressComparisonView: 'current',
    explodeFactor: 0,
    autoRotate: false,
    sectionEnabled: false,
    sectionAxis: 'y',
    sectionFlipped: false,
    sectionRatio: 0.5,
    selectedComponentId: null,
    hiddenComponentIds: [],
    componentMaterials: {},
    componentRotations: {},
    assemblyRotationDeg: [0, 0, 0],
    perComponentPbr: false,
    transformMode: 'none',
  };

  const onUpdateDesignParams = vi.fn();
  const onUpdateLayerTolerance = vi.fn();

  const ctx: McpRuntimeContext = {
    designParams,
    surface,
    meshData,
    camSettings,
    toolpath,
    display,
    feaSettings,
    feaResult,
    feaComparison: null,
    activeSegment: 'arquitetura-bim',
    partProfile,
    components: [
      {
        id: 'COMP-1',
        name: 'Coroa Superior',
        family: 'Coroa',
        subFamily: 'Mesa CNC',
        maskColorHex: '#a855f7',
        inferredMaterial: 'aluminum',
        center: [0, 20, 0],
        size: [80, 20, 40],
        triangleCount: 120,
        sourceLayer: 'CROWN',
      },
    ],
    featureOps: [],
    scoobiiiProof,
    sessionSeconds: 120,
    deliverables: [],
    onUpdateDesignParams,
    onUpdateDisplay: vi.fn(),
    onUpdateCamSettings: vi.fn(),
    onSetSegment: vi.fn(),
    onUpdatePartProfile: vi.fn(),
    onAddFeatureOp: vi.fn((op) => ({ ...op, id: 'feat-1', createdAt: '00:00:00' })),
    onRunFea: vi.fn(() => feaResult),
    onGenerateOptimizedGeometry: vi.fn(() =>
      buildFeaComparisonReport(feaResult, feaResult, designParams, designParams, 'Mock opt', partProfile)
    ),
    onExportFormat: vi.fn((fmt) => `model.${fmt}`),
    onRegisterAndRunPlugin: vi.fn(),
    onUpdateLayerTolerance,
    ...overrides,
  };

  return { ctx, onUpdateDesignParams, onUpdateLayerTolerance };
}

describe('astraFableDoctrine helpers', () => {
  it('exposes the engineering loop brief and classifies generative prompts cleanly', () => {
    expect(ASTRA_FABLE_DESIGN_BRIEF.name).toContain('Astra/Fable');
    expect(buildAstraFableAgentInstruction('Rotor aeroespacial')).toContain('Rotor aeroespacial');
    expect(buildAstraFableAgentInstruction('   ')).toContain('não informado');

    expect(isAstraFableGenerativePrompt('crie algo incrivel e profissional como se fosse o Astra ou Fable')).toBe(true);
    expect(isAstraFableGenerativePrompt('qual é a massa atual?')).toBe(false);
    expect(isAstraFableGenerativePrompt('   ')).toBe(false);
  });

  it('formats deterministic syntheses across ok, error, tool payloads, and minimal contexts', () => {
    const okSummary = formatAgentMcpToolSynthesis({
      userMessage: 'Projetar asa modular leve',
      executedToolCalls: [
        {
          name: 'cad_set_parametric_params',
          args: { thicknessMm: 7 },
          status: 'ok',
          summary: JSON.stringify({ status: 'Parâmetros aplicados' }),
        },
        {
          name: 'cad_run_structural_fea',
          args: {},
          status: 'ok',
          summary: JSON.stringify({
            safetyFactor: 3.1,
            maxStressMpa: 95.5,
            maxDeflectionMm: 0.25,
            totalMassKg: 1.4,
            status: 'seguro',
          }),
        },
        {
          name: 'cad_run_structural_fea',
          args: {},
          status: 'ok',
          summary: JSON.stringify({
            safetyFactor: 3.1,
            status: 'seguro',
          }),
        },
        {
          name: 'cad_optimize_surface_curvature',
          args: {},
          status: 'ok',
          summary: JSON.stringify({ engineeringRationale: 'Redução de 18% mantendo rigidez' }),
        },
        {
          name: 'cad_set_layer_tolerances',
          args: {},
          status: 'ok',
          summary: JSON.stringify({
            isoStandardLabel: 'f (Fina)',
            overallStatus: 'conforme',
            passCount: 2,
            totalLayers: 2,
          }),
        },
        {
          name: 'cad_set_layer_tolerances',
          args: {},
          status: 'ok',
          summary: JSON.stringify({
            isoStandardLabel: 'm (Média)',
          }),
        },
        { name: 'cad_get_scoobiii_vuc_proof', args: {}, status: 'ok', summary: '{"allPassed":true}' },
        { name: 'cad_detect_part_context', args: {}, status: 'ok', summary: 'non-json-summary' },
      ],
      cadContext: {
        activeSegment: 'aeroespacial',
        partName: 'Asa Delta',
        safetyFactor: 2.35,
        maxStressMpa: 120.4,
        maxDeflectionMm: 0.42,
        totalMassKg: 1.85,
        status: 'conforme',
      },
    });
    expect(okSummary).toContain('PASS');
    expect(okSummary).toContain('Asa Delta');
    expect(okSummary).toContain('FS: 3.10');
    expect(okSummary).toContain('Redução de 18%');
    expect(okSummary).toContain('f (Fina)');

    const failAndMinimalSummary = formatAgentMcpToolSynthesis({
      userMessage: '',
      executedToolCalls: [
        { name: 'cad_set_layer_tolerances', args: {}, status: 'error', summary: 'Falha GD&T' },
      ],
      cadContext: {
        surfaceName: 'Casca Base',
        safetyFactor: 1.1,
      },
    });
    expect(failAndMinimalSummary).toContain('FAIL');
    expect(failAndMinimalSummary).toContain('UNVERIFIED / PENDENTE');
    expect(failAndMinimalSummary).toContain('Casca Base');
    expect(failAndMinimalSummary).toContain('não avaliado');

    const lowSfNoErrSummary = formatAgentMcpToolSynthesis({
      userMessage: 'Testar baixa rigidez',
      executedToolCalls: [],
      cadContext: {
        maxStressMpa: 300,
        safetyFactor: 1.2,
      },
    });
    expect(lowSfNoErrSummary).toContain('ajuste espessura/nervuras');

    const stressOnlySummary = formatAgentMcpToolSynthesis({
      userMessage: 'Somente tensão',
      executedToolCalls: [],
      cadContext: {
        maxStressMpa: 210,
      },
    });
    expect(stressOnlySummary).toContain('FS: —');

    const noCadMetricsSummary = formatAgentMcpToolSynthesis({
      userMessage: 'Sem métricas',
      executedToolCalls: [],
    });
    expect(noCadMetricsSummary).toContain('Modelo Paramétrico Ativo');
    expect(noCadMetricsSummary).not.toContain('Métricas Estruturais e Gate VUC');
  });
});

describe('MCP curvature & layer tolerance tools', () => {
  it('registers cad_optimize_surface_curvature and cad_set_layer_tolerances in catalog', () => {
    const names = MCP_TOOLS_CATALOG.map((t) => t.name);
    expect(names).toContain('cad_optimize_surface_curvature');
    expect(names).toContain('cad_set_layer_tolerances');
  });

  it('executes cad_optimize_surface_curvature with applyChanges true and false', () => {
    const { ctx, onUpdateDesignParams } = buildMcpTestContext();
    const resApply = executeMcpToolCall('cad_optimize_surface_curvature', {}, ctx);
    expect(resApply.status).toBe('ok');
    expect(onUpdateDesignParams).toHaveBeenCalledTimes(1);
    const applyPayload = JSON.parse(resApply.responseJson).result.content[0].text;
    expect(applyPayload).toContain('"appliedChanges": true');

    const resPreview = executeMcpToolCall(
      'cad_optimize_surface_curvature',
      { applyChanges: false },
      ctx
    );
    expect(resPreview.status).toBe('ok');
    expect(onUpdateDesignParams).toHaveBeenCalledTimes(1);
    const previewPayload = JSON.parse(resPreview.responseJson).result.content[0].text;
    expect(previewPayload).toContain('"appliedChanges": false');
  });

  it('executes cad_set_layer_tolerances across ISO classes, custom tolerance, layer matching, creation, and fallbacks', () => {
    const existingSpecs: LayerToleranceSpec[] = [
      {
        layerName: 'CROWN',
        toleranceClass: 'm',
        linearToleranceMm: 0.15,
        profileToleranceMm: 0.25,
        flatnessMm: 0.15,
        criticalGdtSymbol: 'profile',
        enabled: true,
      },
      {
        layerName: 'BIM_IFCBEAM_U',
        toleranceClass: 'c',
        linearToleranceMm: 0.4,
        profileToleranceMm: 0.65,
        flatnessMm: 0.4,
        criticalGdtSymbol: 'flatness',
        enabled: true,
      },
    ];
    const { ctx, onUpdateLayerTolerance } = buildMcpTestContext({
      layerToleranceSpecs: existingSpecs,
    });

    // 1. Valid ISO classes f / m / c / v on matching layer
    for (const cls of ['f', 'm', 'c', 'v'] as const) {
      const log = executeMcpToolCall(
        'cad_set_layer_tolerances',
        { layerName: 'crown', isoClass: cls },
        ctx
      );
      expect(log.status).toBe('ok');
      const data = JSON.parse(JSON.parse(log.responseJson).result.content[0].text);
      expect(data.appliedClass).toBe(cls);
      expect(data.targetedLayer).toBe('crown');
      expect(data.updatedLayersCount).toBe(1);
    }
    expect(onUpdateLayerTolerance).toHaveBeenCalled();

    // 2. Substring match + custom tolerance without valid isoClass (clamped min & max)
    const customLow = executeMcpToolCall(
      'cad_set_layer_tolerances',
      { layerName: 'IFC', isoClass: 'invalid', gdtToleranceMm: 0.001 },
      ctx
    );
    expect(customLow.status).toBe('ok');
    const customLowData = JSON.parse(JSON.parse(customLow.responseJson).result.content[0].text);
    expect(customLowData.appliedClass).toBe('custom');
    expect(customLowData.gdtToleranceMm).toBe(0.01);

    const customHigh = executeMcpToolCall(
      'cad_set_layer_tolerances',
      { isoClass: 'm', gdtToleranceMm: 10 },
      ctx
    );
    expect(customHigh.status).toBe('ok');
    const customHighData = JSON.parse(JSON.parse(customHigh.responseJson).result.content[0].text);
    expect(customHighData.appliedClass).toBe('m');
    expect(customHighData.gdtToleranceMm).toBe(2.0);
    expect(customHighData.targetedLayer).toBe('all');

    // 3. Creating a brand-new layer when layerName does not match any existing layer (ISO & custom tol)
    const createdLayer = executeMcpToolCall(
      'cad_set_layer_tolerances',
      { layerName: 'BLADE_TIP_NEW', isoClass: 'f' },
      ctx
    );
    expect(createdLayer.status).toBe('ok');
    const createdData = JSON.parse(JSON.parse(createdLayer.responseJson).result.content[0].text);
    expect(createdData.updatedLayersCount).toBe(1);
    expect(createdData.results.some((r: { layerName: string }) => r.layerName === 'BLADE_TIP_NEW')).toBe(true);

    const createdCustomLayer = executeMcpToolCall(
      'cad_set_layer_tolerances',
      { layerName: 'BLADE_TIP_CUSTOM', gdtToleranceMm: 0.12 },
      ctx
    );
    expect(createdCustomLayer.status).toBe('ok');
    const customCreatedData = JSON.parse(
      JSON.parse(createdCustomLayer.responseJson).result.content[0].text
    );
    expect(customCreatedData.appliedClass).toBe('custom');
    expect(customCreatedData.gdtToleranceMm).toBe(0.12);

    // 4. Fallback when layerToleranceSpecs & callback are omitted across aeroespacial, medico, and other segments
    const { ctx: aeroCtx } = buildMcpTestContext({
      layerToleranceSpecs: [],
      onUpdateLayerTolerance: undefined,
      partProfile: resolvePartEngineeringProfile({ preset: 'impeller' }),
    });
    const aeroLog = executeMcpToolCall('cad_set_layer_tolerances', {}, aeroCtx);
    expect(aeroLog.status).toBe('ok');
    const aeroData = JSON.parse(JSON.parse(aeroLog.responseJson).result.content[0].text);
    expect(aeroData.appliedClass).toBe('f');

    const { ctx: medCtx } = buildMcpTestContext({
      layerToleranceSpecs: undefined,
      onUpdateLayerTolerance: undefined,
      partProfile: {
        ...resolvePartEngineeringProfile({ preset: 'shell' }),
        segment: 'medico',
      },
    });
    const medLog = executeMcpToolCall('cad_set_layer_tolerances', {}, medCtx);
    expect(medLog.status).toBe('ok');
    expect(JSON.parse(JSON.parse(medLog.responseJson).result.content[0].text).appliedClass).toBe('f');

    const { ctx: defaultCtx } = buildMcpTestContext({
      layerToleranceSpecs: undefined,
      onUpdateLayerTolerance: undefined,
    });
    const defLog = executeMcpToolCall('cad_set_layer_tolerances', {}, defaultCtx);
    expect(defLog.status).toBe('ok');
    expect(JSON.parse(JSON.parse(defLog.responseJson).result.content[0].text).appliedClass).toBe('m');
  });
});
