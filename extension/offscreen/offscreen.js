import { BACKEND_WS, MESSAGE } from "../shared/constants.js";

let audioContext = null;
let mediaStream = null;
let websocket = null;
let workletNode = null;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message)
    .then(sendResponse)
    .catch((error) => {
      reportError(error);
      sendResponse({ ok: false, error: error.message || String(error) });
    });
  return true;
});

async function handleMessage(message) {
  if (message?.type === MESSAGE.OFFSCREEN_START) {
    await startCapture(message);
    return { ok: true };
  }
  if (message?.type === MESSAGE.OFFSCREEN_STOP) {
    await stopCapture();
    return { ok: true };
  }
  return { ok: true };
}

async function startCapture({ streamId, sourceLanguage, phraseId, isTesting }) {
  console.log("[Offscreen] startCapture invoked. streamId:", streamId, "isTesting:", isTesting);
  await stopCapture();

  if (isTesting) {
    console.log("[Offscreen] Testing mode active. Mocking mediaStream...");
    const ctx = new AudioContext();
    const dest = ctx.createMediaStreamDestination();
    mediaStream = dest.stream;
  } else {
    console.log("[Offscreen] Normal mode. Calling getUserMedia...");
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: "tab",
          chromeMediaSourceId: streamId
        }
      },
      video: false
    });
  }
  console.log("[Offscreen] mediaStream obtained successfully.");

  console.log("[Offscreen] Connecting to WebSocket:", BACKEND_WS);
  websocket = new WebSocket(BACKEND_WS);
  websocket.binaryType = "arraybuffer";
  await waitForSocketOpen(websocket);
  console.log("[Offscreen] WebSocket connection open. Sending start frame...");
  websocket.send(JSON.stringify({
    type: "start",
    source_language: sourceLanguage || "auto",
    target_language: "zh",
    phrase_id: phraseId || null
  }));

  websocket.addEventListener("message", async (event) => {
    const payload = JSON.parse(event.data);
    if (payload.type === "subtitle") {
      chrome.runtime.sendMessage({ type: MESSAGE.SUBTITLE_EVENT, event: payload });
    } else if (payload.type === "error") {
      reportError(payload);
      await stopCapture();
    }
  });
  websocket.addEventListener("close", () => {
    chrome.runtime.sendMessage({ type: MESSAGE.OFFSCREEN_STATE, state: { running: false } });
  });
  websocket.addEventListener("error", () => {
    reportError({ message: "本地字幕 WebSocket 连接失败。" });
  });

  audioContext = new AudioContext();
  await audioContext.audioWorklet.addModule("pcm-worklet.js");
  const source = audioContext.createMediaStreamSource(mediaStream);

  source.connect(audioContext.destination);

  workletNode = new AudioWorkletNode(audioContext, "echobridge-pcm-worklet", {
    processorOptions: {
      targetSampleRate: 16000,
      frameSamples: 3200
    }
  });
  workletNode.port.onmessage = (event) => {
    if (websocket?.readyState === WebSocket.OPEN) {
      websocket.send(event.data);
    }
  };

  const silentTap = audioContext.createGain();
  silentTap.gain.value = 0;
  source.connect(workletNode).connect(silentTap).connect(audioContext.destination);

  chrome.runtime.sendMessage({ type: MESSAGE.OFFSCREEN_STATE, state: { running: true } });
}

async function stopCapture() {
  if (websocket?.readyState === WebSocket.OPEN) {
    websocket.send(JSON.stringify({ type: "stop" }));
  }
  websocket?.close();
  websocket = null;

  workletNode?.disconnect();
  workletNode = null;

  mediaStream?.getTracks().forEach((track) => track.stop());
  mediaStream = null;

  if (audioContext) {
    await audioContext.close().catch(() => undefined);
    audioContext = null;
  }

  chrome.runtime.sendMessage({ type: MESSAGE.OFFSCREEN_STATE, state: { running: false } });
}

function waitForSocketOpen(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("连接本地字幕服务超时。")), 5000);
    socket.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("无法连接本地字幕服务。"));
    }, { once: true });
  });
}

function reportError(error) {
  chrome.runtime.sendMessage({
    type: MESSAGE.OFFSCREEN_ERROR,
    error: {
      message: error?.message || String(error),
      code: error?.code || "offscreen_error"
    }
  });
}
