# Sprint 01 — Burrinho: Deterministic Engineering Intelligence (CAD/CAE)

- **Status:** `SPECIFICATION_DRAFT` (não é certificação nem relatório de execução)
- **Data:** `2026-12-31`
- **Governança:** `ParametrIX2 — System Instruction v2.2.0`
- **Fase ativa:** `PHASE_LOCK = "CAD_ONLY"` (**Exceções registradas:** nenhuma, conforme SI v2.2.0 §2)
- **Escopo permitido:** modelagem CAD nativa (NURBS), verificação geométrica/estrutural (§5), rastreabilidade/evidência (§5.6, §6.1) e experimento isolado **Bend/HVM2 em CPU** (pesquisa, fora do caminho crítico).
- **Fora de escopo (`PHASE_LOCK = "CAD_ONLY"`):** CAM, CNC, KUKA, G-Code, KRL, LCA/Pegada CO₂, Media Studio, ERP, CRM e Frostbite.

---

## 1. Problema Arquitetural

Modelos de linguagem (LLMs) estimam sequências prováveis de tokens; probabilidade linguística não constitui prova matemática, integridade topológica nem convergência numérica. Mesmo saídas sintaticamente válidas podem produzir geometria degenerada, malha inconsistente ou resultado numérico inválido.

O objetivo do Sprint 01 é consolidar uma arquitetura em que a responsabilidade técnica é invertida:

1. **Intent Interpreter (LLM opcional):** traduz pedido em linguagem natural para especificação candidata. Não tem autoridade para declarar geometria válida, convergência ou segurança (§4).
2. **Typed Engineering Specification:** validação estrita com **Zod v4** (`src/server/mcpJsonRpcSchema.ts`) e **Pydantic v2** (`harness/parametrix_mcp_bridge.py`), unidades explícitas e caso de carga sem valores default (`loadcase.json`, §5.3).
3. **Deterministic Execution Engine:** geração geométrica nativa em NURBS (`src/kernel/nurbs.ts`), materialização derivada e verificação B-rep/malha/FEA em processos separados (§3.1, §5.2, §5.4).
4. **Verification & Evidence:** veredito determinístico (`VUC_PASS` ou `VUC_REJECT` com código único da §5.7), hash `verdict_sha256` em JSON canonicalizado (RFC 8785, floats em 6 algarismos significativos) e relatório da §6.1 com `null` explícito para qualquer campo não medido.

---

## 2. Separação de Propriedades de Verificação

Nenhum motor determinístico garante automaticamente aderência à realidade física. O Sprint 01 exige reportar cada propriedade separadamente:

