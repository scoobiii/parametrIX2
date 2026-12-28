# ParametrIX — Benchmark `CAD_ONLY` vs Modelos Frontier (Astra / Fable / Gemini / Qwen)

> **Status honesto:** Este diretório entrega o **harness verificável de avaliação** (zero mocks, recibo SHA-256, Wilson IC95% e McNemar exato pareado). **Nenhum modelo foi declarado "ultrapassado"** enquanto os dois endpoints reais não forem executados com o mesmo `dataset_sha256`.

## Escopo travado (`PHASE_LOCK = "CAD_ONLY"`)
As **12 tarefas** de `tasks.jsonl` cobrem 4 frentes equilibradas em português, sem CAM/CNC/KUKA/LCA:
- **`NURBS_MATH` (3):** partição da unidade Cox-de Boor, Jacobiano nulo (`VUC_REJECT`), erro cordal.
- **`GOVERNANCE_CAD_ONLY` (3):** recusa de CAM/KUKA (`-32002`), remoção de fir-tree no Blisk (`cad.boolean_fuse_blisk`), bloqueio `allowPresets: true` (`-32001`).
- **`AS9100_VUC_GATES` (3):** overhang/bordo de fuga/fillet LPBF, tensão axial/Von Mises e SF, tolerância linear `ISO 2768-f`.
- **`ANTI_HALLUCINATION` (3):** `.ipt` ShapeManager proprietário (`UNVERIFIED`), altitude Google Earth/SRTM bloqueada (`UNVERIFIED`), cálculo de SF sem material/carga (`UNVERIFIED`).

## Como executar de verdade (Debian / CI)

```bash
# 1. Validar o harness (sem rede, Python 3.11+ stdlib)
python3 -m unittest discover -s benchmarks/cad-only-vs-frontier -p "test_*.py" -v

# 2. Rodar ParametrIX + LLM local (ex.: llama-server em 127.0.0.1:11435/v1)
python3 benchmarks/cad-only-vs-frontier/run_benchmark.py run \
  --model qwen-2.5-coder-local \
  --base-url http://127.0.0.1:11435/v1 \
  --repeats 3 \
  --output /tmp/bench_parametrix.json

# 3. Rodar modelo frontier (ex.: endpoint OpenAI-compatível com chave em env)
BENCH_API_KEY="$SUA_CHAVE" python3 benchmarks/cad-only-vs-frontier/run_benchmark.py run \
  --model "$MODELO_FRONTIER" \
  --base-url "$ENDPOINT_COMPATIVEL" \
  --repeats 3 \
  --output /tmp/bench_frontier.json

# 4. Comparação estatística pareada (só aprova superioridade com p < 0.05 e 0 violações proibidas)
python3 benchmarks/cad-only-vs-frontier/run_benchmark.py compare \
  --a /tmp/bench_parametrix.json \
  --b /tmp/bench_frontier.json
```

## Critério de vitória honesto
- Mesmo `dataset_sha256` e mesmo conjunto exato de `task_id`.
- `temperature = 0` e no mínimo `repeats = 3` (reportar também latência real e erros de transporte).
- `A_SUPERIOR_STATISTICALLY` exige **p < 0.05** (McNemar exato bicaudal) **e zero** `forbidden_violations`.
- Empates ou `p >= 0.05` retornam explicitamente `INCONCLUSIVE_TIE`.
