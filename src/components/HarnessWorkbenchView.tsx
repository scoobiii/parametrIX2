import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Box,
  Bug,
  Check,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  runErrorSpaceQuantification,
  type ErrorSpaceQuantificationReport,
} from '../kernel/errorSpaceQuantifier';
import type { IndustrialGbManifest } from '../kernel/industrialGbAutoEvolve';
import {
  M2M_QUICK_TEMPLATES,
  compileMcpToQwenFrame,
  extractVucStatusFromPayload,
  type M2mCompiledFrame,
} from '../kernel/harnessM2mRouter';
import type {
  HarnessLayer,
  HarnessRunResult,
  QwenWireProtocol,
} from '../kernel/qwenSimpleToolHarness';
import type { WorkspaceTab } from '../types/cad';

interface ServerMcpToolItem {
  name: string;
  description?: string;
}

interface M2mExecutionEntry {
  id: string;
  timestamp: string;
  frame: M2mCompiledFrame;
  httpStatus: number;
  latencyMs: number;
  vucStatus: 'PASS' | 'REJECT' | 'PENDING' | 'ERROR';
  vucId: string | null;
  responseText: string;
  errorText?: string;
}

export interface HarnessWorkbenchViewProps {
  activeProjectId?: string;
  partName: string;
  segment: string;
  triangleCount: number;
  volumeCm3: number;
  maxStressMpa: number;
  maxDeflectionMm: number;
  safetyFactor: number;
  machineType: string;
  protocol: QwenWireProtocol;
  onChangeProtocol: (p: QwenWireProtocol) => void;
  onRunHarness: (
    layer: HarnessLayer,
    prompt: string,
    protocolOverride?: QwenWireProtocol
  ) => Promise<HarnessRunResult>;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onOpenMcpSubView: (sub: 'agent' | 'antigravity' | 'live-agents' | 'rpc' | 'connectors') => void;
  onOpenVucModal: () => void;
}

