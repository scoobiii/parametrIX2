# Condição ISO Global Warm (45 °C · 60 % UR · 101,325 kPa)
## Proposta de Meta de Capacidade Nominal Garantida para Turbinas Fuel-Flex com Termotrigeração e Cluster IA ParametrIX a 800 VDC

**Versão:** `0.1.0-draft` · **Data:** 2026-12-28
**Classificação:** `TECHNICAL_POSITION_PAPER / CONCEPTUAL_STUDY_NOT_CERTIFIED`
**Governança de Repositório:** Compatível com `PHASE_LOCK = "CAD_ONLY"` (documento técnico em `docs/`; nenhum código de `Frostbite`, `CAM`, `CNC`, `KUKA` ou `LCA` foi alterado).
**Proponente Técnico:** MEx Energia / ParametrIX2 — *Proposta para discussão de engenharia e especificação de contratação (NÃO é norma ISO publicada nem projeto executivo certificado).*

---

## Resumo Executivo

A referência normativa vigente para comparação de turbinas a gás — **ISO 3977-2 / ISO 2314** — define **15 °C, 60 % de umidade relativa (UR) e 101,325 kPa** como condição padrão de referência para comparação de catálogo e testes de aceitação corrigidos. Essa referência permanece útil para comparar fabricantes na mesma base, **mas é operacionalmente inadequada como meta única de garantia de capacidade em regiões tropicais e em cenários de ondas de calor globais**.

Em **19 de julho de 2022**, o Reino Unido ultrapassou **40 °C pela primeira vez na história** (recorde oficial de **40,3 °C** em Coningsby, segundo o Met Office). No mesmo evento, **Google Cloud (`europe-west2-a`, Londres)** e **Oracle Cloud (`uk-london-1`, UK South)** sofreram falhas e desligamentos preventivos em sistemas de refrigeração para evitar dano permanente de hardware, com recuperação progressiva em 12 a 20 horas.

Este documento propõe adotar **`45 °C / 60 % UR / 101,325 kPa`** — denominada aqui **Condição ISO Global Warm (Meta de Projeto MEx/ParametrIX)** — como **meta contratual de capacidade elétrica líquida garantida de 1,00 MWe a 800 VDC**, sustentada por turbina *fuel-flex* (**Gás Natural, Etanol, Biodiesel e Hidrogênio**) acoplada a **termotrigeração**, em vez de depender de potência nominal medida apenas a 15 °C.

---

## 1. Por que 15 °C / 60 % UR gera falsa garantia de potência

Segundo **ISO 3977-2** e **ISO 2314**, as condições padrão na entrada do compressor são:
- Temperatura total: **15 °C** (`288,15 K`)
- Umidade relativa: **60 %**
- Pressão total (e estática de exaustão): **101,325 kPa** (`1,01325 bar`)
- Temperatura de entrada de água de resfriamento (quando aplicável): **15 °C**

Quando um operador dimensiona um cluster de IA de **1 MW elétrico** baseando-se na placa nominal ISO 15 °C, **três perdas simultâneas** atacam a infraestrutura em calor extremo:
1. **Perda de massa específica do ar de admissão (turbina):** menor vazão mássica para um mesmo volume deslocado pelo compressor, reduzindo a potência no eixo.
2. **Aumento do trabalho específico de compressão:** `W_c` cresce com a temperatura absoluta de entrada (`T_1`), consumindo fração maior da potência da turbina de gás antes de chegar ao gerador (além do limite de temperatura de entrada da turbina, `TIT`).
3. **Colapso da rejeição térmica (datacenter):** com bulbo úmido elevado, torres evaporativas e chillers dimensionados para clima temperado perdem capacidade exatamente no pico de carga elétrica.

