#!/usr/bin/env python3
"""
ParametrIX Real Harness — MCP JSON-RPC 2.0 Orchestrator (AS9100 / CAD_ONLY).

Suporta dois backends reais sem mocks:
  1. --openai-base-url http://127.0.0.1:11435/v1  (llama-server / Ollama / OpenAI-compatível, sem torch/outlines)
  2. Padrão legado com Outlines + Torch + Qwen/Qwen2.5-Coder-0.5B-Instruct local.
"""

from __future__ import annotations

import argparse
from collections import deque
from dataclasses import dataclass
import json
import math
import os
from pathlib import Path
import time
from typing import Any, Literal
import urllib.error
import urllib.request

try:
    from pydantic import BaseModel, Field, model_validator
except ImportError:  # pragma: no cover - optional in stdlib-only containers
    BaseModel = None  # type: ignore[assignment]
    Field = None  # type: ignore[assignment]
    model_validator = None  # type: ignore[assignment]

try:
    import outlines
    import torch
    from playwright.sync_api import sync_playwright
except ImportError:  # pragma: no cover - optional runtime deps in non-GPU containers
    outlines = None
    torch = None
    sync_playwright = None

ALLOWED_BLISK_SEQUENCE: tuple[str, ...] = (
    "cad.create_nurbs_hub",
    "cad.generate_twisted_blade",
    "cad.array_circular_blades",
    "cad.boolean_fuse_blisk",
    "vuc.run_scoobiii_certification",
)


LPBF_MIN_OVERHANG_DEG = 45.0
UGEE1000BR_TARGET_OVERHANG_DEG = 48.0


def compact_client_prompt(client_prompt: str, max_chars: int = 2000) -> str:
    """Compacta espaços sem truncar requisitos silenciosamente (fail-closed)."""
    compact = " ".join(client_prompt.split())
    if len(compact) > max_chars:
        raise ValueError(
            f"PROMPT_TOO_LONG: {len(compact)} chars excede limite seguro {max_chars}; "
            "truncamento silencioso é proibido para preservar especificações de projeto."
        )
    return compact


def build_step_json_schema(
    step_id: int,
    expected_tool: str,
    min_overhang_deg: float = LPBF_MIN_OVERHANG_DEG,
) -> dict[str, Any]:
    """Strict JSON Schema for llama-server GBNF / OpenAI response_format constrained decoding."""
    return {
        "type": "object",
        "additionalProperties": False,
        "required": [
            "step_id",
            "mcp_tool",
            "segment_norm",
            "tolerance_class",
            "material",
            "params",
            "stop_token",
        ],
        "properties": {
            "step_id": {"type": "integer", "const": step_id},
            "mcp_tool": {"type": "string", "const": expected_tool},
            "segment_norm": {"type": "string", "const": "Aeroespacial AS9100"},
            "tolerance_class": {"type": "string", "const": "ISO 2768-f"},
            "material": {"type": "string", "const": "Titânio"},
            "stop_token": {"type": "string", "const": "<|vuc_check|>"},
            "params": {
                "type": "object",
                "additionalProperties": False,
                "required": [
                    "architecture",
                    "manufacturing_process",
                    "dim_hub_radius_mm",
                    "dim_tip_radius_mm",
                    "axial_length_mm",
                    "blade_count",
                    "twist_angle_deg",
                    "fillet_radius_mm",
                    "trailing_edge_min_mm",
                    "overhang_min_deg",
                ],
                "properties": {
                    "architecture": {"type": "string", "const": "Peça Única (Blisk)"},
                    "manufacturing_process": {"type": "string", "const": "LPBF"},
                    "dim_hub_radius_mm": {"type": "number", "minimum": 40.0, "maximum": 150.0},
                    "dim_tip_radius_mm": {"type": "number", "minimum": 100.0, "maximum": 300.0},
                    "axial_length_mm": {"type": "number", "minimum": 30.0, "maximum": 200.0},
                    "blade_count": {"type": "integer", "minimum": 16, "maximum": 64},
                    "twist_angle_deg": {"type": "number", "minimum": 10.0, "maximum": 45.0},
                    "fillet_radius_mm": {"type": "number", "minimum": 1.0, "maximum": 12.0},
                    "trailing_edge_min_mm": {"type": "number", "minimum": 0.4, "maximum": 5.0},
                    "overhang_min_deg": {"type": "number", "minimum": float(min_overhang_deg), "maximum": 90.0},
                },
            },
        },
    }


