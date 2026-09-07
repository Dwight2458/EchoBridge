from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass

from .audio import wav_stream_header
from .config import (
    DEFAULT_AUDIO_FORMAT,
    DEFAULT_MODEL,
    DEFAULT_SAMPLE_RATE,
    DEFAULT_TARGET_LANGUAGE,
    DashScopeConfig,
    apply_dashscope_config,
    validate_source_language,
)
from .schemas import ErrorEvent, SubtitleEvent, utc_now_iso


@dataclass(frozen=True)
class SessionOptions:
    source_language: str = "auto"
    target_language: str = DEFAULT_TARGET_LANGUAGE
    phrase_id: str | None = None


class GummyCallback:
    def __init__(
        self,
        loop: asyncio.AbstractEventLoop,
        queue: asyncio.Queue[SubtitleEvent | ErrorEvent],
        source_language: str,
        target_language: str,
    ) -> None:
        self._loop = loop
        self._queue = queue
        self._source_language = source_language
        self._target_language = target_language

    def on_open(self) -> None:
        return None

    def on_close(self) -> None:
        return None

    def on_complete(self) -> None:
        return None

    def on_error(self, message) -> None:
        self._put(build_gummy_error_event(message))

    def on_event(self, request_id, transcription_result, translation_result, usage) -> None:
        event = build_subtitle_event(
            request_id=request_id,
            transcription_result=transcription_result,
            translation_result=translation_result,
            source_language=self._source_language,
            target_language=self._target_language,
        )
        if event is not None:
            self._put(event)

    def _put(self, event: SubtitleEvent | ErrorEvent) -> None:
        self._loop.call_soon_threadsafe(self._queue.put_nowait, event)


class GummySession:
    def __init__(
        self,
        options: SessionOptions,
        config: DashScopeConfig,
        loop: asyncio.AbstractEventLoop | None = None,
    ) -> None:
        self.options = options
        self.config = config
        self.loop = loop or asyncio.get_event_loop()
        self.events: asyncio.Queue[SubtitleEvent | ErrorEvent] = asyncio.Queue()
        self._recognizer = None
        self._started = False
        self._header_sent = False

    async def start(self) -> None:
        source_language = validate_source_language(self.options.source_language)
        if self.options.target_language != DEFAULT_TARGET_LANGUAGE:
            raise ValueError("EchoBridge MVP only supports target_language='zh'.")

        apply_dashscope_config(self.config)
        from dashscope.audio.asr import TranslationRecognizerCallback, TranslationRecognizerRealtime

        class Callback(TranslationRecognizerCallback):
            def __init__(self) -> None:
                self._delegate = GummyCallback(
                    loop=self_loop,
                    queue=self_events,
                    source_language=source_language,
                    target_language=DEFAULT_TARGET_LANGUAGE,
                )

            def on_open(self) -> None:
                self._delegate.on_open()

            def on_close(self) -> None:
                self._delegate.on_close()

            def on_complete(self) -> None:
                self._delegate.on_complete()

            def on_error(self, message) -> None:
                self._delegate.on_error(message)

            def on_event(self, request_id, transcription_result, translation_result, usage) -> None:
                self._delegate.on_event(request_id, transcription_result, translation_result, usage)

        self_loop = self.loop
        self_events = self.events
        callback = Callback()
        self._recognizer = TranslationRecognizerRealtime(
            model=DEFAULT_MODEL,
            format=DEFAULT_AUDIO_FORMAT,
            sample_rate=DEFAULT_SAMPLE_RATE,
            source_language=source_language,
            transcription_enabled=True,
            translation_enabled=True,
            translation_target_languages=[DEFAULT_TARGET_LANGUAGE],
            workspace=self.config.workspace_id,
            callback=callback,
        )
        start_kwargs = {"phrase_id": self.options.phrase_id} if self.options.phrase_id else {}
        self._recognizer.start(**start_kwargs)
        self._started = True
        self._header_sent = False

    async def send_audio(self, frame: bytes) -> None:
        if not self._started or self._recognizer is None:
            raise RuntimeError("Gummy session has not started.")
        if frame:
            if not self._header_sent:
                self._recognizer.send_audio_frame(wav_stream_header(DEFAULT_SAMPLE_RATE))
                self._header_sent = True
            self._recognizer.send_audio_frame(frame)

    async def stop(self) -> None:
        if not self._started or self._recognizer is None:
            return
        try:
            try:
                self._recognizer.stop()
            except Exception as exc:
                if exc.__class__.__name__ != "InvalidParameter" or "has stopped" not in str(exc):
                    raise
        finally:
            self._started = False
            self._header_sent = False


