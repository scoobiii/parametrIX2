export const ANTIGRAVITY_AGENT_ID = 'antigravity-preview-09-2026' as const;

export const ANTIGRAVITY_ALLOWED_MODELS = [
  'gemini-3.8-flash',
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-hydrogen',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
] as const;

export type AntigravityModelId = (typeof ANTIGRAVITY_ALLOWED_MODELS)[number];

export const ANTIGRAVITY_DEFAULT_MODEL: AntigravityModelId = 'gemini-3.8-flash';

export const ANTIGRAVITY_MODEL_LABELS: Record<
  AntigravityModelId,
  { label: string; summary: string }
> = {
  'gemini-3.8-flash': {
    label: 'Gemini 3.8 Flash (Padrão)',
    summary: 'Equilibrado para raciocínio, código e ferramentas de sandbox',
  },
  'gemini-4-carbon': {
    label: 'Gemini 4 Carbon',
    summary: 'Raciocínio profundo para engenharia e tarefas longas',
  },
  'gemini-4-neon': {
    label: 'Gemini 4 Neon',
    summary: 'Alta capacidade de código e análise matemática/CAD',
  },
  'gemini-4-argon': {
    label: 'Gemini 4 Argon',
    summary: 'Raciocínio rápido com menor consumo de tokens',
  },
  'gemini-4-hydrogen': {
    label: 'Gemini 4 Hydrogen',
    summary: 'Classe Flash Gemini 4 para iterações ágeis no sandbox',
  },
  'gemini-3.6-flash': {
    label: 'Gemini 3.6 Flash',
    summary: 'Fluxos agênticos gerais equilibrados',
  },
  'gemini-3.5-flash-lite': {
    label: 'Gemini 3.5 Flash Lite',
    summary: 'Baixa latência para tarefas objetivas',
  },
};

export const ANTIGRAVITY_ALLOWED_TOOLS = [
  'code_execution',
  'google_search',
  'url_context',
] as const;

export type AntigravityBuiltInTool = (typeof ANTIGRAVITY_ALLOWED_TOOLS)[number];

export interface AntigravityStepSummaryItem {
  type?: string;
  text?: string;
}

export interface AntigravityContentPart {
  type?: string;
  text?: string;
  mime_type?: string;
  uri?: string;
  data?: string;
}

export interface AntigravityRawStep {
  id?: string;
  type?: string;
  signature?: string;
  summary?: AntigravityStepSummaryItem[];
  content?: AntigravityContentPart[];
  arguments?: Record<string, unknown>;
  language?: string;
  code?: string;
  result?: string | AntigravityContentPart[];
  name?: string;
  call_id?: string;
  queries?: string[];
  urls?: string[];
  error?: string;
}

export interface AntigravityUsageStats {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
}

export interface AntigravityInteractionLike {
  id?: string;
  status?: string;
  environment_id?: string;
  output_text?: string;
  steps?: AntigravityRawStep[];
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
    total_tokens?: number;
  };
}

export type ProofOfWorkCategory =
  | 'thought'
  | 'code_call'
  | 'code_result'
  | 'search'
  | 'url'
  | 'mcp'
  | 'function'
  | 'model_output'
  | 'other';

export interface AntigravityProofStep {
  index: number;
  id: string;
  rawType: string;
  category: ProofOfWorkCategory;
  title: string;
  detail: string;
  language?: string;
  hasError?: boolean;
}

export interface AntigravityInteractionReport {
  interactionId: string;
  environmentId: string | null;
  status: string;
  fullOutputText: string;
  proofSteps: AntigravityProofStep[];
  stepCounts: {
    thoughts: number;
    codeExecutions: number;
    webLookups: number;
    toolCalls: number;
    modelOutputs: number;
  };
  usage: AntigravityUsageStats;
}

export interface AntigravityWorkspaceSnapshot {
  partName?: string;
  modelCode?: string;
  activeSegment?: string;
  safetyFactor?: number;
  maxStressMpa?: number;
  maxDeflectionMm?: number;
  totalMassKg?: number;
  machineType?: string;
  postFormat?: string;
  lastVucHash?: string;
}

export function normalizeAntigravityModel(raw: unknown): AntigravityModelId {
  if (typeof raw !== 'string') return ANTIGRAVITY_DEFAULT_MODEL;
  const cleaned = raw.trim().toLowerCase();
  for (const allowed of ANTIGRAVITY_ALLOWED_MODELS) {
    if (allowed === cleaned) return allowed;
  }
  return ANTIGRAVITY_DEFAULT_MODEL;
}

