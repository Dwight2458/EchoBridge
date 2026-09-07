from __future__ import annotations

import asyncio
import json
from typing import Literal

from fastapi import FastAPI, Query, Response, WebSocket, WebSocketDisconnect, status
from fastapi.responses import PlainTextResponse

from .config import DEFAULT_MODEL, DEFAULT_TARGET_LANGUAGE, load_dashscope_config, validate_source_language
from .gummy import GummySession, SessionOptions
from .history import HistoryStore
from .phrases import PhraseService
from .schemas import ErrorEvent, PhraseRequest, PhraseResponse, StartMessage

app = FastAPI(title="EchoBridge Local Backend", version="0.1.0")
history_store = HistoryStore()
phrase_service = PhraseService()


@app.get("/health")
async def health() -> dict[str, str | bool]:
    return {
        "ok": True,
        "service": "EchoBridge",
        "model": DEFAULT_MODEL,
        "target_language": DEFAULT_TARGET_LANGUAGE,
    }


@app.get("/ready")
async def readiness(response: Response) -> dict[str, str | bool]:
    try:
        load_dashscope_config()
    except (FileNotFoundError, ValueError):
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {
            "ok": False,
            "service": "EchoBridge",
            "reason": "dashscope_not_configured",
        }
    return {"ok": True, "service": "EchoBridge"}


@app.post("/v1/phrases", response_model=PhraseResponse)
async def upsert_phrases(payload: PhraseRequest) -> PhraseResponse:
    import os
    if os.environ.get("ECHOBRIDGE_MOCK_GUMMY") == "1":
        return PhraseResponse(phrase_id="mock-phrase-id", count=len(payload.phrases))
    config = load_dashscope_config()
    phrase_id = phrase_service.upsert(payload.phrases, config)
    return PhraseResponse(phrase_id=phrase_id, count=len(payload.phrases))


@app.get("/v1/history/export", response_class=PlainTextResponse)
async def export_history(format: Literal["jsonl", "srt"] = Query(default="jsonl")) -> PlainTextResponse:
    if format == "srt":
        return PlainTextResponse(
            history_store.export_srt(),
            media_type="application/x-subrip; charset=utf-8",
        )
    return PlainTextResponse(
        history_store.export_jsonl(),
        media_type="application/x-ndjson; charset=utf-8",
    )


@app.websocket("/v1/sessions")
async def websocket_session(websocket: WebSocket) -> None:
    await websocket.accept()
    session: GummySession | None = None
    receiver_task: asyncio.Task | None = None
    stop_event = asyncio.Event()

    try:
        first = await websocket.receive_text()
        start_message = StartMessage.model_validate(json.loads(first))
        validate_source_language(start_message.source_language)
        if start_message.target_language != DEFAULT_TARGET_LANGUAGE:
            await websocket.send_json(
                ErrorEvent(
                    code="unsupported_target_language",
                    message="EchoBridge MVP only supports Simplified Chinese target language.",
                    recoverable=False,
                ).model_dump(),
            )
            return

        history_store.reset()
        import os
        from .gummy import MockGummySession

        session_class = GummySession
        if os.environ.get("ECHOBRIDGE_MOCK_GUMMY") == "1":
            session_class = MockGummySession

        session = session_class(
            options=SessionOptions(
                source_language=start_message.source_language,
                target_language=start_message.target_language,
                phrase_id=start_message.phrase_id,
            ),
            config=load_dashscope_config(),
            loop=asyncio.get_running_loop(),
        )
        await session.start()
        receiver_task = asyncio.create_task(_receive_client_audio(websocket, session, stop_event))

        while True:
            if stop_event.is_set() and session.events.empty():
                break
            try:
                event = await asyncio.wait_for(session.events.get(), timeout=0.25)
            except asyncio.TimeoutError:
                continue
            if event.type == "subtitle":
                history_store.add(event)
            await websocket.send_json(event.model_dump())
    except WebSocketDisconnect:
        return
    except Exception as exc:  # pragma: no cover - defensive websocket boundary
        try:
            await websocket.send_json(
                ErrorEvent(
                    code="session_error",
                    message=str(exc),
                    recoverable=False,
                ).model_dump(),
            )
        except Exception:
            return
    finally:
        stop_event.set()
        if receiver_task is not None:
            receiver_task.cancel()
        if session is not None:
            await session.stop()


async def _receive_client_audio(
    websocket: WebSocket,
    session: GummySession,
    stop_event: asyncio.Event,
) -> None:
    try:
        while not stop_event.is_set():
            message = await websocket.receive()
            if "bytes" in message and message["bytes"] is not None:
                await session.send_audio(message["bytes"])
                continue

            if "text" in message and message["text"]:
                payload = json.loads(message["text"])
                if payload.get("type") == "stop":
                    stop_event.set()
                    break
    except WebSocketDisconnect:
        stop_event.set()
