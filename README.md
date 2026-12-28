# ParametrIX

Runtime full-stack de engenharia paramétrica **NURBS CAD/CAE**, auditoria geométrica determinística (**SCOOBIII / VUC**), levantamento geoespacial (**CD1 · OSM / OpenInfraMap / Copernicus DEM**) e protocolo **MCP HTTP JSON-RPC 2.0** (`POST /api/mcp`).

> **Status honesto: Alpha / Protótipo de Kernel (`CAD_ONLY` para `UGEE1000BR`).**
> Todos os números abaixo foram medidos diretamente pelos comandos deste repositório. O código **não** possui certificação de voo, fabricação aeroespacial, homologação estrutural externa ou topografia RTK/as-built certificada.

![Walkthrough UGEE1000BR no Harness](deliverables/video/ugee1000br_harness_poster.jpg)

---

## Quickstart

Requer **Node.js `>= 24.15.0`** (conforme `package.json` `engines.node` e CI) e Python `3.11+` opcional para `gate_fuzz.py` e `harness/parametrix_mcp_bridge.py`.

```bash
npm install
npm run dev
# Abra http://localhost:3000
```

> **Variáveis e banco:** `data/parametrix.sqlite` é criado automaticamente em disco (`WAL`). Copie `.env.example` para `.env` apenas se habilitar integrações externas. Nunca commite `.db`, `.sqlite` ou `.env`.

---

## Persistência Real (Zero Mock / Zero Fallback Silencioso)

| Camada | Implementação real | Detalhes |
| :--- | :--- | :--- |
| **SQLite em disco (`node:sqlite`)** | `src/server/sqliteStore.ts` → `data/parametrix.sqlite` | Modo `WAL` com **26 tabelas** (`projects`, `users`, `erp_records`, `logistics_nodes`, `chat_messages`, `cam_service_jobs`, `remote_machines`, `plm_revisions`, `plm_ecos`, `plm_user_roles`, `cd1_gpa_surveys`, `cd1_vision_states`, `vuc_ledger`, `hallucination_incidents`, `compute_nodes`, `ecosystem_connector_configs`, `google_sql_accounts`, `google_sql_workspace_records`, `ring_buffer_sync_targets`, `production_session_logs`, `prevayler_batches`, `assembly_analysis_runs`, `multiphysics_cae_runs`, `certified_cam_dossiers`, `virtual_twin_telemetry`, `colab_gcloud_configs`). |
| **Política zero-mock** | `sqliteStore.ts` (`seedIfEmpty`) | Tabelas operacionais (`erp_records`, `logistics_nodes`, `remote_machines`, `chat_messages`, `cam_service_jobs`) iniciam **vazias** até criação real via UI/API. |
| **Firestore nomeado (opcional)** | `src/firebase.ts` + `firebase-applet-config.json` | Projeto `project-c9eff962-a15a-4d0c-a50`, banco nomeado `ai-studio-parametricforge-ac5fa4c1-e94e-4093-bf82-d61cfafbd0bd`. |
| **Erros explícitos no cliente** | `src/components/Cd1GpaHvacPanel.tsx` | Falhas em `GET`/`PUT /api/cd1-gpa/survey` exibem erro explícito na barra de status em vez de fallback silencioso em memória. |
| **Autenticação local** | SQLite + `scrypt` (`timingSafeEqual`) | Cookie `HttpOnly`, sem dependência obrigatória de provedores externos. |

---

## O que este repositório entrega hoje (verificado)