def _check_float_range(name: str, value: Any, lo: float, hi: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"INVALID_PARAM: '{name}' deve ser número (recebido {type(value).__name__}).")
    fval = float(value)
    if not math.isfinite(fval):
        raise ValueError(f"INVALID_PARAM: '{name}' deve ser finito (recebido {fval!r}).")
    if fval < lo or fval > hi:
        raise ValueError(f"INVALID_PARAM: '{name}'={fval} fora da faixa [{lo}, {hi}].")
    return fval


def _check_int_range(name: str, value: Any, lo: int, hi: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"INVALID_PARAM: '{name}' deve ser inteiro (recebido {type(value).__name__}).")
    if value < lo or value > hi:
        raise ValueError(f"INVALID_PARAM: '{name}'={value} fora da faixa [{lo}, {hi}].")
    return value


def validate_rotor_parameters_dict(raw: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise ValueError("INVALID_PARAM: 'params' deve ser um objeto JSON.")
    arch = raw.get("architecture", "Peça Única (Blisk)")
    if arch != "Peça Única (Blisk)":
        raise ValueError(f"VIOLACAO_ARQUITETURA: esperado 'Peça Única (Blisk)', recebido {arch!r}.")
    proc = raw.get("manufacturing_process", "LPBF")
    if proc != "LPBF":
        raise ValueError(f"VIOLACAO_PROCESSO: esperado 'LPBF', recebido {proc!r}.")

    hub = _check_float_range("dim_hub_radius_mm", raw.get("dim_hub_radius_mm", 65.0), 40.0, 150.0)
    tip = _check_float_range("dim_tip_radius_mm", raw.get("dim_tip_radius_mm", 160.0), 100.0, 300.0)
    axial = _check_float_range("axial_length_mm", raw.get("axial_length_mm", 55.0), 30.0, 200.0)
    blades = _check_int_range("blade_count", raw.get("blade_count", 32), 16, 64)
    twist = _check_float_range("twist_angle_deg", raw.get("twist_angle_deg", 34.5), 10.0, 45.0)
    fillet = _check_float_range("fillet_radius_mm", raw.get("fillet_radius_mm", 3.5), 1.0, 12.0)
    te = _check_float_range("trailing_edge_min_mm", raw.get("trailing_edge_min_mm", 0.8), 0.4, 5.0)
    overhang = _check_float_range("overhang_min_deg", raw.get("overhang_min_deg", 48.0), 45.0, 90.0)

    if tip <= hub + 20.0:
        raise ValueError(
            "VIOLACAO_FISICA: Raio da ponta deve superar o cubo em pelo menos 20mm."
        )
    blade_build_angle = 90.0 - abs(twist)
    if blade_build_angle < 45.0 or overhang < 45.0:
        raise ValueError(
            "VIOLACAO_LPBF: Ângulo de overhang auto-suportável deve ser >= 45° em relação à mesa de impressão."
        )
    if te < 0.4:
        raise ValueError(
            "VIOLACAO_LPBF: Espessura mínima do bordo de fuga deve ser >= 0.4mm."
        )
    return {
        "architecture": arch,
        "manufacturing_process": proc,
        "dim_hub_radius_mm": hub,
        "dim_tip_radius_mm": tip,
        "axial_length_mm": axial,
        "blade_count": blades,
        "twist_angle_deg": twist,
        "fillet_radius_mm": fillet,
        "trailing_edge_min_mm": te,
        "overhang_min_deg": overhang,
    }


@dataclass(frozen=True)
class ValidatedCADStep:
    step_id: int
    mcp_tool: str
    segment_norm: str
    tolerance_class: str
    material: str
    params: dict[str, Any]
    stop_token: str = "<|vuc_check|>"

    def to_dict(self) -> dict[str, Any]:
        return {
            "step_id": self.step_id,
            "mcp_tool": self.mcp_tool,
            "segment_norm": self.segment_norm,
            "tolerance_class": self.tolerance_class,
            "material": self.material,
            "params": self.params,
            "stop_token": self.stop_token,
        }

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), ensure_ascii=False)


