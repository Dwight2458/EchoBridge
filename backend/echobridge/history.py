from __future__ import annotations

import json
import threading
from datetime import datetime, timedelta

from .schemas import HistoryItem, SubtitleEvent


class HistoryStore:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._items: list[HistoryItem] = []
        self._next_id = 1

    def reset(self) -> None:
        with self._lock:
            self._items = []
            self._next_id = 1

    def add(self, event: SubtitleEvent) -> HistoryItem | None:
        if event.phase != "final":
            return None
        with self._lock:
            item = HistoryItem(
                id=self._next_id,
                phase=event.phase,
                final=True,
                source_language=event.source_language,
                target_language=event.target_language,
                source_text=event.source_text,
                target_text=event.target_text,
                request_id=event.request_id,
                received_at=event.received_at,
            )
            self._next_id += 1
            self._items.append(item)
            return item

    def list_items(self) -> list[HistoryItem]:
        with self._lock:
            return list(self._items)

    def export_jsonl(self) -> str:
        return "\n".join(
            json.dumps(item.model_dump(), ensure_ascii=False)
            for item in self.list_items()
        )

    def export_srt(self) -> str:
        items = self.list_items()
        if not items:
            return ""

        received = [_parse_iso(item.received_at) for item in items]
        base = received[0]
        blocks: list[str] = []

        for index, item in enumerate(items, start=1):
            start = max(received[index - 1] - base, timedelta())
            if index < len(items):
                end = received[index] - base
                if end <= start:
                    end = start + timedelta(seconds=2)
            else:
                end = start + timedelta(seconds=2.5)

            blocks.append(
                "\n".join(
                    [
                        str(index),
                        f"{_format_srt_delta(start)} --> {_format_srt_delta(end)}",
                        item.target_text.strip(),
                    ],
                ),
            )

        return "\n\n".join(blocks) + "\n"


def _parse_iso(value: str) -> datetime:
    normalized = value.replace("Z", "+00:00")
    return datetime.fromisoformat(normalized)


def _format_srt_delta(delta: timedelta) -> str:
    total_ms = max(0, int(delta.total_seconds() * 1000))
    hours, remainder = divmod(total_ms, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    seconds, milliseconds = divmod(remainder, 1000)
    return f"{hours:02}:{minutes:02}:{seconds:02},{milliseconds:03}"

