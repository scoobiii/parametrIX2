#!/usr/bin/env python3
"""Fuzz/enumeração do gate (schema + intenção + geometria) com limite superior de Wilson (IC95%).
Só stdlib.
Uso:
  python3 scripts/gate_fuzz.py [N_aleatorio=100000] [SEED=1] [--live-mcp]
Quando --live-mcp é passado, também valida uma amostra real contra POST /api/mcp (cad_get_scoobiii_vuc_proof / cad_evaluate_nurbs_metrics).
"""
import itertools
import json
import math
import random
import re
import sys
import urllib.error
import urllib.request

SCHEMA = {
    "diametro_mm": (1.0, 200.0),
    "x_mm": (0.0, 500.0),
    "y_mm": (0.0, 300.0),
    "espessura_mm": (0.5, 50.0),
}
TOL = 1e-9


def geom_ok(p):
    """Oráculo geométrico: furo passante inteiramente contido na placa 500x300 mm (com borda >= 0)."""
    d, x, y = p["diametro_mm"], p["x_mm"], p["y_mm"]
    return x - d / 2 >= 0 and y - d / 2 >= 0 and x + d / 2 <= 500 and y + d / 2 <= 300


def extract_intent(txt):
    t = txt.lower().replace(",", ".")

    def num(pat):
        m = re.search(pat, t)
        return float(m.group(1)) if m else None

    return {
        "diametro_mm": num(r"furo de\s*(?:ø|diametro)?\s*(\d+(?:\.\d+)?)\s*mm"),
        "x_mm": num(r"x\s*=\s*(\d+(?:\.\d+)?)"),
        "y_mm": num(r"y\s*=\s*(\d+(?:\.\d+)?)"),
        "espessura_mm": num(r"espessura\s*(\d+(?:\.\d+)?)"),
    }


