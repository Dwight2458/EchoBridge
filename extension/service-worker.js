import { BACKEND_HTTP, MESSAGE } from "./shared/constants.js";
import { makeExportFilename } from "./shared/subtitle-state.js";

const OFFSCREEN_URL = "offscreen/offscreen.html";

let activeSession = {
  running: false,
  tabId: null,
  sourceLanguage: "auto",
  phraseId: null,
  lastError: null
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((error) => {
      console.error("[EchoBridge]", error);
      sendResponse({ ok: false, error: error.message || String(error) });
    });
  return true;
});

async function handleMessage(message, sender) {
  switch (message?.type) {
    case MESSAGE.POPUP_GET_STATUS:
      return getStatus();
    case MESSAGE.POPUP_START:
      return startSession(message);
    case MESSAGE.POPUP_STOP:
      return stopSession();
    case MESSAGE.POPUP_SAVE_PHRASES:
      return savePhrases(message.phrases || []);
    case MESSAGE.POPUP_EXPORT_HISTORY:
      return exportHistory(message.format || "jsonl");
    case MESSAGE.SUBTITLE_EVENT:
      return relaySubtitle(message.event);
    case MESSAGE.OFFSCREEN_STATE:
      return updateOffscreenState(message.state);
    case MESSAGE.OFFSCREEN_ERROR:
      return handleOffscreenError(message.error);
    default:
      return { ok: true };
  }
}

async function getStatus() {
  const health = await fetchHealth();
  return {
    ok: true,
    health,
    session: activeSession
  };
}

async function startSession(message) {
  const tab = await getActiveTab();
  if (!tab?.id) {
    throw new Error("没有找到当前标签页。");
  }

  await ensureContentScript(tab.id);
  await ensureOffscreenDocument();

  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  activeSession = {
    running: true,
    tabId: tab.id,
    sourceLanguage: message.sourceLanguage || "auto",
    phraseId: message.phraseId || null,
    lastError: null
  };

  await chrome.runtime.sendMessage({
    type: MESSAGE.OFFSCREEN_START,
    streamId,
    sourceLanguage: activeSession.sourceLanguage,
    phraseId: activeSession.phraseId
  });

  await sendToTab(tab.id, {
    type: MESSAGE.SESSION_STATE,
    running: true,
    sourceLanguage: activeSession.sourceLanguage
  });

  return { ok: true, session: activeSession };
}

async function stopSession() {
  await chrome.runtime.sendMessage({ type: MESSAGE.OFFSCREEN_STOP }).catch(() => undefined);
  if (activeSession.tabId) {
    await sendToTab(activeSession.tabId, {
      type: MESSAGE.SESSION_STATE,
      running: false,
      sourceLanguage: activeSession.sourceLanguage
    });
  }
  activeSession = { ...activeSession, running: false };
  return { ok: true, session: activeSession };
}

async function savePhrases(phrases) {
  const response = await fetch(`${BACKEND_HTTP}/v1/phrases`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phrases })
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }
  const payload = await response.json();
  activeSession = { ...activeSession, phraseId: payload.phrase_id };
  return { ok: true, phraseId: payload.phrase_id, count: payload.count };
}

async function exportHistory(format) {
  const response = await fetch(`${BACKEND_HTTP}/v1/history/export?format=${encodeURIComponent(format)}`);
  if (!response.ok) {
    throw new Error(await response.text());
  }
  const text = await response.text();
  const mime = format === "srt" ? "application/x-subrip" : "application/x-ndjson";
  const url = `data:${mime};charset=utf-8,${encodeURIComponent(text)}`;
  const downloadId = await chrome.downloads.download({
    url,
    filename: makeExportFilename(format),
    saveAs: true
  });
  return { ok: true, downloadId };
}

async function relaySubtitle(event) {
  if (!event || !activeSession.tabId) {
    return { ok: false };
  }
  await sendToTab(activeSession.tabId, {
    type: MESSAGE.SUBTITLE_EVENT,
    event
  });
  return { ok: true };
}

async function updateOffscreenState(state) {
  if (typeof state?.running === "boolean") {
    activeSession = { ...activeSession, running: state.running };
  }
  return { ok: true, session: activeSession };
}

async function handleOffscreenError(error) {
  activeSession = {
    ...activeSession,
    running: false,
    lastError: error?.message || String(error)
  };
  if (activeSession.tabId) {
    await sendToTab(activeSession.tabId, {
      type: MESSAGE.SESSION_STATE,
      running: false,
      error: activeSession.lastError
    });
  }
  return { ok: true };
}

async function fetchHealth() {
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

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
}

async function ensureContentScript(tabId) {
  await chrome.scripting.insertCSS({
    target: { tabId },
    files: ["content/subtitle-overlay.css"]
  }).catch(() => undefined);
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/subtitle-overlay.js"]
  }).catch(() => undefined);
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    return;
  }
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ["USER_MEDIA", "AUDIO_PLAYBACK"],
    justification: "Capture current tab audio, preserve playback, and stream PCM to the local EchoBridge backend."
  });
}

async function hasOffscreenDocument() {
  if (!chrome.runtime.getContexts) {
    return false;
  }
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
  });
  return contexts.length > 0;
}

async function sendToTab(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message).catch(() => undefined);
}
