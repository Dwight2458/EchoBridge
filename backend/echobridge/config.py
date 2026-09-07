from __future__ import annotations

import csv
import os
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse


DEFAULT_MODEL = "gummy-realtime-v1"
DEFAULT_SAMPLE_RATE = 16000
DEFAULT_AUDIO_FORMAT = "wav"
DEFAULT_TARGET_LANGUAGE = "zh"
PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ENV_LOCAL = PROJECT_ROOT / ".env.local"

SUPPORTED_SOURCE_LANGUAGES = {"auto", "en", "ja", "ko", "ru", "fr"}


@dataclass(frozen=True)
class DashScopeConfig:
    api_key: str
    workspace_id: str | None = None
    dashscope_url: str | None = None
    openai_compatible_url: str | None = None
    websocket_host: str | None = None


def validate_source_language(language: str) -> str:
    value = (language or "").strip().lower()
    if value not in SUPPORTED_SOURCE_LANGUAGES:
        allowed = ", ".join(sorted(SUPPORTED_SOURCE_LANGUAGES))
        raise ValueError(f"Unsupported source_language '{language}'. Expected one of: {allowed}.")
    return value


def read_key_csv(path: Path) -> dict[str, str]:
    if not path.exists():
        raise FileNotFoundError(f"API key CSV not found: {path}")

    with path.open("r", encoding="utf-8-sig", newline="") as file:
        rows = [row for row in csv.reader(file) if row]

    config: dict[str, str] = {}
    for row in rows:
        if len(row) >= 2 and row[0].strip():
            config[row[0].strip()] = row[1].strip()

    if "apiKey" not in config:
        for row in rows:
            for cell in row:
                value = cell.strip()
                if re.match(r"sk-[A-Za-z0-9_-]{10,}", value):
                    config["apiKey"] = value
                    break
            if "apiKey" in config:
                break

    if not config.get("apiKey"):
        raise ValueError("Could not find apiKey in CSV.")

    return config


def read_env_local(path: Path = DEFAULT_ENV_LOCAL) -> dict[str, str]:
    if not path.exists():
        raise FileNotFoundError(f".env.local not found: {path}")

    config: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        value = line.strip()
        if not value or value.startswith("#"):
            continue
        if value.startswith("export "):
            value = value[len("export ") :].strip()
        if "=" not in value:
            continue

        key, raw_value = value.split("=", 1)
        key = key.strip()
        raw_value = raw_value.strip()
        if not key:
            continue
        if len(raw_value) >= 2 and raw_value[0] == raw_value[-1] and raw_value[0] in {"'", '"'}:
            raw_value = raw_value[1:-1]
        config[key] = raw_value

    return config


def load_dashscope_config(env_path: Path = DEFAULT_ENV_LOCAL) -> DashScopeConfig:
    raw = read_env_local(env_path) if env_path.exists() else {}
    api_key = _get_config_value(raw, "DASHSCOPE_API_KEY", "ECHOBRIDGE_DASHSCOPE_API_KEY", "apiKey")
    if not api_key:
        raise ValueError(
            "DashScope API key is not configured. Set DASHSCOPE_API_KEY "
            "or add it to the project-root .env.local file.",
        )
    workspace_id = _get_config_value(raw, "DASHSCOPE_WORKSPACE_ID", "ECHOBRIDGE_WORKSPACE_ID", "workspaceId")
    dashscope_url = _get_config_value(raw, "DASHSCOPE_BASE_HTTP_API_URL", "dashScope")
    openai_compatible_url = _get_config_value(raw, "DASHSCOPE_BASE_COMPATIBLE_API_URL", "openAiCompatible")
    websocket_host = _get_config_value(raw, "DASHSCOPE_BASE_WEBSOCKET_HOST", "apiHost")

    api_host = (websocket_host or "").strip()
    if api_host and "://" in api_host:
        api_host = urlparse(api_host).netloc
    api_host = api_host.strip("/") or None

    return DashScopeConfig(
        api_key=api_key,
        workspace_id=workspace_id or None,
        dashscope_url=dashscope_url or None,
        openai_compatible_url=openai_compatible_url or None,
        websocket_host=api_host,
    )


def _get_config_value(config: dict[str, str], *names: str) -> str | None:
    for name in names:
        value = os.getenv(name)
        if value:
            return value.strip()
    for name in names:
        value = config.get(name)
        if value:
            return value.strip()
    return None


def apply_dashscope_config(config: DashScopeConfig) -> None:
    import dashscope

    os.environ["DASHSCOPE_API_KEY"] = config.api_key
    dashscope.api_key = config.api_key

    if config.dashscope_url:
        dashscope.base_http_api_url = config.dashscope_url.rstrip("/")
    if config.openai_compatible_url:
        dashscope.base_compatible_api_url = config.openai_compatible_url.rstrip("/")
    if config.websocket_host:
        dashscope.base_websocket_api_url = f"wss://{config.websocket_host.strip('/')}/api-ws/v1/inference"