def build_subtitle_event(
    request_id,
    transcription_result,
    translation_result,
    source_language: str,
    target_language: str,
) -> SubtitleEvent | None:
    source_text = getattr(transcription_result, "text", None) if transcription_result is not None else None
    translation = _pick_translation(translation_result, target_language)
    if translation is None:
        return None

    target_text = (getattr(translation, "text", "") or "").strip()
    if not target_text:
        return None

    is_final = bool(getattr(translation, "is_sentence_end", False))
    return SubtitleEvent(
        phase="final" if is_final else "partial",
        source_language=source_language,
        target_language=target_language,
        source_text=source_text,
        target_text=target_text,
        request_id=request_id,
        received_at=utc_now_iso(),
    )


def build_gummy_error_event(message) -> ErrorEvent:
    payload = _parse_gummy_error(message)
    upstream_code = str(payload.get("code") or "")
    upstream_message = str(payload.get("message") or message)

    if upstream_code == "AllocationQuota.FreeTierOnly":
        return ErrorEvent(
            code="gummy_quota_exhausted",
            message=(
                "Gummy 免费额度已用完。请在阿里云百炼控制台完成付费信息，并关闭"
                "“仅使用免费额度”模式；如果 API Key 属于工作空间，还需配置 "
                "DASHSCOPE_WORKSPACE_ID。"
            ),
            recoverable=False,
        )

    return ErrorEvent(
        code="gummy_error",
        message=upstream_message,
        recoverable=False,
    )


def _parse_gummy_error(message) -> dict:
    if isinstance(message, dict):
        return message
    if isinstance(message, str):
        try:
            payload = json.loads(message)
        except json.JSONDecodeError:
            return {}
        return payload if isinstance(payload, dict) else {}
    return {
        "code": getattr(message, "code", None),
        "message": getattr(message, "message", None),
    }


def _pick_translation(translation_result, target_language: str):
    if translation_result is None:
        return None

    getter = getattr(translation_result, "get_translation", None)
    if getter is None:
        return None

    translation = getter(target_language)
    if translation is not None:
        return translation

    languages_getter = getattr(translation_result, "get_language_list", None)
    languages = languages_getter() if languages_getter else []
    for language in languages or []:
        translation = getter(language)
        if translation is not None:
            return translation
    return None


class MockGummySession:
    def __init__(
        self,
        options: SessionOptions,
        config: DashScopeConfig,
        loop: asyncio.AbstractEventLoop | None = None,
    ) -> None:
        self.options = options
        self.config = config
        self.loop = loop or asyncio.get_event_loop()
        self.events: asyncio.Queue[SubtitleEvent | ErrorEvent] = asyncio.Queue()
        self._started = False
        self._task = None

    async def start(self) -> None:
        self._started = True
        self._task = asyncio.create_task(self._simulate_events())

    async def send_audio(self, frame: bytes) -> None:
        pass

    async def stop(self) -> None:
        self._started = False
        if self._task:
            self._task.cancel()
            self._task = None

    async def _simulate_events(self) -> None:
        try:
            # Wait 1 second, then send partial translation
            await asyncio.sleep(1.0)
            if not self._started:
                return
            await self.events.put(
                SubtitleEvent(
                    phase="partial",
                    source_language=self.options.source_language,
                    target_language="zh",
                    source_text="Welcome to EchoBridge E2E test",
                    target_text="欢迎来到 EchoBridge 端到端测试",
                    request_id="mock-request-id-1",
                    received_at=utc_now_iso(),
                )
            )

            # Wait 1.5 seconds, then send final translation
            await asyncio.sleep(1.5)
            if not self._started:
                return
            await self.events.put(
                SubtitleEvent(
                    phase="final",
                    source_language=self.options.source_language,
                    target_language="zh",
                    source_text="Welcome to EchoBridge E2E test.",
                    target_text="欢迎来到 EchoBridge 端到端测试。",
                    request_id="mock-request-id-1",
                    received_at=utc_now_iso(),
                )
            )
        except asyncio.CancelledError:
            pass
