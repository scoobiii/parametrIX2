#!/usr/bin/env bash
set -euo pipefail

# Verificação real dos binários externos exigidos pela SI v2.1.0 §3.1, §5.2, §5.4 e §5.6:
# - freecadcmd (exportação STEP + reimportação em processo separado + reprodutibilidade)
# - gmsh (malha tetraédrica quadrática C3D10; C3D4 proibido)
# - ccx (CalculiX com OMP_NUM_THREADS=1)
# Falha explicitamente se qualquer binário ou etapa falhar (zero fallback silencioso).

MISSING=0
for bin in freecadcmd gmsh ccx python3; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "EXTERNAL_VALIDATION_UNAVAILABLE: binário ausente: $bin" >&2
    MISSING=1
  fi
done
if [ "$MISSING" -ne 0 ]; then
  exit 1
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/parametrix-ext-cad-XXXXXX")"
cleanup() {
  rm -rf "$WORK"
}
trap cleanup EXIT

export QT_QPA_PLATFORM=offscreen
export OMP_NUM_THREADS=1

# Nunca usar `freecadcmd --version` (segfault conhecido no FreeCAD 0.20/Debian 12 com Python 3.11).
FREECAD_VERSION="$(freecadcmd -c "import FreeCAD; v=FreeCAD.Version(); print('.'.join(v[:3]))" | tail -n 1 | tr -d '\r')"
GMSH_VERSION="$(gmsh --version 2>&1 | tail -n 1 | tr -d '\r')"
# `ccx -v` retorna exit code 201 mesmo imprimindo a versão; evita abortar sob `set -euo pipefail`.
CCX_RAW="$({ ccx -v 2>&1 || true; })"
CCX_VERSION="$(printf '%s\n' "$CCX_RAW" | grep -m1 'Version' | tr -d '\r' || printf '%s\n' "$CCX_RAW" | head -n 1 | tr -d '\r')"
PYTHON_VERSION="$(python3 -c "import platform; print(platform.python_version())")"

# 1. Duas exportações STEP em processos separados para checar reprodutibilidade (§5.6)
export_normalized_step() {
  local target="$1"
  freecadcmd -c "
import FreeCAD, Part
box = Part.makeBox(10.0, 20.0, 30.0)
box.exportStep('${target}')
" >"${target}.log" 2>&1
  python3 - "$target" <<'PY'
import re, sys
from pathlib import Path
p = Path(sys.argv[1])
text = p.read_text(encoding='utf-8', errors='replace')
# Normaliza o timestamp ISO do cabeçalho FILE_NAME para 1970-01-01T00:00:00 (§5.6)
patched = re.sub(
    r"(FILE_NAME\([^,]+,\s*')[^']+(')",
    r"\g<1>1970-01-01T00:00:00\g<2>",
    text,
    count=1,
)
# Normaliza também o nome do arquivo no cabeçalho FILE_NAME para comparação entre paths distintos
patched = re.sub(
    r"(FILE_NAME\(')[^']+(')",
    r"\g<1>smoke_box.step\g<2>",
    patched,
    count=1,
)
p.write_text(patched, encoding='utf-8')
PY
}

export_normalized_step "$WORK/run1.step"
export_normalized_step "$WORK/run2.step"

SHA1="$(sha256sum "$WORK/run1.step" | awk '{print toupper($1)}')"
SHA2="$(sha256sum "$WORK/run2.step" | awk '{print toupper($1)}')"
if [ "$SHA1" != "$SHA2" ]; then
  echo "NON_REPRODUCIBLE: run1=$SHA1 run2=$SHA2" >&2
  exit 1
fi

# 2. Reimportação em processo separado e checagem B-rep (§5.2)
REIMPORT_JSON="$(freecadcmd -c "
import json, FreeCAD, Part
s = Part.read('${WORK}/run1.step')
bb = s.BoundBox
out = {
  'brep_valid': bool(s.isValid()),
  'solid_count': len(s.Solids),
  'face_count': len(s.Faces),
  'volume_mm3': round(float(s.Volume), 6),
  'area_mm2': round(float(s.Area), 6),
  'bbox_mm': [round(float(bb.XLength), 6), round(float(bb.YLength), 6), round(float(bb.ZLength), 6)],
}
print('REIMPORT_JSON=' + json.dumps(out))
assert out['brep_valid'] is True, 'BREP_INVALID'
assert out['solid_count'] == 1, f'solid_count={out[\"solid_count\"]}'
assert out['face_count'] == 6, f'face_count={out[\"face_count\"]}'
assert abs(out['volume_mm3'] - 6000.0) < 1e-6, f'volume_mm3={out[\"volume_mm3\"]}'
" 2>"$WORK/reimport.err" | grep '^REIMPORT_JSON=' | sed 's/^REIMPORT_JSON=//')"