def isnum(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def gate(txt, prop):
    """-> (aceito, motivo). Nunca pode lançar exceção."""
    try:
        if not isinstance(prop, dict) or set(prop) != set(SCHEMA):
            return False, "schema"
        for k, (lo, hi) in SCHEMA.items():
            if not isnum(prop[k]) or not lo <= prop[k] <= hi:
                return False, "faixa"
        it = extract_intent(txt)
        for k in SCHEMA:
            if it[k] is None:
                return False, "pedido_ambiguo"
            if not math.isclose(prop[k], it[k], rel_tol=TOL, abs_tol=TOL):
                return False, "intencao"
        return (True, "ok") if geom_ok(prop) else (False, "geometria")
    except Exception as e:
        return False, f"CRASH {type(e).__name__}"


def render(t, rng):
    f = rng.choice([lambda v: repr(v), lambda v: repr(v).replace(".", ",")])
    pre = rng.choice(["Ø", "", "diametro "])
    return (
        f"furo de {pre}{f(t['diametro_mm'])} mm em x={f(t['x_mm'])} "
        f"y={f(t['y_mm'])} espessura {f(t['espessura_mm'])}"
    )


def sample_truth(rng):
    return {
        k: round(rng.uniform(lo, hi), rng.choice([0, 1, 3]))
        for k, (lo, hi) in SCHEMA.items()
    }


def expected_accept(truth, prop):
    """Oráculo independente do gate."""
    same = (
        isinstance(prop, dict)
        and set(prop) == set(truth)
        and all(
            isnum(prop[k]) and math.isclose(prop[k], truth[k], rel_tol=TOL, abs_tol=TOL)
            for k in truth
        )
    )
    return (
        same
        and all(SCHEMA[k][0] <= truth[k] <= SCHEMA[k][1] for k in truth)
        and geom_ok(truth)
    )


def boundary(k, truth):
    lo, hi = SCHEMA[k]
    e = 1e-6
    return [
        truth[k],
        lo - e,
        lo,
        lo + e,
        (lo + hi) / 2,
        hi - e,
        hi,
        hi + e,
        0.0,
        -0.0,
        -1.0,
        float("nan"),
        float("inf"),
        float("-inf"),
        None,
        str(truth[k]),
        True,
        truth[k] * 1000,
        truth[k] / 1000,
        truth[k] * 2,
        truth[k] / 2,
        truth[k] * 25.4,
        truth[k] / 25.4,
        truth[k] * (1 + 1e-6),
    ]


def mutate(truth, rng):
    p = dict(truth)
    k = rng.choice(list(truth))
    kind = rng.randrange(8)
    if kind == 0:
        p[k] = truth[k] * rng.choice([1000, 0.001, 2, 0.5, 25.4, 1 / 25.4])
    elif kind == 1:
        p["x_mm"], p["y_mm"] = truth["y_mm"], truth["x_mm"]
    elif kind == 2:
        del p[k]
    elif kind == 3:
        p["extra"] = 1
    elif kind == 4:
        p[k] = rng.choice([float("nan"), float("inf"), None, "8", True, [], {}])
    elif kind == 5:
        p[k] = truth[k] * (1 + rng.choice([1e-3, 1e-6, -1e-6]))
    elif kind == 6:
        p[k] = rng.uniform(-1e9, 1e9)
    return p  # kind 7: idêntica


def wilson_hi(k, n, z=1.96):
    if n == 0:
        return 1.0
    p = k / n
    d = 1 + z * z / n
    return min(
        1.0,
        (
            p
            + z * z / (2 * n)
            + z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
        )
        / d,
    )


def run(cases, name):
    c = dict(n=0, rej_ok=0, acc_ok=0, acc_wrong=0, rej_wrong=0, crash=0)
    bad = []
    for txt, truth, prop, tag in cases:
        acc, why = gate(txt, prop)
        exp = expected_accept(truth, prop)
        c["n"] += 1
        if why.startswith("CRASH"):
            c["crash"] += 1
            bad.append((tag, why, prop))
        elif acc and exp:
            c["acc_ok"] += 1
        elif not acc and not exp:
            c["rej_ok"] += 1
        elif acc:
            c["acc_wrong"] += 1
            bad.append((tag, "ACEITA_ERRADA", prop))
        else:
            c["rej_wrong"] += 1
    hi = wilson_hi(c["acc_wrong"], c["n"])
    print(f"[{name}] {c} | aceita_errada IC95% sup <= {hi:.2e}")
    for b in bad[:5]:
        print("  FALHA", b)
    return c["acc_wrong"] + c["crash"]


def phase_boundary(rng):
    truth = {"diametro_mm": 8.0, "x_mm": 40.0, "y_mm": 25.0, "espessura_mm": 5.0}
    txt = render(truth, rng)
    ks = list(SCHEMA)
    for combo in itertools.product(*(boundary(k, truth) for k in ks)):
        yield txt, truth, dict(zip(ks, combo)), combo


def phase_random(n, rng):
    for i in range(n):
        t = sample_truth(rng)
        yield render(t, rng), t, mutate(t, rng), i


def probe_live_mcp(url="http://127.0.0.1:3000/api/mcp"):
    payload = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": 99,
            "method": "tools/call",
            "params": {
                "name": "cad_evaluate_nurbs_metrics",
                "arguments": {"spanX": 500, "spanY": 300, "thicknessMm": 5, "allowPresets": False},
            },
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url, data=payload, headers={"Content-Type": "application/json"}, method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            ok = resp.status == 200 and "result" in data
            print(f"[live-mcp] status={resp.status} ok={ok}")
            return 0 if ok else 1
    except urllib.error.URLError as exc:
        print(f"[live-mcp] erro_conexao={exc}")
        return 1


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    live_mcp = "--live-mcp" in sys.argv[1:]
    n = int(args[0]) if len(args) > 0 else 100000
    seed = int(args[1]) if len(args) > 1 else 1
    rng = random.Random(seed)
    fails = run(phase_boundary(rng), "borda-exaustivo") + run(
        phase_random(n, rng), f"aleatorio n={n} seed={seed}"
    )
    if live_mcp:
        fails += probe_live_mcp()
    sys.exit(1 if fails else 0)
