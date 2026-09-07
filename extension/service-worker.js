import { BACKEND_HTTP, MESSAGE } from "./shared/constants.js";
import {
  DEFAULT_SESSION,
  cacheHealthPayload,
  getStartCapturePlan,
  normalizeSession,
  reconcileSessionWithOffscreenProbe,
  resolveHealthStatus
} from "./shared/runtime-state.js";
import { makeExportFilename } from "./shared/subtitle-state.js";

const OFFSCREEN_URL = "offscreen/offscreen.html";
const STORAGE_KEYS = Object.freeze({
  session: "echobridge.session",
  health: "echobridge.health"
});

let activeSession = { ...DEFAULT_SESSION };
let stateReady = restoreState().catch((error) => {
  console.warn("[EchoBridge] Failed to restore extension state.", error);
});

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
  await stateReady;
  switch (message?.type) {
    case MESSAGE.POPUP_GET_STATUS:
      return getStatus();
    case MESSAGE.POPUP_START:
      return startSession(message);
    case MESSAGE.POPUP_STOP:
      return stopSession();
    case MESSAGE.POPUP_CLEAR_SUBTITLES:
      return clearSubtitles();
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
  await reconcileSessionWithOffscreen();
  const liveHealth = await fetchHealth();
  if (liveHealth.ok) {
    await persistHealth(liveHealth);
  }
  const health = resolveHealthStatus({
    liveHealth,
    cachedHealth: await readStoredHealth(),
    allowCached: activeSession.running
  });
  return {
    ok: true,
    health,
    session: activeSession
  };
}

async function startSession(message) {
  console.log("[SW] startSession invoked. Finding active tab...");
  const tab = await getActiveTab();
  if (!tab?.id) {
    console.error("[SW] No active tab found!");
    throw new Error("没有找到当前标签页。");
  }
  console.log("[SW] Selected tab for capture:", tab.id, tab.url);

  console.log("[SW] Injecting content script...");
  await ensureContentScript(tab.id);
  const hasOffscreen = await hasOffscreenDocument();
  const startPlan = getStartCapturePlan(activeSession, tab.id, hasOffscreen);
  console.log("[SW] startPlan:", startPlan, "hasOffscreen:", hasOffscreen);

  if (startPlan === "reuse") {
    const tabId = activeSession.tabId || tab.id;
    console.log("[SW] Reusing active session on tab:", tabId);
    await sendToTab(tabId, {
      type: MESSAGE.SESSION_STATE,
      running: true,
      sourceLanguage: activeSession.sourceLanguage
    });
    return { ok: true, session: activeSession, reused: true };
  }

  if (startPlan === "restart") {
    console.log("[SW] Restarting offscreen capture...");
    await stopOffscreenCapture();
  }

  console.log("[SW] Creating offscreen document...");
  await ensureOffscreenDocument();

  let streamId;
  const stored = await chrome.storage.local.get(["isTesting"]);
  if (stored.isTesting) {
    console.log("[SW] Testing mode active, using mock-stream-id");
    streamId = "mock-stream-id";
  } else {
    console.log("[SW] Normal mode active, calling chrome.tabCapture.getMediaStreamId");
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  }
  console.log("[SW] streamId obtained:", streamId);
  const nextSession = normalizeSession({
    running: true,
    tabId: tab.id,
    sourceLanguage: message.sourceLanguage || "auto",
    phraseId: message.phraseId || null,
    lastError: null
  });

  await setActiveSession(nextSession);

  console.log("[SW] Sending OFFSCREEN_START message...");
  const offscreenResponse = await chrome.runtime.sendMessage({
    type: MESSAGE.OFFSCREEN_START,
    streamId,
    sourceLanguage: nextSession.sourceLanguage,
    phraseId: nextSession.phraseId,
    isTesting: stored.isTesting
  }).catch((err) => {
    console.error("[SW] Failed to send OFFSCREEN_START:", err);
    return { ok: false, error: err.message };
  });
  console.log("[SW] OFFSCREEN_START response:", offscreenResponse);

  if (!offscreenResponse?.ok) {
    const errorMessage = offscreenResponse?.error || "字幕采集启动失败。";
    await setActiveSession({ running: false, lastError: errorMessage });
    throw new Error(errorMessage);
  }

  if (!activeSession.running) {
    return {
      ok: false,
      error: activeSession.lastError || "字幕会话启动后立即终止。",
      session: activeSession
    };
  }

  console.log("[SW] Relaying SESSION_STATE to tab:", tab.id);
  await sendToTab(tab.id, {
    type: MESSAGE.SESSION_STATE,
    running: true,
    sourceLanguage: nextSession.sourceLanguage
  });

  return { ok: true, session: activeSession };
}

