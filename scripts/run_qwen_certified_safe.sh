#!/usr/bin/env bash
# Execução segura e à prova de falhas comuns (git sujo, servidor morto, JSON inválido, log poluído)
# do Harness ParametrIX AS9100 / CAD_ONLY com llama-server / Ollama local.
set -Eeuo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:3000}"
OPENAI_BASE_URL="${OPENAI_BASE_URL:-http://127.0.0.1:11435/v1}"
OPENAI_MODEL="${OPENAI_MODEL:-models/qwen/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf}"
TIMEOUT="${TIMEOUT:-240}"
MAX_TOKENS="${MAX_TOKENS:-384}"
MIN_OVERHANG_DEG="${MIN_OVERHANG_DEG:-48.0}"
RING_BUFFER_SIZE="${RING_BUFFER_SIZE:-4}"
SKIP_PULL="${SKIP_PULL:-0}"
USE_JSON_SCHEMA="${USE_JSON_SCHEMA:-0}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RUN_AUDIT_DIR="${RUN_AUDIT_DIR:-/tmp/parametrix-audit-${STAMP}}"
LOG_FILE="/tmp/parametrix-run-${STAMP}.log"

trap 'echo "[ERRO] Linha $LINENO falhou (comando: $BASH_COMMAND). Log: $LOG_FILE" >&2' ERR

echo "=== [1/6] PRE-FLIGHT DEPENDÊNCIAS ==="
for cmd in git python3 curl; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "[ERRO] Comando ausente: $cmd"; exit 1; }
done
mkdir -p "$RUN_AUDIT_DIR"

if [[ "$SKIP_PULL" != "1" ]]; then
  echo "=== [2/6] SYNC GIT SEM BLOQUEIO POR audit_logs/mcp_tool_routes.jsonl ==="
  if [[ -n "$(git status --porcelain -- audit_logs/mcp_tool_routes.jsonl 2>/dev/null || true)" ]]; then
    BACKUP="/tmp/mcp_tool_routes.backup.${STAMP}.jsonl"
    cp -f audit_logs/mcp_tool_routes.jsonl "$BACKUP"
    echo "[INFO] Backup do audit_logs local salvo em $BACKUP"
    git checkout -- audit_logs/mcp_tool_routes.jsonl
  fi
  DIRTY_OTHER="$(git status --porcelain --untracked-files=no | grep -v 'audit_logs/mcp_tool_routes.jsonl' || true)"
  if [[ -n "$DIRTY_OTHER" ]]; then
    echo "[AVISO] Há outros arquivos rastreados modificados (pulando pull automático):"
    echo "$DIRTY_OTHER"
  else
    git pull --ff-only origin main
  fi
else
  echo "=== [2/6] SYNC GIT PULADO (SKIP_PULL=1) ==="
fi

echo "=== [3/6] CHECANDO SERVIDORES REAIS (ParametrIX + LLM) ==="
curl -fsS --max-time 8 "${BASE_URL}/api/agent/onboarding" | grep -qi "mcp" \
  || { echo "[ERRO] ParametrIX offline ou sem MCP em ${BASE_URL}"; exit 1; }
echo "[OK] ParametrIX MCP online em ${BASE_URL}"

MODELS_JSON="$(curl -fsS --max-time 8 "${OPENAI_BASE_URL}/models")" \
  || { echo "[ERRO] LLM offline em ${OPENAI_BASE_URL}. Suba llama-server com -t 4 -np 1."; exit 1; }
echo "[OK] LLM online em ${OPENAI_BASE_URL}: $(echo "$MODELS_JSON" | tr -d '\n' | cut -c1-160)"

echo "=== [4/6] TESTE UNITÁRIO + COMPILAÇÃO DO HARNESS (SEM POLUIR git) ==="
python3 -m py_compile harness/parametrix_mcp_bridge.py harness/test_parametrix_mcp_bridge.py
python3 -m unittest discover -s harness -p "test_*.py" -v

echo "=== [5/6] SMOKE TEST REAL DO LLM (16 tokens, falha rápido se travado) ==="
SMOKE_PAYLOAD="$(python3 -c 'import json,sys; print(json.dumps({"model":sys.argv[1],"temperature":0,"max_tokens":16,"messages":[{"role":"user","content":"Responda apenas OK"}]}))' "$OPENAI_MODEL")"
curl -fsS --max-time 60 "${OPENAI_BASE_URL}/chat/completions" \
  -H "Content-Type: application/json" \
  -d "$SMOKE_PAYLOAD" \
  | python3 -c '
import json, sys
d = json.load(sys.stdin)
c = d["choices"][0]
content = (c.get("message") or {}).get("content")
t = d.get("timings") or {}
print("[OK] LLM smoke:", repr(content), "finish=", c.get("finish_reason"), "tok_s=", t.get("predicted_per_second"))
'

echo "=== [6/6] RUN CERTIFICADO 5/5 BLISK AS9100 (log isolado em ${RUN_AUDIT_DIR}) ==="
EXTRA_ARGS=()
if [[ "$USE_JSON_SCHEMA" == "1" ]]; then
  EXTRA_ARGS+=("--json-schema")
fi

python3 harness/parametrix_mcp_bridge.py \
  --base-url "$BASE_URL" \
  --openai-base-url "$OPENAI_BASE_URL" \
  --openai-model "$OPENAI_MODEL" \
  --timeout "$TIMEOUT" \
  --max-tokens "$MAX_TOKENS" \
  --min-overhang-deg "$MIN_OVERHANG_DEG" \
  --ring-buffer-size "$RING_BUFFER_SIZE" \
  --audit-dir "$RUN_AUDIT_DIR" \
  "${EXTRA_ARGS[@]}" \
  --no-video 2>&1 | tee "$LOG_FILE"

echo "=== RECIBO FINAL (${RUN_AUDIT_DIR}/mcp_tool_routes.jsonl) ==="
python3 -c '
import json, sys
from pathlib import Path
p = Path(sys.argv[1]) / "mcp_tool_routes.jsonl"
rows = [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]
for r in rows:
    sha = (r.get("verdict_sha256") or "n/a")[:16]
    lat = r["latency_ms"] / 1000.0
    print(
        "step=%s attempt=%s tool=%s jac=%s sf=%s overhang=%s target=%s target_met=%s latency_s=%.2f sha=%s"
        % (
            r.get("step"),
            r.get("attempt"),
            r.get("mcp_tool"),
            r.get("vuc_jacobian_ok"),
            r.get("vuc_sf_ok"),
            r.get("vuc_lpbf_overhang_deg"),
            r.get("project_target_overhang_deg"),
            r.get("overhang_target_met"),
            lat,
            sha,
        )
    )
print(f"TOTAL_REGISTROS={len(rows)} LOG_COMPLETO={p}")
' "$RUN_AUDIT_DIR"
