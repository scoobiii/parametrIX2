export interface AstraFableDesignBrief {
  name: string;
  objective: string;
  requiredOutputs: readonly string[];
  qualityLoop: readonly string[];
  vucRule: string;
}

/**
 * Playbook local inspirado em padrões de trabalho de agentes de engenharia:
 * decompor, explorar alternativas, criticar, verificar e só então publicar.
 * Não afirma ser o runtime proprietário Astra ou Fable.
 */
export const ASTRA_FABLE_DESIGN_BRIEF: AstraFableDesignBrief = {
  name: 'Astra/Fable Engineering Loop',
  objective: 'Transformar uma intenção vaga em um projeto paramétrico explicável, testável e fabricável quando houver evidência real.',
  requiredOutputs: [
    'brief de requisitos e restrições',
    'duas ou mais alternativas de geometria/processo',
    'trade-off de massa, rigidez, custo, risco e fabricação',
    'modelo CAD/CAE/CAM rastreável',
    'dossiê de verificação com pendências explícitas',
  ],
  qualityLoop: [
    'entender objetivo, contexto e critérios de sucesso',
    'gerar alternativas variadas, não apenas repetir o preset',
    'criticar colisões, tolerâncias, norma, processo e dados ausentes',
    'executar métricas determinísticas e ferramentas MCP reais',
    'iterar a melhor alternativa e explicar o que mudou',
    'publicar somente com estado VUC PASS, UNVERIFIED, BLOCKED ou FAIL honesto',
  ],
  vucRule: 'Nenhum render bonito, estimativa analítica ou texto de agente pode virar PASS de fabricação sem evidência correspondente.',
};

export function buildAstraFableAgentInstruction(projectGoal: string): string {
  return [
    'Você opera segundo o Astra/Fable Engineering Loop local; não alegue ser Astra ou Fable proprietário.',
    `Objetivo do projeto: ${projectGoal.trim() || 'não informado; peça requisitos antes de fabricar'}`,
    `Entregáveis: ${ASTRA_FABLE_DESIGN_BRIEF.requiredOutputs.join('; ')}.`,
    `Loop obrigatório: ${ASTRA_FABLE_DESIGN_BRIEF.qualityLoop.join(' -> ')}.`,
    ASTRA_FABLE_DESIGN_BRIEF.vucRule,
  ].join('\n');
}

export function isAstraFableGenerativePrompt(prompt: string): boolean {
  const normalized = prompt.trim().toLowerCase();
  if (!normalized) return false;
  return /\b(astra|fable|crie|criar|projete|projetar|desenhe|desenhar|gere|gerar|invente|inovador|profissional|novo projeto|arquitetura)\b/.test(
    normalized
  );
}

export interface ExecutedToolSynthesisItem {
  name: string;
  args: Record<string, unknown>;
  status: 'ok' | 'error';
  summary: string;
}

export interface AgentSynthesisCadSnapshot {
  activeSegment?: string;
  partName?: string;
  surfaceName?: string;
  safetyFactor?: number;
  maxStressMpa?: number;
  maxDeflectionMm?: number;
  totalMassKg?: number;
  status?: string;
}

function summarizeToolOutcome(name: string, status: 'ok' | 'error', rawSummary: string): string {
  if (status === 'error') return rawSummary;
  try {
    const parsed = JSON.parse(rawSummary) as Record<string, unknown>;
    if (typeof parsed.status === 'string' && typeof parsed.safetyFactor === 'number') {
      return `σmáx ${Number(parsed.maxStressMpa ?? 0).toFixed(2)} MPa, FS ${parsed.safetyFactor.toFixed(2)} (${parsed.status})`;
    }
    if (typeof parsed.engineeringRationale === 'string') {
      return parsed.engineeringRationale;
    }
    if (typeof parsed.isoStandardLabel === 'string') {
      return `${parsed.isoStandardLabel} · ${String(parsed.overallStatus ?? 'avaliado')} (${String(parsed.passCount ?? 0)}/${String(parsed.totalLayers ?? 0)} camadas)`;
    }
    if (typeof parsed.status === 'string') {
      return parsed.status;
    }
  } catch {
    // Non-JSON summary string
  }
  return `${name} concluída`;
}