async function stopSession() {
  await stopOffscreenCapture();
  if (activeSession.tabId) {
    await sendToTab(activeSession.tabId, {
      type: MESSAGE.SESSION_STATE,
      running: false,
      sourceLanguage: activeSession.sourceLanguage
    });
  }
  await setActiveSession({ running: false });
  return { ok: true, session: activeSession };
}

async function stopOffscreenCapture() {
  await chrome.runtime.sendMessage({ type: MESSAGE.OFFSCREEN_STOP }).catch(() => undefined);
}

async function clearSubtitles() {
  const tabId = activeSession.tabId || (await getActiveTab())?.id;
  if (tabId) {
    await ensureContentScript(tabId);
    await sendToTab(tabId, { type: MESSAGE.CLEAR_SUBTITLES });
  }
  return { ok: true };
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
  await setActiveSession({ phraseId: payload.phrase_id });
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
    await setActiveSession({ running: state.running });
  }
  return { ok: true, session: activeSession };
}

async function handleOffscreenError(error) {
  await setActiveSession({
    running: false,
    lastError: error?.message || String(error)
  });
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

async function restoreState() {
  const stored = await chrome.storage.session.get([STORAGE_KEYS.session]).catch(() => ({}));
  activeSession = normalizeSession(stored[STORAGE_KEYS.session]);
}

async function setActiveSession(patch) {
  activeSession = normalizeSession({
    ...activeSession,
    ...patch
  });
  await chrome.storage.session.set({ [STORAGE_KEYS.session]: activeSession }).catch(() => undefined);
  await chrome.runtime.sendMessage({
    type: MESSAGE.SESSION_UPDATED,
    session: activeSession
  }).catch(() => undefined);
}

async function reconcileSessionWithOffscreen() {
  activeSession = reconcileSessionWithOffscreenProbe(activeSession, await hasOffscreenDocument());
}

async function persistHealth(health) {
  const cached = cacheHealthPayload(health);
  if (cached) {
    await chrome.storage.session.set({ [STORAGE_KEYS.health]: cached }).catch(() => undefined);
  }
}

async function readStoredHealth() {
  const stored = await chrome.storage.session.get([STORAGE_KEYS.health]).catch(() => ({}));
  return stored[STORAGE_KEYS.health] || null;
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true });
  const webTab = tabs.find((t) => t.url && (t.url.startsWith("http://") || t.url.startsWith("https://")));
  if (webTab) {
    return webTab;
  }
  const allTabs = await chrome.tabs.query({});
  const anyWebTab = allTabs.find((t) => t.url && (t.url.startsWith("http://") || t.url.startsWith("https://")));
  if (anyWebTab) {
    return anyWebTab;
  }
  const currentTabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return currentTabs[0];
}

async function ensureContentScript(tabId) {
  console.log("[SW] ensureContentScript executing script/CSS injection for tab:", tabId);
  await chrome.scripting.insertCSS({
    target: { tabId },
    files: ["content/subtitle-overlay.css"]
  }).catch((err) => console.error("[SW] insertCSS failed:", err));
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/subtitle-overlay.js"]
  }).catch((err) => console.error("[SW] executeScript failed:", err));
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