### 1.1 Evidência histórica: onda de calor no Reino Unido (19/07/2022)
- **Temperatura recorde:** 40,3 °C (Coningsby, Met Office), com áreas de Londres próximas de 40 °C.
- **Google Cloud (`europe-west2-a`):** falha relacionada à refrigeração levou ao desligamento preventivo de parte da capacidade, provocando término de VMs e indisponibilidade parcial.
- **Oracle Cloud (`uk-london-1`):** problemas na infraestrutura de resfriamento exigiram desligamento preventivo de sistemas não críticos para preservar integridade física do hardware.
- **Lição de engenharia:** mesmo centros de dados *hyperscale* europeus caíram antes de atingir **45 °C**. Garantir operação em 45 °C / 60 % UR deixa de ser "margem excessiva" e passa a ser **requisito mínimo de resiliência climática**.

---

## 2. Física psicrométrica verificada (15 °C vs 40 °C vs 45 °C)

Valores calculados deterministicamente via equação de **Magnus-Tetens** para pressão de vapor de saturação e aproximação de **Stull (2011)** para temperatura de bulbo úmido (`T_wb`):

| Condição de Admissão | `P` (kPa) | `ρ` ar úmido (kg/m³) | Umidade abs. `w` (g/kg) | Ponto de orvalho `T_dp` (°C) | Bulbo úmido `T_wb` (°C) | Queda de `ρ` vs ISO 15 °C | Sobredimensionamento mínimo (só `ρ`) |
|---|---:|---:|---:|---:|---:|---:|---:|
| ISO 3977-2 (`15 °C / 60 %`, 0 m) | 101,325 | **1,2203** | 6,33 | 7,30 | 10,52 | 0,00 % | 1,0000× |
| Pico Reino Unido ref. (`40 °C / 60 %`, 0 m) | 101,325 | **1,1086** | 28,40 | 30,76 | 32,98 | −9,15 % | 1,1008× |
| **Meta Global Warm (`45 °C / 60 %`, 0 m)** | **101,325** | **1,0857** | **37,45** | **35,43** | **37,47** | **−11,03 %** | **1,1240×** |
| **Global Warm + Altitude (`45 °C / 60 %`, 800 m)** | **92,100** | **0,9846** | **41,45** | **35,43** | **37,47** | **−19,31 %** | **1,2393×** |

### Interpretação técnica rigorosa
1. **Limite inferior físico (`1,1240×` ao nível do mar; `1,2393×` a 800 m):** reflete *apenas* a perda de densidade do ar. Na turbina real, somado ao aumento do trabalho de compressão e às restrições de `TIT`, o *derating* total é **maior** e só pode ser fechado com **mapa de desempenho OEM ou ensaio em célula de teste**.
2. **Impacto crítico do bulbo úmido (`T_wb = 37,47 °C`):** a umidade absoluta salta **`5,9×`** (`6,33` → `37,45 g/kg`). Isso **inviabiliza torres de resfriamento evaporativas convencionais** projetadas para entregar água de condensação em `29–32 °C`. Qualquer projeto real em `45 °C / 60 % UR` exige:
   - loop de resfriamento líquido direto (*direct liquid cooling*) operando em temperatura elevada, **e/ou**
   - rejeição térmica seca/híbrida dimensionada para `45 °C` bulbo seco, **e/ou**
   - chiller de absorção com margem explícita de condensação em alta temperatura (ver Seção 4).

---

## 3. Meta Contratual Proposta: Arquitetura Fuel-Flex (GN · Etanol · Biodiesel · H₂)

> **Princípio de especificação:** A turbina e o conjunto gerador devem ser garantidos para entregar **1,00 MWe líquido contínuo no barramento `800 VDC` sob `45 °C / 60 % UR / 101,325 kPa`** (mantendo a condição `ISO 3977-2` `15 °C / 60 % UR` apenas como coluna secundária de comparação de catálogo).

### 3.1 Referência conceitual de vazão mássica para 1,00 MWe líquido
Hipótese **exclusivamente conceitual** de eficiência elétrica líquida `η_el = 30 %` na condição quente (`Q_comb = 1.000 / 0,30 = 3.333,33 kWth`), para cada combustível puro (sem perdas extras de pré-aquecimento ou injeção):

