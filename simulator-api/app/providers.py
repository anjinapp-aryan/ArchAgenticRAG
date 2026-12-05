"""OpenAI-compatible provider resolution and FlashRAG generator construction."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from openai import OpenAI

# Load workspace root .env if present (never prints secrets).
_WORKSPACE_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(_WORKSPACE_ROOT / ".env", override=False)


@dataclass(frozen=True)
class ProviderSpec:
    base_url: str | None
    api_key_env: str | None
    model_env: str
    default_model: str


PROVIDERS: dict[str, ProviderSpec] = {
    "gemini": ProviderSpec(
        "https://generativelanguage.googleapis.com/v1beta/openai/",
        "GEMINI_API_KEY",
        "GEMINI_MODEL",
        "gemini-2.5-flash",
    ),
    "groq": ProviderSpec(
        "https://api.groq.com/openai/v1",
        "GROQ_API_KEY",
        "GROQ_MODEL",
        "llama-3.3-70b-versatile",
    ),
    "openrouter": ProviderSpec(
        "https://openrouter.ai/api/v1",
        "OPENROUTER_API_KEY",
        "OPENROUTER_MODEL",
        "meta-llama/llama-3.3-70b-instruct:free",
    ),
    "nvidia": ProviderSpec(
        "https://integrate.api.nvidia.com/v1",
        "NVIDIA_API_KEY",
        "NVIDIA_MODEL",
        "meta/llama-3.1-70b-instruct",
    ),
    "openai": ProviderSpec(None, "OPENAI_API_KEY", "OPENAI_MODEL", "gpt-4o-mini"),
    "ollama": ProviderSpec(
        os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434/v1"),
        None,
        "OLLAMA_MODEL",
        "llama3.2",
    ),
}


def resolve_provider(
    provider: str | None = None,
    model: str | None = None,
) -> tuple[str, str | None, str, str]:
    """Resolve (provider_name, base_url, api_key, model_name).

    Picks the requested provider, else ``LLM_PROVIDER`` from env, else the first
    configured provider in priority order (falling back to local ``ollama``).
    """
    candidates: list[str] = []
    if provider:
        candidates.append(provider.lower())
    else:
        env_provider = os.environ.get("LLM_PROVIDER", "").strip().lower()
        if env_provider:
            candidates.append(env_provider)
        candidates.extend(["gemini", "groq", "openrouter", "nvidia", "openai", "ollama"])

    for name in candidates:
        spec = PROVIDERS.get(name)
        if spec is None:
            continue
        if spec.api_key_env is None:
            resolved_model = model or os.environ.get(spec.model_env) or spec.default_model
            base_url = os.environ.get("OLLAMA_BASE_URL", spec.base_url)
            return name, base_url, "not-needed", resolved_model
        api_key = os.environ.get(spec.api_key_env, "").strip()
        if api_key:
            resolved_model = model or os.environ.get(spec.model_env) or spec.default_model
            return name, spec.base_url, api_key, resolved_model

    if provider:
        raise ValueError(
            f"Requested provider {provider!r} is missing its API key or is unknown."
        )
    raise RuntimeError(
        "No LLM provider configured. Set GEMINI_API_KEY / GROQ_API_KEY / OPENROUTER_API_KEY / OPENAI_API_KEY in .env, or pass provider='ollama'."
    )


def build_flashrag_config(
    *,
    provider: str,
    base_url: str | None,
    api_key: str,
    model_name: str,
    top_k: int,
    temperature: float,
    max_tokens: int,
):
    """Build a minimal FlashRAG ``Config`` for OpenAI-compatible generation."""
    from flashrag.config import Config

    openai_setting: dict[str, Any] = {"api_key": api_key}
    if base_url:
        openai_setting["base_url"] = base_url

    config_dict = {
        "framework": "openai",
        "generator_model": model_name,
        "generator_batch_size": 1,
        "generator_max_input_len": 4096,
        "generation_params": {
            "temperature": temperature,
            "max_tokens": max_tokens,
        },
        "openai_setting": openai_setting,
        "retrieval_method": "bm25",
        "retrieval_topk": top_k,
        "index_path": "",
        "corpus_path": "",
        "save_retrieval_cache": False,
        "use_retrieval_cache": False,
        "save_metric_score": False,
        "save_intermediate_data": False,
        "disable_save": True,
        "metrics": [],
        "use_fid": False,
        "refiner_name": None,
        "gpu_id": None,
        "dataset_name": "simulator",
        "test_sample_num": 1,
        "random_sample": False,
        "split": ["test"],
    }
    return Config(config_dict=config_dict)


class ChatTextGenerator:
    """Thin wrapper matching FlashRAG generator `.generate(prompts)` with OpenAI-compatible API."""

    def __init__(
        self,
        *,
        provider: str,
        base_url: str | None,
        api_key: str,
        model_name: str,
        temperature: float = 0.2,
        max_tokens: int = 512,
    ):
        self.provider = provider
        self.model_name = model_name
        self.temperature = temperature
        self.max_tokens = max_tokens
        self.client = OpenAI(api_key=api_key, base_url=base_url, timeout=45.0)

    def generate(self, input_list: list[Any], **params: Any) -> list[str]:
        outputs: list[str] = []
        temperature = params.get("temperature", self.temperature)
        max_tokens = params.get("max_tokens", self.max_tokens)
        for item in input_list:
            if isinstance(item, list):
                messages = item
            else:
                messages = [{"role": "user", "content": str(item)}]
            resp = self.client.chat.completions.create(
                model=self.model_name,
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
            )
            outputs.append((resp.choices[0].message.content or "").strip())
        return outputs
