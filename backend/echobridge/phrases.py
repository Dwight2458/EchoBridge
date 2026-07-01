from __future__ import annotations

from http import HTTPStatus

from .config import DEFAULT_MODEL, DashScopeConfig, apply_dashscope_config
from .schemas import PhraseEntry


class PhraseService:
    def __init__(self) -> None:
        self.current_phrase_id: str | None = None

    def upsert(self, phrases: list[PhraseEntry], config: DashScopeConfig) -> str:
        if not phrases:
            raise ValueError("At least one phrase is required.")

        apply_dashscope_config(config)
        from dashscope.audio.asr import AsrPhraseManager

        phrase_map = {phrase.text.strip(): phrase.weight for phrase in phrases if phrase.text.strip()}
        if not phrase_map:
            raise ValueError("At least one non-empty phrase is required.")

        if self.current_phrase_id:
            response = AsrPhraseManager.update_phrases(
                model=DEFAULT_MODEL,
                phrase_id=self.current_phrase_id,
                phrases=phrase_map,
                workspace=config.workspace_id,
            )
        else:
            response = AsrPhraseManager.create_phrases(
                model=DEFAULT_MODEL,
                phrases=phrase_map,
                workspace=config.workspace_id,
            )

        if response.status_code != HTTPStatus.OK:
            raise RuntimeError(f"Phrase request failed: {response}")

        phrase_id = _extract_phrase_id(response)
        if not phrase_id:
            raise RuntimeError("Phrase response did not include phrase_id.")

        self.current_phrase_id = phrase_id
        return phrase_id


def _extract_phrase_id(response) -> str | None:
    output = getattr(response, "output", None) or {}
    if isinstance(output, dict):
        value = output.get("finetuned_output") or output.get("phrase_id") or output.get("job_id")
        if isinstance(value, str):
            return value
    return None