| Camada | Estado medido | Evidência / Rota |
| :--- | :--- | :--- |
| **MCP HTTP JSON-RPC 2.0** | `45` ferramentas | `POST /api/mcp` (`tools/list` sincronizado entre `SERVER_MCP_TOOLS` e `MCP_TOOLS_CATALOG`). Inclui travas de governança aeroespacial em `src/server/mcpAeroCadHandler.ts`. |
| **Auditoria CAD/IPT/CAE/CAM (`audit:cad`)** | `36/36 PASS` | `npm run audit:cad` — SVG, ferramentas CAM, 13 presets/conjuntos, `.IPT` Display Mesh e ShapeManager ASM fechado, FEA multifísico, CAM certificado, PLM/normas, ISO 286/DIN/NBR, interferência 3D, continuidade `G2`, colisão varrida e RBAC. |
| **Contrato de Arquitetura** | `15/15 PASS` | `npm run verify:architecture` (`scripts/verify-architecture-contract.mjs`) — garante separação HIX/ParametrIX/VUC/CI e bloqueia evidência ausente virar `PASS`. |
| **`parametrix verify` CLI** | Verificado | `node bin/parametrix-cli.mjs verify deliverables/engrenagem_m2_z24/engrenagem_m2_z24.step` → `4.496 tri`, `17.555,965 mm³`, `bbox=[52×12×52] mm`, `watertight=true`, `open=0`, `nonManifold=0`, `deg=0`, `sha256=5f34a8989b01ba691666c8c46557292103f9f4e0f7028fc779e69831985ec9dc`. |
| **Biblioteca Industrial `GB/T`** | `12/12 CONVERGED` | `npm run gb:verify` — `generation=4`, `score=98.69`, `failures=0` (`library/industrial-gb/`). |
| **Gates Determinísticos (`gate_fuzz.py`)** | `0` aceites errados | `331.776` casos de borda exaustivos (`Wilson IC95% sup <= 1.16e-05`) + `100.000` mutações aleatórias (`Wilson IC95% sup <= 3.84e-05`), `0` crashes. |
| **Quantificador de Erros Incremental** | `160.000` casos (`Run #3`) | `proof/error-space-summary.md` — `0` falhas de invariante em `PROTO`, `GOV`, `GEOM`, `PHYS`, `SEC`; **`8.333` blind spots em `SEM`** reportados explicitamente. |
| **Kernel NURBS & SCOOBIII / VUC** | Protótipo verificável | `src/kernel/scoobiiiVuc.ts`, `src/kernel/curvatureOptimizer.ts`, `src/kernel/layerTolerances.ts` — Partição da Unidade Cox-de Boor, Jacobiano positivo, Von Mises, `SF >= 1.50` e `ISO 2768-f`. |
| **Prova Formal VUC (`SHA-256` + `Ed25519`)** | Verificado | `proof/vuc-latest.json`, `npm run vuc:proof`, `GET /api/vuc/latest-proof`, `POST /api/vuc/formal-verify`. |
| **Contrato Zod v4 + `strict: true` (`CAD_ONLY`)** | Verificado | `src/server/mcpJsonRpcSchema.ts` (validação JSON-RPC 2.0 + `allowPresets=false` + `phaseLock="CAD_ONLY"` + `verdictSha256`) e `npm run lint:cad-strict` (`tsconfig.cad-strict.json`, 0 erros). |
| **UGEE1000BR (Blisk LPBF · `CAD_ONLY`)** | `PASS` (kernel) / `BLOCKED` (requisitos) | Malha protótipo `18.760` triângulos (`audit:cad`), certificado `SCOOBIII-VUC-98CD-D4C9`, resíduo `0`. Produção permanece **bloqueada** (`npm run ugee:validate`) por entradas ausentes de turbomáquina. |
| **CD1 — GPA Osasco (BIM + Terreno DEM)** | `UNVERIFIED` (aberto) | `3.620` triângulos fechados (`audit:cad`) + `src/kernel/osmTerrainInfraKernel.ts`, `src/components/OsmInfraTerrainCard.tsx`, `GET /api/gis/search` (Nominatim) e `POST /api/gis/osm-infra` (relevo real **Copernicus GLO-90 DEM** em `SIRGAS 2000 / UTM 23S`, Overpass com 3 mirrors e importador offline `.geojson` / Overpass `.json`). Em Osasco (`-23.4934, -46.7745`, raio `450 m`), relevo medido de `729 m` a `780 m` (`Δ51 m`). |
| **Python Harness (`Qwen2.5-Coder-0.5B`)** | Implementado | `harness/parametrix_mcp_bridge.py` conecta `Qwen2.5-Coder-0.5B-Instruct` ao `POST /api/mcp` em JSON-RPC 2.0. |
| **Importação `.STEP` / `.IPT` / `.DXF` / `.STL`** | Implementado | OpenCASCADE WASM (`occt-import-js`) exclusivamente para leitura/auditoria + decoder OLE2/`zlib`/ACIS. `.IPT` criptografado retorna diagnóstico explícito sem fabricar caixa falsa. |

---

## Verificação Reproduzível

