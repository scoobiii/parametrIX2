import React, { useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Code2,
  Download,
  FileCode2,
  FolderOpen,
  Globe,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Terminal,
  Wrench,
} from 'lucide-react';
import {
  ANTIGRAVITY_AGENT_ID,
  ANTIGRAVITY_ALLOWED_MODELS,
  ANTIGRAVITY_DEFAULT_MODEL,
  ANTIGRAVITY_MODEL_LABELS,
  type AntigravityBuiltInTool,
  type AntigravityInteractionReport,
  type AntigravityModelId,
  type AntigravityProofStep,
  type AntigravityWorkspaceSnapshot,
} from '../kernel/antigravityProtocol';

interface SandboxFileItem {
  name: string;
  path: string;
  type: string;
  sizeBytes?: number;
}

interface AntigravityAgentPanelProps {
  cadContext: AntigravityWorkspaceSnapshot;
}

const ANTIGRAVITY_QUICK_PROMPTS = [
  'Executar auditoria matemática NURBS + ISO 2768-f no Python do sandbox e resumir margens estruturais',
  'Gerar script Python paramétrico de verificação VUC (Jacobiano + SF >= 1.5) para a peça ativa',
  'Pesquisar norma AS9100 / ISO 2768-f aplicável e produzir relatório técnico auditável',
];

function getStepBadgeClasses(category: AntigravityProofStep['category'], hasError?: boolean): string {
  if (hasError) {
    return 'bg-rose-500/15 border-rose-400/45 text-rose-200';
  }
  switch (category) {
    case 'thought':
      return 'bg-violet-500/15 border-violet-400/40 text-violet-200';
    case 'code_call':
      return 'bg-amber-500/15 border-amber-400/40 text-amber-200';
    case 'code_result':
      return 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200';
    case 'search':
      return 'bg-sky-500/15 border-sky-400/40 text-sky-200';
    case 'url':
      return 'bg-cyan-500/15 border-cyan-400/40 text-cyan-200';
    case 'mcp':
    case 'function':
      return 'bg-indigo-500/15 border-indigo-400/40 text-indigo-200';
    case 'model_output':
      return 'bg-emerald-500/20 border-emerald-400/50 text-emerald-100';
    default:
      return 'bg-slate-500/15 border-white/15 text-slate-300';
  }
}

function renderStepIcon(category: AntigravityProofStep['category']) {
  switch (category) {
    case 'thought':
      return <Brain className="w-3.5 h-3.5 shrink-0" />;
    case 'code_call':
      return <Code2 className="w-3.5 h-3.5 shrink-0" />;
    case 'code_result':
      return <Terminal className="w-3.5 h-3.5 shrink-0" />;
    case 'search':
      return <Search className="w-3.5 h-3.5 shrink-0" />;
    case 'url':
      return <Globe className="w-3.5 h-3.5 shrink-0" />;
    case 'mcp':
    case 'function':
      return <Wrench className="w-3.5 h-3.5 shrink-0" />;
    case 'model_output':
      return <FileCode2 className="w-3.5 h-3.5 shrink-0" />;
    default:
      return <Link2 className="w-3.5 h-3.5 shrink-0" />;
  }
}

