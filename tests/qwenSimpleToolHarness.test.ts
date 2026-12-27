import { describe, expect, it } from 'vitest';
import {
  HARNESS_OPTIONAL_API_PROVIDERS,
  SIMPLE_TOOL_SCHEMAS,
  compileQwenDispatchPacket,
  executeQwenSimpleToolHarness,
  listHarnessDynamicProjects,
  matchDynamicProjectFromPrompt,
  parseHarnessDemandInput,
  resolveLayerTargetTab,
  type HarnessLiveWorkspaceContext,
} from '../src/kernel/qwenSimpleToolHarness';

const baseContext: HarnessLiveWorkspaceContext = {
  activeProjectId: 'preset-cnc-flange',
  activeProjectTitle: 'Flange CNC M8',
  segment: 'industrial-cnc',
  partName: 'Flange ISO 2768',
  triangleCount: 2048,
  volumeCm3: 54.2,
  safetyFactor: 2.8,
  maxStressMpa: 41.5,
  co2TotalKg: 1.85,
  machineType: 'cnc-5axis',
  batchQty: 12,
  marginPct: 30,
  taxRegime: 'presumido',
  parametrixPriceUnitBrl: 450,
  vucHash: 'VUC-TEST-1234567890ABCDEF',
};

describe('Qwen 0.5B + SimpleTool Harness Kernel', () => {
  it('expõe schemas SimpleTool comprimidos (4-6x), Qwen Local, Gemini Auth Google e LLM API Keys', () => {
    expect(HARNESS_OPTIONAL_API_PROVIDERS[0]?.id).toBe('local-llm');
    expect(HARNESS_OPTIONAL_API_PROVIDERS[0]?.kind).toBe('embedded');
    expect(HARNESS_OPTIONAL_API_PROVIDERS.find((p) => p.id === 'qwen')?.category).toBe('qwen-local');
    expect(HARNESS_OPTIONAL_API_PROVIDERS.find((p) => p.id === 'gemini')?.category).toBe(
      'gemini-google-auth'
    );
    expect(
      HARNESS_OPTIONAL_API_PROVIDERS.filter((p) => p.category === 'llm-api-key').map((p) => p.id)
    ).toEqual(expect.arrayContaining(['openai', 'claude', 'deepseek', 'grok']));
    expect(SIMPLE_TOOL_SCHEMAS.length).toBe(7);
    for (const s of SIMPLE_TOOL_SCHEMAS) {
      expect(s.argSlots.length).toBeLessThanOrEqual(6);
      expect(s.rawSchemaChars / s.compressedSchemaChars).toBeGreaterThanOrEqual(4);
    }
  });

  it('mapeia corretamente todas as camadas para abas alvo', () => {
    expect(resolveLayerTargetTab('cad')).toBe('viewport');
    expect(resolveLayerTargetTab('cae')).toBe('sustainability');
    expect(resolveLayerTargetTab('cam')).toBe('cam');
    expect(resolveLayerTargetTab('erp')).toBe('ecosystem');
    expect(resolveLayerTargetTab('studio')).toBe('media-studio');
  });

  it('mescla projetos SQLite dinâmicos com presets ParametrIX', () => {
    const merged = listHarnessDynamicProjects([
      { id: 'sql-1', name: 'Turbina Hidráulica Custom', segment: 'aeroespacial', machineType: 'cnc-5axis' },
      { id: 'sql-2', name: 'Suporte Padrão Sem Tipo' },
    ]);
    expect(merged[0]?.source).toBe('sqlite-project');
    expect(merged[1]?.segment).toBe('industrial-cnc');
    expect(merged[1]?.machineType).toBe('cnc-5axis');
    expect(merged.some((p) => p.id === 'preset-gear-m2-z24')).toBe(true);
    expect(listHarnessDynamicProjects().every((p) => p.source === 'preset')).toBe(true);
  });

  it('identifica todos os projetos por palavra-chave e trata ausência de match', () => {
    const projects = listHarnessDynamicProjects([
      { id: 'sql-custom', name: 'Suporte Turbina Especial' },
    ]);

    expect(matchDynamicProjectFromPrompt('desenhar engrenagem z24 m2', projects)?.id).toBe('preset-gear-m2-z24');
    expect(matchDynamicProjectFromPrompt('trocar para garfo downhill bike', projects)?.id).toBe('preset-dh-fork');
    expect(matchDynamicProjectFromPrompt('abrir flange chaveta m8', projects)?.id).toBe('preset-cnc-flange');
    expect(matchDynamicProjectFromPrompt('helice titanio aero as9100', projects)?.id).toBe('preset-aero-titanium');
    expect(matchDynamicProjectFromPrompt('abobada waffle nbr 8800 bim', projects)?.id).toBe('preset-bim-dome');
    expect(matchDynamicProjectFromPrompt('efetuador kuka 6 eixos', projects)?.id).toBe('preset-robot-6axis');
    expect(matchDynamicProjectFromPrompt('abrir projeto UGEE1000BR rotor de etanol', projects)?.id).toBe('preset-aero-titanium');
    expect(matchDynamicProjectFromPrompt('rack frostbite 1 mw 800vdc', projects)?.id).toBe('preset-frostbite-rack');
    expect(matchDynamicProjectFromPrompt('interposer soc chiplet silicio', projects)?.id).toBe('preset-soc-hybrid');
    expect(matchDynamicProjectFromPrompt('po metalico lpbf sinterizacao', projects)?.id).toBe('preset-metal-powder');
    expect(matchDynamicProjectFromPrompt('resina sla uv microfluido', projects)?.id).toBe('preset-resin-sla');
    expect(matchDynamicProjectFromPrompt('turbina a gas natural ciclo brayton', projects)?.id).toBe('preset-brayton-gas-turbine');
    expect(matchDynamicProjectFromPrompt('abrir cd1 gpa osasco anhanguera', projects)?.id).toBe('preset-cd1-gpa-osasco');
    expect(matchDynamicProjectFromPrompt('abrir turbina especial', projects)?.id).toBe('sql-custom');
    expect(matchDynamicProjectFromPrompt('oi tudo bem', projects)).toBeNull();

    // Lista reduzida / vazia para testar fallbacks ?? null e projects[0]
    expect(matchDynamicProjectFromPrompt('engrenagem', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('garfo', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('flange', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('helice', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('abobada', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('kuka', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('ugee1000br rotor de etanol', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('brayton gas natural', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('frostbite', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('soc', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('lpbf', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('resina', [])).toBeNull();
    expect(matchDynamicProjectFromPrompt('cd1 gpa', [])).toBeNull();
    expect(
      matchDynamicProjectFromPrompt('engrenagem', [
        {
          id: 'alt-1',
          title: 'Alternativo',
          source: 'preset',
          segment: 'industrial-cnc',
          machineType: 'cnc-3axis',
          summary: 'Alt',
        },
      ])?.id
    ).toBe('alt-1');
  });

  it('desenha Engrenagem M2 Z24 determinística quando usuário pede peça CAD genérica no repo scoobiii/parametrIX', () => {
    const projects = listHarnessDynamicProjects();
    const res = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'desenha uma peça cad no scoobiii/parametrIX',
      projects,
      context: baseContext,
    });

    expect(res.engineId).toBe('local-llm');
    expect(res.activeProject.id).toBe('preset-gear-m2-z24');
    expect(res.actionsToApply).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'switch-project', presetId: 'preset-gear-m2-z24' }),
        expect.objectContaining({ type: 'switch-layer', targetTab: 'viewport' }),
      ])
    );
    expect(res.compressionStats.compressionRatio).toBeGreaterThanOrEqual(4);
    expect(res.trajectory.some((t) => t.toolName === 'cad_build_part')).toBe(true);
    expect(res.trajectory[res.trajectory.length - 1]?.phase).toBe('VUC_NOTARIO');
    expect(res.vucHash).toMatch(/^VUC-/);

    // Sem presets disponíveis, usa contexto ativo sem crash e sem switch-project
    const emptyProjRes = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'construa uma peça cad no scoobiii/parametrix',
      projects: [],
      context: { ...baseContext, activeProjectId: undefined },
    });
    expect(emptyProjRes.activeProject.id).toBe('active-workspace');
    expect(emptyProjRes.actionsToApply.some((a) => a.type === 'switch-layer')).toBe(true);
  });

  it('alterna dinamicamente projetos preset e SQLite no backend', () => {
    const projects = listHarnessDynamicProjects([
      { id: 'sqlite-orbita', name: 'Suporte Órbita Custom' },
    ]);

    const resPreset = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'trocar projeto para garfo downhill',
      engineId: 'deepseek',
      projects,
      context: baseContext,
    });
    expect(resPreset.engineId).toBe('deepseek');
    expect(resPreset.actionsToApply[0]).toEqual({
      type: 'switch-project',
      presetId: 'preset-dh-fork',
      title: resPreset.activeProject.title,
    });

    const resSqlite = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'abrir projeto orbita custom',
      engineId: 'provider-desconhecido' as unknown as 'local-llm',
      projects,
      context: baseContext,
    });
    expect(resSqlite.engineId).toBe('local-llm');
    expect(resSqlite.activeProject.id).toBe('sqlite-orbita');
    expect(resSqlite.actionsToApply).toEqual([]);

    const resExplicitResinSwitch = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'trocar projeto para resina sla',
      projects,
      context: baseContext,
    });
    expect(resExplicitResinSwitch.actionsToApply[0]).toMatchObject({
      type: 'switch-project',
      presetId: 'preset-resin-sla',
    });

    // Fallback when activeProjectId is missing from non-empty projects list
    const resFallbackGear = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'status atual',
      projects,
      context: { ...baseContext, activeProjectId: 'inexistente-id' },
    });
    expect(resFallbackGear.activeProject.id).toBe('preset-gear-m2-z24');

    const resFallbackFirst = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'status atual',
      projects: [
        {
          id: 'only-1',
          title: 'Projeto Único',
          source: 'preset',
          segment: 'industrial-cnc',
          machineType: 'cnc-3axis',
          summary: 'Único',
        },
      ],
      context: { ...baseContext, activeProjectId: 'inexistente-id' },
    });
    expect(resFallbackFirst.activeProject.id).toBe('only-1');

    // Mode phrase in CAD switches machine without replacing current project
    const resCadCamMode = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'modo resina sla',
      projects,
      context: baseContext,
    });
    expect(resCadCamMode.activeProject.id).toBe('preset-cnc-flange');
    expect(resCadCamMode.actionsToApply[0]).toMatchObject({
      type: 'set-cam-machine',
      machineType: 'resin-sla',
    });

    // Prompt referencing already-active CAD project without switch keyword keeps project in place
    const resSameProjectCad = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'verificar flange atual',
      projects,
      context: baseContext,
    });
    expect(resSameProjectCad.activeProject.id).toBe('preset-cnc-flange');
    expect(resSameProjectCad.actionsToApply).toEqual([]);
  });

  it('executa comandos nas camadas CAE, CAM (8 máquinas) e ERP com sincronização total', () => {
    const projects = listHarnessDynamicProjects();

    // CAE sem e com otimização + fallback de métricas indefinidas
    const caeOpt = executeQwenSimpleToolHarness({
      layer: 'cae',
      prompt: 'rodar FEA e otimizar curvatura massa',
      projects,
      context: { ...baseContext, safetyFactor: undefined, maxStressMpa: undefined, co2TotalKg: undefined },
    });
    expect(caeOpt.actionsToApply).toEqual([{ type: 'run-fea' }, { type: 'optimize-curvature' }]);

    const caePlain = executeQwenSimpleToolHarness({
      layer: 'cae',
      prompt: 'auditar fator de seguranca',
      projects,
      context: baseContext,
    });
    expect(caePlain.actionsToApply).toEqual([{ type: 'run-fea' }]);

    // CAM cobrindo todas as 8 máquinas e restart
    const camCases: { prompt: string; expected: string; restart: boolean }[] = [
      { prompt: 'modo resina sla e reiniciar cam', expected: 'resin-sla', restart: true },
      { prompt: 'modo po metalico lpbf', expected: 'powder-metal', restart: false },
      { prompt: 'solda mig tig gcode', expected: 'robot-weld', restart: true },
      { prompt: 'corte laser 4kw', expected: 'laser-cut', restart: false },
      { prompt: 'robo kuka 6 eixos reset', expected: 'robot-6axis', restart: true },
      { prompt: 'usinagem cnc 3 eixos', expected: 'cnc-3axis', restart: false },
      { prompt: 'usinagem cnc 5 eixos executar', expected: 'cnc-5axis', restart: true },
      { prompt: 'modo manual dro', expected: 'manual', restart: false },
      { prompt: 'inspecionar cam atual', expected: 'cnc-3axis', restart: false },
    ];
    for (const c of camCases) {
      const camRes = executeQwenSimpleToolHarness({
        layer: 'cam',
        prompt: c.prompt,
        projects,
        context: baseContext,
      });
      expect(camRes.actionsToApply[0]).toEqual({
        type: 'set-cam-machine',
        machineType: c.expected,
        restart: c.restart,
      });
    }

    // ERP: Simples, Lucro Real, Presumido, Modais e Gravação de Pedido
    const erpSimples = executeQwenSimpleToolHarness({
      layer: 'erp',
      prompt: 'lote 25 un simples margem 34 ferro registrar pedido',
      projects,
      context: baseContext,
    });
    expect(erpSimples.actionsToApply).toEqual([
      {
        type: 'update-erp',
        batchQty: 25,
        marginPct: 34,
        taxRegime: 'simples',
        logisticsModal: 'rail',
      },
      expect.objectContaining({
        type: 'record-erp-order',
        amountBrl: 11250,
      }),
    ]);

    const erpRealAir = executeQwenSimpleToolHarness({
      layer: 'erp',
      prompt: 'lucro real transporte aereo registrar cotacao',
      projects,
      context: { ...baseContext, parametrixPriceUnitBrl: null },
    });
    expect(erpRealAir.actionsToApply).toEqual([
      {
        type: 'update-erp',
        batchQty: undefined,
        marginPct: undefined,
        taxRegime: 'real',
        logisticsModal: 'air',
      },
    ]);
    expect(erpRealAir.trajectory.some((t) => t.status === 'info' && t.resultSummary.includes('Cotação unitária'))).toBe(true);

    const erpDefaultQtyOrder = executeQwenSimpleToolHarness({
      layer: 'erp',
      prompt: 'registrar pedido',
      projects,
      context: baseContext,
    });
    expect(erpDefaultQtyOrder.actionsToApply[0]).toMatchObject({
      type: 'record-erp-order',
      amountBrl: Number((baseContext.parametrixPriceUnitBrl! * baseContext.batchQty).toFixed(2)),
    });

    const erpZeroPriceWithQty = executeQwenSimpleToolHarness({
      layer: 'erp',
      prompt: 'lote 10 un margem 22 registrar cotacao',
      projects,
      context: { ...baseContext, parametrixPriceUnitBrl: 0 },
    });
    expect(erpZeroPriceWithQty.actionsToApply).toHaveLength(1);
    expect(erpZeroPriceWithQty.reply).toContain('lote 10 un, margem 22%');

    const erpPresumidoRiver = executeQwenSimpleToolHarness({
      layer: 'erp',
      prompt: 'presumido modal fluvial',
      projects,
      context: baseContext,
    });
    expect(erpPresumidoRiver.actionsToApply[0]).toMatchObject({
      type: 'update-erp',
      taxRegime: 'presumido',
      logisticsModal: 'river',
    });

    const erpRoadNoParams = executeQwenSimpleToolHarness({
      layer: 'erp',
      prompt: 'caminhao rodo',
      projects,
      context: baseContext,
    });
    expect(erpRoadNoParams.actionsToApply[0]).toMatchObject({ logisticsModal: 'road' });

    const erpSummaryOnly = executeQwenSimpleToolHarness({
      layer: 'erp',
      prompt: 'resumo erp',
      projects,
      context: baseContext,
    });
    expect(erpSummaryOnly.actionsToApply).toEqual([]);
  });

  it('retorna inspeção contextual padrão em CAD quando prompt é neutro', () => {
    const projects = listHarnessDynamicProjects();
    const res = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'status atual da peca',
      projects,
      context: baseContext,
    });
    expect(res.actionsToApply).toEqual([]);
    expect(res.reply).toContain('2048 triângulos');
    expect(res.geometryValidation.validated).toBe(true);
    expect(res.geometryValidation.toleranceIsoClass).toBe('ISO 2768-mK');

    expect(matchDynamicProjectFromPrompt('turbina ugee1000br etanol', projects)?.id).toBe(
      'preset-iae-ugee1000br'
    );
    expect(matchDynamicProjectFromPrompt('turbina ugee1000br', [])).toBeNull();

    const studioCard = executeQwenSimpleToolHarness({
      layer: 'studio',
      prompt: 'gerar cartao de visita parametrix gan',
      projects,
      context: { ...baseContext, triangleCount: 32, safetyFactor: undefined },
    });
    expect(studioCard.actionsToApply[0]).toMatchObject({ type: 'switch-layer', targetTab: 'media-studio' });
    expect(studioCard.geometryValidation.minTrianglesOk).toBe(false);
    expect(studioCard.geometryValidation.toleranceIsoClass).toBe('ISO 2768-c');

    const studioJersey = executeQwenSimpleToolHarness({
      layer: 'studio',
      prompt: 'gerar camiseta oficial parametrix',
      projects,
      context: { ...baseContext, triangleCount: 4, volumeCm3: 0, safetyFactor: 0.7 },
    });
    expect(studioJersey.geometryValidation.nurbsValid).toBe(false);
    expect(studioJersey.geometryValidation.validated).toBe(false);
  });

  it('interpreta demanda JSON estruturada e fenced JSON e compila pacote STv1 Wire / Compact JSON para o Qwen', () => {
    const parsedRaw = parseHarnessDemandInput(
      JSON.stringify({
        axis: 'cae',
        projectId: 'preset-aero-titanium',
        axisTool: 'frostbite',
        protocol: 'compact-json',
        demand: 'abrir frostbite 1mw e rodar fea',
      }),
      'cad'
    );
    expect(parsedRaw.demandMode).toBe('json');
    expect(parsedRaw.effectiveLayer).toBe('cae');
    expect(parsedRaw.explicitProjectId).toBe('preset-aero-titanium');
    expect(parsedRaw.explicitAxisTool).toBe('frostbite');
    expect(parsedRaw.preferredProtocol).toBe('compact-json');

    const parsedFenced = parseHarnessDemandInput(
      '```json\n{"axis":"Biblioteca","axisTool":"media-studio","demand":"abrir media studio"}\n```',
      'erp'
    );
    expect(parsedFenced.demandMode).toBe('json');
    expect(parsedFenced.effectiveLayer).toBe('cad');
    expect(parsedFenced.explicitAxisTool).toBe('media-studio');

    const wirePacket = compileQwenDispatchPacket({
      protocol: 'simpletool-wire',
      layer: 'cad',
      fnId: 'cad_build_part',
      projectId: 'preset-gear-m2-z24',
      args: { partType: 'spur_gear', material: 'aluminum' },
      context: baseContext,
      demand: 'gerar engrenagem m2',
    });
    expect(wirePacket.wirePayload.startsWith('STv1|cad|cad_build_part|')).toBe(true);
    expect(wirePacket.wireBytes).toBeLessThan(wirePacket.rawVerboseBytes);
    expect(wirePacket.speedupFactor).toBeGreaterThanOrEqual(4);
    expect(wirePacket.estimatedTokensSaved).toBeGreaterThan(20);

    const jsonPacket = compileQwenDispatchPacket({
      protocol: 'compact-json',
      layer: 'cad',
      fnId: 'cad_build_part',
      projectId: 'preset-gear-m2-z24',
      args: { partType: 'spur_gear', material: 'aluminum' },
      context: baseContext,
      demand: 'gerar engrenagem m2',
    });
    expect(JSON.parse(jsonPacket.compactJson)).toMatchObject({
      v: 1,
      ax: 'cad',
      fn: 'cad_build_part',
      p: 'preset-gear-m2-z24',
    });
    expect(jsonPacket.wireBytes).toBeGreaterThan(wirePacket.wireBytes);
  });

  it('concentra ferramentas soltas nos eixos principais via open-axis-tool a partir do Chat Harness', () => {
    const projects = listHarnessDynamicProjects();

    const ghRes = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'abrir grafo nodal grasshopper',
      projects,
      context: baseContext,
    });
    expect(ghRes.actionsToApply).toContainEqual({ type: 'open-axis-tool', tool: 'grasshopper' });

    const frostRes = executeQwenSimpleToolHarness({
      layer: 'cae',
      prompt: 'abrir frostbite 1mw',
      projects,
      context: baseContext,
    });
    expect(frostRes.actionsToApply).toContainEqual({ type: 'open-axis-tool', tool: 'frostbite' });

    const mediaRes = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: JSON.stringify({ axis: 'Biblioteca', axisTool: 'media-studio', demand: 'abrir media studio' }),
      projects,
      context: baseContext,
    });
    expect(mediaRes.demandMode).toBe('json');
    expect(mediaRes.actionsToApply).toContainEqual({ type: 'open-axis-tool', tool: 'media-studio' });
    expect(mediaRes.qwenPacket.protocol).toBe('simpletool-wire');

    const chatRes = executeQwenSimpleToolHarness({
      layer: 'erp',
      prompt: 'abrir chat publico',
      projects,
      context: baseContext,
    });
    expect(chatRes.actionsToApply).toContainEqual({ type: 'open-axis-tool', tool: 'public-chat' });

    const kukaSimRes = executeQwenSimpleToolHarness({
      layer: 'cam',
      prompt: 'abrir simulacao cinematica 3d kuka com colisao',
      projects,
      context: baseContext,
    });
    expect(kukaSimRes.actionsToApply).toContainEqual({
      type: 'open-axis-tool',
      tool: 'kuka-kinematics',
    });

    const filesRes = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'abrir gerenciador de arquivos cad',
      projects,
      context: baseContext,
    });
    expect(filesRes.actionsToApply).toContainEqual({ type: 'open-axis-tool', tool: 'files' });

    const pluginsRes = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'abrir plugins sdk javascript',
      projects,
      context: baseContext,
    });
    expect(pluginsRes.actionsToApply).toContainEqual({ type: 'open-axis-tool', tool: 'plugins' });

    const mcpRes = executeQwenSimpleToolHarness({
      layer: 'cae',
      prompt: 'abrir qwen inspector mcp',
      projects,
      context: baseContext,
    });
    expect(mcpRes.actionsToApply).toContainEqual({ type: 'open-axis-tool', tool: 'mcp' });

    const explicitProjJson = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: JSON.stringify({ axis: 'cad', projectId: 'preset-gear-m2-z24', demand: 'inspecionar peca' }),
      projects,
      context: baseContext,
    });
    expect(explicitProjJson.activeProject.id).toBe('preset-gear-m2-z24');

    const bliskFallback = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'construir rotor ugee',
      projects,
      context: baseContext,
    });
    expect(bliskFallback.activeProject.id).toBe('preset-aero-titanium');

    // Cover all normalizeAxisAlias branches + JSON field variants + malformed JSON fallback
    const camDemand = parseHarnessDemandInput(
      JSON.stringify({ axis: 'cam', tool: 'cam_gcode', cmd: 'simular fresa', args: { rpm: 12000, rapid: false }, protocol: 'compact-json' }),
      'cad'
    );
    expect(camDemand.effectiveLayer).toBe('cam');
    expect(camDemand.explicitFn).toBe('cam_gcode');
    expect(camDemand.preferredProtocol).toBe('compact-json');

    const studioDemand = parseHarnessDemandInput(
      JSON.stringify({ layer: 'studio', prompt: 'renderizar cena' }),
      'cad'
    );
    expect(studioDemand.effectiveLayer).toBe('studio');

    const erpDemand = parseHarnessDemandInput(
      JSON.stringify({ axis: 'chat', query: 'abrir sala' }),
      'cad'
    );
    expect(erpDemand.effectiveLayer).toBe('erp');

    const unknownAxisDemand = parseHarnessDemandInput(
      JSON.stringify({ axis: 'desconhecido' }),
      'cae'
    );
    expect(unknownAxisDemand.effectiveLayer).toBe('cae');

    const invalidJsonDemand = parseHarnessDemandInput('{json-quebrado', 'cam');
    expect(invalidJsonDemand.demandMode).toBe('text');
    expect(invalidJsonDemand.effectiveLayer).toBe('cam');

    // Cover wantsBliskRotor when matchedProj is null or not preset-aero-titanium
    const bliskMatchedOther = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'rotor de etanol flange blisk',
      projects: projects.filter((p) => p.id !== 'preset-aero-titanium'),
      context: baseContext,
    });
    expect(bliskMatchedOther.trajectory.some((s) => s.toolName === 'cad.boolean_fuse_blisk')).toBe(true);

    // Cover cad_switch_project (wantsProjectSwitch && !isBuildAction) + custom project without presetId + args filtering
    const switchOnlyRes = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'trocar projeto flange cnc',
      projects,
      context: baseContext,
    });
    expect(switchOnlyRes.trajectory.some((s) => s.toolName === 'cad_switch_project')).toBe(true);

    const customProjectSwitch = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'abrir projeto customizado',
      projects: [
        ...projects,
        {
          id: 'custom-alpha',
          title: 'Projeto Customizado Alpha',
          source: 'sqlite-project',
          segment: 'industrial-cnc',
          machineType: 'cnc-3axis',
          summary: 'Custom CAD',
        },
      ],
      context: baseContext,
    });
    expect(customProjectSwitch.activeProject.id).toBe('custom-alpha');

    const caeAndEdgeArgs = parseHarnessDemandInput(
      JSON.stringify({
        axis: 'cae',
        projectId: '   ',
        args: { keep: 10, drop: { nested: true } },
      }),
      'cad'
    );
    expect(caeAndEdgeArgs.effectiveLayer).toBe('cae');
    expect(caeAndEdgeArgs.explicitProjectId).toBeUndefined();
    expect(caeAndEdgeArgs.explicitArgs).toEqual({ keep: 10 });

    const arrayArgsDemand = parseHarnessDemandInput(
      JSON.stringify({ axis: 123, layer: 456, args: ['not-an-object'] }),
      'cam'
    );
    expect(arrayArgsDemand.effectiveLayer).toBe('cam');
    expect(arrayArgsDemand.explicitArgs).toBeUndefined();

    // Cover obj.fn in parseHarnessDemandInput + unknown fnId fallbacks & empty args in compileQwenDispatchPacket
    const fnFieldDemand = parseHarnessDemandInput(JSON.stringify({ axis: 'cad', fn: 'cad_build_part' }), 'cad');
    expect(fnFieldDemand.explicitFn).toBe('cad_build_part');

    for (const fallbackLayer of ['cad', 'cae', 'cam', 'erp'] as const) {
      const unknownFnPacket = compileQwenDispatchPacket({
        protocol: 'simpletool-wire',
        layer: fallbackLayer,
        fnId: 'custom_unknown_fn',
        projectId: 'p1',
        args: {},
        context: baseContext,
        demand: 'executar',
      });
      expect(unknownFnPacket.wirePayload).toContain('|none|');
    }

    // Cover non-existent explicitProjectId (?? null) + wantsFirTreeBlocked + bliskProj undefined & missing presetId
    const missingExplicitProj = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: JSON.stringify({ axis: 'cad', projectId: 'nao-existe-999', demand: 'status atual' }),
      projects,
      context: baseContext,
    });
    expect(missingExplicitProj.activeProject.id).toBe('preset-cnc-flange');

    const firTreeBlockedRes = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'construir rotor ugee com encaixe fir-tree',
      projects: [
        {
          id: 'preset-aero-titanium',
          title: 'Blisk Sem PresetId',
          source: 'sqlite-project',
          segment: 'aeroespacial',
          machineType: 'powder-metal',
          summary: 'Sem presetId',
        },
      ],
      context: baseContext,
    });
    expect(firTreeBlockedRes.reply).toContain('fir-tree desativado');
    expect(firTreeBlockedRes.actionsToApply.some((a) => a.type === 'switch-project')).toBe(false);

    const bliskEmptyCatalog = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'construir rotor ugee',
      projects: [],
      context: baseContext,
    });
    expect(bliskEmptyCatalog.activeProject.id).toBe('active-workspace');

    const aeroSwitchExplicit = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'trocar projeto para helice titanio aero',
      projects,
      context: baseContext,
    });
    expect(aeroSwitchExplicit.trajectory.some((s) => s.toolName === 'cad_switch_project')).toBe(true);

    const aeroStayPut = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'helice titanio aero as9100',
      projects,
      context: baseContext,
    });
    expect(aeroStayPut.trajectory.some((s) => s.toolName === 'cad.boolean_fuse_blisk')).toBe(true);

    const buildMatchedPart = executeQwenSimpleToolHarness({
      layer: 'cad',
      prompt: 'desenhar flange cnc m8',
      projects,
      context: baseContext,
    });
    expect(buildMatchedPart.trajectory.some((s) => s.toolName === 'cad_build_part')).toBe(true);
  });

  it('repete a decisão semântica do SimpleTool com entrada congelada (sem chamar Qwen)', () => {
    const dynamicProjects = listHarnessDynamicProjects([
      { id: 'honda-tornado-boxxer-adapter', name: 'Honda Tornado BoXXer adapter' },
    ]);
    const input = {
      layer: 'cad' as const,
      prompt: 'abrir projeto Honda Tornado BoXXer adapter',
      engineId: 'local-llm' as const,
      projects: dynamicProjects,
      context: baseContext,
    };
    const first = executeQwenSimpleToolHarness(input);
    const second = executeQwenSimpleToolHarness(input);
    const semanticProjection = (result: typeof first) => ({
      engineId: result.engineId,
      layer: result.layer,
      activeProject: result.activeProject,
      actionsToApply: result.actionsToApply,
      trajectory: result.trajectory.map(({ phase, toolName, args, status }) => ({
        phase,
        toolName,
        args,
        status,
      })),
      reply: result.reply,
      vucHash: result.vucHash,
      geometryValidation: result.geometryValidation,
    });

    expect(first.activeProject.id).toBe('honda-tornado-boxxer-adapter');
    expect(first.trajectory.some((step) => step.toolName === 'cad_switch_project')).toBe(true);
    expect(semanticProjection(first)).toEqual(semanticProjection(second));
  });
});