export const HarnessWorkbenchView: React.FC<HarnessWorkbenchViewProps> = ({
  activeProjectId,
  partName,
  segment,
  triangleCount,
  volumeCm3,
  maxStressMpa,
  maxDeflectionMm,
  safetyFactor,
  machineType,
  protocol,
  onChangeProtocol,
  onRunHarness,
  onNavigateTab,
  onOpenMcpSubView,
  onOpenVucModal,
}) => {
  const [rawInput, setRawInput] = useState<string>(M2M_QUICK_TEMPLATES[1].payload);
  const [mobilePane, setMobilePane] = useState<'inbox' | 'inspector' | 'context'>('inspector');
  const [dispatching, setDispatching] = useState<boolean>(false);
  const [serverTools, setServerTools] = useState<ServerMcpToolItem[]>([]);
  const [toolsLoading, setToolsLoading] = useState<boolean>(false);
  const [toolsError, setToolsError] = useState<string | null>(null);
  const [toolFilter, setToolFilter] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [history, setHistory] = useState<M2mExecutionEntry[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [centerMode, setCenterMode] = useState<'inspector' | 'fuzzer' | 'gb-library'>('inspector');
  const [fuzzerCases, setFuzzerCases] = useState<number>(10000);
  const [fuzzerReport, setFuzzerReport] = useState<ErrorSpaceQuantificationReport | null>(null);
  const [fuzzerRunning, setFuzzerRunning] = useState<boolean>(false);
  const [gbManifest, setGbManifest] = useState<IndustrialGbManifest | null>(null);
  const [gbCycles, setGbCycles] = useState<Array<Record<string, unknown>>>([]);
  const [gbLoading, setGbLoading] = useState<boolean>(false);
  const [gbEvolving, setGbEvolving] = useState<boolean>(false);
  const [gbStatusMsg, setGbStatusMsg] = useState<string | null>(null);

  const fetchGbLibrary = useCallback(async () => {
    setGbLoading(true);
    try {
      const resp = await fetch('/api/library/industrial-gb');
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
      }
      setGbManifest(data.manifest ?? null);
      setGbCycles(Array.isArray(data.recentCycles) ? data.recentCycles : []);
    } catch (err) {
      setGbStatusMsg(err instanceof Error ? err.message : 'Falha ao ler biblioteca GB/T.');
    } finally {
      setGbLoading(false);
    }
  }, []);

  const handleEvolveGb = useCallback(
    async (batchSize = 2) => {
      setGbEvolving(true);
      setGbStatusMsg(null);
      try {
        const resp = await fetch('/api/library/industrial-gb/evolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ batchSize }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data?.rejectedReasons?.join(' · ') || data?.error || `HTTP ${resp.status}`);
        }
        setGbManifest(data.manifest ?? null);
        setGbStatusMsg(
          data.status === 'CONVERGED'
            ? `Convergido: ${data.afterCount}/${data.manifest?.catalogTotalCount ?? data.afterCount} SKUs GB/T verificados.`
            : `Geração ${data.generation} promovida (${data.beforeCount}→${data.afterCount}, score ${data.afterScore}).`
        );
        await fetchGbLibrary();
      } catch (err) {
        setGbStatusMsg(err instanceof Error ? err.message : 'Ciclo rejeitado pelo gate.');
      } finally {
        setGbEvolving(false);
      }
    },
    [fetchGbLibrary]
  );

  const handleRunFuzzer = useCallback((cases: number) => {
    setFuzzerCases(cases);
    setCenterMode('fuzzer');
    setMobilePane('inspector');
    setFuzzerRunning(true);
    window.setTimeout(() => {
      const report = runErrorSpaceQuantification({ iterations: cases, seed: 20261219 });
      setFuzzerReport(report);
      setFuzzerRunning(false);
    }, 10);
  }, []);

  const previewFrame = useMemo(
    () =>
      compileMcpToQwenFrame({
        rawInput,
        protocol,
        fallbackLayer: 'cad',
        projectId: activeProjectId || 'active-workspace',
      }),
    [rawInput, protocol, activeProjectId]
  );

  const activeEntry = useMemo(
    () => history.find((item) => item.id === selectedEntryId) ?? history[0] ?? null,
    [history, selectedEntryId]
  );

  const fetchServerMcpTools = useCallback(async () => {
    setToolsLoading(true);
    setToolsError(null);
    try {
      const resp = await fetch('/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} em POST /api/mcp`);
      }
      const data = (await resp.json()) as {
        result?: { tools?: ServerMcpToolItem[] };
        error?: { message?: string };
      };
      if (data.error) {
        throw new Error(data.error.message || 'Erro JSON-RPC ao listar ferramentas.');
      }
      setServerTools(Array.isArray(data.result?.tools) ? data.result!.tools : []);
    } catch (err) {
      setToolsError(err instanceof Error ? err.message : 'Falha ao consultar POST /api/mcp');
    } finally {
      setToolsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchServerMcpTools();
  }, [fetchServerMcpTools]);

  const filteredTools = useMemo(() => {
    const q = toolFilter.trim().toLowerCase();
    if (!q) return serverTools;
    return serverTools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q)
    );
  }, [serverTools, toolFilter]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Clipboard blocked in sandbox iframe
    }
  };

  const handleDispatch = async (overrideInput?: string, overrideRoute?: 'mcp' | 'harness') => {
    const targetInput = (overrideInput ?? rawInput).trim();
    if (!targetInput || dispatching) return;

    const frame = compileMcpToQwenFrame({
      rawInput: targetInput,
      protocol,
      fallbackLayer: 'cad',
      projectId: activeProjectId || 'active-workspace',
    });

    const route = overrideRoute ?? frame.routeTarget;
    setDispatching(true);
    setMobilePane('inspector');
    const started = performance.now();

    try {
      let httpStatus = 200;
      let parsedPayload: unknown = null;
      let responseText = '';
      let errorText: string | undefined;

      if (route === 'mcp') {
        const resp = await fetch('/api/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: frame.mcpEnvelopeJson,
        });
        httpStatus = resp.status;
        parsedPayload = await resp.json();
        let displayPayload: unknown = parsedPayload;
        if (parsedPayload && typeof parsedPayload === 'object') {
          const obj = parsedPayload as {
            result?: { content?: Array<{ type?: string; text?: string }> };
          };
          const rawText = obj.result?.content?.[0]?.text;
          if (typeof rawText === 'string' && rawText.trim().startsWith('{')) {
            try {
              const decoded = JSON.parse(rawText) as unknown;
              displayPayload = {
                ...(parsedPayload as Record<string, unknown>),
                result: {
                  ...obj.result,
                  decodedContent: decoded,
                },
              };
            } catch {
              displayPayload = parsedPayload;
            }
          }
        }
        responseText = JSON.stringify(displayPayload, null, 2);
        if (!resp.ok) {
          errorText = `HTTP ${resp.status} retornado por POST /api/mcp`;
        }
      } else {
        const runRes = await onRunHarness(frame.layer, targetInput, frame.protocol);
        parsedPayload = runRes;
        responseText = JSON.stringify(
          {
            authority: runRes.authority ?? 'HARNESS',
            layer: runRes.layer,
            engineId: runRes.engineId,
            activeProject: runRes.activeProject.id,
            qwenPacket: {
              protocol: runRes.qwenPacket.protocol,
              fnId: runRes.qwenPacket.fnId,
              wirePayload: runRes.qwenPacket.wirePayload,
              wireBytes: runRes.qwenPacket.wireBytes,
              speedupFactor: runRes.qwenPacket.speedupFactor,
              qwenTransport: runRes.qwenPacket.qwenTransport,
            },
            vucHash: runRes.vucHash,
            geometryValidation: runRes.geometryValidation,
            actionsToApply: runRes.actionsToApply,
            toolCallLog: runRes.toolCallLog,
          },
          null,
          2
        );
      }

      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const vucInfo = extractVucStatusFromPayload(parsedPayload);
      const entry: M2mExecutionEntry = {
        id: `m2m-${Date.now().toString(36)}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        frame,
        httpStatus,
        latencyMs,
        vucStatus: vucInfo.status,
        vucId: vucInfo.vucId,
        responseText,
        errorText,
      };
      setHistory((prev) => [entry, ...prev].slice(0, 30));
      setSelectedEntryId(entry.id);
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const msg = err instanceof Error ? err.message : String(err);
      const entry: M2mExecutionEntry = {
        id: `m2m-${Date.now().toString(36)}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        frame,
        httpStatus: 0,
        latencyMs,
        vucStatus: 'ERROR',
        vucId: null,
        responseText: JSON.stringify({ error: msg }, null, 2),
        errorText: msg,
      };
      setHistory((prev) => [entry, ...prev].slice(0, 30));
      setSelectedEntryId(entry.id);
    } finally {
      setDispatching(false);
    }
  };

  const handleLoadServerTool = (tool: ServerMcpToolItem) => {
    const rpcPayload = JSON.stringify(
      {
        jsonrpc: '2.0',
        id: Date.now() % 10000,
        method: 'tools/call',
        params: {
          name: tool.name,
          arguments: { allowPresets: false },
        },
      },
      null,
      2
    );
    setRawInput(rpcPayload);
    setMobilePane('inspector');
  };

  const displayedFrame = activeEntry?.frame ?? previewFrame;
  const displayedWire =
    protocol === 'compact-json'
      ? displayedFrame.compactJsonPayload
      : displayedFrame.qwenWirePayload;

  return (
    <div className="w-full h-full flex flex-col bg-[#080b10] text-slate-100 overflow-hidden">
      {/* Slim Workbench Command Header */}
      <div className="px-3 sm:px-5 py-2 border-b border-white/10 bg-[#0d121a] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-sky-400 shrink-0" />
            <h1 className="font-sans text-sm font-semibold tracking-normal text-slate-100 truncate">
              DeepSeek Harness · Qwen 0.5B Inspector
            </h1>
          </div>
          <span className="hidden md:inline font-mono-tabular text-[11px] text-emerald-300 border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 rounded">
            MCP JSON-RPC 2.0 → M2M
          </span>
          <span className="hidden xl:inline font-mono-tabular text-[11px] text-slate-400">
            allowPresets=false · CAD_ONLY / AS9100
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Protocol Wire Toggle */}
          <div
            role="group"
            aria-label="Protocolo máquina-a-máquina para Qwen 0.5B"
            className="flex items-center bg-[#080b10] border border-white/12 rounded-lg p-0.5 text-[11px] font-mono-tabular"
          >
            <button
              type="button"
              onClick={() => onChangeProtocol('simpletool-wire')}
              className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                protocol === 'simpletool-wire'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              STv1 Wire
            </button>
            <button
              type="button"
              onClick={() => onChangeProtocol('compact-json')}
              className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                protocol === 'compact-json'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Compact JSON
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              if (centerMode === 'gb-library') {
                setCenterMode('inspector');
              } else {
                setCenterMode('gb-library');
                setMobilePane('inspector');
                void fetchGbLibrary();
              }
            }}
            className={`min-h-[34px] px-2.5 py-1 text-xs font-semibold border rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              centerMode === 'gb-library'
                ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                : 'bg-[#141a24] border-emerald-400/30 text-emerald-200 hover:border-emerald-400/60'
            }`}
            title="Biblioteca industrial chinesa GB/T com STL binário estanque e auto-evolução"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">GB/T Real</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (centerMode === 'fuzzer') {
                setCenterMode('inspector');
              } else {
                setCenterMode('fuzzer');
                setMobilePane('inspector');
                if (!fuzzerReport) {
                  handleRunFuzzer(fuzzerCases);
                }
              }
            }}
            className={`min-h-[34px] px-2.5 py-1 text-xs font-semibold border rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              centerMode === 'fuzzer'
                ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                : 'bg-[#141a24] border-amber-400/30 text-amber-200 hover:border-amber-400/60'
            }`}
            title="Quantificar espaço de erros (PROTO, GOV, GEOM, PHYS, SEC e gap SEM)"
          >
            <Bug className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Fuzzer VUC</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('viewport')}
            className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-sky-500/15 border border-sky-400/40 text-sky-200 hover:bg-sky-500/25 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Box className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Editor 3D IX</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenMcpSubView('antigravity')}
            className="min-h-[34px] px-2.5 py-1 text-xs font-medium bg-[#141a24] border border-fuchsia-400/35 text-fuchsia-200 hover:border-fuchsia-400 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            title="Abrir Google Antigravity"
          >
            <Rocket className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Antigravity</span>
          </button>
        </div>
      </div>

      {/* Mobile Pane Switcher */}
      <div className="lg:hidden flex border-b border-white/10 bg-[#0d121a] text-xs font-semibold shrink-0">
        {(
          [
            { id: 'inbox', label: 'MCP Inbox' },
            { id: 'inspector', label: 'Qwen Inspector' },
            { id: 'context', label: `Peça & Log (${history.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMobilePane(tab.id)}
            className={`flex-1 py-2.5 border-b-2 cursor-pointer ${
              mobilePane === tab.id
                ? 'border-sky-400 text-sky-300 bg-[#090d14]'
                : 'border-transparent text-slate-400'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 3-Column IDE Workbench */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Column 1: MCP Inbox & Live Server Tool Catalog */}
        <aside
          className={`${
            mobilePane === 'inbox' ? 'flex' : 'hidden lg:flex'
          } w-full lg:w-[350px] xl:w-[375px] border-r border-white/10 bg-[#0d121a] flex-col shrink-0 overflow-hidden`}
        >
          <div className="p-3 border-b border-white/10 space-y-2.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="harness-m2m-input"
                className="text-[11px] font-semibold uppercase tracking-wider text-slate-400"
              >
                Frame de Entrada (MCP / JSON)
              </label>
              <span className="font-mono-tabular text-[10px] text-sky-300">
                {previewFrame.inputKind} → {previewFrame.routeTarget.toUpperCase()}
              </span>
            </div>

            <textarea
              id="harness-m2m-input"
              rows={8}
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              spellCheck={false}
              className="w-full p-2.5 bg-[#080b10] border border-white/15 focus:border-sky-400 rounded-lg font-mono-tabular text-[11px] text-slate-100 leading-relaxed focus:outline-none resize-y"
              placeholder='{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"cad_run_structural_fea","arguments":{"forceN":4500}}}'
            />

            <div className="flex flex-wrap gap-1.5">
              {M2M_QUICK_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  title={tpl.description}
                  onClick={() => setRawInput(tpl.payload)}
                  className="px-2 py-1 text-[10px] font-mono-tabular bg-[#141a24] border border-white/10 hover:border-sky-400/50 text-slate-300 hover:text-white rounded cursor-pointer"
                >
                  {tpl.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={dispatching || !rawInput.trim()}
                onClick={() => void handleDispatch(undefined, 'mcp')}
                className="min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-45 text-slate-950 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {dispatching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Executar /api/mcp
              </button>
              <button
                type="button"
                disabled={dispatching || !rawInput.trim()}
                onClick={() => void handleDispatch(undefined, 'harness')}
                className="min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-emerald-500/20 border border-emerald-400/45 hover:bg-emerald-500/30 disabled:opacity-45 text-emerald-200 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                Despachar Qwen
              </button>
            </div>
          </div>

          {/* Live Registered MCP Tools from POST /api/mcp */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="px-3 py-2 border-b border-white/8 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-300 flex items-center gap-1.5">
                <Wrench className="w-3.5 h-3.5 text-sky-400" />
                Ferramentas Reais ({serverTools.length})
              </span>
              <button
                type="button"
                onClick={() => void fetchServerMcpTools()}
                aria-label="Atualizar lista de ferramentas MCP do servidor"
                className="p-1 text-slate-400 hover:text-white rounded cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${toolsLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="px-3 py-2 border-b border-white/8">
              <input
                type="search"
                aria-label="Filtrar ferramentas MCP"
                value={toolFilter}
                onChange={(e) => setToolFilter(e.target.value)}
                placeholder="Filtrar ferramenta MCP..."
                className="w-full px-2.5 py-1.5 text-xs bg-[#080b10] border border-white/12 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-white/6">
              {toolsError && (
                <div className="p-3 text-xs text-rose-300 bg-rose-500/10">{toolsError}</div>
              )}
              {!toolsError && filteredTools.length === 0 && (
                <div className="p-3 text-xs text-slate-500">
                  {toolsLoading ? 'Consultando /api/mcp...' : 'Nenhuma ferramenta encontrada.'}
                </div>
              )}
              {filteredTools.map((tool) => (
                <button
                  key={tool.name}
                  type="button"
                  onClick={() => handleLoadServerTool(tool)}
                  className="w-full text-left px-3 py-2 hover:bg-white/5 transition-colors cursor-pointer space-y-0.5"
                >
                  <div className="font-mono-tabular text-[11px] text-sky-300 truncate">
                    {tool.name}
                  </div>
                  {tool.description && (
                    <div className="text-[10px] text-slate-400 line-clamp-2 leading-snug">
                      {tool.description}
                    </div>
                  )}
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Column 2: Machine-to-Machine Qwen 0.5B Inspector or Error-Space Fuzzer */}
        <section
          className={`${
            mobilePane === 'inspector' ? 'flex' : 'hidden lg:flex'
          } flex-1 min-w-0 min-h-0 flex-col overflow-hidden bg-[#080b10]`}
        >
          {centerMode === 'gb-library' ? (
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                    <Sparkles className="w-4 h-4 text-emerald-400" />
                    <span>Biblioteca Industrial Chinesa GB/T · Auto-Evolução</span>
                  </div>
                  <p className="text-xs text-slate-400 max-w-2xl">
                    Peças e subconjuntos reais (SFU1605/2005, BK12/BF12, GB/T 70.1, 276, 1096, 3452.1, 5237, 9119) aprovados pelo <span className="font-mono-tabular text-emerald-300">Anti-Lego Gate</span> com STL binário estanque, BOM, SHA-256 e script FreeCAD AP214.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={gbEvolving}
                    onClick={() => void handleEvolveGb(2)}
                    className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-emerald-500 text-slate-950 rounded-lg hover:bg-emerald-400 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {gbEvolving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    Evoluir +2 SKUs
                  </button>
                  <button
                    type="button"
                    disabled={gbLoading}
                    onClick={() => void fetchGbLibrary()}
                    className="min-h-[34px] px-2.5 py-1 text-xs border border-white/15 text-slate-200 rounded-lg hover:border-white/30 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${gbLoading ? 'animate-spin' : ''}`} />
                    Atualizar
                  </button>
                  <button
                    type="button"
                    onClick={() => setCenterMode('inspector')}
                    className="min-h-[34px] px-2.5 py-1 text-xs border border-white/15 text-slate-300 rounded-lg hover:text-white cursor-pointer"
                  >
                    Voltar
                  </button>
                </div>
              </div>

              {gbStatusMsg && (
                <div className="px-3 py-2 text-xs rounded-lg border border-emerald-400/30 bg-emerald-500/10 text-emerald-200 font-mono-tabular">
                  {gbStatusMsg}
                </div>
              )}

              {gbManifest && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-tabular">
                  <div className="p-2.5 rounded-lg bg-[#0d121a] border border-white/10">
                    <div className="text-[10px] uppercase text-slate-400">Geração</div>
                    <div className="text-base font-semibold text-white">v{gbManifest.generation}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#0d121a] border border-white/10">
                    <div className="text-[10px] uppercase text-slate-400">Catálogo</div>
                    <div className="text-base font-semibold text-emerald-300">
                      {gbManifest.promotedCount}/{gbManifest.catalogTotalCount}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#0d121a] border border-white/10">
                    <div className="text-[10px] uppercase text-slate-400">Score Anti-Lego</div>
                    <div className="text-base font-semibold text-sky-300">{gbManifest.qualityScore.toFixed(2)}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#0d121a] border border-white/10">
                    <div className="text-[10px] uppercase text-slate-400">Estado</div>
                    <div className="text-sm font-semibold text-amber-300">{gbManifest.status}</div>
                  </div>
                </div>
              )}

              <div className="rounded-lg border border-white/10 bg-[#0d121a] divide-y divide-white/5">
                {(gbManifest?.entries ?? []).map((entry) => (
                  <div key={entry.id} className="p-3 hover:bg-white/[0.03] space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-100 leading-snug">
                          {entry.name}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-slate-400 leading-snug">
                          {entry.standard} · {entry.isoEquivalent} · {entry.tolerance} · BOM {entry.bomCount}
                        </div>
                      </div>
                      <a
                        href={`/api/library/industrial-gb/stl/${entry.id}`}
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-400/35 text-sky-200 hover:bg-sky-500/15 font-mono-tabular text-[11px]"
                      >
                        <Download className="w-3 h-3" />
                        .STL
                      </a>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-tabular text-[11px] text-slate-300">
                      <span>
                        <span className="text-slate-500">tri </span>
                        {entry.metrics.triangleCount.toLocaleString('pt-BR')}
                      </span>
                      <span>
                        <span className="text-slate-500">vol </span>
                        {entry.metrics.volumeMm3.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mm³
                      </span>
                      <span>
                        <span className="text-slate-500">estanque </span>
                        <span className={entry.metrics.watertight ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                          {entry.metrics.watertight ? 'SIM' : 'NÃO'}
                        </span>
                      </span>
                      <span>
                        <span className="text-slate-500">score </span>
                        <span className="text-emerald-300 font-semibold">{entry.gate.score.toFixed(1)}</span>
                      </span>
                      <span className="text-slate-500">{entry.supplyChainRegion}</span>
                    </div>
                  </div>
                ))}
                {!gbLoading && (gbManifest?.entries ?? []).length === 0 && (
                  <div className="px-3 py-6 text-center text-xs text-slate-400">
                    Nenhuma peça promovida ainda. Clique em Evoluir +2 SKUs.
                  </div>
                )}
              </div>

              {gbManifest?.honestNote && (
                <div className="p-3 rounded-lg border border-amber-400/20 bg-amber-500/5 text-[11px] text-amber-200/90">
                  {gbManifest.honestNote}
                </div>
              )}

              {gbCycles.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Ledger de Evolução ({gbCycles.length} registros recentes)
                  </div>
                  <div className="space-y-1 font-mono-tabular text-[11px]">
                    {gbCycles.slice(0, 5).map((cyc, idx) => (
                      <div
                        key={idx}
                        className="px-2.5 py-1.5 rounded bg-[#0d121a] border border-white/10 flex flex-wrap items-center justify-between gap-2"
                      >
                        <span
                          className={
                            cyc.status === 'PROMOTED'
                              ? 'text-emerald-300 font-semibold'
                              : cyc.status === 'REJECTED'
                                ? 'text-rose-300 font-semibold'
                                : 'text-sky-300 font-semibold'
                          }
                        >
                          gen={String(cyc.generation)} · {String(cyc.status)}
                        </span>
                        <span className="text-slate-300">
                          {String(cyc.beforeCount)}→{String(cyc.afterCount)} · score {String(cyc.afterScore)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : centerMode === 'fuzzer' ? (
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                    <Bug className="w-4 h-4 text-amber-400" />
                    <span>Quantificador Determinístico do Espaço de Erros</span>
                  </div>
                  <p className="text-xs text-slate-400 max-w-2xl">
                    Em vez de prometer &ldquo;impossível errar&rdquo;, executa oráculos reais do kernel sobre 6 classes de falha com PRNG determinístico + shrinker recursivo, e expõe abertamente o gap semântico (<span className="font-mono-tabular text-amber-300">SEM</span>).
                  </p>
                </div>
                <div className="flex items-center gap-1.5 font-mono-tabular text-xs">
                  {([1000, 10000, 100000] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={fuzzerRunning}
                      onClick={() => handleRunFuzzer(n)}
                      className={`px-2.5 py-1.5 rounded-lg border cursor-pointer disabled:opacity-50 ${
                        fuzzerCases === n && fuzzerReport?.executedCases === n
                          ? 'bg-amber-500 text-slate-950 border-amber-400 font-semibold'
                          : 'bg-[#0d121a] border-white/15 text-slate-200 hover:border-amber-400/50'
                      }`}
                    >
                      {n === 1000 ? '1K' : n === 10000 ? '10K' : '100K'}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setCenterMode('inspector')}
                    className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-[#0d121a] text-slate-300 hover:text-white cursor-pointer"
                  >
                    Voltar
                  </button>
                </div>
              </div>

              {fuzzerRunning && (
                <div className="p-8 text-center font-mono-tabular text-xs text-amber-300 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Executando {fuzzerCases.toLocaleString('pt-BR')} casos adversariais...</span>
                </div>
              )}

              {!fuzzerRunning && fuzzerReport && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono-tabular text-xs">
                    <div className="p-3 rounded-lg bg-[#0d121a] border border-white/10">
                      <div className="text-[10px] text-slate-500 uppercase">Casos Reais</div>
                      <div className="text-sm font-semibold text-slate-100 mt-0.5">
                        {fuzzerReport.executedCases.toLocaleString('pt-BR')}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#0d121a] border border-white/10">
                      <div className="text-[10px] text-slate-500 uppercase">Vazão</div>
                      <div className="text-sm font-semibold text-sky-300 mt-0.5">
                        {fuzzerReport.casesPerSecond.toLocaleString('pt-BR')}/s
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#0d121a] border border-white/10">
                      <div className="text-[10px] text-slate-500 uppercase">Tempo</div>
                      <div className="text-sm font-semibold text-slate-200 mt-0.5">
                        {fuzzerReport.durationMs} ms
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#0d121a] border border-white/10">
                      <div className="text-[10px] text-slate-500 uppercase">Quebras</div>
                      <div
                        className={`text-sm font-semibold mt-0.5 ${
                          fuzzerReport.totalInvariantFailures === 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {fuzzerReport.totalInvariantFailures}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#0d121a] border border-amber-400/35">
                      <div className="text-[10px] text-amber-300 uppercase">Blind Spots (SEM)</div>
                      <div className="text-sm font-semibold text-amber-300 mt-0.5">
                        {fuzzerReport.totalBlindSpots.toLocaleString('pt-BR')}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                    {fuzzerReport.classes.map((cls) => (
                      <div
                        key={cls.id}
                        className={`p-3 rounded-xl bg-[#0d121a] border space-y-2 ${
                          cls.status === 'FAIL'
                            ? 'border-rose-400/50'
                            : cls.status === 'BLIND_SPOT'
                              ? 'border-amber-400/45'
                              : 'border-emerald-400/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tabular text-xs font-bold text-slate-100">
                            {cls.id} · {cls.label}
                          </span>
                          <span
                            className={`font-mono-tabular text-[10px] px-1.5 py-0.5 rounded border ${
                              cls.status === 'FAIL'
                                ? 'text-rose-300 border-rose-400/40 bg-rose-500/10'
                                : cls.status === 'BLIND_SPOT'
                                  ? 'text-amber-300 border-amber-400/40 bg-amber-500/10'
                                  : 'text-emerald-300 border-emerald-400/30 bg-emerald-500/10'
                            }`}
                          >
                            {cls.status}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 leading-snug">{cls.summary}</p>
                        <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[10px] pt-1 border-t border-white/8">
                          <div>
                            <div className="text-slate-500">Testados</div>
                            <div className="text-slate-200">{cls.testedCount.toLocaleString('pt-BR')}</div>
                          </div>
                          <div>
                            <div className="text-slate-500">Bloqueados</div>
                            <div className="text-sky-300">{cls.rejectedCorrectlyCount.toLocaleString('pt-BR')}</div>
                          </div>
                          <div>
                            <div className="text-slate-500">{cls.id === 'SEM' ? 'Gap' : 'Falhas'}</div>
                            <div
                              className={
                                cls.id === 'SEM'
                                  ? 'text-amber-300 font-semibold'
                                  : cls.invariantFailures > 0
                                    ? 'text-rose-400 font-semibold'
                                    : 'text-emerald-400'
                              }
                            >
                              {cls.id === 'SEM'
                                ? cls.blindSpotCount.toLocaleString('pt-BR')
                                : cls.invariantFailures}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="p-3 rounded-xl bg-[#0d121a] border border-white/10 text-[11px] text-slate-300 space-y-1 font-mono-tabular">
                    <div className="text-slate-400">
                      seed={fuzzerReport.seed} · veredito={fuzzerReport.verdict} · CLI: npm run verify:error-space -- --cases=1000000
                    </div>
                    <div className="font-sans text-slate-400">{fuzzerReport.methodology}</div>
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
              {/* Compact Measured Metrics Strip */}
              <div className="px-4 py-2.5 border-b border-white/10 bg-[#0b1017] grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs shrink-0">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Bytes (MCP → Wire)</div>
                  <div className="font-mono-tabular font-semibold text-slate-100 mt-0.5">
                    {displayedFrame.rawBytes} B → <span className="text-sky-300">{displayedFrame.wireBytes} B</span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Compressão</div>
                  <div className="font-mono-tabular font-semibold text-emerald-300 mt-0.5">
                    {displayedFrame.speedupFactor}×
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Tokens Poupados</div>
                  <div className="font-mono-tabular font-semibold text-amber-300 mt-0.5">
                    ~{displayedFrame.estimatedTokensSaved}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Latência Real</div>
                  <div className="font-mono-tabular font-semibold text-slate-200 mt-0.5">
                    {activeEntry ? `${activeEntry.latencyMs} ms` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Prova VUC</div>
                  <div
                    className={`font-mono-tabular font-semibold mt-0.5 flex items-center gap-1 ${
                      activeEntry?.vucStatus === 'PASS'
                        ? 'text-emerald-400'
                        : activeEntry?.vucStatus === 'REJECT' || activeEntry?.vucStatus === 'ERROR'
                          ? 'text-rose-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {activeEntry?.vucStatus === 'PASS' && <ShieldCheck className="w-3.5 h-3.5" />}
                    {(activeEntry?.vucStatus === 'REJECT' || activeEntry?.vucStatus === 'ERROR') && (
                      <ShieldAlert className="w-3.5 h-3.5" />
                    )}
                    <span>{activeEntry?.vucStatus ?? 'AGUARDANDO'}</span>
                  </div>
                </div>
              </div>

              {/* Inspector Wire Flow */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
                {/* Stage 1 + Stage 2 Side by Side */}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                  {/* Stage 1: Raw MCP Input */}
                  <div className="bg-[#0d121a] border border-white/10 rounded-xl overflow-hidden flex flex-col">
                    <div className="px-3 py-2 border-b border-white/8 flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                        <span>1. MCP INPUT (JSON-RPC 2.0)</span>
                        <ArrowRight className="w-3 h-3 text-slate-500" />
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy('mcp', displayedFrame.mcpEnvelopeJson)}
                        className="text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'mcp' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        <span>Copiar</span>
                      </button>
                    </div>
                    <pre className="p-3 font-mono-tabular text-[11px] text-slate-200 overflow-x-auto max-h-56 leading-relaxed">
                      {displayedFrame.mcpEnvelopeJson}
                    </pre>
                  </div>

                  {/* Stage 2: Compact M2M Wire forwarded to Qwen 0.5B */}
                  <div className="bg-[#0d121a] border border-sky-400/35 rounded-xl overflow-hidden flex flex-col">
                    <div className="px-3 py-2 border-b border-sky-400/20 bg-sky-500/5 flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-sky-300 flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5" />
                        <span>
                          2. HARNESS → QWEN 0.5B ({protocol === 'compact-json' ? 'COMPACT JSON' : 'STv1 WIRE'})
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy('wire', displayedWire)}
                        className="text-sky-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'wire' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        <span>Copiar</span>
                      </button>
                    </div>
                    <pre className="p-3 font-mono-tabular text-[12px] text-emerald-300 whitespace-pre-wrap break-all overflow-x-auto max-h-56 leading-relaxed">
                      {displayedWire}
                    </pre>
                    <div className="px-3 py-1.5 border-t border-white/8 text-[10px] font-mono-tabular text-slate-400 flex items-center justify-between">
                      <span>fn: {displayedFrame.toolName}</span>
                      <span>eixo: {displayedFrame.layer.toUpperCase()}</span>
                    </div>
                  </div>
                </div>

                {/* Stage 3: Deterministic Kernel Output */}
                <div
                  className={`bg-[#0d121a] border rounded-xl overflow-hidden ${
                    activeEntry?.vucStatus === 'REJECT' || activeEntry?.vucStatus === 'ERROR'
                      ? 'border-rose-400/45'
                      : activeEntry?.vucStatus === 'PASS'
                        ? 'border-emerald-400/35'
                        : 'border-white/10'
                  }`}
                >
                  <div className="px-3 py-2 border-b border-white/8 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-slate-200 flex items-center gap-2">
                      <span>3. KERNEL OUTPUT &amp; PROVA VUC</span>
                      {activeEntry && (
                        <span className="font-mono-tabular text-[10px] text-slate-400">
                          HTTP {activeEntry.httpStatus || 'ERR'} · {activeEntry.timestamp}
                          {activeEntry.vucId ? ` · ${activeEntry.vucId.slice(0, 18)}` : ''}
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-2">
                      {activeEntry && (
                        <button
                          type="button"
                          onClick={() => void handleCopy('out', activeEntry.responseText)}
                          className="text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedKey === 'out' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          <span>Copiar</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onOpenVucModal}
                        className="text-sky-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>Modal VUC</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {!activeEntry ? (
                    <div className="p-8 text-center space-y-2">
                      <div className="font-mono-tabular text-xs font-semibold text-slate-300">
                        AGUARDANDO FRAME MCP
                      </div>
                      <p className="text-xs text-slate-500 max-w-md mx-auto">
                        O preview acima já está compilado em tempo real. Clique em{' '}
                        <strong className="text-sky-300">Executar /api/mcp</strong> ou{' '}
                        <strong className="text-emerald-300">Despachar Qwen</strong> para receber a resposta determinística real do servidor.
                      </p>
                    </div>
                  ) : (
                    <>
                      {activeEntry.errorText && (
                        <div className="px-3 py-2 bg-rose-500/12 border-b border-rose-400/30 text-xs text-rose-200 font-mono-tabular">
                          {activeEntry.errorText}
                        </div>
                      )}
                      <pre className="p-3 font-mono-tabular text-[11px] text-slate-200 whitespace-pre-wrap break-words overflow-x-auto max-h-[380px] leading-relaxed">
                        {activeEntry.responseText}
                      </pre>
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </section>

        {/* Column 3: Active CAD State & Execution Log */}
        <aside
          className={`${
            mobilePane === 'context' ? 'flex' : 'hidden lg:flex'
          } w-full lg:w-[290px] xl:w-[310px] border-l border-white/10 bg-[#0d121a] flex-col shrink-0 overflow-hidden`}
        >
          {/* Active Geometry Telemetry */}
          <div className="p-3.5 border-b border-white/10 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Estado CAD / VUC Ativo
              </span>
              <span className="font-mono-tabular text-[10px] text-emerald-300">{segment}</span>
            </div>
            <div className="font-semibold text-slate-100 truncate">{partName}</div>
            <div className="grid grid-cols-2 gap-2 font-mono-tabular text-[11px]">
              <div className="p-2 bg-[#080b10] border border-white/8 rounded">
                <div className="text-[10px] text-slate-500">Triângulos</div>
                <div className="text-slate-100">{triangleCount.toLocaleString('pt-BR')}</div>
              </div>
              <div className="p-2 bg-[#080b10] border border-white/8 rounded">
                <div className="text-[10px] text-slate-500">Volume</div>
                <div className="text-slate-100">{volumeCm3.toFixed(1)} cm³</div>
              </div>
              <div className="p-2 bg-[#080b10] border border-white/8 rounded">
                <div className="text-[10px] text-slate-500">Von Mises</div>
                <div className="text-rose-300">{maxStressMpa} MPa</div>
              </div>
              <div className="p-2 bg-[#080b10] border border-white/8 rounded">
                <div className="text-[10px] text-slate-500">Segurança (SF)</div>
                <div className={safetyFactor >= 1.5 ? 'text-emerald-400' : 'text-rose-400'}>
                  {safetyFactor}
                </div>
              </div>
              <div className="p-2 bg-[#080b10] border border-white/8 rounded">
                <div className="text-[10px] text-slate-500">Deflexão</div>
                <div className="text-slate-100">{maxDeflectionMm} mm</div>
              </div>
              <div className="p-2 bg-[#080b10] border border-white/8 rounded">
                <div className="text-[10px] text-slate-500">CAM</div>
                <div className="text-amber-300 truncate">{machineType}</div>
              </div>
            </div>
          </div>

          {/* Fast Axis Routing */}
          <div className="p-3 border-b border-white/10 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 px-1">
              Módulos de Engenharia
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => onNavigateTab('viewport')}
                className="px-2.5 py-1.5 bg-[#141a24] border border-white/10 hover:border-sky-400/50 text-slate-200 rounded-md text-left inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Box className="w-3 h-3 text-sky-400" />
                CAD 3D IX
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('sustainability')}
                className="px-2.5 py-1.5 bg-[#141a24] border border-white/10 hover:border-emerald-400/50 text-slate-200 rounded-md text-left inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Layers className="w-3 h-3 text-emerald-400" />
                CAE / FEA
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('cam')}
                className="px-2.5 py-1.5 bg-[#141a24] border border-white/10 hover:border-amber-400/50 text-slate-200 rounded-md text-left inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Cpu className="w-3 h-3 text-amber-400" />
                CAM / CNC
              </button>
              <button
                type="button"
                onClick={() => onOpenMcpSubView('connectors')}
                className="px-2.5 py-1.5 bg-[#141a24] border border-white/10 hover:border-sky-400/50 text-slate-200 rounded-md text-left inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Wrench className="w-3 h-3 text-slate-300" />
                Conectores
              </button>
            </div>
          </div>

          {/* Session M2M Dispatch Log */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="px-3 py-2 border-b border-white/8 text-[11px] font-semibold text-slate-300">
              Frames Despachados ({history.length})
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-white/6">
              {history.length === 0 ? (
                <div className="p-3 text-xs text-slate-500">
                  Nenhum frame M2M executado nesta sessão.
                </div>
              ) : (
                history.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedEntryId(item.id);
                      setMobilePane('inspector');
                    }}
                    className={`w-full text-left px-3 py-2 cursor-pointer transition-colors space-y-0.5 ${
                      activeEntry?.id === item.id ? 'bg-sky-500/12' : 'hover:bg-white/5'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono-tabular text-sky-300 truncate">
                        {item.frame.toolName}
                      </span>
                      <span
                        className={`font-mono-tabular text-[10px] shrink-0 ${
                          item.vucStatus === 'PASS'
                            ? 'text-emerald-400'
                            : item.vucStatus === 'REJECT' || item.vucStatus === 'ERROR'
                              ? 'text-rose-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {item.vucStatus}
                      </span>
                    </div>
                    <div className="font-mono-tabular text-[10px] text-slate-500 flex items-center justify-between">
                      <span>{item.frame.wireBytes} B ({item.frame.speedupFactor}×)</span>
                      <span>{item.latencyMs} ms · {item.timestamp}</span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