def validate_cad_step_dict(raw: dict[str, Any]) -> ValidatedCADStep:
    if not isinstance(raw, dict):
        raise ValueError("INVALID_STEP: saída do LLM deve ser objeto JSON.")
    step_id = _check_int_range("step_id", raw.get("step_id"), 1, 5)
    mcp_tool = str(raw.get("mcp_tool", "")).strip()
    if mcp_tool not in ALLOWED_BLISK_SEQUENCE:
        raise ValueError(f"INVALID_TOOL: '{mcp_tool}' não pertence à sequência Blisk CAD_ONLY.")
    seg = raw.get("segment_norm", "Aeroespacial AS9100")
    if seg != "Aeroespacial AS9100":
        raise ValueError(f"INVALID_NORM: esperado 'Aeroespacial AS9100', recebido {seg!r}.")
    tol = raw.get("tolerance_class", "ISO 2768-f")
    if tol != "ISO 2768-f":
        raise ValueError(f"INVALID_TOLERANCE: esperado 'ISO 2768-f', recebido {tol!r}.")
    mat = raw.get("material", "Titânio")
    if mat != "Titânio":
        raise ValueError(f"INVALID_MATERIAL: esperado 'Titânio', recebido {mat!r}.")
    params = validate_rotor_parameters_dict(raw.get("params", {}))
    stop = raw.get("stop_token", "<|vuc_check|>")
    if stop != "<|vuc_check|>":
        raise ValueError(f"INVALID_STOP_TOKEN: recebido {stop!r}.")
    return ValidatedCADStep(
        step_id=step_id,
        mcp_tool=mcp_tool,
        segment_norm=seg,
        tolerance_class=tol,
        material=mat,
        params=params,
        stop_token=stop,
    )


def extract_json_object(text: str) -> dict[str, Any]:
    stripped = text.strip()
    if "```" in stripped:
        parts = stripped.split("```")
        for idx in range(1, len(parts), 2):
            block = parts[idx].strip()
            if block.lower().startswith("json"):
                block = block[4:].strip()
            try:
                parsed = json.loads(block)
                if isinstance(parsed, dict):
                    return parsed
            except json.JSONDecodeError:
                continue
    try:
        parsed = json.loads(stripped)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    decoder = json.JSONDecoder()
    pos = stripped.find("{")
    while pos != -1:
        try:
            parsed, _ = decoder.raw_decode(stripped[pos:])
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
        pos = stripped.find("{", pos + 1)
    raise ValueError("LLM não retornou um objeto JSON válido.")