export function formatAgentMcpToolSynthesis(input: {
  userMessage: string;
  executedToolCalls: ExecutedToolSynthesisItem[];
  cadContext?: AgentSynthesisCadSnapshot;
}): string {
  const { userMessage, executedToolCalls, cadContext } = input;
  const okCount = executedToolCalls.filter((t) => t.status === 'ok').length;
  const errItems = executedToolCalls.filter((t) => t.status === 'error');
  const partLabel =
    cadContext?.partName || cadContext?.surfaceName || 'Modelo Paramétrico Ativo';
  const segmentLabel = cadContext?.activeSegment || 'geral';

  // Prefer the latest FEA metrics emitted by executed tools over pre-render snapshot
  let latestSf = cadContext?.safetyFactor;
  let latestStress = cadContext?.maxStressMpa;
  let latestDefl = cadContext?.maxDeflectionMm;
  let latestMass = cadContext?.totalMassKg;
  let latestStatus = cadContext?.status;

  for (const call of executedToolCalls) {
    if (call.status !== 'ok') continue;
    try {
      const parsed = JSON.parse(call.summary) as Record<string, unknown>;
      if (typeof parsed.safetyFactor === 'number') latestSf = parsed.safetyFactor;
      if (typeof parsed.maxStressMpa === 'number') latestStress = parsed.maxStressMpa;
      if (typeof parsed.maxDeflectionMm === 'number') latestDefl = parsed.maxDeflectionMm;
      if (typeof parsed.totalMassKg === 'number') latestMass = parsed.totalMassKg;
      if (typeof parsed.status === 'string') latestStatus = parsed.status;
    } catch {
      // Ignore partial/non-JSON summaries
    }
  }

  const lines: string[] = [
    `Síntese de Engenharia — ${ASTRA_FABLE_DESIGN_BRIEF.name}`,
    `• Objetivo: ${userMessage.trim() || 'Execução direta de ferramentas MCP'}`,
    `• Peça / Segmento: ${partLabel} (${segmentLabel})`,
    `• Ferramentas MCP Executadas: ${okCount}/${executedToolCalls.length} concluídas com sucesso`,
  ];

  if (executedToolCalls.length > 0) {
    lines.push('', 'Alterações e Verificações Aplicadas:');
    for (const call of executedToolCalls) {
      const badge = call.status === 'ok' ? 'PASS' : 'FAIL';
      const concise = summarizeToolOutcome(call.name, call.status, call.summary);
      lines.push(`• ${call.name} [${badge}]: ${concise}`);
    }
  }

  if (typeof latestSf === 'number' || typeof latestStress === 'number') {
    const sf = typeof latestSf === 'number' ? latestSf.toFixed(2) : '—';
    const stress = typeof latestStress === 'number' ? latestStress.toFixed(1) : '—';
    const defl = typeof latestDefl === 'number' ? latestDefl.toFixed(3) : '—';
    const mass = typeof latestMass === 'number' ? latestMass.toFixed(3) : '—';
    lines.push(
      '',
      'Métricas Estruturais e Gate VUC:',
      `• Von Mises Máx.: ${stress} MPa | Flecha: ${defl} mm | Massa: ${mass} kg | FS: ${sf} (${latestStatus || 'não avaliado'})`
    );
  }

  const vucStatus =
    errItems.length > 0
      ? 'UNVERIFIED / PENDENTE (houve ferramenta MCP com erro ou pendência de verificação)'
      : typeof latestSf === 'number' && latestSf >= 1.5
        ? 'PASS (parâmetros atualizados com FS ≥ 1.5; execute cad_get_scoobiii_vuc_proof para emissão de dossiê completo)'
        : 'UNVERIFIED (ajuste espessura/nervuras e rode FEA + SCOOBIII/VUC antes da liberação)';

  lines.push('', `Estado VUC: ${vucStatus}`);
  return lines.join('\n');
}
