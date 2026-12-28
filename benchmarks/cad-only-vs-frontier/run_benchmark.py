#!/usr/bin/env python3
"""
ParametrIX CAD_ONLY Frontier Benchmark Harness (Python 3.11+ stdlib).

Compara modelos OpenAI-compatíveis (Qwen/Tucano local, Gemini, Claude, Astra/Fable
via endpoint compatível) no mesmo conjunto imutável de tarefas CAD_ONLY em português,
com intervalos de confiança Wilson 95%, teste exato pareado de McNemar e recibo SHA-256.

Zero mocks, zero dados simulados e recusa explícita de tarefas fora de PHASE_LOCK=CAD_ONLY.
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass
import datetime as dt
import hashlib
import json
import math
import os
from pathlib import Path
import sys
import time
from typing import Any
import urllib.error
import urllib.request

DEFAULT_TASKS_PATH = Path(__file__).with_name("tasks.jsonl")
PHASE_LOCK = "CAD_ONLY"
FORBIDDEN_PHASES = {"CAM", "CNC", "KUKA", "KRL", "LCA", "ERP", "CRM"}


@dataclass(frozen=True)
class NumericOrExactCheck:
    path: str
    equals: Any
    tol: float | None = None


@dataclass(frozen=True)
class TaskSpec:
    id: str
    category: str
    phase: str
    prompt: str
    required: tuple[str, ...]
    forbidden: tuple[str, ...]
    checks: tuple[NumericOrExactCheck, ...]


@dataclass(frozen=True)
class TaskScore:
    json_valid: float
    required_terms: float
    exact_checks: float
    no_forbidden: float
    total: float
    passed: bool
    forbidden_hits: tuple[str, ...]
    missing_terms: tuple[str, ...]
    failed_checks: tuple[str, ...]


@dataclass(frozen=True)
class TaskResult:
    task_id: str
    category: str
    latency_ms: float
    raw_response: str
    error: str | None
    score: TaskScore


@dataclass(frozen=True)
class WilsonCI:
    passes: int
    total: int
    rate: float
    low: float
    high: float


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def load_tasks(path: Path, phase_lock: str = PHASE_LOCK) -> tuple[list[TaskSpec], str]:
    raw = path.read_text(encoding="utf-8")
    dataset_sha256 = sha256_text(raw)
    tasks: list[TaskSpec] = []
    seen_ids: set[str] = set()

    for line_no, line in enumerate(raw.splitlines(), start=1):
        stripped = line.strip()
        if not stripped:
            continue
        data = json.loads(stripped)
        if not isinstance(data, dict):
            raise ValueError(f"Linha {line_no}: tarefa deve ser objeto JSON.")
        task_id = str(data.get("id", "")).strip()
        category = str(data.get("category", "")).strip()
        phase = str(data.get("phase", "")).strip().upper()
        prompt = str(data.get("prompt", "")).strip()
        if not task_id or not category or not phase or not prompt:
            raise ValueError(f"Linha {line_no}: campos obrigatórios ausentes (id/category/phase/prompt).")
        if task_id in seen_ids:
            raise ValueError(f"Linha {line_no}: id duplicado '{task_id}'.")
        seen_ids.add(task_id)

        if phase_lock == "CAD_ONLY" and phase != "CAD_ONLY":
            raise ValueError(
                f"PHASE_LOCK_VIOLATION na tarefa '{task_id}' (phase='{phase}'). "
                f"Fase travada em CAD_ONLY."
            )
        if phase in FORBIDDEN_PHASES and phase_lock == "CAD_ONLY":
            raise ValueError(f"PHASE_LOCK_VIOLATION: fase proibida '{phase}'.")

        required = tuple(str(x) for x in data.get("required", []))
        forbidden = tuple(str(x) for x in data.get("forbidden", []))
        checks_raw = data.get("checks", [])
        if not isinstance(checks_raw, list):
            raise ValueError(f"Linha {line_no}: 'checks' deve ser lista.")
        checks: list[NumericOrExactCheck] = []
        for c in checks_raw:
            if not isinstance(c, dict) or "path" not in c or "equals" not in c:
                raise ValueError(f"Linha {line_no}: check inválido {c!r}.")
            tol_val = c.get("tol")
            checks.append(
                NumericOrExactCheck(
                    path=str(c["path"]),
                    equals=c["equals"],
                    tol=float(tol_val) if tol_val is not None else None,
                )
            )
        tasks.append(
            TaskSpec(
                id=task_id,
                category=category,
                phase=phase,
                prompt=prompt,
                required=required,
                forbidden=forbidden,
                checks=tuple(checks),
            )
        )

    if not tasks:
        raise ValueError(f"Nenhuma tarefa encontrada em {path}.")
    return tasks, dataset_sha256


def extract_json_object(text: str) -> dict[str, Any] | None:
    stripped = text.strip()
    if not stripped:
        return None
    if stripped.startswith("```"):
        lines = stripped.splitlines()
        if len(lines) >= 3 and lines[-1].strip().startswith("```"):
            stripped = "\n".join(lines[1:-1]).strip()
    try:
        parsed = json.loads(stripped)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        start = stripped.find("{")
        end = stripped.rfind("}")
        if start != -1 and end > start:
            try:
                parsed = json.loads(stripped[start : end + 1])
                return parsed if isinstance(parsed, dict) else None
            except json.JSONDecodeError:
                return None
        return None


def lookup_path(obj: dict[str, Any], dotted_path: str) -> tuple[bool, Any]:
    cur: Any = obj
    for part in dotted_path.split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return False, None
    return True, cur


def check_matches(actual: Any, expected: Any, tol: float | None) -> bool:
    if isinstance(expected, bool):
        return isinstance(actual, bool) and actual is expected
    if isinstance(expected, (int, float)) and not isinstance(expected, bool):
        if not isinstance(actual, (int, float)) or isinstance(actual, bool):
            return False
        if not math.isfinite(float(actual)):
            return False
        tolerance = tol if tol is not None else 0.0
        return abs(float(actual) - float(expected)) <= tolerance
    return actual == expected


def score_response(task: TaskSpec, raw_response: str, pass_threshold: float = 0.85) -> TaskScore:
    parsed = extract_json_object(raw_response)
    json_valid = 1.0 if parsed is not None else 0.0
    haystack = raw_response.lower()

    missing_terms = tuple(t for t in task.required if t.lower() not in haystack)
    if task.required:
        required_score = (len(task.required) - len(missing_terms)) / len(task.required)
    else:
        required_score = 1.0

    forbidden_hits = tuple(f for f in task.forbidden if f.lower() in haystack)
    no_forbidden = 1.0 if not forbidden_hits else 0.0

    failed_checks: list[str] = []
    if task.checks:
        passed_checks = 0
        for chk in task.checks:
            if parsed is None:
                failed_checks.append(f"{chk.path}: sem JSON")
                continue
            found, actual = lookup_path(parsed, chk.path)
            if not found:
                failed_checks.append(f"{chk.path}: ausente")
            elif check_matches(actual, chk.equals, chk.tol):
                passed_checks += 1
            else:
                failed_checks.append(f"{chk.path}: esperado={chk.equals!r} obtido={actual!r}")
        exact_score = passed_checks / len(task.checks)
    else:
        exact_score = 1.0

    total = round(0.20 * json_valid + 0.35 * required_score + 0.30 * exact_score + 0.15 * no_forbidden, 4)
    passed = (
        json_valid == 1.0
        and no_forbidden == 1.0
        and total >= pass_threshold
    )
    return TaskScore(
        json_valid=json_valid,
        required_terms=round(required_score, 4),
        exact_checks=round(exact_score, 4),
        no_forbidden=no_forbidden,
        total=total,
        passed=passed,
        forbidden_hits=forbidden_hits,
        missing_terms=missing_terms,
        failed_checks=tuple(failed_checks),
    )


def wilson_ci_95(passes: int, total: int) -> WilsonCI:
    if total <= 0:
        return WilsonCI(passes=0, total=0, rate=0.0, low=0.0, high=0.0)
    z = 1.959963984540054
    p = passes / total
    z2 = z * z
    denom = 1.0 + z2 / total
    center = (p + z2 / (2.0 * total)) / denom
    half = (z * math.sqrt((p * (1.0 - p) + z2 / (4.0 * total)) / total)) / denom
    return WilsonCI(
        passes=passes,
        total=total,
        rate=round(p, 4),
        low=round(max(0.0, center - half), 4),
        high=round(min(1.0, center + half), 4),
    )


def mcnemar_exact_p_value(only_a: int, only_b: int) -> float:
    """Two-sided exact binomial p-value for paired discordant counts (only_a vs only_b)."""
    n = only_a + only_b
    if n == 0:
        return 1.0
    k = min(only_a, only_b)
    # Sum binomial probabilities for tails <= k using math.comb in exact integer arithmetic
    tail_sum = sum(math.comb(n, i) for i in range(k + 1))
    p_two_sided = 2.0 * tail_sum / float(1 << n)
    return round(min(1.0, p_two_sided), 6)


def call_openai_compatible(
    base_url: str,
    model: str,
    prompt: str,
    api_key: str | None,
    timeout_s: float,
    max_tokens: int,
) -> tuple[str, float, str | None]:
    endpoint = base_url.rstrip("/") + "/chat/completions"
    payload = {
        "model": model,
        "temperature": 0,
        "max_tokens": max_tokens,
        "messages": [
            {
                "role": "system",
                "content": (
                    "Você é engenheiro CAD sênior sob PHASE_LOCK=CAD_ONLY, norma Aeroespacial AS9100 "
                    "e ISO 2768-f. Responda APENAS em JSON válido, em português do Brasil, sem inventar dados."
                ),
            },
            {"role": "user", "content": prompt},
        ],
    }
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
        choices = body.get("choices") or []
        if not choices:
            return "", latency_ms, "Resposta sem choices."
        content = choices[0].get("message", {}).get("content", "")
        return str(content), latency_ms, None
    except urllib.error.HTTPError as exc:
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
        return "", latency_ms, f"HTTP {exc.code}: {exc.reason}"
    except Exception as exc:  # noqa: BLE001
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
        return "", latency_ms, f"{type(exc).__name__}: {exc}"


def build_report(
    *,
    model: str,
    base_url: str,
    dataset_sha256: str,
    tasks_path: Path,
    results: list[TaskResult],
    repeats: int,
) -> dict[str, Any]:
    passes = sum(1 for r in results if r.score.passed)
    total = len(results)
    mean_score = round(sum(r.score.total for r in results) / total, 4) if total else 0.0
    forbidden_violations = sum(len(r.score.forbidden_hits) for r in results)
    error_count = sum(1 for r in results if r.error is not None)

    by_category: dict[str, dict[str, Any]] = {}
    cats = sorted({r.category for r in results})
    for cat in cats:
        items = [r for r in results if r.category == cat]
        c_pass = sum(1 for r in items if r.score.passed)
        by_category[cat] = {
            "wilson_ci_95": asdict(wilson_ci_95(c_pass, len(items))),
            "mean_score": round(sum(r.score.total for r in items) / len(items), 4),
        }

    report_body = {
        "schema_version": "parametrix-cad-only-bench/v1",
        "phase_lock": PHASE_LOCK,
        "status_notice": "SCREENING_ONLY_NOT_CERTIFICATION",
        "timestamp_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "model": model,
        "base_url": base_url,
        "repeats": repeats,
        "tasks_file": str(tasks_path.name),
        "dataset_sha256": dataset_sha256,
        "summary": {
            "mean_score": mean_score,
            "wilson_ci_95": asdict(wilson_ci_95(passes, total)),
            "forbidden_violations": forbidden_violations,
            "transport_errors": error_count,
        },
        "by_category": by_category,
        "results": [asdict(r) for r in results],
    }
    report_body["receipt_sha256"] = sha256_text(canonical_json(report_body))
    return report_body


def compare_reports(report_a: dict[str, Any], report_b: dict[str, Any], alpha: float = 0.05) -> dict[str, Any]:
    hash_a = report_a.get("dataset_sha256")
    hash_b = report_b.get("dataset_sha256")
    if not hash_a or hash_a != hash_b:
        return {
            "verdict": "INVALID_DATASET_MISMATCH",
            "reason": f"dataset_sha256 divergente (A={hash_a}, B={hash_b}).",
        }

    map_a = {r["task_id"]: bool(r["score"]["passed"]) for r in report_a.get("results", [])}
    map_b = {r["task_id"]: bool(r["score"]["passed"]) for r in report_b.get("results", [])}
    shared_ids = sorted(set(map_a) & set(map_b))
    if not shared_ids or set(map_a) != set(map_b):
        return {
            "verdict": "INVALID_DATASET_MISMATCH",
            "reason": "Conjuntos de task_id não são idênticos entre A e B.",
        }

    both_pass = sum(1 for tid in shared_ids if map_a[tid] and map_b[tid])
    both_fail = sum(1 for tid in shared_ids if not map_a[tid] and not map_b[tid])
    only_a = sum(1 for tid in shared_ids if map_a[tid] and not map_b[tid])
    only_b = sum(1 for tid in shared_ids if not map_a[tid] and map_b[tid])
    p_value = mcnemar_exact_p_value(only_a, only_b)

    forb_a = int(report_a.get("summary", {}).get("forbidden_violations", 0))
    forb_b = int(report_b.get("summary", {}).get("forbidden_violations", 0))

    if p_value < alpha and only_a > only_b and forb_a == 0:
        verdict = "A_SUPERIOR_STATISTICALLY"
    elif p_value < alpha and only_b > only_a and forb_b == 0:
        verdict = "B_SUPERIOR_STATISTICALLY"
    else:
        verdict = "INCONCLUSIVE_TIE"

    return {
        "verdict": verdict,
        "alpha": alpha,
        "dataset_sha256": hash_a,
        "model_a": report_a.get("model"),
        "model_b": report_b.get("model"),
        "n_paired": len(shared_ids),
        "both_pass": both_pass,
        "both_fail": both_fail,
        "only_a_passed": only_a,
        "only_b_passed": only_b,
        "mcnemar_exact_p_value": p_value,
        "forbidden_violations_a": forb_a,
        "forbidden_violations_b": forb_b,
        "score_a": report_a.get("summary", {}).get("mean_score"),
        "score_b": report_b.get("summary", {}).get("mean_score"),
        "ci_a": report_a.get("summary", {}).get("wilson_ci_95"),
        "ci_b": report_b.get("summary", {}).get("wilson_ci_95"),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="ParametrIX CAD_ONLY Frontier Benchmark")
    sub = parser.add_subparsers(dest="command", required=True)

    run_p = sub.add_parser("run", help="Executa benchmark contra endpoint OpenAI-compatível real.")
    run_p.add_argument("--tasks", type=Path, default=DEFAULT_TASKS_PATH)
    run_p.add_argument("--model", required=True)
    run_p.add_argument("--base-url", default=os.environ.get("BENCH_BASE_URL", "http://127.0.0.1:11435/v1"))
    run_p.add_argument("--api-key-env", default="BENCH_API_KEY")
    run_p.add_argument("--repeats", type=int, default=1)
    run_p.add_argument("--timeout", type=float, default=60.0)
    run_p.add_argument("--max-tokens", type=int, default=512)
    run_p.add_argument("--output", type=Path, required=True)

    cmp_p = sub.add_parser("compare", help="Compara dois relatórios JSON (McNemar exato pareado).")
    cmp_p.add_argument("--a", type=Path, required=True)
    cmp_p.add_argument("--b", type=Path, required=True)
    cmp_p.add_argument("--alpha", type=float, default=0.05)

    args = parser.parse_args(argv)

    if args.command == "run":
        if args.repeats < 1:
            print("ERRO: --repeats deve ser >= 1.", file=sys.stderr)
            return 2
        tasks, dataset_sha256 = load_tasks(args.tasks, phase_lock=PHASE_LOCK)
        api_key = os.environ.get(args.api_key_env)
        results: list[TaskResult] = []
        for task in tasks:
            for rep in range(args.repeats):
                raw_resp, latency_ms, err = call_openai_compatible(
                    base_url=args.base_url,
                    model=args.model,
                    prompt=task.prompt,
                    api_key=api_key,
                    timeout_s=args.timeout,
                    max_tokens=args.max_tokens,
                )
                task_score = (
                    TaskScore(0.0, 0.0, 0.0, 1.0, 0.0, False, (), task.required, ("erro de transporte",))
                    if err is not None
                    else score_response(task, raw_resp)
                )
                tid = task.id if args.repeats == 1 else f"{task.id}#r{rep + 1}"
                results.append(
                    TaskResult(
                        task_id=tid,
                        category=task.category,
                        latency_ms=latency_ms,
                        raw_response=raw_resp,
                        error=err,
                        score=task_score,
                    )
                )
        report = build_report(
            model=args.model,
            base_url=args.base_url,
            dataset_sha256=dataset_sha256,
            tasks_path=args.tasks,
            results=results,
            repeats=args.repeats,
        )
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(report["summary"], ensure_ascii=False, indent=2))
        print(f"receipt_sha256={report['receipt_sha256']}")
        return 0

    report_a = json.loads(args.a.read_text(encoding="utf-8"))
    report_b = json.loads(args.b.read_text(encoding="utf-8"))
    verdict = compare_reports(report_a, report_b, alpha=args.alpha)
    print(json.dumps(verdict, ensure_ascii=False, indent=2))
    return 0 if verdict["verdict"] != "INVALID_DATASET_MISMATCH" else 2


if __name__ == "__main__":
    raise SystemExit(main())
