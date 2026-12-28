import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from harness import parametrix_mcp_bridge as hb


def _valid_step(step_id: int, mcp_tool: str) -> dict:
    return {
        "step_id": step_id,
        "mcp_tool": mcp_tool,
        "segment_norm": "Aeroespacial AS9100",
        "tolerance_class": "ISO 2768-f",
        "material": "Titânio",
        "stop_token": "<|vuc_check|>",
        "params": {
            "architecture": "Peça Única (Blisk)",
            "manufacturing_process": "LPBF",
            "dim_hub_radius_mm": 65.0,
            "dim_tip_radius_mm": 160.0,
            "axial_length_mm": 55.0,
            "blade_count": 32,
            "twist_angle_deg": 34.5,
            "fillet_radius_mm": 3.5,
            "trailing_edge_min_mm": 0.8,
            "overhang_min_deg": 48.0,
        },
    }


class ParametrixMcpBridgeTests(unittest.TestCase):
    def test_step_json_schema_enforces_blisk_lpbf_constraints(self) -> None:
        schema = hb.build_step_json_schema(4, "cad.boolean_fuse_blisk")
        self.assertEqual(schema["properties"]["step_id"]["const"], 4)
        self.assertEqual(schema["properties"]["mcp_tool"]["const"], "cad.boolean_fuse_blisk")
        self.assertEqual(schema["properties"]["material"]["const"], "Titânio")
        self.assertFalse(schema["additionalProperties"])
        params = schema["properties"]["params"]
        self.assertFalse(params["additionalProperties"])
        self.assertEqual(params["properties"]["overhang_min_deg"]["minimum"], 45.0)
        self.assertEqual(params["properties"]["trailing_edge_min_mm"]["minimum"], 0.4)
        self.assertEqual(params["properties"]["fillet_radius_mm"]["minimum"], 1.0)

    def test_ring_buffer_size_validation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError, "ring_buffer_size"):
                hb.ParametrixRealHarness(ring_buffer_size=1, audit_dir=Path(tmp))

    def test_rejects_nan_and_infinity_params(self) -> None:
        for bad in (float("nan"), float("inf"), float("-inf")):
            with self.assertRaisesRegex(ValueError, "finito"):
                hb.validate_rotor_parameters_dict({"dim_hub_radius_mm": bad})

    def test_openai_http_sends_strict_json_schema_and_bounded_max_tokens(self) -> None:
        captured: dict = {}

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                captured["body"] = json.loads(self.rfile.read(length).decode("utf-8"))
                step = _valid_step(1, "cad.create_nurbs_hub")
                resp = json.dumps({"choices": [{"message": {"content": json.dumps(step)}}]}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

            def log_message(self, format: str, *args) -> None:  # noqa: A002
                return

        srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                harness = hb.ParametrixRealHarness(
                    openai_base_url=f"http://127.0.0.1:{port}/v1",
                    openai_model="qwen2.5-coder-0.5b-instruct",
                    ring_buffer_size=4,
                    use_json_schema=True,
                    max_tokens=256,
                    audit_dir=Path(tmp),
                )
                step = harness._generate_step_openai_http(
                    system_prompt="SYS",
                    user_messages=[{"role": "user", "content": "PROMPT"}],
                    expected_tool="cad.create_nurbs_hub",
                    step_id=1,
                )
                self.assertEqual(step.mcp_tool, "cad.create_nurbs_hub")
                body = captured["body"]
                self.assertEqual(body["max_tokens"], 256)
                self.assertEqual(body["temperature"], 0)
                self.assertEqual(body["response_format"]["type"], "json_schema")
                self.assertTrue(body["response_format"]["json_schema"]["strict"])
                self.assertEqual(
                    body["response_format"]["json_schema"]["schema"]["properties"]["mcp_tool"]["const"],
                    "cad.create_nurbs_hub",
                )
        finally:
            srv.shutdown()
            srv.server_close()

    def test_ring_buffer_bounds_context_in_execute_certified_build(self) -> None:
        observed_msg_counts: list[int] = []
        observed_state_lines: list[str] = []
        observed_assistant_msgs: list[str] = []

        class LlmHandler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                msgs = body["messages"]
                observed_msg_counts.append(len(msgs))
                observed_state_lines.append(msgs[1]["content"])
                for msg in msgs:
                    if msg.get("role") == "assistant":
                        observed_assistant_msgs.append(msg["content"])
                schema = body["response_format"]["json_schema"]["schema"]
                step = _valid_step(
                    schema["properties"]["step_id"]["const"],
                    schema["properties"]["mcp_tool"]["const"],
                )
                resp = json.dumps({"choices": [{"message": {"content": json.dumps(step)}}]}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

            def log_message(self, format: str, *args) -> None:  # noqa: A002
                return

        srv = ThreadingHTTPServer(("127.0.0.1", 0), LlmHandler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                # Uses isolated temp audit_dir so tests never pollute tracked audit_logs/mcp_tool_routes.jsonl
                harness = hb.ParametrixRealHarness(
                    base_url="http://127.0.0.1:3000",
                    openai_base_url=f"http://127.0.0.1:{port}/v1",
                    openai_model="transport-test-harness",
                    ring_buffer_size=4,
                    use_json_schema=True,
                    max_tokens=256,
                    audit_dir=Path(tmp),
                )
                steps = harness.execute_certified_build("Rotor Blisk UGEE1000BR", record_video=False)
                self.assertEqual(len(steps), 5)
                self.assertTrue((Path(tmp) / "mcp_tool_routes.jsonl").exists())
                # system + pinned prompt/VUC_STATE + at most 4 ring messages + step_hint = <= 7 always
                self.assertTrue(all(c <= 7 for c in observed_msg_counts), observed_msg_counts)
                # Every assistant turn replayed in the ring must stay valid JSON (never plain text like "OK ...")
                self.assertTrue(observed_assistant_msgs)
                for content in observed_assistant_msgs:
                    self.assertIsInstance(json.loads(content), dict)
                # Last step's pinned state remembers prior 4 approved steps despite ring eviction
                self.assertIn("cad.boolean_fuse_blisk", observed_state_lines[-1])
                self.assertTrue(all(s["vuc_jacobian_ok"] is True and s["vuc_sf_ok"] is True for s in steps))
        finally:
            srv.shutdown()
            srv.server_close()

    def test_extract_json_object_and_parse_error_diagnostics(self) -> None:
        prose_fenced = 'Aqui está o JSON:\n```json\n{"ok": true, "step_id": 2}\n```\nFim.'
        self.assertEqual(hb.extract_json_object(prose_fenced), {"ok": True, "step_id": 2})

        class BadHandler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                resp = json.dumps(
                    {
                        "choices": [
                            {
                                "finish_reason": "stop",
                                "message": {"content": "OK cad.generate_twisted_blade"},
                            }
                        ]
                    }
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

            def log_message(self, format: str, *args) -> None:  # noqa: A002
                return

        srv = ThreadingHTTPServer(("127.0.0.1", 0), BadHandler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                harness = hb.ParametrixRealHarness(
                    openai_base_url=f"http://127.0.0.1:{port}/v1",
                    openai_model="qwen2.5-coder-0.5b-instruct",
                    audit_dir=Path(tmp),
                )
                with self.assertRaisesRegex(ValueError, r"finish_reason='stop'.*OK cad\.generate_twisted_blade"):
                    harness._generate_step_openai_http(
                        system_prompt="SYS",
                        user_messages=[{"role": "user", "content": "PROMPT"}],
                        expected_tool="cad.generate_twisted_blade",
                        step_id=2,
                    )
        finally:
            srv.shutdown()
            srv.server_close()

    def test_handles_null_result_and_retries_step_id_mismatch(self) -> None:
        calls = {"llm": 0, "mcp": 0}

        class MockServer(BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                body = json.dumps({"protocol": "mcp"}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                req = json.loads(self.rfile.read(length).decode("utf-8"))
                if self.path == "/v1/chat/completions":
                    calls["llm"] += 1
                    # First call sends wrong step_id (2 instead of 1) to force retry
                    step_num = 1
                    if calls["llm"] == 1:
                        step = _valid_step(2, "cad.create_nurbs_hub")
                    else:
                        msg = req["messages"][-1]["content"]
                        for idx, tool in enumerate(hb.ALLOWED_BLISK_SEQUENCE, start=1):
                            if f"step_id={idx}," in msg:
                                step_num = idx
                                break
                        step = _valid_step(step_num, hb.ALLOWED_BLISK_SEQUENCE[step_num - 1])
                    resp = json.dumps({"choices": [{"message": {"content": json.dumps(step)}}]}).encode("utf-8")
                else:
                    calls["mcp"] += 1
                    if calls["mcp"] == 1:
                        # Simulate JSON-RPC error with "result": null (must not crash with AttributeError)
                        resp = json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "id": req.get("id"),
                                "result": None,
                                "error": {"code": -32003, "message": "VUC_REJECT transient"},
                            }
                        ).encode("utf-8")
                    else:
                        resp = json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "id": req.get("id"),
                                "result": {
                                    "jacobianPositive": True,
                                    "partitionOfUnity": True,
                                    "lpbfSelfSupporting": True,
                                    "safetyFactorPass": True,
                                    "overhangAngleDeg": 48.0,
                                    "verdictSha256": "abc123def456",
                                },
                            }
                        ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

            def log_message(self, format: str, *args) -> None:  # noqa: A002
                return

        srv = ThreadingHTTPServer(("127.0.0.1", 0), MockServer)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                harness = hb.ParametrixRealHarness(
                    base_url=f"http://127.0.0.1:{port}",
                    openai_base_url=f"http://127.0.0.1:{port}/v1",
                    openai_model="resilience-test",
                    audit_dir=Path(tmp),
                )
                steps = harness.execute_certified_build("Rotor Blisk UGEE1000BR", record_video=False)
                self.assertEqual(len(steps), 5)
                self.assertEqual(calls["llm"], 7)  # 1 step_id mismatch + 1 VUC_REJECT + 5 passing
                self.assertEqual(calls["mcp"], 6)  # 1 null-result reject + 5 passing
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
