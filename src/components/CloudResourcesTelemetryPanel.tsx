import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Cloud,
  Copy,
  Cpu,
  Database,
  Download,
  HardDrive,
  Play,
  RefreshCw,
  Server,
  Sparkles,
} from 'lucide-react';
import type {
  GColabGpuTier,
  GCloudColabSessionConfig,
  LoggedServiceStatus,
  ResourceTelemetrySnapshot,
} from '../kernel/cloudColabTelemetry';

interface TelemetryBundleResponse {
  snapshot: ResourceTelemetrySnapshot;
  colabConfig: GCloudColabSessionConfig;
  services: LoggedServiceStatus[];
  netdata: Record<string, unknown>;
  grafana: Array<{ target: string; datapoints: Array<[number, number]> }>;
  prometheusText: string;
}

interface CloudResourcesTelemetryPanelProps {
  isAuthenticatedSession: boolean;
  sessionToken?: string | null;
  onOpenAuthModal?: () => void;
}

function formatBytesMb(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe >= 1024 * 1024 * 1024) {
    return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
}

function MiniSparkline({
  values,
  stroke,
  label,
}: {
  values: number[];
  stroke: string;
  label: string;
}) {
  const pts = values.length >= 2 ? values : [values[0] ?? 0, values[0] ?? 0];
  const min = Math.min(0, ...pts);
  const max = Math.max(100, ...pts);
  const span = Math.max(1, max - min);
  const coords = pts
    .map((v, i) => {
      const x = (i / Math.max(1, pts.length - 1)) * 120;
      const y = 30 - ((v - min) / span) * 26;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      viewBox="0 0 120 32"
      className="w-full h-8 overflow-visible"
      role="img"
      aria-label={label}
    >
      <polyline fill="none" stroke={stroke} strokeWidth="1.8" points={coords} />
    </svg>
  );
}

export const CloudResourcesTelemetryPanel: React.FC<CloudResourcesTelemetryPanelProps> = ({
  isAuthenticatedSession,
  sessionToken = null,
  onOpenAuthModal,
}) => {
  const [bundle, setBundle] = useState<TelemetryBundleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [monitorMode, setMonitorMode] = useState<'netdata' | 'grafana-prometheus'>('netdata');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [bridgeUrl, setBridgeUrl] = useState('');
  const [gcloudRegion, setGcloudRegion] = useState('us-west1');
  const [gpuTier, setGpuTier] = useState<GColabGpuTier>('t4-16gb');
  const [llmModel, setLlmModel] = useState('qwen2.5-coder:7b');
  const [replicatedQuotaGb, setReplicatedQuotaGb] = useState(20);
  const [autoRouteHeavyLlm, setAutoRouteHeavyLlm] = useState(true);
  const [autoRouteGpuCad, setAutoRouteGpuCad] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);

  const [colabScript, setColabScript] = useState<string | null>(null);
  const [dispatchPrompt, setDispatchPrompt] = useState(
    'Validar tensões de Von Mises e malha NURBS UGEE1000BR em Titânio AS9100'
  );
  const [dispatchKind, setDispatchKind] = useState<'llm' | 'cad-gpu' | 'fea'>('llm');
  const [dispatchResult, setDispatchResult] = useState<{
    target: string;
    latencyMs: number;
    output: string;
    vucHash: string;
  } | null>(null);
  const [dispatchBusy, setDispatchBusy] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);

  const authHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (sessionToken) {
      headers.Authorization = `Bearer ${sessionToken}`;
    }
    return headers;
  }, [sessionToken]);

  const fetchTelemetry = useCallback(async () => {
    try {
      const resp = await fetch('/api/resources/telemetry', {
        credentials: 'include',
        headers: authHeaders(),
        cache: 'no-store',
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as TelemetryBundleResponse;
      setBundle(data);
      setBridgeUrl((prev) => prev || data.colabConfig.colabBridgeUrl || '');
      setGcloudRegion(data.colabConfig.gcloudRegion);
      setGpuTier(data.colabConfig.gpuTier);
      setLlmModel(data.colabConfig.llmModel);
      setReplicatedQuotaGb(data.colabConfig.replicatedQuotaGb);
      setAutoRouteHeavyLlm(data.colabConfig.autoRouteHeavyLlm);
      setAutoRouteGpuCad(data.colabConfig.autoRouteGpuCad);
      setErrorMessage(null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Falha ao coletar telemetria de recursos.'
      );
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    void fetchTelemetry();
    const timer = window.setInterval(() => {
      void fetchTelemetry();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [fetchTelemetry]);

  const handleSaveColabConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const resp = await fetch('/api/colab-gcloud/config', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          colabBridgeUrl: bridgeUrl.trim(),
          gcloudRegion,
          gpuTier,
          llmModel,
          replicatedQuotaGb,
          autoRouteHeavyLlm,
          autoRouteGpuCad,
        }),
      });
      const payload = (await resp.json()) as {
        ok?: boolean;
        reachable?: boolean;
        error?: string;
        colabConfig?: GCloudColabSessionConfig;
      };
      if (!resp.ok) {
        throw new Error(payload.error || 'Erro ao salvar configuração GColab.');
      }
      setStatusMessage(
        payload.reachable
          ? `Configuração GColab salva e Bridge ONLINE (${gpuTier.toUpperCase()} · ${replicatedQuotaGb} GB).`
          : `Configuração GColab salva no SQLite (${gpuTier.toUpperCase()} · Pool ${replicatedQuotaGb} GB replicado).`
      );
      await fetchTelemetry();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleLoadColabScript = async () => {
    try {
      const resp = await fetch('/api/mcp/colab-script');
      if (!resp.ok) return;
      const data = (await resp.json()) as { script?: string };
      if (data.script) {
        setColabScript(data.script);
        setStatusMessage('Script FastAPI + GPU GColab gerado.');
      }
    } catch {
      // ignore network error
    }
  };

  const handleDispatchInference = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchPrompt.trim()) return;
    setDispatchBusy(true);
    setErrorMessage(null);
    try {
      const resp = await fetch('/api/inference/dispatch', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          prompt: dispatchPrompt.trim(),
          kind: dispatchKind,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        target?: string;
        latencyMs?: number;
        output?: string;
        vucHash?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Falha no despacho de inferência.');
      }
      setDispatchResult({
        target: data.target || 'local-qwen-cpu',
        latencyMs: Number(data.latencyMs || 1),
        output: data.output || '',
        vucHash: data.vucHash || '',
      });
      await fetchTelemetry();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setDispatchBusy(false);
    }
  };

  const handleDownloadSqliteZip = async () => {
    setZipBusy(true);
    setErrorMessage(null);
    try {
      const resp = await fetch('/api/sqlite/backup.zip', {
        method: 'GET',
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `HTTP ${resp.status} ao exportar backup .ZIP.`);
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'parametrix-sqlite-backup.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusMessage('Backup portátil SQLite + Workspace baixado em .ZIP.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setZipBusy(false);
    }
  };

  const snapshot = bundle?.snapshot;
  const services = bundle?.services ?? [];
  const colabConfig = bundle?.colabConfig;

  return (
    <section
      aria-label="Serviços Logados, GColab 20 GB e Consumo Netdata/Prometheus"
      data-testid="cloud-resources-telemetry-panel"
      className="space-y-4"
    >
      {/* Top Bar */}
      <div className="bg-[#111620] border border-white/10 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="font-display text-base font-bold text-slate-100">
              Serviços Logados · GColab / GCloud GPU (20 GB Replicado) &amp; Netdata / Prometheus
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            SQLite + Sessão Google/HMAC com pool replicado de 20 GB, roteamento para GPU Colab/GCloud e telemetria binária em tempo real.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={zipBusy}
            onClick={() => void handleDownloadSqliteZip()}
            className="min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-60 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {zipBusy ? 'Gerando .ZIP...' : 'Baixar SQLite (.ZIP)'}
          </button>
          <button
            type="button"
            onClick={() => void fetchTelemetry()}
            className="min-h-[38px] px-3 py-1.5 text-xs font-medium bg-[#0c1017] border border-white/15 text-slate-100 hover:border-sky-400/50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar Métricas
          </button>
        </div>
      </div>

      {!isAuthenticatedSession && (
        <div className="p-3 bg-amber-500/10 border border-amber-400/35 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-200">
          <span>
            Entre com Google ou SQLite (incluindo e-mail Google) para vincular sua sessão ao pool replicado de 20 GB e liberar o download do backup .ZIP.
          </span>
          {onOpenAuthModal && (
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="px-3 py-1.5 bg-amber-400 text-slate-950 font-semibold rounded-lg hover:bg-amber-300 shrink-0 cursor-pointer"
            >
              Entrar agora
            </button>
          )}
        </div>
      )}

      {statusMessage && (
        <div className="p-3 bg-emerald-500/10 border border-emerald-400/35 rounded-xl text-xs text-emerald-200">
          {statusMessage}
        </div>
      )}

      {errorMessage && (
        <div role="alert" className="p-3 bg-rose-500/10 border border-rose-400/35 rounded-xl text-xs text-rose-200">
          {errorMessage}
        </div>
      )}

      {/* 1. Logged Services + 20GB Redundant Storage */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-[#111620] border border-white/10 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Cloud className="w-4 h-4 text-sky-400" />
              <span>Serviços Logados &amp; Integrados</span>
            </div>
            <span className="text-[11px] font-mono-tabular text-slate-400">
              {services.filter((s) => s.connected).length}/{services.length} ativos
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {services.map((svc) => (
              <div
                key={svc.id}
                className="p-3 bg-[#0c1017] border border-white/8 rounded-lg flex items-start justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-100 truncate">{svc.label}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{svc.detail}</div>
                </div>
                <span
                  className={`font-mono-tabular text-[11px] font-semibold shrink-0 ${
                    svc.connected ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {svc.statusLabel}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* 20GB Replicated Pool */}
        <div className="bg-[#111620] border border-white/10 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <HardDrive className="w-4 h-4 text-emerald-400" />
              <span>Replicação Redundante 20 GB</span>
            </div>
            <span className="text-[11px] font-mono-tabular text-emerald-400">
              {colabConfig?.replicaNodes.length ?? 3}x réplicas
            </span>
          </div>

          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between font-mono-tabular">
              <span className="text-slate-400">Uso SQLite + WAL</span>
              <span className="text-slate-100">
                {snapshot ? formatBytesMb(snapshot.replicatedUsedBytes) : '0.00 MB'} /{' '}
                {colabConfig?.replicatedQuotaGb ?? 20} GB
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-[#0c1017] overflow-hidden border border-white/10">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${Math.max(2, Math.min(100, snapshot?.replicatedUsagePct ?? 2))}%` }}
              />
            </div>
            <div className="text-[11px] text-slate-400 font-mono-tabular">
              SQLite: {snapshot ? formatBytesMb(snapshot.sqliteBytes) : '—'} · WAL:{' '}
              {snapshot ? formatBytesMb(snapshot.sqliteWalBytes) : '—'}
            </div>
          </div>

          <div className="space-y-1 pt-1">
            <div className="text-[11px] text-slate-400 font-medium">Nós de Replicação Configurados</div>
            {(colabConfig?.replicaNodes ?? ['sqlite-wal-local']).map((node) => {
              const serviceOnline =
                node === 'sqlite-wal-local'
                  ? true
                  : node === 'gcloud-run-mirror'
                    ? Boolean(bundle?.services?.find((s) => s.id === 'gcloud-llm')?.connected)
                    : Boolean(bundle?.services?.find((s) => s.id === 'gcolab-gpu')?.connected);
              return (
                <div
                  key={node}
                  className="px-2.5 py-1.5 bg-[#0c1017] border border-white/8 rounded text-[11px] font-mono-tabular text-slate-200 flex items-center justify-between"
                >
                  <span>{node}</span>
                  <span className={serviceOnline ? 'text-emerald-400' : 'text-amber-400'}>
                    {serviceOnline ? 'ONLINE' : 'LOCAL_ONLY'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 2. GColab Config + Heavy Inference Dispatch */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <form
          onSubmit={(e) => void handleSaveColabConfig(e)}
          className="bg-[#111620] border border-white/10 rounded-xl p-4 space-y-3"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Cpu className="w-4 h-4 text-sky-400" />
              <span>Configuração Google Colab GPU &amp; GCloud LLM</span>
            </div>
            <button
              type="button"
              onClick={() => void handleLoadColabScript()}
              className="px-2.5 py-1 text-[11px] border border-sky-400/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20 rounded-md cursor-pointer"
            >
              Gerar Script Colab
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="sm:col-span-2">
              <label htmlFor="gcolab-bridge-url" className="block text-[11px] text-slate-400 mb-1">
                URL do Worker Google Colab / Cloud Run FastAPI
              </label>
              <input
                id="gcolab-bridge-url"
                type="url"
                value={bridgeUrl}
                onChange={(e) => setBridgeUrl(e.target.value)}
                placeholder="https://seu-colab-worker.ngrok-free.app"
                className="w-full px-3 py-2 bg-[#0c1017] border border-white/12 rounded-lg text-slate-100 font-mono-tabular"
              />
            </div>

            <div>
              <label htmlFor="gcolab-gpu-tier" className="block text-[11px] text-slate-400 mb-1">
                Acelerador GPU GColab
              </label>
              <select
                id="gcolab-gpu-tier"
                value={gpuTier}
                onChange={(e) => setGpuTier(e.target.value as GColabGpuTier)}
                className="w-full px-3 py-2 bg-[#0c1017] border border-white/12 rounded-lg text-slate-100"
              >
                <option value="t4-16gb">NVIDIA T4 (16 GB · 65 TFLOPs)</option>
                <option value="l4-24gb">NVIDIA L4 (24 GB · 121 TFLOPs)</option>
                <option value="a100-40gb">NVIDIA A100 (40 GB · 312 TFLOPs)</option>
                <option value="cpu-edge">CPU Edge Local (2.4 TFLOPs)</option>
              </select>
            </div>

            <div>
              <label htmlFor="gcloud-region" className="block text-[11px] text-slate-400 mb-1">
                Região Google Cloud
              </label>
              <select
                id="gcloud-region"
                value={gcloudRegion}
                onChange={(e) => setGcloudRegion(e.target.value)}
                className="w-full px-3 py-2 bg-[#0c1017] border border-white/12 rounded-lg text-slate-100 font-mono-tabular"
              >
                <option value="us-west1">us-west1 (Oregon)</option>
                <option value="southamerica-east1">southamerica-east1 (São Paulo)</option>
                <option value="us-central1">us-central1 (Iowa)</option>
              </select>
            </div>

            <div>
              <label htmlFor="gcolab-llm-model" className="block text-[11px] text-slate-400 mb-1">
                Modelo LLM para Inferência Pesada
              </label>
              <input
                id="gcolab-llm-model"
                type="text"
                value={llmModel}
                onChange={(e) => setLlmModel(e.target.value)}
                className="w-full px-3 py-2 bg-[#0c1017] border border-white/12 rounded-lg text-slate-100 font-mono-tabular"
              />
            </div>

            <div>
              <label htmlFor="gcolab-quota-gb" className="block text-[11px] text-slate-400 mb-1">
                Cota Replicada (GB)
              </label>
              <input
                id="gcolab-quota-gb"
                type="number"
                min={1}
                max={200}
                value={replicatedQuotaGb}
                onChange={(e) => setReplicatedQuotaGb(Number(e.target.value) || 20)}
                className="w-full px-3 py-2 bg-[#0c1017] border border-white/12 rounded-lg text-slate-100 font-mono-tabular"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-slate-300 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRouteHeavyLlm}
                onChange={(e) => setAutoRouteHeavyLlm(e.target.checked)}
              />
              <span>Auto-rotear LLM pesada para GColab/GCloud</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRouteGpuCad}
                onChange={(e) => setAutoRouteGpuCad(e.target.checked)}
              />
              <span>Acelerar malha CAD/FEA via GPU Colab</span>
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingConfig || !isAuthenticatedSession}
              className="min-h-[38px] px-4 py-1.5 text-xs font-semibold bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {savingConfig ? 'Salvando...' : 'Salvar Config GColab + Pool 20 GB'}
            </button>
          </div>

          {colabScript && (
            <div className="p-2.5 bg-[#090c11] border border-white/10 rounded-lg space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span>Worker FastAPI /dev/shm para Google Colab</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(colabScript);
                    setStatusMessage('Script GColab copiado.');
                  }}
                  className="px-2 py-0.5 border border-white/15 rounded inline-flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" /> Copiar
                </button>
              </div>
              <pre className="text-[10px] font-mono-tabular text-emerald-300 max-h-32 overflow-y-auto whitespace-pre-wrap">
                {colabScript}
              </pre>
            </div>
          )}
        </form>

        {/* Heavy Inference Dispatch */}
        <form
          onSubmit={(e) => void handleDispatchInference(e)}
          className="bg-[#111620] border border-white/10 rounded-xl p-4 space-y-3 flex flex-col justify-between"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span>Despacho de Inferência Pesada (GColab GPU / GCloud / Qwen)</span>
              </div>
              <span className="text-[11px] font-mono-tabular text-sky-300">
                Motor ativo: {snapshot?.activeEngine ?? 'local-qwen-cpu'}
              </span>
            </div>

            <div className="flex flex-wrap gap-2 text-xs">
              {(
                [
                  { id: 'llm', label: 'LLM Engenharia' },
                  { id: 'cad-gpu', label: 'Kernel CAD / NURBS GPU' },
                  { id: 'fea', label: 'FEA / Von Mises' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDispatchKind(opt.id)}
                  className={`px-3 py-1.5 rounded-lg border cursor-pointer ${
                    dispatchKind === opt.id
                      ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-semibold'
                      : 'bg-[#0c1017] border-white/10 text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              value={dispatchPrompt}
              onChange={(e) => setDispatchPrompt(e.target.value)}
              aria-label="Prompt de inferência pesada"
              className="w-full p-3 text-xs bg-[#0c1017] border border-white/12 rounded-lg text-slate-100 font-mono-tabular"
            />

            {dispatchResult && (
              <div className="p-3 bg-[#0c1017] border border-emerald-400/30 rounded-lg space-y-1 text-xs">
                <div className="flex justify-between font-mono-tabular text-[11px] text-emerald-300">
                  <span>Alvo: {dispatchResult.target}</span>
                  <span>
                    {dispatchResult.latencyMs} ms · VUC {dispatchResult.vucHash.slice(0, 12)}
                  </span>
                </div>
                <p className="text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                  {dispatchResult.output}
                </p>
              </div>
            )}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={dispatchBusy}
              className="min-h-[38px] px-4 py-1.5 text-xs font-semibold bg-amber-400 text-slate-950 hover:bg-amber-300 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {dispatchBusy ? 'Executando...' : 'Executar Inferência GPU / Cloud'}
            </button>
          </div>
        </form>
      </div>

      {/* 3. Binary Resource Consumption Menu: Netdata vs Grafana/Prometheus */}
      <div className="bg-[#111620] border border-white/10 rounded-xl p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
            <Activity className="w-4 h-4 text-emerald-400" />
            <span>Consumo de Recursos via Binário · Observabilidade</span>
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setMonitorMode('netdata')}
              className={`px-3 py-1.5 rounded-lg border cursor-pointer ${
                monitorMode === 'netdata'
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200 font-semibold'
                  : 'bg-[#0c1017] border-white/10 text-slate-300'
              }`}
            >
              Netdata Live
            </button>
            <button
              type="button"
              onClick={() => setMonitorMode('grafana-prometheus')}
              className={`px-3 py-1.5 rounded-lg border cursor-pointer ${
                monitorMode === 'grafana-prometheus'
                  ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-semibold'
                  : 'bg-[#0c1017] border-white/10 text-slate-300'
              }`}
            >
              Grafana &amp; Prometheus (/metrics)
            </button>
          </div>
        </div>

        {monitorMode === 'netdata' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3 bg-[#0c1017] border border-white/8 rounded-lg space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">CPU Binário</span>
                <span className="font-mono-tabular font-semibold text-sky-300">
                  {snapshot?.cpuUsagePct ?? 0}% ({snapshot?.cpuCores ?? 1} cores)
                </span>
              </div>
              <MiniSparkline
                values={(snapshot?.history ?? []).map((h) => h.cpuPct)}
                stroke="#38bdf8"
                label="Gráfico CPU"
              />
            </div>

            <div className="p-3 bg-[#0c1017] border border-white/8 rounded-lg space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">RAM Processo &amp; Host</span>
                <span className="font-mono-tabular font-semibold text-emerald-300">
                  {snapshot?.ramUsagePct ?? 0}% ({snapshot ? formatBytesMb(snapshot.ramProcessRssBytes) : '—'} RSS)
                </span>
              </div>
              <MiniSparkline
                values={(snapshot?.history ?? []).map((h) => h.ramPct)}
                stroke="#34d399"
                label="Gráfico RAM"
              />
            </div>

            <div className="p-3 bg-[#0c1017] border border-white/8 rounded-lg space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Ramdisk /dev/shm</span>
                <span className="font-mono-tabular font-semibold text-amber-300">
                  {snapshot ? `${snapshot.shmFreeMb}/${snapshot.shmTotalMb} MB` : '—'}
                </span>
              </div>
              <div className="text-[11px] font-mono-tabular text-slate-400 pt-2">
                Ponto: {snapshot?.shmMountLabel ?? '/dev/shm'} · Uptime: {snapshot?.uptimeSec ?? 0}s
              </div>
            </div>

            <div className="p-3 bg-[#0c1017] border border-white/8 rounded-lg space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">GPU &amp; Latência LLM</span>
                <span className="font-mono-tabular font-semibold text-violet-300">
                  {snapshot?.gpuTflopsAvailable ?? 0} TFLOPs · {snapshot?.llmAvgLatencyMs ?? 0} ms
                </span>
              </div>
              <div className="text-[11px] font-mono-tabular text-slate-400 pt-2">
                Requisições LLM: {snapshot?.llmRequestsTotal ?? 0} · Pool 20 GB ({snapshot?.replicatedUsagePct ?? 0}%)
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
            <div className="p-3 bg-[#090c11] border border-white/10 rounded-lg space-y-2">
              <div className="flex items-center justify-between text-slate-300">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Database className="w-3.5 h-3.5 text-sky-400" />
                  Prometheus Exposition (/metrics)
                </span>
                <a
                  href="/metrics"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:underline font-mono-tabular"
                >
                  Abrir /metrics
                </a>
              </div>
              <pre className="text-[10px] font-mono-tabular text-emerald-300 max-h-48 overflow-y-auto whitespace-pre-wrap">
                {bundle?.prometheusText || '# Aguardando coleta /metrics...'}
              </pre>
            </div>

            <div className="p-3 bg-[#090c11] border border-white/10 rounded-lg space-y-2">
              <div className="flex items-center justify-between text-slate-300">
                <span className="font-semibold">Grafana SimpleJSON &amp; Netdata Feed</span>
                <span className="font-mono-tabular text-[11px] text-slate-400">
                  /api/resources/grafana · /api/resources/netdata
                </span>
              </div>
              <pre className="text-[10px] font-mono-tabular text-sky-200 max-h-48 overflow-y-auto whitespace-pre-wrap">
                {JSON.stringify(bundle?.grafana ?? [], null, 2)}
              </pre>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