| Combustível | LHV de referência (MJ/kg) | Vazão mássica para 1 MWe (`η_el=30%`) | Vazão horária | Principais restrições de engenharia *fuel-flex* |
|---|---:|---:|---:|---|
| **Gás Natural (ref. CH₄)** | 50,0 | `0,0667 kg/s` | `240,0 kg/h` | Estabilidade de chama, `NOx`, pressurização de linha e classificação de área explosiva |
| **Etanol Hidratado (`E100`)** | 24,8 | `0,1344 kg/s` | `483,9 kg/h` | `~2×` a vazão mássica do GN; exige bicos de maior vazão e elastômeros compatíveis |
| **Biodiesel (`B100 FAME`)** | 37,2 | `0,0896 kg/s` | `322,6 kg/h` | Viscosidade, atomização, coqueamento, partida a frio e depósitos em injetores/NGV |
| **Hidrogênio (`H₂`)** | 120,0 | `0,0278 kg/s` | `100,0 kg/h` | Alta velocidade de chama (risco severo de *flashback*), `NOx`, fragilização de ligas, estanqueidade e detecção ATEX/NR-20 |

Para qualquer mistura mássica `(y_GN, y_Et, y_Bio, y_H2)` com `Σ y_i = 1`:
`LHV_mix = Σ (y_i × LHV_i)` (modelo linear de primeira ordem; **não** substitui cálculo estequiométrico completo de temperatura adiabática de chama, `Wobbe`, velocidade laminar de chama nem cinética de `NOx`).

---

## 4. Balanço Conceitual de Termotrigeração e Barramento 800 VDC

Assumindo **`η_el = 30 %`** (`Q_comb = 3.333,3 kWth`), perdas miscelâneas/carcaça de `10 %` sobre o calor rejeitado (`70 %`) e recuperação `HRSG` de `70 %` do calor disponível de exaustão:
- **Potência elétrica líquida garantida (meta):** **`1.000,0 kWe`**
- **Calor disponível na exaustão:** `3.333,3 × 0,70 × 0,90 =` **`2.100,0 kWth`**
- **Calor recuperado no HRSG:** `2.100,0 × 0,70 =` **`1.470,0 kWth`**
- **Capacidade frigorífica conceitual (chiller de absorção):**
  - Efeito simples (`COP = 0,70`): **`1.029,0 kWf`** (`292,6 TR`)
  - Duplo efeito (`COP = 1,20`): **`1.764,0 kWf`** (`501,6 TR`)

> **Alerta físico obrigatório (evita superestimativa):** Um chiller de absorção **não elimina** o calor — ele exige rejeitar `Q_rejeição = Q_gerador + Q_evaporador` no condensador/absorvedor (`~2.500–3.230 kWth` nesses pontos!). Como o bulbo úmido em `45 °C / 60 % UR` é **`37,47 °C`**, a viabilidade real do `COP = 0,70 / 1,20` **precisa** ser comprovada com curva do fabricante do chiller na temperatura real de água de condensação disponível no local (frequentemente `≥ 40 °C`, o que derruba `COP` ou exige resfriamento líquido de alta temperatura / rejeição auxiliar).

### Barramento `800 VDC` do Cluster IA ParametrIX
- **Corrente nominal líquida a `1,00 MWe / 800 VDC`:** **`1.250,0 A`**
- **Dimensionamento térmico contínuo (fator `125 %`):** **`1.562,5 A`**
- *(Pendente de projeto elétrico executivo: perdas de retificação/SST, curto-circuito CC, arco elétrico CC, proteção seletiva, aterramento e redundância `N+1`.)*

---

## 5. Como transformar esta proposta em norma verificável de contratação

