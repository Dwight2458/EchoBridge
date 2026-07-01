from fastapi.testclient import TestClient

from echobridge.app import app, history_store
from echobridge.schemas import SubtitleEvent


def test_health_endpoint() -> None:
    client = TestClient(app)

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json()["ok"] is True
    assert response.json()["target_language"] == "zh"


def test_history_export_endpoint() -> None:
    history_store.reset()
    history_store.add(
        SubtitleEvent(
            phase="final",
            source_language="en",
            source_text="hello",
            target_text="你好。",
            received_at="2026-06-30T00:00:00.000+00:00",
        ),
    )
    client = TestClient(app)

    response = client.get("/v1/history/export?format=srt")

    assert response.status_code == 200
    assert "你好。" in response.text
    history_store.reset()