if BaseModel is not None:

    class RotorParameters(BaseModel):
        architecture: Literal["Peça Única (Blisk)"] = "Peça Única (Blisk)"
        manufacturing_process: Literal["LPBF"] = "LPBF"
        dim_hub_radius_mm: float = Field(default=65.0, ge=40.0, le=150.0)
        dim_tip_radius_mm: float = Field(default=160.0, ge=100.0, le=300.0)
        axial_length_mm: float = Field(default=55.0, ge=30.0, le=200.0)
        blade_count: int = Field(default=32, ge=16, le=64)
        twist_angle_deg: float = Field(default=34.5, ge=10.0, le=45.0)
        fillet_radius_mm: float = Field(default=3.5, ge=1.0, le=12.0)
        trailing_edge_min_mm: float = Field(default=0.8, ge=0.4, le=5.0)
        overhang_min_deg: float = Field(default=48.0, ge=45.0, le=90.0)

        @model_validator(mode="after")
        def check_aerospace_and_lpbf_constraints(self):
            validate_rotor_parameters_dict(self.model_dump())
            return self

    class AeroTurbineCADStep(BaseModel):
        step_id: int = Field(..., ge=1, le=5)
        mcp_tool: Literal[
            "cad.create_nurbs_hub",
            "cad.generate_twisted_blade",
            "cad.array_circular_blades",
            "cad.boolean_fuse_blisk",
            "vuc.run_scoobiii_certification",
        ]
        segment_norm: Literal["Aeroespacial AS9100"] = "Aeroespacial AS9100"
        tolerance_class: Literal["ISO 2768-f"] = "ISO 2768-f"
        material: Literal["Titânio"] = "Titânio"
        params: RotorParameters
        stop_token: Literal["<|vuc_check|>"] = "<|vuc_check|>"