| Campo | ISO 3977-2 / ISO 2314 (Vigente) | Meta Global Warm (Proposta MEx/ParametrIX) |
|---|---|---|
| Temperatura / UR / Pressão | `15 °C / 60 % / 101,325 kPa` | **`45 °C / 60 % / 101,325 kPa`** |
| Papel | Comparação padronizada entre fabricantes | **Garantia contratual de potência líquida no pior caso quente** |
| Altitude | Nível do mar (`0 m`) | Declarar explicitamente altitude do site (ex.: `800 m` → `92,1 kPa`) |
| Combustível | Especificado no teste | Mix certificado (`GN / Etanol / Biodiesel / H₂`) com faixas de `NOx` e *flashback* |
| Rejeição térmica | Água a `15 °C` (quando aplicável) | `T_wb = 37,47 °C` explícito na curva do chiller/HRSG/torre |
| Saída garantida | Potência corrigida para `15 °C` | **`1,00 MWe` líquido contínuo no barramento `800 VDC` a `45 °C / 60 %`** |

### 5.1 Escopo exato do *flat-rating* (`45 °C / 60 % UR`, nunca "sem perdas em qualquer situação")

Adotar **`45 °C / 60 % UR / 101,325 kPa`** (*flat-rating*) **garante `1,00 MWe` líquido sem perda de capacidade nominal em qualquer temperatura até `45 °C` ao nível do mar** (em `15 °C`, `25 °C`, `35 °C` e `40 °C` a turbina opera com folga de potência). Porém, a engenharia rigorosa exige declarar **três limites que não desaparecem**:
1. **Altitude (`P < 101,325 kPa`):** mesmo a `45 °C / 60 % UR`, subir de `0 m` para `800 m` (`92,1 kPa`) reduz `ρ` em mais **`−9,31 %`** (`1,0857` → `0,9846 kg/m³`, ou **`−19,31 %`** vs `15 °C / 0 m`).
2. **Extremos acima da nova referência (`T > 45 °C` ou `UR > 60 %`):** ondas de calor extremas acima de `45 °C` ou `T_wb > 37,47 °C` retomam *derating* térmico e de rejeição.
3. **Trade-off de carga parcial e CAPEX:** uma turbina dimensionada para entregar `1,00 MWe` a `45 °C` roda com sobra mecânica a `15–25 °C` — limitá-la eletronicamente a `1,00 MWe` implica maior CAPEX específico e, conforme o mapa do compressor, pequena queda de eficiência térmica em carga parcial.

---

## 6. Limitações Honestas e Requisitos para Projeto Executivo Certificado

Este documento **NÃO** é:
- uma norma ISO oficialmente publicada pela ISO/TC 192;
- um projeto executivo certificado ou memorial liberado para construção;
- uma validação de segurança de planta de `H₂`, gás natural, etanol ou biodiesel.

Para evoluir de estudo conceitual para **projeto executivo certificável**, são obrigatórios:
1. Mapas OEM de compressor/turbina e curvas de *derating* em `45 °C / 60 % UR` (e altitude do site) para os 4 combustíveis e misturas.
2. Validação de combustão (`flashback` de `H₂`, `NOx`, estabilidade, atomização de biodiesel/etanol) em bancada ou CFD/solver validado.
3. Datasheets certificados de HRSG, chiller de absorção em alta temperatura de condensação e sistema de rejeição térmica (`T_wb = 37,47 °C`).
4. P&ID completo, balanço massa-energia estacionário e transiente, análise HAZOP, classificação de áreas explosivas (ATEX / IEC 60079 / NR-20) e estudos elétricos `800 VDC`.
5. Revisão e assinatura de engenheiro responsável habilitado (ART / CREA).

---

## 7. Referências Fatuais Verificadas
- **ISO 3977-2:** *Gas turbines — Procurement — Part 2: Standard reference conditions and ratings* (`15 °C`, `60 % UR`, `101,325 kPa`).
- **ISO 2314:** *Gas turbines — Acceptance tests*.
- **Onda de calor no Reino Unido (19/07/2022):** Met Office recorde nacional de `40,3 °C` (Coningsby); incidentes de refrigeração documentados publicamente em **Google Cloud (`europe-west2-a`)** e **Oracle Cloud (`uk-london-1`)**.
- **Stull, R. (2011):** *Wet-Bulb Temperature from Relative Humidity and Air Temperature*, Journal of Applied Meteorology and Climatology.
