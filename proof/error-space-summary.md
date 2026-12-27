<!-- parametrix-error-space-ci -->
## ParametrIX Auto-Incremental Error-Space CI — `SEALED_WITH_BLIND_SPOTS`

- **Run #3** · seed: `20261221` · cases this run: **100,000** · cumulative: **160,000**
- **Throughput:** `93,515 cases/s` in `1069.35 ms`
- **Invariant Failures:** `0` · **Wilson IC95% sup:** `<= 3.84e-5` · **Semantic Blind Spots (`SEM`):** `8,333`

| Class | Scope | Tested | Rejected | Failures / Gap | Status |
| :--- | :--- | ---: | ---: | ---: | :---: |
| `PROTO` | Protocolo & Wire STv1 | 16,667 | 0 | 0 | `SEALED` |
| `GOV` | Governança & Guardrails | 16,667 | 15,279 | 0 | `SEALED` |
| `GEOM` | Geometria & Jacobiano | 16,667 | 13,333 | 0 | `SEALED` |
| `PHYS` | Física & Fator de Segurança | 16,667 | 12,500 | 0 | `SEALED` |
| `SEC` | Injeção & Prototype Pollution | 16,666 | 0 | 0 | `SEALED` |
| `SEM` | Intenção Semântica (Gap Real) | 16,666 | 0 | **8,333** (gap) | `BLIND_SPOT` |


> **Honest note:** `SEALED` means zero invariant violations in that oracle class for seed `20261221`. `BLIND_SPOT` (`SEM`) flags geometrically valid parts that can still violate user intent unless checked by explicit spec assertions.
