from echobridge.gummy import build_subtitle_event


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

