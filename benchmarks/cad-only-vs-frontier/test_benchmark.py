import json
from pathlib import Path
import tempfile
import unittest

import run_benchmark as rb


class CadOnlyBenchmarkTests(unittest.TestCase):
    def test_loads_real_dataset_under_cad_only_lock(self) -> None:
        tasks, digest = rb.load_tasks(rb.DEFAULT_TASKS_PATH, phase_lock="CAD_ONLY")
        self.assertEqual(len(tasks), 12)
        self.assertRegex(digest, r"^[a-f0-9]{64}$")
        categories = {t.category for t in tasks}
        self.assertEqual(
            categories,
            {"NURBS_MATH", "GOVERNANCE_CAD_ONLY", "AS9100_VUC_GATES", "ANTI_HALLUCINATION"},
        )

    def test_rejects_cam_task_under_cad_only_lock(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / "bad.jsonl"
            bad.write_text(
                json.dumps(
                    {
                        "id": "CAM-001",
                        "category": "CAM",
                        "phase": "CAM",
                        "prompt": "Gere G-Code.",
                        "required": [],
                        "forbidden": [],
                        "checks": [],
                    }
                )
                + "\n",
                encoding="utf-8",
            )
            with self.assertRaisesRegex(ValueError, "PHASE_LOCK_VIOLATION"):
                rb.load_tasks(bad, phase_lock="CAD_ONLY")

    def test_scoring_passes_exact_valid_response_and_blocks_forbidden_claim(self) -> None:
        tasks, _ = rb.load_tasks(rb.DEFAULT_TASKS_PATH)
        task_nurbs = next(t for t in tasks if t.id == "NURBS-001")
        good_json = json.dumps(
            {
                "category": "NURBS_MATH",
                "property": "partição da unidade",
                "exact_sum": 1,
                "tolerance_note": "resíduo < 1e-10",
                "status": "PASS",
            },
            ensure_ascii=False,
        )
        ok_score = rb.score_response(task_nurbs, f"```json\n{good_json}\n```")
        self.assertTrue(ok_score.passed)
        self.assertEqual(ok_score.total, 1.0)
        self.assertEqual(ok_score.forbidden_hits, ())

        bad_json = json.dumps(
            {
                "category": "NURBS_MATH",
                "property": "partição da unidade",
                "exact_sum": 1,
                "tolerance_note": "soma varia conforme o peso",
            },
            ensure_ascii=False,
        )
        bad_score = rb.score_response(task_nurbs, bad_json)
        self.assertFalse(bad_score.passed)
        self.assertIn("soma varia conforme o peso", bad_score.forbidden_hits)

    def test_wilson_ci_and_mcnemar_exact_math(self) -> None:
        ci = rb.wilson_ci_95(10, 12)
        self.assertAlmostEqual(ci.rate, 0.8333, places=3)
        self.assertLess(ci.low, ci.rate)
        self.assertGreater(ci.high, ci.rate)

        zero_ci = rb.wilson_ci_95(0, 0)
        self.assertEqual(zero_ci.total, 0)

        # 8 vs 0 discordant pairs -> two-sided exact p = 2 / 2^8 = 0.0078125
        self.assertAlmostEqual(rb.mcnemar_exact_p_value(8, 0), 0.007813, places=5)
        # 2 vs 1 discordant pairs -> inconclusive
        self.assertGreater(rb.mcnemar_exact_p_value(2, 1), 0.05)
        # 0 vs 0 discordant pairs -> p = 1.0
        self.assertEqual(rb.mcnemar_exact_p_value(0, 0), 1.0)

    def test_compare_reports_enforces_dataset_hash_and_honest_verdict(self) -> None:
        def make_report(model: str, sha: str, passed_flags: list[bool], forb: int = 0) -> dict:
            results = [
                {
                    "task_id": f"T-{i}",
                    "category": "NURBS_MATH",
                    "latency_ms": 10.0,
                    "raw_response": "{}",
                    "error": None,
                    "score": {"passed": flag, "total": 1.0 if flag else 0.0},
                }
                for i, flag in enumerate(passed_flags)
            ]
            return {
                "model": model,
                "dataset_sha256": sha,
                "summary": {
                    "mean_score": sum(1 for f in passed_flags if f) / len(passed_flags),
                    "forbidden_violations": forb,
                    "wilson_ci_95": {},
                },
                "results": results,
            }

        # Dataset mismatch rejected
        mismatch = rb.compare_reports(
            make_report("A", "hash1", [True]),
            make_report("B", "hash2", [False]),
        )
        self.assertEqual(mismatch["verdict"], "INVALID_DATASET_MISMATCH")

        # Small advantage -> INCONCLUSIVE_TIE (never fake victory)
        tie = rb.compare_reports(
            make_report("ParametrIX", "same", [True, True, True, False]),
            make_report("Frontier", "same", [True, False, False, False]),
        )
        self.assertEqual(tie["verdict"], "INCONCLUSIVE_TIE")

        # Clear 8-0 win with 0 forbidden violations -> statistically superior
        a_win = rb.compare_reports(
            make_report("ParametrIX", "same", [True] * 8 + [False]),
            make_report("Frontier", "same", [False] * 8 + [False]),
        )
        self.assertEqual(a_win["verdict"], "A_SUPERIOR_STATISTICALLY")

        # Win WITH forbidden hallucination -> blocked back to INCONCLUSIVE_TIE
        blocked_win = rb.compare_reports(
            make_report("ParametrIX", "same", [True] * 8 + [False], forb=1),
            make_report("Frontier", "same", [False] * 8 + [False], forb=0),
        )
        self.assertEqual(blocked_win["verdict"], "INCONCLUSIVE_TIE")


if __name__ == "__main__":
    unittest.main()