class ParametrixRealHarness:
    def __init__(
        self,
        base_url: str = "http://localhost:3000",
        *,
        openai_base_url: str | None = None,
        openai_model: str = "qwen2.5-coder-0.5b-instruct",
        openai_api_key: str | None = None,
        timeout_s: float = 120.0,
        ring_buffer_size: int = 4,
        use_json_schema: bool = False,
        max_tokens: int = 384,
        min_overhang_deg: float = UGEE1000BR_TARGET_OVERHANG_DEG,
        audit_dir: Path | None = None,
    ):
        if ring_buffer_size < 2:
            raise ValueError("ring_buffer_size deve ser >= 2.")
        validated_target_overhang = _check_float_range(
            "min_overhang_deg", min_overhang_deg, LPBF_MIN_OVERHANG_DEG, 90.0
        )
        self.base_url = base_url.rstrip("/")
        self.mcp_endpoint = f"{self.base_url}/api/mcp"
        self.openai_base_url = openai_base_url.rstrip("/") if openai_base_url else None
        self.openai_model = openai_model
        self.openai_api_key = openai_api_key
        self.timeout_s = timeout_s
        self.ring_buffer_size = ring_buffer_size
        self.use_json_schema = use_json_schema
        self.max_tokens = max_tokens
        self.min_overhang_deg = validated_target_overhang
        self.backend = "openai-http" if self.openai_base_url else "outlines-transformers"
        self.audit_dir = Path(audit_dir) if audit_dir is not None else Path("audit_logs")
        self.audit_dir.mkdir(parents=True, exist_ok=True)
        self.route_log = self.audit_dir / "mcp_tool_routes.jsonl"
        self.generator = None

        if not self.openai_base_url and outlines is not None and torch is not None and BaseModel is not None:
            device = "cuda" if torch.cuda.is_available() else "cpu"
            llm = outlines.models.transformers("Qwen/Qwen2.5-Coder-0.5B-Instruct", device=device)
            self.generator = outlines.generate.json(llm, AeroTurbineCADStep)

    def _call_mcp_rpc(self, tool_name: str, arguments: dict[str, Any], req_id: int) -> dict[str, Any]:
        rpc_payload = {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": "tools/call",
            "params": {
                "name": tool_name,
                "arguments": {
                    **arguments,
                    "allowPresets": False,
                    "normStandard": "AS9100",
                    "toleranceClass": "ISO 2768-f",
                    "phaseLock": "CAD_ONLY",
                },
            },
        }
        req = urllib.request.Request(
            self.mcp_endpoint,
            data=json.dumps(rpc_payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def _generate_step_openai_http(
        self,
        *,
        system_prompt: str,
        user_messages: list[dict[str, str]],
        expected_tool: str,
        step_id: int,
    ) -> ValidatedCADStep:
        assert self.openai_base_url is not None
        endpoint = f"{self.openai_base_url}/chat/completions"
        step_hint = (
            f"Retorne APENAS JSON AeroTurbineCADStep com step_id={step_id}, mcp_tool='{expected_tool}', "
            "segment_norm='Aeroespacial AS9100', tolerance_class='ISO 2768-f', material='Titânio', "
            "stop_token='<|vuc_check|>' e params EXATOS de ESPECIFICAÇÕES DE PROJETO "
            f"(Blisk LPBF: overhang_min_deg={self.min_overhang_deg:.1f}, piso físico LPBF >=45.0)."
        )
        payload: dict[str, Any] = {
            "model": self.openai_model,
            "temperature": 0,
            "max_tokens": self.max_tokens,
            "messages": [
                {"role": "system", "content": system_prompt},
                *user_messages,
                {"role": "user", "content": step_hint},
            ],
        }
        if self.use_json_schema:
            payload["response_format"] = {
                "type": "json_schema",
                "json_schema": {
                    "name": "AeroTurbineCADStep",
                    "strict": True,
                    "schema": build_step_json_schema(
                        step_id, expected_tool, min_overhang_deg=self.min_overhang_deg
                    ),
                },
            }
        headers = {"Content-Type": "application/json"}
        if self.openai_api_key:
            headers["Authorization"] = f"Bearer {self.openai_api_key}"
        req = urllib.request.Request(
            endpoint,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self.timeout_s) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        choices = body.get("choices") or []
        if not choices:
            raise ValueError("Endpoint OpenAI-compatível retornou resposta sem choices.")
        choice = choices[0]
        finish_reason = choice.get("finish_reason")
        raw_content = (choice.get("message") or {}).get("content")
        content = raw_content if isinstance(raw_content, str) else ("" if raw_content is None else str(raw_content))
        try:
            parsed = extract_json_object(content)
        except (ValueError, json.JSONDecodeError) as exc:
            preview = " ".join(content.split())[:120]
            raise ValueError(f"{exc} (finish_reason={finish_reason!r}, raw={preview!r})") from exc
        return validate_cad_step_dict(parsed)

    def _generate_step(
        self,
        *,
        history_text: str,
        system_prompt: str,
        user_messages: list[dict[str, str]],
        expected_tool: str,
        step_id: int,
    ) -> ValidatedCADStep:
        if self.openai_base_url:
            return self._generate_step_openai_http(
                system_prompt=system_prompt,
                user_messages=user_messages,
                expected_tool=expected_tool,
                step_id=step_id,
            )
        if self.generator is None:
            raise RuntimeError(
                "Configure --openai-base-url (llama-server/Ollama) ou instale outlines + torch + pydantic."
            )
        call = self.generator(f"{history_text}<|im_start|>assistant\n")
        return validate_cad_step_dict(call.model_dump())

    def verify_mcp_onboarding(self) -> None:
        with urllib.request.urlopen(f"{self.base_url}/api/agent/onboarding", timeout=15) as resp:
            info = json.loads(resp.read().decode("utf-8"))
            assert "mcp" in json.dumps(info).lower(), "Servidor MCP do Parametrix offline."

    def execute_certified_build(self, client_prompt: str, *, record_video: bool = True) -> list[dict[str, Any]]:
        if not self.openai_base_url and self.generator is None:
            raise RuntimeError(
                "Backend LLM ausente: informe --openai-base-url (llama-server/Ollama) ou instale outlines/torch."
            )
        if record_video and sync_playwright is None:
            raise RuntimeError(
                "Playwright necessário para gravação de vídeo. Use --no-video para execução headless de API."
            )
        self.verify_mcp_onboarding()

        system_prompt = (
            "KERNEL PARAMETRIX CAD STUDIO (AS9100 · Peça Única Blisk LPBF). "
            "Responda APENAS JSON AeroTurbineCADStep. "
            f"PROIBIDO presets ou fir-tree. Piso físico LPBF >= 45.0°; meta de projeto >= {self.min_overhang_deg:.1f}°. Apenas CAD."
        )
        compact_prompt = compact_client_prompt(client_prompt)
        history_ring: deque[str] = deque(maxlen=self.ring_buffer_size)
        msg_ring: deque[dict[str, str]] = deque(maxlen=self.ring_buffer_size)
        completed_steps: list[str] = []
        last_verdict_sha = ""
        recorded_steps: list[dict[str, Any]] = []

        def build_bounded_messages() -> list[dict[str, str]]:
            state_line = (
                f"VUC_STATE: concluídos={completed_steps or 'nenhum'} "
                f"ultimo_sha256={last_verdict_sha[:12] or 'n/a'}"
            )
            return [
                {"role": "user", "content": f"{compact_prompt}\n{state_line}"},
                *list(msg_ring),
            ]

        def build_bounded_history() -> str:
            header = (
                f"<|im_start|>system\n{system_prompt}<|im_end|>\n"
                f"<|im_start|>user\n{compact_prompt}<|im_end|>\n"
            )
            return header + "".join(history_ring)

        def run_sequence(page: Any = None) -> None:
            nonlocal last_verdict_sha
            for step_id, expected_tool in enumerate(ALLOWED_BLISK_SEQUENCE, start=1):
                approved = False
                for attempt in range(1, 4):
                    t0 = time.perf_counter()
                    try:
                        step = self._generate_step(
                            history_text=build_bounded_history(),
                            system_prompt=system_prompt,
                            user_messages=build_bounded_messages(),
                            expected_tool=expected_tool,
                            step_id=step_id,
                        )
                    except (ValueError, TimeoutError, urllib.error.URLError, json.JSONDecodeError, OSError) as exc:
                        err_msg = str(exc)[:220]
                        print(f"[RETRY step={step_id} attempt={attempt}] {err_msg}", flush=True)
                        history_ring.append(f"<|im_start|>user\n<|vuc_reject: {err_msg}|><|im_end|>\n")
                        msg_ring.append({"role": "user", "content": f"VUC_REJECT: {err_msg}. Corrija o JSON."})
                        continue

                    raw_json = step.to_json()
                    if step.step_id != step_id or step.mcp_tool != expected_tool:
                        mismatch = f"step_id={step.step_id}/tool={step.mcp_tool} != step_id={step_id}/tool={expected_tool}"
                        print(f"[RETRY step={step_id} attempt={attempt}] {mismatch}", flush=True)
                        history_ring.append(
                            f"<|im_start|>assistant\n{raw_json}<|im_end|>\n"
                            f"<|im_start|>user\n<|vuc_reject: Esperado {mismatch}|><|im_end|>\n"
                        )
                        msg_ring.append({"role": "assistant", "content": raw_json})
                        msg_ring.append(
                            {
                                "role": "user",
                                "content": f"VUC_REJECT: Esperado step_id={step_id} e mcp_tool='{expected_tool}'.",
                            }
                        )
                        continue

                    if step.params["overhang_min_deg"] < self.min_overhang_deg:
                        err_msg = (
                            f"overhang_min_deg={step.params['overhang_min_deg']} < "
                            f"meta de projeto {self.min_overhang_deg:.1f}° (piso LPBF >= {LPBF_MIN_OVERHANG_DEG:.1f}°)"
                        )
                        print(f"[RETRY step={step_id} attempt={attempt}] {err_msg}", flush=True)
                        history_ring.append(
                            f"<|im_start|>assistant\n{raw_json}<|im_end|>\n"
                            f"<|im_start|>user\n<|vuc_reject: {err_msg}|><|im_end|>\n"
                        )
                        msg_ring.append({"role": "assistant", "content": raw_json})
                        msg_ring.append(
                            {
                                "role": "user",
                                "content": f"VUC_REJECT: {err_msg}. Use overhang_min_deg={self.min_overhang_deg:.1f}.",
                            }
                        )
                        continue

                    try:
                        rpc_resp = self._call_mcp_rpc(step.mcp_tool, step.params, req_id=step_id * 10 + attempt)
                    except (TimeoutError, urllib.error.URLError, json.JSONDecodeError, OSError) as exc:
                        err_msg = f"MCP_HTTP_ERROR: {str(exc)[:180]}"
                        print(f"[RETRY step={step_id} attempt={attempt}] {err_msg}", flush=True)
                        msg_ring.append({"role": "assistant", "content": raw_json})
                        msg_ring.append({"role": "user", "content": f"VUC_REJECT: {err_msg}."})
                        continue

                    exec_ms = (time.perf_counter() - t0) * 1000.0
                    result = rpc_resp.get("result") if isinstance(rpc_resp.get("result"), dict) else {}
                    error_obj = rpc_resp.get("error") if isinstance(rpc_resp.get("error"), dict) else {}
                    error_data = error_obj.get("data") if isinstance(error_obj.get("data"), dict) else {}
                    actual_overhang = result.get("overhangAngleDeg")
                    overhang_target_met = (
                        isinstance(actual_overhang, (int, float))
                        and not isinstance(actual_overhang, bool)
                        and math.isfinite(float(actual_overhang))
                        and float(actual_overhang) >= self.min_overhang_deg
                    )
                    vuc_valid = bool(
                        result.get("jacobianPositive", False)
                        and result.get("partitionOfUnity", False)
                        and result.get("lpbfSelfSupporting", False)
                        and overhang_target_met
                    )
                    verdict_sha = str(result.get("verdictSha256") or error_data.get("verdictSha256") or "")

                    log_record = {
                        "timestamp": time.time(),
                        "backend": self.backend,
                        "model": self.openai_model if self.openai_base_url else "Qwen/Qwen2.5-Coder-0.5B-Instruct",
                        "ring_buffer_size": self.ring_buffer_size,
                        "json_schema_mode": self.use_json_schema if self.openai_base_url else False,
                        "step": step_id,
                        "attempt": attempt,
                        "mcp_tool": step.mcp_tool,
                        "architecture": "Peça Única (Blisk)",
                        "process": "LPBF",
                        "params": step.params,
                        "verdict_sha256": verdict_sha or None,
                        "vuc_jacobian_ok": result.get("jacobianPositive"),
                        "vuc_sf_ok": result.get("safetyFactorPass"),
                        "lpbf_floor_overhang_deg": LPBF_MIN_OVERHANG_DEG,
                        "project_target_overhang_deg": self.min_overhang_deg,
                        "vuc_lpbf_overhang_deg": actual_overhang,
                        "overhang_target_met": overhang_target_met,
                        "latency_ms": round(exec_ms, 2),
                    }
                    with open(self.route_log, "a", encoding="utf-8") as f:
                        f.write(json.dumps(log_record, ensure_ascii=False) + "\n")

                    if "error" not in rpc_resp and vuc_valid:
                        completed_steps.append(step.mcp_tool)
                        last_verdict_sha = verdict_sha
                        print(
                            f"[VUC_PASS step={step_id}/5 attempt={attempt}] {step.mcp_tool} "
                            f"overhang={actual_overhang}° (meta={self.min_overhang_deg:.1f}°) "
                            f"latency={exec_ms/1000.0:.2f}s sha={verdict_sha[:12] or 'n/a'}",
                            flush=True,
                        )
                        history_ring.append(
                            f"<|im_start|>assistant\n{raw_json}<|im_end|>\n"
                            "<|im_start|>user\n<|vuc_pass: Blisk_LPBF_Overhang>=45_Jacobiano>0_OK|><|im_end|>\n"
                        )
                        msg_ring.append({"role": "assistant", "content": raw_json})
                        msg_ring.append(
                            {
                                "role": "user",
                                "content": "VUC_PASS. Avance para o próximo step mantendo apenas JSON AeroTurbineCADStep.",
                            }
                        )
                        if page is not None:
                            page.wait_for_timeout(800)
                        recorded_steps.append(log_record)
                        approved = True
                        break
                    else:
                        err_msg = str(error_obj.get("message") or "Falha Jacobiano/GD&T/Overhang LPBF")
                        print(f"[VUC_REJECT step={step_id} attempt={attempt}] {err_msg}", flush=True)
                        history_ring.append(
                            f"<|im_start|>assistant\n{raw_json}<|im_end|>\n"
                            f"<|im_start|>user\n<|vuc_reject: {err_msg}|><|im_end|>\n"
                        )
                        msg_ring.append({"role": "assistant", "content": raw_json})
                        msg_ring.append({"role": "user", "content": f"VUC_REJECT: {err_msg}."})

                if not approved:
                    raise RuntimeError(f"HOMOLOGAÇÃO BLOQUEADA NO STEP {step_id}: {expected_tool}")

        if record_video and sync_playwright is not None:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)
                context = browser.new_context(
                    viewport={"width": 1440, "height": 900},
                    record_video_dir=str(self.audit_dir / "video_capture"),
                )
                page = context.new_page()
                page.goto(f"{self.base_url}/?mode=3d-ix&norm=AS9100&arch=blisk-lpbf")
                run_sequence(page)
                page.evaluate("window.dispatchEvent(new CustomEvent('open-scoobiii-vuc-modal'))")
                page.wait_for_timeout(1500)
                context.close()
                browser.close()
        else:
            run_sequence(None)

        print(
            f"[APROVADO] Rotor UGEE1000BR Peça Única (Blisk) LPBF validado via {self.backend} "
            f"({len(recorded_steps)}/5 steps) e registrado em {self.route_log}."
        )
        return recorded_steps


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="ParametrIX Real MCP Harness (AS9100 / CAD_ONLY)")
    parser.add_argument("--base-url", default="http://127.0.0.1:3000")
    parser.add_argument(
        "--openai-base-url",
        default=os.environ.get("QWEN_BASE_URL") or None,
        help="Endpoint OpenAI-compatível (ex.: http://127.0.0.1:11435/v1 ou Ollama http://127.0.0.1:11434/v1).",
    )
    parser.add_argument(
        "--openai-model",
        default=os.environ.get("QWEN_MODEL", "qwen2.5-coder-0.5b-instruct"),
    )
    parser.add_argument("--openai-api-key-env", default="OPENAI_API_KEY")
    parser.add_argument("--prompt-file", type=Path, default=Path("prompts/client_deliverable_ugee1000br.txt"))
    parser.add_argument("--timeout", type=float, default=120.0)
    parser.add_argument("--ring-buffer-size", type=int, default=4, help="Máximo de mensagens recentes no ring buffer.")
    parser.add_argument("--max-tokens", type=int, default=384)
    parser.add_argument(
        "--min-overhang-deg",
        type=float,
        default=UGEE1000BR_TARGET_OVERHANG_DEG,
        help="Meta de overhang do projeto em graus (padrão 48.0; piso físico LPBF >= 45.0).",
    )
    parser.add_argument("--json-schema", action="store_true", help="Ativa response_format json_schema strict (opt-in).")
    parser.add_argument("--audit-dir", type=Path, default=Path("audit_logs"), help="Diretório de saída do log JSONL.")
    parser.add_argument("--no-video", action="store_true")
    args = parser.parse_args(argv)

    prompt_text = args.prompt_file.read_text(encoding="utf-8")
    api_key = os.environ.get(args.openai_api_key_env)
    harness = ParametrixRealHarness(
        base_url=args.base_url,
        openai_base_url=args.openai_base_url,
        openai_model=args.openai_model,
        openai_api_key=api_key,
        timeout_s=args.timeout,
        ring_buffer_size=args.ring_buffer_size,
        use_json_schema=args.json_schema,
        max_tokens=args.max_tokens,
        min_overhang_deg=args.min_overhang_deg,
        audit_dir=args.audit_dir,
    )
    harness.execute_certified_build(prompt_text, record_video=not args.no_video)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