if [ -z "$REIMPORT_JSON" ]; then
  echo "BREP_INVALID: falha na reimportação do STEP" >&2
  cat "$WORK/reimport.err" >&2 || true
  exit 1
fi

# 3. Malha tetraédrica quadrática C3D10 via Gmsh (§5.4 — C3D4 proibido)
gmsh -3 -order 2 -clmax 8.0 -format inp -o "$WORK/box.inp" "$WORK/run1.step" >"$WORK/gmsh.log" 2>&1
C3D10_COUNT="$(grep -c 'TYPE=C3D10' "$WORK/box.inp" || true)"
C3D4_COUNT="$(grep -c 'TYPE=C3D4' "$WORK/box.inp" || true)"
if [ "$C3D10_COUNT" -lt 1 ] || [ "$C3D4_COUNT" -ne 0 ]; then
  echo "MESH_NOT_CONVERGED: esperado C3D10>=1 e C3D4==0; obtido C3D10=$C3D10_COUNT C3D4=$C3D4_COUNT" >&2
  exit 1
fi

# 4. Execução real CalculiX ccx com OMP_NUM_THREADS=1 sobre elemento quadrático C3D10 (§5.4)
cat >"$WORK/tet10.inp" <<'EOF'
*NODE, NSET=NALL
1, 0.0, 0.0, 0.0
2, 10.0, 0.0, 0.0
3, 0.0, 10.0, 0.0
4, 0.0, 0.0, 10.0
5, 5.0, 0.0, 0.0
6, 5.0, 5.0, 0.0
7, 0.0, 5.0, 0.0
8, 0.0, 0.0, 5.0
9, 5.0, 0.0, 5.0
10, 0.0, 5.0, 5.0
*ELEMENT, TYPE=C3D10, ELSET=EALL
1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10
*MATERIAL, NAME=AL6061
*ELASTIC
71000.0, 0.33
*SOLID SECTION, ELSET=EALL, MATERIAL=AL6061
*BOUNDARY
1, 1, 3, 0.0
2, 2, 3, 0.0
3, 3, 3, 0.0
5, 2, 3, 0.0
6, 3, 3, 0.0
7, 3, 3, 0.0
*STEP
*STATIC
*CLOAD
4, 3, -500.0
*NODE PRINT, NSET=NALL
U
*EL PRINT, ELSET=EALL
S
*END STEP
EOF

env -C "$WORK" ccx -i tet10 >"$WORK/ccx.log" 2>&1
if ! grep -q 'Job finished' "$WORK/ccx.log"; then
  echo "EXTERNAL_VALIDATION_UNAVAILABLE: ccx não finalizou o deck C3D10" >&2
  tail -n 30 "$WORK/ccx.log" >&2 || true
  exit 1
fi
if ! grep -q 'stresses' "$WORK/tet10.dat"; then
  echo "EXTERNAL_VALIDATION_UNAVAILABLE: ccx não gravou tensões em tet10.dat" >&2
  exit 1
fi

python3 - "$FREECAD_VERSION" "$GMSH_VERSION" "$CCX_VERSION" "$PYTHON_VERSION" "$SHA1" "$REIMPORT_JSON" "$C3D10_COUNT" "$C3D4_COUNT" <<'PY'
import json, sys
fc_v, gmsh_v, ccx_v, py_v, sha1, reimport_raw, c3d10, c3d4 = sys.argv[1:]
report = {
    "status": "PASS",
    "tool_versions": {
        "freecad": fc_v,
        "gmsh": gmsh_v,
        "ccx": ccx_v,
        "python": py_v,
    },
    "step_sha256": sha1,
    "reproducible": True,
    "brep": json.loads(reimport_raw),
    "mesh": {
        "c3d10_sections": int(c3d10),
        "c3d4_sections": int(c3d4),
    },
    "ccx": {
        "omp_num_threads": 1,
        "job_finished": True,
        "stresses_recorded": True,
    },
}
print(json.dumps(report, indent=2))
PY