export function normalizeMaxTotalTokens(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n)) return undefined;
  const clamped = Math.round(n);
  if (clamped < 1000 || clamped > 2_000_000) return undefined;
  return String(clamped);
}

export function normalizeAntigravityTools(
  raw: unknown
): Array<{ type: AntigravityBuiltInTool }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const selected = new Set<AntigravityBuiltInTool>();
  for (const item of raw) {
    if (typeof item === 'string') {
      const cleaned = item.trim().toLowerCase() as AntigravityBuiltInTool;
      if ((ANTIGRAVITY_ALLOWED_TOOLS as readonly string[]).includes(cleaned)) {
        selected.add(cleaned);
      }
    }
  }
  if (selected.size === 0 || selected.size === ANTIGRAVITY_ALLOWED_TOOLS.length) {
    return undefined;
  }
  return Array.from(selected).map((type) => ({ type }));
}

export function sanitizeAntigravityId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^[A-Za-z0-9._:-]{4,200}$/.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeEnvironmentFilePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\\/g, '/');
  if (!trimmed || trimmed.includes('\0') || trimmed.startsWith('/')) return null;
  const segments = trimmed.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) return null;
  return segments.join('/');
}

export function buildAntigravityWorkspacePrompt(
  prompt: string,
  cadContext?: AntigravityWorkspaceSnapshot | null
): string {
  const cleanPrompt = String(prompt || '').trim();
  if (!cadContext) return cleanPrompt;
  const snapshot = {
    allowPresets: false,
    normaObrigatoria: cadContext.activeSegment === 'aeroespacial' ? 'AS9100 / ISO 2768-f' : 'ISO 2768-f',
    partName: cadContext.partName || 'Peça Parametrix',
    modelCode: cadContext.modelCode || 'PARAMETRIX-ACTIVE',
    activeSegment: cadContext.activeSegment || 'industrial-cnc',
    safetyFactor: cadContext.safetyFactor ?? null,
    maxStressMpa: cadContext.maxStressMpa ?? null,
    maxDeflectionMm: cadContext.maxDeflectionMm ?? null,
    totalMassKg: cadContext.totalMassKg ?? null,
    machineType: cadContext.machineType || 'cnc-5axis',
    postFormat: cadContext.postFormat || 'fanuc-nc',
    lastVucHash: cadContext.lastVucHash || null,
  };
  return `${cleanPrompt}\n\n[CONTEXTO PARAMETRIX ATIVO — JSON DETERMINÍSTICO]\n\`\`\`json\n${JSON.stringify(
    snapshot,
    null,
    2
  )}\n\`\`\``;
}