export const AntigravityAgentPanel: React.FC<AntigravityAgentPanelProps> = ({ cadContext }) => {
  const [model, setModel] = useState<AntigravityModelId>(ANTIGRAVITY_DEFAULT_MODEL);
  const [prompt, setPrompt] = useState<string>('');
  const [injectCadContext, setInjectCadContext] = useState<boolean>(true);
  const [useStreaming, setUseStreaming] = useState<boolean>(true);
  const [maxTotalTokens, setMaxTotalTokens] = useState<string>('');
  const [selectedTools, setSelectedTools] = useState<Record<AntigravityBuiltInTool, boolean>>({
    code_execution: true,
    google_search: true,
    url_context: true,
  });

  const [interactionId, setInteractionId] = useState<string | null>(null);
  const [environmentId, setEnvironmentId] = useState<string | null>(null);
  const [report, setReport] = useState<AntigravityInteractionReport | null>(null);
  const [liveDeltaText, setLiveDeltaText] = useState<string>('');
  const [sandboxFiles, setSandboxFiles] = useState<SandboxFileItem[]>([]);
  const [filesBusy, setFilesBusy] = useState<boolean>(false);

  const [busy, setBusy] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<{
    message: string;
    code?: string;
    requiresPaidKey?: boolean;
  } | null>(null);

  const toggleTool = (tool: AntigravityBuiltInTool) => {
    setSelectedTools((prev) => ({ ...prev, [tool]: !prev[tool] }));
  };

  const resetSandboxContinuity = () => {
    setInteractionId(null);
    setEnvironmentId(null);
    setSandboxFiles([]);
    setReport(null);
    setLiveDeltaText('');
    setErrorState(null);
  };

  const fetchSandboxFiles = async (targetEnvId: string) => {
    setFilesBusy(true);
    try {
      const resp = await fetch(
        `/api/antigravity/environments/${encodeURIComponent(targetEnvId)}/files`
      );
      const data = (await resp.json()) as {
        ok?: boolean;
        files?: SandboxFileItem[];
        error?: string;
        code?: string;
        requiresPaidKey?: boolean;
      };
      if (!resp.ok || !data.ok) {
        setErrorState({
          message: data.error || `Falha HTTP ${resp.status} ao listar arquivos do sandbox.`,
          code: data.code,
          requiresPaidKey: data.requiresPaidKey,
        });
        return;
      }
      setSandboxFiles(Array.isArray(data.files) ? data.files : []);
    } catch (err) {
      setErrorState({
        message: err instanceof Error ? err.message : 'Erro de rede ao listar sandbox.',
      });
    } finally {
      setFilesBusy(false);
    }
  };

  const pollInteractionUntilTerminal = async (initialReport: AntigravityInteractionReport) => {
    let latest = initialReport;
    for (let attempt = 0; attempt < 25; attempt++) {
      if (latest.status !== 'in_progress') break;
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const resp = await fetch(
        `/api/antigravity/interactions/${encodeURIComponent(latest.interactionId)}`
      );
      const data = (await resp.json()) as {
        ok?: boolean;
        report?: AntigravityInteractionReport;
        error?: string;
        code?: string;
        requiresPaidKey?: boolean;
      };
      if (!resp.ok || !data.ok || !data.report) {
        setErrorState({
          message: data.error || `Falha HTTP ${resp.status} ao consultar progresso.`,
          code: data.code,
          requiresPaidKey: data.requiresPaidKey,
        });
        return;
      }
      latest = data.report;
      setReport(latest);
      if (latest.interactionId) setInteractionId(latest.interactionId);
      if (latest.environmentId) setEnvironmentId(latest.environmentId);
    }
    if (latest.environmentId) {
      void fetchSandboxFiles(latest.environmentId);
    }
  };

  const handleRunInteraction = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || busy) return;

    const activeToolList = (
      Object.entries(selectedTools) as Array<[AntigravityBuiltInTool, boolean]>
    )
      .filter(([, enabled]) => enabled)
      .map(([name]) => name);

    if (activeToolList.length === 0) {
      setErrorState({
        message: 'Ative pelo menos uma ferramenta do sandbox (code_execution, google_search ou url_context).',
      });
      return;
    }

    setBusy(true);
    setErrorState(null);
    setLiveDeltaText('');

    const payloadBody = {
      prompt: cleanPrompt,
      model,
      maxTotalTokens: maxTotalTokens.trim() || undefined,
      tools: activeToolList,
      previousInteractionId: interactionId ?? undefined,
      environmentId: environmentId ?? undefined,
      cadContext: injectCadContext ? cadContext : null,
      stream: useStreaming,
      background: !useStreaming,
    };

    try {
      const resp = await fetch('/api/antigravity/interactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payloadBody),
      });

      const contentType = resp.headers.get('content-type') || '';
      if (useStreaming && contentType.includes('text/event-stream') && resp.body) {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let completedReport: AntigravityInteractionReport | null = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            const lines = frame.split('\n');
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of lines) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (dataLines.length === 0) continue;
            try {
              const parsed = JSON.parse(dataLines.join('\n')) as {
                text?: string;
                report?: AntigravityInteractionReport;
                error?: string;
                code?: string;
                requiresPaidKey?: boolean;
              };
              if (eventName === 'delta' && parsed.text) {
                setLiveDeltaText((prev) => prev + parsed.text);
              } else if (eventName === 'complete' && parsed.report) {
                completedReport = parsed.report;
                setReport(parsed.report);
                if (parsed.report.interactionId) setInteractionId(parsed.report.interactionId);
                if (parsed.report.environmentId) setEnvironmentId(parsed.report.environmentId);
              } else if (eventName === 'error') {
                setErrorState({
                  message: parsed.error || 'Erro durante stream Antigravity.',
                  code: parsed.code,
                  requiresPaidKey: parsed.requiresPaidKey,
                });
              }
            } catch {
              // Ignore partial SSE JSON fragment
            }
          }
        }

        if (completedReport?.environmentId) {
          void fetchSandboxFiles(completedReport.environmentId);
        }
        return;
      }

      const data = (await resp.json()) as {
        ok?: boolean;
        report?: AntigravityInteractionReport;
        error?: string;
        code?: string;
        requiresPaidKey?: boolean;
      };

      if (!resp.ok || !data.ok || !data.report) {
        setErrorState({
          message: data.error || `Erro HTTP ${resp.status} ao executar Antigravity.`,
          code: data.code,
          requiresPaidKey: data.requiresPaidKey,
        });
        return;
      }

      setReport(data.report);
      if (data.report.interactionId) setInteractionId(data.report.interactionId);
      if (data.report.environmentId) setEnvironmentId(data.report.environmentId);

      if (data.report.status === 'in_progress' && data.report.interactionId) {
        await pollInteractionUntilTerminal(data.report);
      } else if (data.report.environmentId) {
        void fetchSandboxFiles(data.report.environmentId);
      }
    } catch (err) {
      setErrorState({
        message: err instanceof Error ? err.message : 'Falha de rede ao chamar /api/antigravity/interactions.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden bg-[#0b0e14]">
      {/* Left Control Column */}
      <aside className="w-full lg:w-[390px] xl:w-[420px] border-b lg:border-b-0 lg:border-r border-white/10 bg-[#111620] flex flex-col shrink-0 overflow-y-auto">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Rocket className="w-4 h-4 text-fuchsia-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-slate-100 truncate">
                Google Antigravity Agent
              </h2>
              <div className="font-mono-tabular text-[10px] text-fuchsia-300 truncate">
                {ANTIGRAVITY_AGENT_ID}
              </div>
            </div>
          </div>
          {(interactionId || environmentId) && (
            <button
              type="button"
              onClick={resetSandboxContinuity}
              title="Encerrar continuidade atual e abrir nova sandbox Linux"
              className="px-2.5 py-1.5 text-[11px] font-medium bg-[#0c1017] border border-white/15 hover:border-fuchsia-400/50 text-slate-200 rounded-lg inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              Nova Sandbox
            </button>
          )}
        </div>

        <form onSubmit={handleRunInteraction} className="p-4 space-y-3.5 text-xs">
          <div>
            <label htmlFor="antigravity-model-select" className="block text-[11px] text-slate-400 mb-1">
              Modelo Subjacente (Interactions API)
            </label>
            <select
              id="antigravity-model-select"
              value={model}
              onChange={(e) => setModel(e.target.value as AntigravityModelId)}
              className="w-full px-3 py-2 bg-[#0c1017] border border-white/15 rounded-lg text-slate-100 focus:outline-none focus:border-fuchsia-400"
            >
              {ANTIGRAVITY_ALLOWED_MODELS.map((id) => (
                <option key={id} value={id}>
                  {ANTIGRAVITY_MODEL_LABELS[id].label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-400 mt-1">
              {ANTIGRAVITY_MODEL_LABELS[model].summary}
            </p>
          </div>

          <div className="p-3 bg-[#0c1017] border border-white/10 rounded-lg space-y-2">
            <div className="text-[11px] font-semibold text-slate-300">
              Ferramentas Nativas da Sandbox Remota
            </div>
            <div className="flex flex-wrap gap-3">
              {(['code_execution', 'google_search', 'url_context'] as AntigravityBuiltInTool[]).map(
                (toolKey) => (
                  <label key={toolKey} className="flex items-center gap-1.5 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedTools[toolKey]}
                      onChange={() => toggleTool(toolKey)}
                      className="accent-fuchsia-400"
                    />
                    <span className="font-mono-tabular text-[11px]">{toolKey}</span>
                  </label>
                )
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex items-center gap-2 p-2.5 bg-[#0c1017] border border-white/10 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={injectCadContext}
                onChange={(e) => setInjectCadContext(e.target.checked)}
                className="accent-sky-400"
              />
              <span className="text-[11px] text-slate-200">Injetar CAD/FEA ativo</span>
            </label>
            <label className="flex items-center gap-2 p-2.5 bg-[#0c1017] border border-white/10 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={useStreaming}
                onChange={(e) => setUseStreaming(e.target.checked)}
                className="accent-fuchsia-400"
              />
              <span className="text-[11px] text-slate-200">Stream SSE ao vivo</span>
            </label>
          </div>

          <div>
            <label htmlFor="antigravity-max-tokens" className="block text-[11px] text-slate-400 mb-1">
              Orçamento máximo de tokens (opcional, ex: 120000)
            </label>
            <input
              id="antigravity-max-tokens"
              type="number"
              min={1000}
              max={2000000}
              placeholder="Automático (padrão da API)"
              value={maxTotalTokens}
              onChange={(e) => setMaxTotalTokens(e.target.value)}
              className="w-full px-3 py-2 bg-[#0c1017] border border-white/12 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-fuchsia-400"
            />
          </div>

          <div>
            <label htmlFor="antigravity-prompt" className="block text-[11px] text-slate-400 mb-1">
              Objetivo de Engenharia / Pesquisa Autônoma
            </label>
            <textarea
              id="antigravity-prompt"
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Descreva a tarefa de análise, código Python, cálculo NURBS ou pesquisa técnica..."
              className="w-full px-3 py-2 bg-[#0c1017] border border-white/15 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-fuchsia-400 resize-y"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {ANTIGRAVITY_QUICK_PROMPTS.map((qp, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setPrompt(qp)}
                  className="text-left text-[11px] px-2.5 py-1 bg-[#0c1017] border border-white/10 hover:border-fuchsia-400/50 text-slate-300 hover:text-white rounded-md cursor-pointer"
                >
                  {qp.slice(0, 48)}...
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={busy || !prompt.trim()}
            className="w-full min-h-[42px] px-4 py-2 font-semibold text-slate-950 bg-fuchsia-400 hover:bg-fuchsia-300 disabled:opacity-45 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            {busy
              ? 'Executando na Sandbox Google Antigravity...'
              : interactionId
                ? 'Continuar na Sandbox Atual'
                : 'Executar Antigravity'}
          </button>

          {(interactionId || environmentId) && (
            <div className="p-2.5 bg-[#090d14] border border-fuchsia-400/30 rounded-lg font-mono-tabular text-[11px] text-slate-300 space-y-1">
              {environmentId && (
                <div className="truncate">
                  <span className="text-slate-500">Sandbox:</span>{' '}
                  <span className="text-fuchsia-300">{environmentId}</span>
                </div>
              )}
              {interactionId && (
                <div className="truncate">
                  <span className="text-slate-500">Interação:</span>{' '}
                  <span className="text-sky-300">{interactionId}</span>
                </div>
              )}
            </div>
          )}
        </form>
      </aside>

      {/* Right Proof-of-Work & Output Column */}
      <section className="flex-1 min-h-0 flex flex-col overflow-y-auto p-4 sm:p-5 space-y-4">
        {errorState && (
          <div
            role="alert"
            className="p-4 rounded-xl bg-rose-500/12 border border-rose-400/45 text-rose-100 space-y-1.5"
          >
            <div className="flex items-center gap-2 font-semibold text-xs text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>
                Falha na execução real do Google Antigravity
                {errorState.code ? ` (${errorState.code})` : ''}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-rose-100">{errorState.message}</p>
            {errorState.requiresPaidKey && (
              <p className="text-[11px] text-amber-200">
                Nenhuma resposta é simulada quando a cota/chave falta. Configure uma chave Gemini paga em{' '}
                <strong>Settings &gt; Secrets</strong> (<code className="font-mono-tabular">GEMINI_API_KEY</code>).
              </p>
            )}
          </div>
        )}

        {liveDeltaText && (
          <div className="bg-[#111620] border border-fuchsia-400/35 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-fuchsia-300">
              <span>Stream em Tempo Real (Interactions API)</span>
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            </div>
            <pre className="text-xs text-slate-100 whitespace-pre-wrap font-sans leading-relaxed max-h-64 overflow-y-auto">
              {liveDeltaText}
            </pre>
          </div>
        )}

        {!report && !errorState && !liveDeltaText && (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 border border-dashed border-white/12 rounded-xl bg-[#0e131c]">
            <Rocket className="w-8 h-8 text-fuchsia-400 mb-3" />
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Timeline Proof-of-Work &amp; Sandbox Linux
            </h3>
            <p className="text-xs text-slate-400 max-w-md mt-1.5 leading-relaxed">
              Envie um comando à esquerda para acionar <code className="text-fuchsia-300">antigravity-preview-09-2026</code> via API oficial.
              Raciocínio, comandos executados no container remoto, consultas web e artefatos gerados serão listados aqui sem dados simulados.
            </p>
          </div>
        )}

        {report && (
          <>
            {/* Usage & Step Counters */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
              <div className="p-3 bg-[#111620] border border-white/10 rounded-lg">
                <div className="text-slate-400 text-[11px]">Status API</div>
                <div className="font-mono-tabular font-semibold text-emerald-300 uppercase mt-0.5">
                  {report.status}
                </div>
              </div>
              <div className="p-3 bg-[#111620] border border-white/10 rounded-lg">
                <div className="text-slate-400 text-[11px]">Pensamentos</div>
                <div className="font-mono-tabular font-semibold text-violet-300 mt-0.5">
                  {report.stepCounts.thoughts}
                </div>
              </div>
              <div className="p-3 bg-[#111620] border border-white/10 rounded-lg">
                <div className="text-slate-400 text-[11px]">Execuções Sandbox</div>
                <div className="font-mono-tabular font-semibold text-amber-300 mt-0.5">
                  {report.stepCounts.codeExecutions}
                </div>
              </div>
              <div className="p-3 bg-[#111620] border border-white/10 rounded-lg">
                <div className="text-slate-400 text-[11px]">Search / URLs</div>
                <div className="font-mono-tabular font-semibold text-sky-300 mt-0.5">
                  {report.stepCounts.webLookups}
                </div>
              </div>
              <div className="p-3 bg-[#111620] border border-white/10 rounded-lg">
                <div className="text-slate-400 text-[11px]">Tokens Totais</div>
                <div className="font-mono-tabular font-semibold text-slate-100 mt-0.5">
                  {report.usage.totalTokens.toLocaleString('pt-BR')}
                </div>
              </div>
            </div>

            {/* Final Concatenated Output */}
            {report.fullOutputText && (
              <div className="bg-[#111620] border border-emerald-400/35 rounded-xl p-4 space-y-2">
                <div className="text-xs font-semibold text-emerald-300">
                  Síntese Final do Agente ({report.stepCounts.modelOutputs} bloco(s) de saída)
                </div>
                <div className="text-xs text-slate-100 whitespace-pre-wrap leading-relaxed">
                  {report.fullOutputText}
                </div>
              </div>
            )}

            {/* Dynamic Proof-of-Work Timeline */}
            <div className="bg-[#111620] border border-white/10 rounded-xl p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-200">
                Trilha Completa Proof-of-Work ({report.proofSteps.length} etapas verificadas)
              </div>
              <div className="space-y-2.5">
                {report.proofSteps.map((step) => (
                  <div
                    key={step.id}
                    className={`p-3 rounded-lg border ${getStepBadgeClasses(step.category, step.hasError)}`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold mb-1.5">
                      <span className="flex items-center gap-1.5">
                        {renderStepIcon(step.category)}
                        <span>
                          #{step.index} · {step.title}
                        </span>
                      </span>
                      <span className="font-mono-tabular text-[10px] opacity-80">{step.rawType}</span>
                    </div>
                    <pre className="text-[11px] font-mono-tabular whitespace-pre-wrap break-words opacity-95 max-h-60 overflow-y-auto">
                      {step.detail}
                    </pre>
                  </div>
                ))}
              </div>
            </div>

            {/* Sandbox Artifacts List */}
            {environmentId && (
              <div className="bg-[#111620] border border-white/10 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    <FolderOpen className="w-4 h-4 text-fuchsia-300" />
                    <span>Arquivos na Sandbox ({environmentId})</span>
                  </div>
                  <button
                    type="button"
                    disabled={filesBusy}
                    onClick={() => void fetchSandboxFiles(environmentId)}
                    className="px-2.5 py-1.5 text-[11px] bg-[#0c1017] border border-white/15 hover:border-fuchsia-400 text-slate-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${filesBusy ? 'animate-spin' : ''}`} />
                    Atualizar Arquivos
                  </button>
                </div>

                {sandboxFiles.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Nenhum artefato listado no workspace remoto até o momento.
                  </p>
                ) : (
                  <div className="divide-y divide-white/8">
                    {sandboxFiles.map((f) => (
                      <div key={f.path} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-mono-tabular text-slate-100 truncate">{f.path}</div>
                          <div className="text-[10px] text-slate-400">
                            {f.type}
                            {typeof f.sizeBytes === 'number' ? ` · ${f.sizeBytes} bytes` : ''}
                          </div>
                        </div>
                        {f.type !== 'directory' && (
                          <a
                            href={`/api/antigravity/environments/${encodeURIComponent(
                              environmentId
                            )}/download?path=${encodeURIComponent(f.path)}`}
                            download={f.name || undefined}
                            className="px-2.5 py-1 text-[11px] font-medium bg-sky-500/20 border border-sky-400/40 text-sky-200 hover:bg-sky-500/30 rounded-lg inline-flex items-center gap-1 shrink-0"
                          >
                            <Download className="w-3 h-3" />
                            Baixar
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};
