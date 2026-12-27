import { GoogleGenAI } from '@google/genai';
import {
  ANTIGRAVITY_AGENT_ID,
  buildAntigravityWorkspacePrompt,
  extractAntigravityStepsReport,
  normalizeAntigravityModel,
  normalizeAntigravityTools,
  normalizeMaxTotalTokens,
  sanitizeAntigravityId,
  sanitizeEnvironmentFilePath,
  type AntigravityBuiltInTool,
  type AntigravityInteractionLike,
  type AntigravityInteractionReport,
  type AntigravityWorkspaceSnapshot,
} from '../kernel/antigravityProtocol';

const ANTIGRAVITY_TIMEOUT_MS = 300_000;

function getAntigravityGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY ausente no servidor. Configure uma chave Gemini paga em Settings > Secrets para executar o Google Antigravity.'
    );
  }
  return new GoogleGenAI({ apiKey });
}

export function formatAntigravityApiError(err: unknown): {
  status: number;
  code: string;
  message: string;
  requiresPaidKey: boolean;
} {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY ausente')) {
    return { status: 503, code: 'API_KEY_MISSING', message: raw, requiresPaidKey: true };
  }
  if (/403|PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(raw)) {
    return {
      status: 403,
      code: 'PERMISSION_DENIED',
      message:
        'A chave GEMINI_API_KEY atual não tem permissão para o agente Antigravity (ou é inválida). Selecione uma chave paga com faturamento ativo em Settings > Secrets.',
      requiresPaidKey: true,
    };
  }
  if (/429|RESOURCE_EXHAUSTED|quota|free tier/i.test(raw)) {
    return {
      status: 429,
      code: 'RESOURCE_EXHAUSTED',
      message:
        'Cota excedida ou tier gratuito insuficiente para o Google Antigravity (antigravity-preview-09-2026 exige chave paga em Settings > Secrets).',
      requiresPaidKey: true,
    };
  }
  if (/404|NOT_FOUND/i.test(raw)) {
    return {
      status: 404,
      code: 'AGENT_NOT_FOUND',
      message: `Agente ${ANTIGRAVITY_AGENT_ID} indisponível neste projeto/chave: ${raw.slice(0, 220)}`,
      requiresPaidKey: false,
    };
  }
  if (/503|UNAVAILABLE|overloaded/i.test(raw)) {
    return {
      status: 503,
      code: 'UPSTREAM_UNAVAILABLE',
      message: 'Serviço Gemini Interactions temporariamente indisponível (503).',
      requiresPaidKey: false,
    };
  }
  return {
    status: 502,
    code: 'ANTIGRAVITY_UPSTREAM_ERROR',
    message: `Erro oficial da API Gemini Interactions: ${raw.slice(0, 260)}`,
    requiresPaidKey: false,
  };
}

export interface StartAntigravityRequest {
  prompt: string;
  model?: unknown;
  maxTotalTokens?: unknown;
  tools?: unknown;
  previousInteractionId?: unknown;
  environmentId?: unknown;
  cadContext?: AntigravityWorkspaceSnapshot | null;
  stream?: boolean;
  background?: boolean;
}

function buildAllowlistedInteractionRequest(params: StartAntigravityRequest) {
  const promptText = buildAntigravityWorkspacePrompt(params.prompt, params.cadContext);
  if (!promptText) {
    throw new Error('Campo "prompt" é obrigatório para iniciar o Google Antigravity.');
  }

  const normalizedModel = normalizeAntigravityModel(params.model);
  const maxTotalTokens = normalizeMaxTotalTokens(params.maxTotalTokens);
  const restrictedTools = normalizeAntigravityTools(params.tools);
  const prevId = sanitizeAntigravityId(params.previousInteractionId);
  const envId = sanitizeAntigravityId(params.environmentId);

  const payload: {
    agent: string;
    input: string;
    environment: string;
    previous_interaction_id?: string;
    agent_config: {
      type: 'antigravity';
      model: string;
      max_total_tokens?: string;
    };
    tools?: Array<{ type: AntigravityBuiltInTool }>;
    background?: boolean;
    stream?: boolean;
  } = {
    agent: ANTIGRAVITY_AGENT_ID,
    input: promptText,
    environment: envId ?? 'remote',
    agent_config: {
      type: 'antigravity',
      model: normalizedModel,
      ...(maxTotalTokens ? { max_total_tokens: maxTotalTokens } : {}),
    },
    ...(prevId ? { previous_interaction_id: prevId } : {}),
    ...(restrictedTools ? { tools: restrictedTools } : {}),
  };

  if (params.stream) {
    payload.stream = true;
  } else if (params.background !== false) {
    payload.background = true;
  }

  return payload;
}

