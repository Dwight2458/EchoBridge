from pathlib import Path

import pytest

from echobridge.config import load_dashscope_config, read_env_local, read_key_csv, validate_source_language


def test_read_env_local_parses_project_secrets(tmp_path: Path) -> None:
    path = tmp_path / ".env.local"
    path.write_text(
        "\n".join(
            [
                "DASHSCOPE_API_KEY=sk-local1234567890",
                "DASHSCOPE_WORKSPACE_ID=ws-local",
                "DASHSCOPE_BASE_WEBSOCKET_HOST=https://dashscope.example.com/",
                "DASHSCOPE_BASE_HTTP_API_URL=\"https://http.example.com\"",
                "# ignored comment",
                "",
            ],
        ),
        encoding="utf-8",
    )

    config = read_env_local(path)

    assert config["DASHSCOPE_API_KEY"] == "sk-local1234567890"
    assert config["DASHSCOPE_WORKSPACE_ID"] == "ws-local"
    assert config["DASHSCOPE_BASE_WEBSOCKET_HOST"] == "https://dashscope.example.com/"
    assert config["DASHSCOPE_BASE_HTTP_API_URL"] == "https://http.example.com"


def test_load_dashscope_config_reads_env_local_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    path = tmp_path / ".env.local"
    path.write_text(
        "\n".join(
            [
                "apiKey=sk-envlocal1234567890",
                "workspaceId=ws-envlocal",
                "apiHost=wss.example.com",
                "dashScope=https://dashscope.example.com",
                "openAiCompatible=https://compatible.example.com",
            ],
        ),
        encoding="utf-8",
    )
    for name in [
        "DASHSCOPE_API_KEY",
        "ECHOBRIDGE_DASHSCOPE_API_KEY",
        "DASHSCOPE_WORKSPACE_ID",
        "ECHOBRIDGE_WORKSPACE_ID",
        "DASHSCOPE_BASE_HTTP_API_URL",
        "DASHSCOPE_BASE_COMPATIBLE_API_URL",
        "DASHSCOPE_BASE_WEBSOCKET_HOST",
        "ECHOBRIDGE_GUMMY_CSV",
    ]:
        monkeypatch.delenv(name, raising=False)

    config = load_dashscope_config(env_path=path)

    assert config.api_key == "sk-envlocal1234567890"
    assert config.workspace_id == "ws-envlocal"
    assert config.websocket_host == "wss.example.com"
    assert config.dashscope_url == "https://dashscope.example.com"
    assert config.openai_compatible_url == "https://compatible.example.com"


def test_load_dashscope_config_uses_environment_without_env_file(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    missing_path = tmp_path / ".env.local"
    monkeypatch.setenv("DASHSCOPE_API_KEY", "sk-container1234567890")
    monkeypatch.setenv("DASHSCOPE_WORKSPACE_ID", "ws-container")

    config = load_dashscope_config(env_path=missing_path)

    assert config.api_key == "sk-container1234567890"
    assert config.workspace_id == "ws-container"


def test_load_dashscope_config_requires_api_key_when_all_sources_are_missing(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("DASHSCOPE_API_KEY", raising=False)
    monkeypatch.delenv("ECHOBRIDGE_DASHSCOPE_API_KEY", raising=False)

    with pytest.raises(ValueError, match="DASHSCOPE_API_KEY"):
        load_dashscope_config(env_path=tmp_path / ".env.local")


def test_read_key_csv_extracts_named_fields(tmp_path: Path) -> None:
    path = tmp_path / "key.csv"
    path.write_text(
        "apiKey,sk-test1234567890\nworkspaceId,ws-1\napiHost,example.com\n",
        encoding="utf-8",
    )

    config = read_key_csv(path)

    assert config["apiKey"] == "sk-test1234567890"
    assert config["workspaceId"] == "ws-1"


def test_read_key_csv_finds_sk_value_without_header(tmp_path: Path) -> None:
    path = tmp_path / "key.csv"
    path.write_text("random,sk-fallback1234567890\n", encoding="utf-8")

    assert read_key_csv(path)["apiKey"] == "sk-fallback1234567890"


def test_validate_source_language_rejects_unknown() -> None:
    with pytest.raises(ValueError):
        validate_source_language("de")

    assert validate_source_language("JA") == "ja"
