import { BACKEND_HTTP, DEFAULT_PHRASE_WEIGHT, MESSAGE, SOURCE_LANGUAGES } from "../shared/constants.js";
import { getSessionErrorMessage } from "../shared/runtime-state.js";

const els = {
  serviceStatus: document.querySelector("#serviceStatus"),
  sessionBadge: document.querySelector("#sessionBadge"),
  sourceLanguage: document.querySelector("#sourceLanguage"),
  phraseText: document.querySelector("#phraseText"),
  phraseWeight: document.querySelector("#phraseWeight"),
  addPhrase: document.querySelector("#addPhrase"),
  phraseList: document.querySelector("#phraseList"),
  savePhrases: document.querySelector("#savePhrases"),
  startButton: document.querySelector("#startButton"),
  stopButton: document.querySelector("#stopButton"),
  clearSubtitles: document.querySelector("#clearSubtitles"),
  exportJsonl: document.querySelector("#exportJsonl"),
  exportSrt: document.querySelector("#exportSrt"),
  message: document.querySelector("#message")
};

let phrases = [];
let phraseId = null;
let running = false;

init();

async function init() {
  SOURCE_LANGUAGES.forEach((language) => {
    const option = document.createElement("option");
    option.value = language.code;
    option.textContent = language.label;
    els.sourceLanguage.appendChild(option);
  });

  const stored = await chrome.storage.local.get(["sourceLanguage", "phrases", "phraseId"]);
  els.sourceLanguage.value = stored.sourceLanguage || "auto";
  phrases = stored.phrases || [];
  phraseId = stored.phraseId || null;
  renderPhrases();
  bindEvents();
  await refreshStatus();
}

function bindEvents() {
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== MESSAGE.SESSION_UPDATED) {
      return;
    }
    applySession(message.session);
  });
  els.sourceLanguage.addEventListener("change", () => {
    chrome.storage.local.set({ sourceLanguage: els.sourceLanguage.value });
  });
  els.addPhrase.addEventListener("click", addPhrase);
  els.savePhrases.addEventListener("click", savePhrases);
  els.startButton.addEventListener("click", startSession);
  els.stopButton.addEventListener("click", stopSession);
  els.clearSubtitles.addEventListener("click", clearSubtitles);
  els.exportJsonl.addEventListener("click", () => exportHistory("jsonl"));
  els.exportSrt.addEventListener("click", () => exportHistory("srt"));
}

async function refreshStatus() {
  const response = await sendRuntime({ type: MESSAGE.POPUP_GET_STATUS });
  if (!response.ok) {
    setMessage(response.error || "状态读取失败。", true);
    return;
  }

  applySession(response.session, false);
  const sessionError = getSessionErrorMessage(response.session);

  const health = response.health?.ok ? response.health : await fetchPopupHealth();

  if (health?.ok) {
    els.serviceStatus.textContent = `本地服务已连接 · ${health.model}`;
  } else {
    els.serviceStatus.textContent = "本地服务未连接";
    setMessage("请先启动 127.0.0.1:8765 后端服务。", true);
  }

  if (sessionError) {
    setMessage(sessionError, true);
  }
}

async function fetchPopupHealth() {
  try {
    const response = await fetch(`${BACKEND_HTTP}/health`, { cache: "no-store" });
    if (!response.ok) {
      return { ok: false, error: await response.text() };
    }
    return await response.json();
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  }
}

function addPhrase() {
  const text = els.phraseText.value.trim();
  const weight = Number.parseInt(els.phraseWeight.value, 10) || DEFAULT_PHRASE_WEIGHT;
  if (!text) {
    setMessage("请输入热词。", true);
    return;
  }
  phrases = [...phrases.filter((phrase) => phrase.text !== text), { text, weight }];
  els.phraseText.value = "";
  els.phraseWeight.value = String(DEFAULT_PHRASE_WEIGHT);
  persistPhrases();
  renderPhrases();
}

async function savePhrases() {
  if (phrases.length === 0) {
    setMessage("至少添加一个热词后再同步。", true);
    return;
  }
  setBusy(true);
  const response = await sendRuntime({
    type: MESSAGE.POPUP_SAVE_PHRASES,
    phrases
  });
  setBusy(false);

  if (!response.ok) {
    setMessage(response.error || "热词同步失败。", true);
    return;
  }
  phraseId = response.phraseId;
  await chrome.storage.local.set({ phraseId });
  setMessage(`热词已同步：${response.count} 个。`);
}

async function startSession() {
  setBusy(true);
  const response = await sendRuntime({
    type: MESSAGE.POPUP_START,
    sourceLanguage: els.sourceLanguage.value,
    phraseId
  });
  setBusy(false);

  if (!response.ok) {
    setMessage(response.error || "启动失败。", true);
    return;
  }
  applySession(response.session);
}

async function stopSession() {
  const response = await sendRuntime({ type: MESSAGE.POPUP_STOP });
  if (!response.ok) {
    setMessage(response.error || "停止失败。", true);
    return;
  }
  running = false;
  renderSession();
  setMessage("字幕已停止。");
}

async function clearSubtitles() {
  const response = await sendRuntime({ type: MESSAGE.POPUP_CLEAR_SUBTITLES });
  if (!response.ok) {
    setMessage(response.error || "关闭字幕失败。", true);
    return;
  }
  setMessage("字幕已关闭。");
}

async function exportHistory(format) {
  const response = await sendRuntime({
    type: MESSAGE.POPUP_EXPORT_HISTORY,
    format
  });
  if (!response.ok) {
    setMessage(response.error || "导出失败。", true);
    return;
  }
  setMessage(`已创建 ${format.toUpperCase()} 导出。`);
}

function renderPhrases() {
  els.phraseList.textContent = "";
  for (const phrase of phrases) {
    const item = document.createElement("li");
    item.className = "phrase-item";
    item.innerHTML = `
      <span class="phrase-word"></span>
      <span class="phrase-weight"></span>
      <button class="remove-button" title="删除热词" type="button">×</button>
    `;
    item.querySelector(".phrase-word").textContent = phrase.text;
    item.querySelector(".phrase-weight").textContent = String(phrase.weight);
    item.querySelector("button").addEventListener("click", () => {
      phrases = phrases.filter((entry) => entry.text !== phrase.text);
      persistPhrases();
      renderPhrases();
    });
    els.phraseList.appendChild(item);
  }
}

function renderSession() {
  els.sessionBadge.textContent = running ? "运行中" : "待机";
  els.sessionBadge.classList.toggle("running", running);
  els.startButton.disabled = running;
  els.stopButton.disabled = !running;
}

function applySession(session, announce = true) {
  const wasRunning = running;
  running = Boolean(session?.running);
  renderSession();

  const sessionError = getSessionErrorMessage(session);
  if (sessionError) {
    setMessage(sessionError, true);
  } else if (announce && running && !wasRunning) {
    setMessage("字幕已开始。");
  }
}

function persistPhrases() {
  chrome.storage.local.set({ phrases });
}

function setBusy(isBusy) {
  els.startButton.disabled = isBusy || running;
  els.stopButton.disabled = isBusy || !running;
  els.savePhrases.disabled = isBusy;
}

function setMessage(message, isError = false) {
  els.message.textContent = message;
  els.message.classList.toggle("error", isError);
}

function sendRuntime(message) {
  return chrome.runtime.sendMessage(message);
}