export function formatCodeExecutionResultText(
  result: string | AntigravityContentPart[] | undefined
): string {
  if (typeof result === 'string') return result;
  if (!Array.isArray(result)) return '';
  return result
    .map((part) => {
      if (part.type === 'text' && part.text) return part.text;
      if (part.mime_type) return `[Artifact ${part.mime_type}${part.uri ? `: ${part.uri}` : ''}]`;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

export function extractAntigravityStepsReport(
  interaction: AntigravityInteractionLike
): AntigravityInteractionReport {
  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
  const proofSteps: AntigravityProofStep[] = [];
  const outputChunks: string[] = [];

  let thoughts = 0;
  let codeExecutions = 0;
  let webLookups = 0;
  let toolCalls = 0;
  let modelOutputs = 0;

  steps.forEach((step, idx) => {
    const rawType = String(step.type || 'unknown');
    const stepId = step.id ? String(step.id) : `step-${idx + 1}`;

    if (rawType === 'thought') {
      thoughts += 1;
      const thoughtText = Array.isArray(step.summary)
        ? step.summary
            .filter((c) => c.type === 'text' && typeof c.text === 'string')
            .map((c) => c.text)
            .join('\n')
        : '';
      proofSteps.push({
        index: idx + 1,
        id: stepId,
        rawType,
        category: 'thought',
        title: 'Raciocínio Antigravity',
        detail: thoughtText || '(Pensamento verificado por assinatura criptográfica)',
      });
      return;
    }

    if (rawType === 'code_execution_call') {
      codeExecutions += 1;
      const argLang =
        typeof step.arguments?.language === 'string' ? step.arguments.language : undefined;
      const argCode =
        typeof step.arguments?.code === 'string' ? step.arguments.code : undefined;
      const language = step.language || argLang || 'shell';
      const detail = step.code || argCode || JSON.stringify(step.arguments ?? {}, null, 2);
      proofSteps.push({
        index: idx + 1,
        id: stepId,
        rawType,
        category: 'code_call',
        title: `Execução Sandbox (${language})`,
        detail,
        language,
      });
      return;
    }

    if (rawType === 'code_execution_result') {
      const text = formatCodeExecutionResultText(step.result);
      proofSteps.push({
        index: idx + 1,
        id: stepId,
        rawType,
        category: 'code_result',
        title: step.error ? 'Saída Sandbox (Erro)' : 'Saída Sandbox',
        detail: step.error ? `${step.error}${text ? `\n${text}` : ''}` : text || '(sem saída)',
        hasError: Boolean(step.error),
      });
      return;
    }

    if (rawType === 'google_search_call' || rawType === 'google_search_result') {
      if (rawType === 'google_search_call') webLookups += 1;
      const detail =
        Array.isArray(step.queries) && step.queries.length > 0
          ? step.queries.join(' | ')
          : formatCodeExecutionResultText(step.result) || JSON.stringify(step.arguments ?? {});
      proofSteps.push({
        index: idx + 1,
        id: stepId,
        rawType,
        category: 'search',
        title: rawType === 'google_search_call' ? 'Google Search' : 'Resultados Search',
        detail,
      });
      return;
    }

    if (rawType === 'url_context_call' || rawType === 'url_context_result') {
      if (rawType === 'url_context_call') webLookups += 1;
      const detail =
        Array.isArray(step.urls) && step.urls.length > 0
          ? step.urls.join('\n')
          : formatCodeExecutionResultText(step.result) || JSON.stringify(step.arguments ?? {});
      proofSteps.push({
        index: idx + 1,
        id: stepId,
        rawType,
        category: 'url',
        title: rawType === 'url_context_call' ? 'Leitura URL' : 'Conteúdo URL',
        detail,
      });
      return;
    }

    if (rawType === 'mcp_server_tool_call' || rawType === 'mcp_server_tool_result') {
      if (rawType === 'mcp_server_tool_call') toolCalls += 1;
      proofSteps.push({
        index: idx + 1,
        id: stepId,
        rawType,
        category: 'mcp',
        title: `MCP ${step.name || rawType}`,
        detail:
          rawType === 'mcp_server_tool_call'
            ? JSON.stringify(step.arguments ?? {}, null, 2)
            : formatCodeExecutionResultText(step.result),
      });
      return;
    }

    if (rawType === 'function_call' || rawType === 'function_result') {
      if (rawType === 'function_call') toolCalls += 1;
      proofSteps.push({
        index: idx + 1,
        id: stepId,
        rawType,
        category: 'function',
        title: `Tool ${step.name || rawType}`,
        detail:
          rawType === 'function_call'
            ? JSON.stringify(step.arguments ?? {}, null, 2)
            : formatCodeExecutionResultText(step.result),
      });
      return;
    }

    if (rawType === 'model_output') {
      modelOutputs += 1;
      const partsText = Array.isArray(step.content)
        ? step.content
            .filter((c) => c.type === 'text' && typeof c.text === 'string' && c.text)
            .map((c) => c.text!)
            .join('\n')
        : '';
      if (partsText) {
        outputChunks.push(partsText);
      }
      proofSteps.push({
        index: idx + 1,
        id: stepId,
        rawType,
        category: 'model_output',
        title: `Resposta #${modelOutputs}`,
        detail: partsText || '(conteúdo não textual)',
      });
      return;
    }

    if (rawType !== 'user_input') {
      proofSteps.push({
        index: idx + 1,
        id: stepId,
        rawType,
        category: 'other',
        title: rawType,
        detail: formatCodeExecutionResultText(step.content || step.result) || rawType,
      });
    }
  });

  const combinedText = outputChunks.join('\n\n').trim();
  const fullOutputText = combinedText || (interaction.output_text || '').trim();

  return {
    interactionId: String(interaction.id || ''),
    environmentId: interaction.environment_id ? String(interaction.environment_id) : null,
    status: String(interaction.status || 'unknown'),
    fullOutputText,
    proofSteps,
    stepCounts: {
      thoughts,
      codeExecutions,
      webLookups,
      toolCalls,
      modelOutputs,
    },
    usage: {
      totalInputTokens: Number(interaction.usage?.total_input_tokens ?? 0),
      totalOutputTokens: Number(interaction.usage?.total_output_tokens ?? 0),
      totalTokens: Number(interaction.usage?.total_tokens ?? 0),
    },
  };
}
