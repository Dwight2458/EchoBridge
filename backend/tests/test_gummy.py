import asyncio

from dashscope.common.error import InvalidParameter

from echobridge.config import DashScopeConfig
from echobridge.gummy import GummySession, SessionOptions, build_gummy_error_event, build_subtitle_event


class FakeTranscription:
    text = "hello"


class FakeTranslation:
    def __init__(self, text: str, is_sentence_end: bool) -> None:
        self.text = text
        self.is_sentence_end = is_sentence_end


class FakeTranslationResult:
    def __init__(self, translations) -> None:
        self._translations = translations

    def get_translation(self, language):
        return self._translations.get(language)

    def get_language_list(self):
        return list(self._translations)


def test_build_subtitle_event_prefers_target_language() -> None:
    result = FakeTranslationResult(
        {
            "en": FakeTranslation("hello", True),
            "zh": FakeTranslation("你好。", True),
        },
    )

    event = build_subtitle_event("req-1", FakeTranscription(), result, "en", "zh")

    assert event is not None
    assert event.phase == "final"
    assert event.source_text == "hello"
    assert event.target_text == "你好。"
    assert event.request_id == "req-1"


def test_build_subtitle_event_marks_partial() -> None:
    result = FakeTranslationResult({"zh": FakeTranslation("你好", False)})

    event = build_subtitle_event("req-1", None, result, "auto", "zh")

    assert event is not None
    assert event.phase == "partial"
    assert event.target_text == "你好"


def test_build_subtitle_event_ignores_empty_translation() -> None:
    result = FakeTranslationResult({"zh": FakeTranslation("", False)})

    assert build_subtitle_event("req-1", None, result, "auto", "zh") is None


def test_build_gummy_error_event_explains_exhausted_free_tier() -> None:
    event = build_gummy_error_event(
        '{"status_code": 44, "code": "AllocationQuota.FreeTierOnly", '
        '"message": "The free quota has been exhausted."}',
    )

    assert event.code == "gummy_quota_exhausted"
    assert "免费额度已用完" in event.message
    assert "仅使用免费额度" in event.message
    assert event.recoverable is False


def test_build_gummy_error_event_preserves_unknown_error_message() -> None:
    event = build_gummy_error_event("upstream unavailable")

    assert event.code == "gummy_error"
    assert event.message == "upstream unavailable"


def test_send_audio_lazily_prefixes_wav_header() -> None:
    frames = []

    class FakeRecognizer:
        def send_audio_frame(self, frame: bytes) -> None:
            frames.append(frame)

    loop = asyncio.new_event_loop()
    try:
        session = GummySession(SessionOptions(), DashScopeConfig(api_key="sk-test"), loop=loop)
        session._recognizer = FakeRecognizer()
        session._started = True

        loop.run_until_complete(session.send_audio(b"pcm"))
        loop.run_until_complete(session.send_audio(b"more-pcm"))
    finally:
        loop.close()

    assert frames[0].startswith(b"RIFF")
    assert frames[1:] == [b"pcm", b"more-pcm"]


def test_stop_is_idempotent_when_dashscope_already_stopped() -> None:
    class AlreadyStoppedRecognizer:
        def stop(self) -> None:
            raise InvalidParameter("TranslationRecognizerRealtime has stopped.")

    loop = asyncio.new_event_loop()
    try:
        session = GummySession(SessionOptions(), DashScopeConfig(api_key="sk-test"), loop=loop)
        session._recognizer = AlreadyStoppedRecognizer()
        session._started = True

        loop.run_until_complete(session.stop())
    finally:
        loop.close()

    assert session._started is False
