from http import HTTPStatus
from types import SimpleNamespace
import sys

import pytest

from echobridge.config import DashScopeConfig
from echobridge.phrases import PhraseService
from echobridge.schemas import PhraseEntry


def test_phrase_service_rejects_empty_list() -> None:
    service = PhraseService()
    with pytest.raises(ValueError):
        service.upsert([], DashScopeConfig(api_key="sk-test"))


def test_extracts_phrase_id_from_mocked_dashscope(monkeypatch) -> None:
    calls = []

    class Manager:
        @staticmethod
        def create_phrases(**kwargs):
            calls.append(kwargs)
            return SimpleNamespace(
                status_code=HTTPStatus.OK,
                output={"finetuned_output": "phrase-123"},
            )

    monkeypatch.setattr("echobridge.phrases.apply_dashscope_config", lambda config: None)
    monkeypatch.setitem(sys.modules, "dashscope", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "dashscope.audio", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "dashscope.audio.asr", SimpleNamespace(AsrPhraseManager=Manager))

    service = PhraseService()
    phrase_id = service.upsert(
        [PhraseEntry(text="DashScope", weight=90)],
        DashScopeConfig(api_key="sk-test", workspace_id="ws-1"),
    )

    assert phrase_id == "phrase-123"
    assert calls[0]["phrases"] == {"DashScope": 90}
    assert calls[0]["workspace"] == "ws-1"
