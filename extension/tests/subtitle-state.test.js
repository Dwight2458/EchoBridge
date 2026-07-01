import test from "node:test";
import assert from "node:assert/strict";

import { applySubtitleEvent, createSubtitleState, makeExportFilename, toJsonl } from "../shared/subtitle-state.js";

test("partial subtitles update without creating final cues", () => {
  const state = applySubtitleEvent(createSubtitleState(), {
    type: "subtitle",
    phase: "partial",
    source_text: "hello",
    target_text: "你好",
    received_at: "2026-06-30T00:00:00.000Z"
  });

  assert.equal(state.partial.targetText, "你好");
  assert.equal(state.finals.length, 0);
});

test("final subtitles clear partial and append history cue", () => {
  const partialState = applySubtitleEvent(createSubtitleState(), {
    type: "subtitle",
    phase: "partial",
    target_text: "你好"
  });
  const finalState = applySubtitleEvent(partialState, {
    type: "subtitle",
    phase: "final",
    source_text: "hello",
    target_text: "你好。",
    request_id: "req-1",
    received_at: "2026-06-30T00:00:01.000Z"
  });

  assert.equal(finalState.partial, null);
  assert.equal(finalState.finals.length, 1);
  assert.equal(finalState.finals[0].targetText, "你好。");
  assert.equal(finalState.finals[0].requestId, "req-1");
});

test("export helpers keep deterministic names and jsonl", () => {
  const now = new Date("2026-06-30T01:02:03.004Z");
  assert.equal(makeExportFilename("srt", now), "echobridge-2026-06-30T01-02-03-004Z.srt");
  assert.equal(toJsonl([{ text: "你好" }]), "{\"text\":\"你好\"}");
});

