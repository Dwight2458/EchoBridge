export function createSubtitleState() {
  return {
    partial: null,
    finals: []
  };
}

export function applySubtitleEvent(state, event) {
  if (!event || event.type !== "subtitle") {
    return state;
  }

  if (event.phase === "partial") {
    return {
      ...state,
      partial: {
        sourceText: event.source_text || "",
        targetText: event.target_text || "",
        receivedAt: event.received_at || new Date().toISOString()
      }
    };
  }

  if (event.phase === "final") {
    const finalCue = {
      id: state.finals.length + 1,
      sourceText: event.source_text || "",
      targetText: event.target_text || "",
      receivedAt: event.received_at || new Date().toISOString(),
      requestId: event.request_id || ""
    };
    return {
      partial: null,
      finals: [...state.finals, finalCue]
    };
  }

  return state;
}

export function toJsonl(items) {
  return items.map((item) => JSON.stringify(item)).join("\n");
}

export function makeExportFilename(format, now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  return `echobridge-${stamp}.${format}`;
}