```bash
# 1. Contrato de arquitetura e auditoria completa de CAD (36/36)
npm run verify:architecture
npm run audit:cad

# 2. Auditoria CLI de geometria real (.STEP / .STL)
node bin/parametrix-cli.mjs verify deliverables/engrenagem_m2_z24/engrenagem_m2_z24.step
node bin/parametrix-cli.mjs verify library/industrial-gb/stl/asm-sfu1605-linear-module.stl --strict

# 3. Biblioteca GB/T e fuzzer determinístico
npm run gb:verify
npm run verify:gate-fuzz

# 4. Gates UGEE1000BR (protótipo de kernel vs. requisitos completos)
npm run ugee:kernel-gate
npm run ugee:validate

# 5. TypeScript estrito, testes, build, cobertura e prova VUC
npm run lint
npm run lint:cad-strict
npm test
npm run build
npm run vuc:proof

# 6. Pipeline completo local (exige Node >= 24.15.0 + dependências)
npm run ci
```

---

## Demonstrações Gravadas & Logs Auditáveis

- **UGEE1000BR no Harness (MP4, `1,77 MB`):**
  [`deliverables/video/ugee1000br_harness_run.mp4`](deliverables/video/ugee1000br_harness_run.mp4) ·
  [Manifesto JSON](deliverables/video/ugee1000br_harness_run.manifest.json) ·
  [Log MCP JSON-RPC](audit_logs/mcp_tool_routes.jsonl)
- **Engrenagem M2 Z24 — da API ao CAM (MP4, `21,5 MB`):**
  [`deliverables/video/parametrix_engrenagem_m2_z24_walkthrough.mp4`](deliverables/video/parametrix_engrenagem_m2_z24_walkthrough.mp4) ·
  [Capítulos](deliverables/video/LEIA-ME.md)

---

## Limitações Declaradas (O que *não* está pronto)

1. **FEA / CFD internos são analíticos / ordem reduzida** — não substituem CalculiX, ANSYS, Abaqus ou OpenFOAM.
2. **`UGEE1000BR` está bloqueado para fabricação ou voo** — `npm run ugee:validate` retorna `BLOCKED` até o preenchimento e validação dos parâmetros nominais de turbomáquina.
3. **Dados GIS / DEM / OSM / OpenInfraMap são sempre `UNVERIFIED`** — não substituem levantamento topográfico RTK, nivelamento ou planta as-built. Em ambientes cloud restritos, mirrors Overpass podem sofrer timeout (a UI oferece link pré-preenchido para **Overpass Turbo** e importação offline de `.geojson`/`.json`).
4. **Cobertura semântica (`SEM`) tem `8.333` blind spots declarados** no `error-space-summary.md` — geometria válida ainda exige asserção explícita de intenção do usuário.
5. **Toolchain formal externa (Lean 4, Z3, Bend, HVM2, k6, FreeCAD)** executa no workflow do CI (`.github/workflows/ci.yml`), podendo não estar instalada em ambientes locais leves.
6. **Branch `main` protegida:** alterações devem sempre entrar via Pull Request (`npm run git:pr`).

---

## Documentação Adicional

- [`SYSTEM_INSTRUCTION.md`](SYSTEM_INSTRUCTION.md) — regras estritas de engenharia, persistência e governança MCP/VUC
- [`AGENTS.md`](AGENTS.md) — regras invioláveis para agentes de código no escopo `UGEE1000BR / AS9100`
- [`docs/ARCHITECTURE_FULL.md`](docs/ARCHITECTURE_FULL.md) — arquitetura detalhada e módulos
- [`docs/CD1_GEOSPATIAL_RUNTIME.md`](docs/CD1_GEOSPATIAL_RUNTIME.md) — runtime geoespacial CD1
- [`docs/entrega_engrenagem_m2_z24.md`](docs/entrega_engrenagem_m2_z24.md) — entrega técnica Engrenagem M2 Z24
- [`UGEE1000BR_PREPARACAO.md`](UGEE1000BR_PREPARACAO.md) — preparação UGEE1000BR
- [`docs/optical-computer/ECOSYSTEM-ARCHITECTURE.md`](docs/optical-computer/ECOSYSTEM-ARCHITECTURE.md) — arquitetura fotônica

Licença: **Apache-2.0** (`LICENSE`).
