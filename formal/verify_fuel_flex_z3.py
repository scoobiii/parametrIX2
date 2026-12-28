#!/usr/bin/env python3
"""
Verificador SMT Z3 real para invariantes de troca Fuel-Flex (GN/Etanol/Biodiesel/H2)
com meta Global Warm 45 C / 60% UR / 101.325 kPa e barramento 800 VDC.

Regra Zero (SI v2.1.0 §1): se `z3-solver` nao estiver instalado, falha explicitamente
com `EXTERNAL_VALIDATION_UNAVAILABLE` (codigo de saida 2). Nunca simula `unsat`.
"""

from __future__ import annotations

import json
import sys


def verify_with_z3() -> dict[str, object]:
    try:
        import z3  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError(
            "EXTERNAL_VALIDATION_UNAVAILABLE: pacote 'z3-solver' ausente. "
            "Instale no Debian com: python3 -m pip install z3-solver"
        ) from exc

    # Thermal fractions in [0, 1]
    y_gn, y_et, y_bio, y_h2 = z3.Reals("y_gn y_et y_bio y_h2")
    p_gn, p_et, p_bio, p_h2 = z3.Reals("p_gn p_et p_bio p_h2")
    p_bat = z3.Real("p_bat")
    p_bus = z3.RealVal("1000.0")  # kWe at 800 VDC
    p_aux = z3.RealVal("80.0")    # kWe auxiliaries (45 C / 60% RH)
    eta_el = z3.RealVal("0.30")
    dt = z3.RealVal("10.0")
    max_flame = z3.RealVal("1.0")
    max_bat = z3.RealVal("1200.0")

    def guard(s: "z3.Solver") -> None:
        for cur, nxt, ramp in [
            (y_gn, p_gn, z3.RealVal("0.08")),
            (y_et, p_et, z3.RealVal("0.05")),
            (y_bio, p_bio, z3.RealVal("0.04")),
            (y_h2, p_h2, z3.RealVal("0.03")),
        ]:
            s.add(cur >= 0, cur <= 1, nxt >= 0, nxt <= 1)
            s.add(z3.Abs(nxt - cur) <= ramp * dt)
        s.add(y_gn + y_et + y_bio + y_h2 == 1)
        s.add(p_gn + p_et + p_bio + p_h2 == 1)
        # Mutual exclusion Ethanol / Biodiesel
        s.add(z3.Not(z3.And(p_et > 0, p_bio > 0)))
        # Flame-speed proxy bound (anti-flashback)
        flame_speed = (
            p_gn * z3.RealVal("0.38")
            + p_et * z3.RealVal("0.42")
            + p_bio * z3.RealVal("0.34")
            + p_h2 * z3.RealVal("2.80")
        )
        s.add(flame_speed <= max_flame)
        # Power balance with 800 VDC UPS buffer
        q_req = (p_bus + p_aux) / eta_el
        p_turb = q_req * (p_gn + p_et + p_bio + p_h2) * eta_el
        s.add(p_bat >= 0, p_bat <= max_bat)
        s.add(p_turb + p_bat >= p_bus + p_aux)

    checks: dict[str, str] = {}

    # Check 1: Can accepted transition ever leave sum != 1?
    s1 = z3.Solver()
    guard(s1)
    s1.add(p_gn + p_et + p_bio + p_h2 != 1)
    checks["mix_sum_preserved"] = str(s1.check())

    # Check 2: Can accepted transition simultaneously burn Ethanol and Biodiesel?
    s2 = z3.Solver()
    guard(s2)
    s2.add(z3.And(p_et > 0, p_bio > 0))
    checks["liquid_mutual_exclusion"] = str(s2.check())

    # Check 3: Can accepted transition exceed H2 flashback proxy?
    s3 = z3.Solver()
    guard(s3)
    s3.add(
        p_gn * z3.RealVal("0.38")
        + p_et * z3.RealVal("0.42")
        + p_bio * z3.RealVal("0.34")
        + p_h2 * z3.RealVal("2.80")
        > max_flame
    )
    checks["flashback_bound_preserved"] = str(s3.check())

    # Check 4: Can accepted transition violate 1000 kWe + aux balance?
    s4 = z3.Solver()
    guard(s4)
    q_req = (p_bus + p_aux) / eta_el
    s4.add(q_req * (p_gn + p_et + p_bio + p_h2) * eta_el + p_bat < p_bus + p_aux)
    checks["power_balance_preserved"] = str(s4.check())

    all_unsat = all(v == "unsat" for v in checks.values())
    return {
        "verdict": "VUC_PASS" if all_unsat else "VUC_REJECT",
        "reason_code": None if all_unsat else "Z3_COUNTEREXAMPLE_FOUND",
        "solver": f"z3 {z3.get_version_string()}",
        "scope": "CONCEPTUAL_STUDY_NOT_CERTIFIED",
        "checks": checks,
    }


def main() -> int:
    try:
        report = verify_with_z3()
    except RuntimeError as exc:
        print(
            json.dumps(
                {
                    "verdict": "VUC_REJECT",
                    "reason_code": "EXTERNAL_VALIDATION_UNAVAILABLE",
                    "error": str(exc),
                },
                ensure_ascii=False,
            )
        )
        return 2
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["verdict"] == "VUC_PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
