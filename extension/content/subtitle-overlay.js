(function setupEchoBridgeOverlay() {
  if (window.__echobridgeOverlayReady) {
    return;
  }
  window.__echobridgeOverlayReady = true;

  const MESSAGE = {
    SUBTITLE_EVENT: "ECHOBRIDGE_SUBTITLE_EVENT",
    SESSION_STATE: "ECHOBRIDGE_SESSION_STATE",
    CLEAR_SUBTITLES: "ECHOBRIDGE_CLEAR_SUBTITLES"
  };

  const state = {
    running: false,
    partial: null,
    finals: []
  };

  const root = document.createElement("div");
  root.id = "echobridge-subtitle-root";
  root.className = "echobridge-hidden";
  root.innerHTML = `
    <div class="echobridge-panel" role="status" aria-live="polite">
      <div class="echobridge-row echobridge-partial" data-partial>
        <div class="echobridge-label">临时字幕</div>
        <p class="echobridge-text" data-partial-text></p>
        <div class="echobridge-source" data-partial-source></div>
      </div>
      <div class="echobridge-row" data-final>
        <div class="echobridge-label">定稿字幕</div>
        <p class="echobridge-text" data-final-text></p>
        <div class="echobridge-source" data-final-source></div>
      </div>
    </div>
  `;
  document.documentElement.appendChild(root);

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === MESSAGE.SUBTITLE_EVENT) {
      applySubtitle(message.event);
      render();
    }
    if (message?.type === MESSAGE.SESSION_STATE) {
      state.running = Boolean(message.running);
      render();
    }
    if (message?.type === MESSAGE.CLEAR_SUBTITLES) {
      state.partial = null;
      state.finals = [];
      render();
    }
  });

  function applySubtitle(event) {
    if (!event || event.type !== "subtitle") {
      return;
    }
    if (event.phase === "partial") {
      state.partial = {
        targetText: event.target_text || "",
        sourceText: event.source_text || ""
      };
    }
    if (event.phase === "final") {
      state.partial = null;
      state.finals.push({
        targetText: event.target_text || "",
        sourceText: event.source_text || ""
      });
      state.finals = state.finals.slice(-3);
    }
  }

  function render() {
    const latestFinal = state.finals[state.finals.length - 1] || null;
    const hasContent = Boolean(state.partial?.targetText || latestFinal?.targetText);
    root.classList.toggle("echobridge-hidden", !state.running && !hasContent);

    const partialRow = root.querySelector("[data-partial]");
    partialRow.classList.toggle("echobridge-hidden", !state.partial?.targetText);
    root.querySelector("[data-partial-text]").textContent = state.partial?.targetText || "";
    root.querySelector("[data-partial-source]").textContent = state.partial?.sourceText || "";

    const finalRow = root.querySelector("[data-final]");
    finalRow.classList.toggle("echobridge-hidden", !latestFinal?.targetText);
    root.querySelector("[data-final-text]").textContent = latestFinal?.targetText || "";
    root.querySelector("[data-final-source]").textContent = latestFinal?.sourceText || "";
  }
})();