export async function runAntigravityInteraction(params: StartAntigravityRequest): Promise<{
  rawInteraction: AntigravityInteractionLike;
  report: AntigravityInteractionReport;
}> {
  const ai = getAntigravityGeminiClient();
  const payload = buildAllowlistedInteractionRequest({ ...params, stream: false });
  const interaction = (await ai.interactions.create(
    payload as unknown as Parameters<typeof ai.interactions.create>[0],
    { timeout: ANTIGRAVITY_TIMEOUT_MS }
  )) as unknown as AntigravityInteractionLike;
  const report = extractAntigravityStepsReport(interaction);
  return { rawInteraction: interaction, report };
}

export async function streamAntigravityInteraction(params: StartAntigravityRequest): Promise<
  AsyncIterable<{
    event_type?: string;
    delta?: { type?: string; text?: string };
    interaction?: AntigravityInteractionLike;
    step?: Record<string, unknown>;
  }>
> {
  const ai = getAntigravityGeminiClient();
  const payload = buildAllowlistedInteractionRequest({ ...params, stream: true });
  const stream = await ai.interactions.create(
    payload as unknown as Parameters<typeof ai.interactions.create>[0],
    { timeout: ANTIGRAVITY_TIMEOUT_MS }
  );
  return stream as unknown as AsyncIterable<{
    event_type?: string;
    delta?: { type?: string; text?: string };
    interaction?: AntigravityInteractionLike;
    step?: Record<string, unknown>;
  }>;
}

export async function getAntigravityInteractionReport(interactionIdRaw: string): Promise<{
  rawInteraction: AntigravityInteractionLike;
  report: AntigravityInteractionReport;
}> {
  const id = sanitizeAntigravityId(interactionIdRaw);
  if (!id) {
    throw new Error('ID de interação Antigravity inválido.');
  }
  const ai = getAntigravityGeminiClient();
  const interaction = (await ai.interactions.get(id)) as unknown as AntigravityInteractionLike;
  return {
    rawInteraction: interaction,
    report: extractAntigravityStepsReport(interaction),
  };
}

export async function listAntigravitySandboxFiles(
  environmentIdRaw: string,
  subPathRaw?: string
): Promise<Array<{ name: string; path: string; type: string; sizeBytes?: number }>> {
  const envId = sanitizeAntigravityId(environmentIdRaw);
  if (!envId) {
    throw new Error('ID de sandbox Antigravity inválido.');
  }
  const safePath = subPathRaw ? sanitizeEnvironmentFilePath(subPathRaw) : 'workspace';
  if (subPathRaw && !safePath) {
    throw new Error('Caminho de diretório no sandbox inválido.');
  }
  const ai = getAntigravityGeminiClient();
  const listing = (await ai.environments.files.list({
    environment: envId,
    path: safePath || 'workspace',
    recursive: true,
  } as unknown as Parameters<typeof ai.environments.files.list>[0])) as unknown as {
    files?: Array<{ name?: string; path?: string; type?: string; size_bytes?: number }>;
  };

  return (listing.files ?? []).map((f) => ({
    name: String(f.name || ''),
    path: String(f.path || ''),
    type: String(f.type || 'file'),
    sizeBytes: typeof f.size_bytes === 'number' ? f.size_bytes : undefined,
  }));
}

export async function downloadAntigravitySandboxFile(
  environmentIdRaw: string,
  filePathRaw: string
): Promise<{ filename: string; data: Buffer }> {
  const envId = sanitizeAntigravityId(environmentIdRaw);
  if (!envId) {
    throw new Error('ID de sandbox Antigravity inválido.');
  }
  const safePath = sanitizeEnvironmentFilePath(filePathRaw);
  if (!safePath) {
    throw new Error('Caminho de arquivo do sandbox inválido ou bloqueado.');
  }
  const ai = getAntigravityGeminiClient();
  const bytes = (await ai.environments.files.download({
    environment: envId,
    path: safePath,
  } as unknown as Parameters<typeof ai.environments.files.download>[0])) as unknown as
    | ArrayBuffer
    | Uint8Array;
  const buf = bytes instanceof Uint8Array ? Buffer.from(bytes) : Buffer.from(bytes);
  const basename = safePath.split('/').pop() || 'sandbox-artifact';
  return { filename: basename, data: buf };
}
