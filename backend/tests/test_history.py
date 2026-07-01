import json

from echobridge.history import HistoryStore
from echobridge.schemas import SubtitleEvent


def test_history_only_stores_final_subtitles() -> None:
    store = HistoryStore()
    partial = SubtitleEvent(
        phase="partial",
        source_language="en",
        source_text="hello",
        target_text="你好",
        received_at="2026-06-30T00:00:00.000+00:00",
    )
    final = SubtitleEvent(
        phase="final",
        source_language="en",
        source_text="hello",
        target_text="你好。",
        request_id="req-1",
        received_at="2026-06-30T00:00:01.000+00:00",
    )

    assert store.add(partial) is None
    item = store.add(final)

    assert item is not None
    assert item.id == 1
    assert len(store.list_items()) == 1


def test_export_jsonl_and_srt() -> None:
    store = HistoryStore()
    store.add(
        SubtitleEvent(
            phase="final",
            source_language="en",
            source_text="hello",
            target_text="你好。",
            request_id="req-1",
            received_at="2026-06-30T00:00:01.000+00:00",
        ),
    )
    store.add(
        SubtitleEvent(
            phase="final",
            source_language="en",
            source_text="world",
            target_text="世界。",
            request_id="req-2",
            received_at="2026-06-30T00:00:03.000+00:00",
        ),
    )

    jsonl_lines = store.export_jsonl().splitlines()
    assert json.loads(jsonl_lines[0])["target_text"] == "你好。"
    assert "1\n00:00:00,000 --> 00:00:02,000\n你好。" in store.export_srt()
    assert "2\n00:00:02,000 --> 00:00:04,500\n世界。" in store.export_srt()

