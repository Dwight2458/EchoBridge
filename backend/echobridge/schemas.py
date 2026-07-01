from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field


class PhraseEntry(BaseModel):
    text: str = Field(min_length=1, max_length=80)
    weight: int = Field(default=90, ge=1, le=100)


class PhraseRequest(BaseModel):
    phrases: list[PhraseEntry]


class PhraseResponse(BaseModel):
    phrase_id: str
    count: int


class StartMessage(BaseModel):
    type: Literal["start"]
    source_language: str = "auto"
    target_language: str = "zh"
    phrase_id: str | None = None


class ErrorEvent(BaseModel):
    type: Literal["error"] = "error"
    code: str
    message: str
    recoverable: bool = False


class SubtitleEvent(BaseModel):
    type: Literal["subtitle"] = "subtitle"
    phase: Literal["partial", "final"]
    source_language: str
    target_language: str = "zh"
    source_text: str | None = None
    target_text: str
    request_id: str | None = None
    received_at: str


class HistoryItem(BaseModel):
    id: int
    phase: Literal["partial", "final"]
    final: bool
    source_language: str
    target_language: str = "zh"
    source_text: str | None = None
    target_text: str
    request_id: str | None = None
    received_at: str


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")