| Propriedade | O que comprova | Evidência exigida no repositório (SI v2.2.0) | Status atual verificado |
| --- | --- | --- | --- |
| **Determinismo** | Repetibilidade sob entradas e versões fixadas | 2 exportações STEP em processos novos com `time_stamp = 1970-01-01T00:00:00` e mesmo `SHA-256` (§5.6) | Pendente no fluxo §5 |
| **Validade matemática** | Consistência das operações simbólicas/algébricas | Partição da unidade Cox–de Boor `|Σ R_ij(u,v) - 1| < 1e-10`, `w_ij > 0`, nós clamped `≤ 1e-9` (§5.1) | Implementado no kernel interno; não substitui B-rep |
| **Validade geométrica** | Integridade topológica e vínculo NURBS ↔ B-rep | `solid_count == 1`, `BRepCheck_Analyzer.IsValid()`, casca fechada, `BOPAlgo_ArgumentCheck`, `H ≤ 0.01 mm`, `|V_B - V_N|/V_N ≤ 1e-3`, `|A_B - A_N|/A_N ≤ 1e-3`, bbox `± 0.01 mm` (§5.2) | Pendente (`cad.boolean_fuse_blisk` rejeita com `NATIVE_BOOLEAN_UNAVAILABLE` no PR #1) |
| **Convergência numérica** | Estabilidade da solução discretizada | Malha Gmsh `C3D10` (`C3D4` proibido) em 3 níveis `h1 > h2 > h3`, `|σ(h3) - σ(h2)| / σ(h3) ≤ 5%`, `ccx` com `OMP_NUM_THREADS=1` (§5.4) | Pendente fora do deck interno |
| **Validade física** | Adequação do modelo/carga à realidade | `loadcase.json` versionado sem defaults + comparação com ensaio/fonte primária (§5.3, §7) | Fora de execução deste sprint (exige ensaio físico / fonte primária conferida) |
| **Fabricabilidade** | Compatibilidade com processo e máquina | Validação de trajetória/máquina | **Bloqueado por `PHASE_LOCK = "CAD_ONLY"` (§2)** |

---

## 3. Baseline Real do Repositório (sem estimativas)

Fatos conferidos diretamente nos arquivos do workspace e nos logs reais enviados nesta conversa:

- **`proof/optical/` (Bend/HVM2):** contém apenas *smoke fixtures* pequenos (`optical_graph.bend` = 48 B, `PROOF.bend` = 118 B, `optical_graph.hvm` = 11 B). Conforme `docs/optical-photonics-cad-cae-cam.md:35`, a lei Bend atual é apenas um teste de pipeline (igualdade reflexiva em `Nat`), **não** uma prova física.
- **Política arquitetural existente:** `docs/ARCHITECTURE.md:25` determina que HVM/Bend só deve ser ativado após binário real e medição comparável provando ganho no gargalo sobre CPU/WASM/Node.
- **CI (`.github/workflows/ci.yml`):** contém o job `cad-cae-formal-toolchain` (`freecad`, `gmsh`, `calculix-ccx`, `python3-venv`, `xvfb`, `Lean 4` via `elan`, `z3-solver` em venv PEP 668-safe). No PR #1 (`feat/port-si-v210-contract`), esse job ainda ficou `Skipped` porque `ci-gate` falhou na cobertura V8 (`99.98%` de branches — linha `209` de `src/server/mcpAeroCadHandler.ts`).
- **Nota sobre `SYSTEM_INSTRUCTION.md`:** na cópia local do AI Studio (`220e0360...`), o hash divergia de `proof/vuc-system-instruction.txt` (`61b1ced6...`). No PR #1 (`feat/port-si-v210-contract` no GitHub), a atualização para `v2.2.0` e o recálculo do hash já foram enviados; assinatura destacada `proof/SYSTEM_INSTRUCTION.md.sig` (§9) permanece obrigatória para considerar o documento assinado.

---

## 4. Frentes de Trabalho e Critérios de Aceite

### WS-1 — Fechar PR #1 e destravar o CI real

- **Ação:** adicionar assinaturas *overload* em `evaluateNativeBooleanAvailability` (`src/kernel/siV210Contract.ts`, zero alteração em runtime) e remover o `if (!boolCheck.allowed)` inalcançável em `src/server/mcpAeroCadHandler.ts` (preservando `VUC_REJECT` / `NATIVE_BOOLEAN_UNAVAILABLE` e `appendAuditRouteLog`).
- **Critério de aceite (binário):**
  - `npm run lint` e `npm run lint:cad-strict`: exit `0`.
  - `npm run test:coverage -- --coverage.thresholds.lines=100 --coverage.thresholds.functions=100 --coverage.thresholds.branches=100 --coverage.thresholds.statements=100`: `100%` em todas as 4 métricas e `npm run verify:coverage100` exit `0`.
  - `ci-gate`, `static-quality` e **`cad-cae-formal-toolchain`** verdes no GitHub Actions do PR #1 (publicando `artifacts/ci-toolchain-versions.json`).

### WS-2 — Pipeline mínimo determinístico da §5 (1 peça real)

Escopo deliberadamente enxuto: **uma única peça sólida válida** exportada a partir das superfícies NURBS internas (`Geom_BSplineSurface`), sem booleana externa (§3.2).

- **Entradas obrigatórias:**
  - `loadcase.json` validado por Pydantic v2, **sem valores default** (§5.3): `material` (`nome`, `E`, `ν`, `ρ`, `Rp0,2`, `Rm`, fonte), rotação, temperatura, cargas em *limit load*, condições de contorno, `sf_basis` (`"yield" | "ultimate"`), `chord_error_max_mm`, `deflection_max_mm`, `fillet_radius_min_mm`.
- **Verificações em processos separados:**
  1. Exportação STEP determinística em 2 processos novos com `time_stamp = 1970-01-01T00:00:00`; SHA-256 idêntico (senão `NON_REPRODUCIBLE`).
  2. Reimportação em processo distinto: `solid_count == 1`, `BRepCheck_Analyzer.IsValid()`, casca fechada, `BOPAlgo_ArgumentCheck`, `volume > 0`, `face_count` compatível com topologia interna (senão `BREP_INVALID`).
  3. Vínculo geométrico NURBS ↔ B-rep (espaçamento máx. `0.5 mm`):
     $$H = \max\left\{\sup_{p \in \partial B} d(p, \partial N),\; \sup_{q \in \partial N} d(q, \partial B)\right\} \le \varepsilon_{\text{geo}}, \quad \varepsilon_{\text{geo}} = 0.01\text{ mm}$$
     $$\frac{|V_B - V_N|}{V_N} \le 10^{-3}, \qquad \frac{|A_B - A_N|}{A_N} \le 10^{-3}$$
     e caixa envolvente justa igual à do kernel interno (`± 0.01 mm`; senão `GEOMETRY_MISMATCH`).
  4. Malha Gmsh `C3D10` em 3 níveis $h_1 > h_2 > h_3$ e execução `ccx` com `OMP_NUM_THREADS=1`:
     $$\frac{|\sigma_{\mathrm{vM}}(h_3) - \sigma_{\mathrm{vM}}(h_2)|}{\sigma_{\mathrm{vM}}(h_3)} \le 0.05$$
     (senão `MESH_NOT_CONVERGED`).
  5. Decisão estrutural (§5.5) com `SF = σ_adm / max σ_vM` na malha `h3`:
     - se `internal_solver_kind == "fem"`: $\min(SF_{\text{int}}, SF_{\text{ccx}}) \ge 1.50$ e $\delta = |SF_{\text{int}} - SF_{\text{ccx}}| / SF_{\text{ccx}} \le 0.10$;
     - se `internal_solver_kind == "heuristic-not-fem"`: $SF_{\text{ccx}} \ge 1.50$ e $\delta = \text{null}$;
     - deflexão máxima do `ccx` $\le$ `deflection_max_mm`.
- **Saída obrigatória:** extensão de `scripts/cad_engine_audit.ts` emitindo todos os grupos da §6.1 (`verdict`, `reason_code`, `verdict_sha256`, `step_sha256`, `loadcase_sha256`, `tool_versions`, campos B-rep, vínculo, malha e estruturais), com `null` explícito para todo campo não medido e exit code `≠ 0` em qualquer `VUC_REJECT`.

### WS-3 — Experimento isolado Bend/HVM2 em CPU (com critério de descarte)

**Hipótese testável (sem CUDA):** para um grafo de avaliação/varredura paramétrica puro em CPU (avaliação paralela de restrições algébricas e combinação de candidatos, **sem** substituir kernels NURBS/B-rep/Gmsh/CalculiX), Bend/HVM2 entrega speedup líquido verificável sobre implementações convencionais em CPU mantendo saída idêntica.

- **Comparadores obrigatórios no mesmo hardware (Xeon / Debian):**
  1. `Bend 2` nativo (compilado para C/CPU) e/ou `HVM2` (`hvm run` / `hvm gen-c` + `gcc -O2`);
  2. **Node.js / TypeScript** (`single-thread` e `worker_threads`);
  3. **Python 3.11+** (`multiprocessing`).
- **Carga de teste:** grafo DAG determinístico de varredura paramétrica de $N$ combinações ($N \in \{10^3, 10^4, 10^5\}$) avaliando restrições fechadas (ex.: folga radial, esbeltez, razão de massa, filtro de limites) e retornando contagem + hash canonicalizado dos candidatos aprovados.
- **Protocolo estatístico (SI v2.2.0 §7.9):**
  - Registrar hardware completo (`cpuModel`, `cpuCores`, `governor` em modo somente-leitura — **sem `sudo`** —, RAM total, versão do compilador/runtime).
  - Mínimo $n = 10$ repetições por configuração (após aquecimento descartado).
  - Reportar mediana, p95, dispersão (IQR/desvio-padrão), intervalo de confiança de 95% (bootstrap ou t-Student), pico de RSS e igualdade bit-a-bit do hash de saída contra a referência.
  - Scripts versionados e saída bruta salva fora de `/tmp` (ex.: `~/parametrix-runs/`).
- **Critério explícito de descarte (kill criterion):**
  - **Adotar apenas para orquestração de varredura** se, em CPU, Bend/HVM2 tiver: (a) equivalência exata de saída (0 divergências), (b) limite inferior do IC 95% de speedup $\ge 1.5\times$ sobre `Node worker_threads`, e (c) ausência de regressão de memória inviabilizante.
  - **Manter somente como pesquisa (fora do kernel/CI obrigatório)** se não atingir qualquer um dos 3 critérios ou se a instalação/execução em CPU apresentar instabilidade reproduzível.

---

## 5. Riscos e Limitações Conhecidas

- **Não há booleana nativa no kernel interno:** `cad.boolean_fuse_blisk` continua rejeitando com `VUC_REJECT` / `NATIVE_BOOLEAN_UNAVAILABLE` até que interseção superfície–superfície, trim e costura topológica existam em `src/kernel/`.
- **Bend/HVM2 não possui ecossistema B-rep/FEA:** tentar implementar NURBS exato, contato mecânico ou solver esparso $K \cdot u = f$ em Bend/HVM2 está **fora** do escopo do Sprint 01.
- **Hardware legado (Xeon 2009):** tempos absolutos em CPU antiga não podem ser comparados com máquinas modernas sem registrar o perfil de hardware; o SLA de regressão deve usar baseline histórico commitado da mesma máquina.

---

## 6. Comandos de Verificação (para execução em `mex@debian`)

```bash
# 1. WS-1: Fechar coverage 100% no PR #1 (feat/port-si-v210-contract)
cd ~/parametrIX2
npm run lint && npm run lint:cad-strict
npm run test:coverage -- --coverage.thresholds.lines=100 --coverage.thresholds.functions=100 --coverage.thresholds.branches=100 --coverage.thresholds.statements=100
npm run verify:coverage100

# 2. WS-2: Auditoria e build (após implementar o pipeline §5 em cad_engine_audit.ts)
npm run audit:cad
npm run build
npm run vuc:proof

# 3. WS-3: Verificação de disponibilidade real de Bend/HVM2 (sem simular sucesso)
command -v hvm || echo "EXTERNAL_VALIDATION_UNAVAILABLE: hvm ausente"
command -v bend || echo "EXTERNAL_VALIDATION_UNAVAILABLE: bend ausente"
```

---

## 7. Referências

- Documento interno: `SYSTEM_INSTRUCTION.md` (ParametrIX2 SI v2.2.0) — não assinado enquanto `proof/SYSTEM_INSTRUCTION.md.sig` não for verificável.
- Documento interno: `docs/ARCHITECTURE.md` (critério de adoção de HVM/Bend).
- Documento interno: `docs/optical-photonics-cad-cae-cam.md` (status de *smoke fixture* de `proof/optical/*.bend`).
- Referências externas de Bend/HVM2, CalculiX, Gmsh e OpenCASCADE: `NÃO CONFERIDA` nesta sessão (incluir URL/DOI somente após abertura e conferência direta).
