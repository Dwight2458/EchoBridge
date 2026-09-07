import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("manifest exposes required MV3 capabilities", async () => {
  const manifestPath = join(__dirname, "..", "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.type, "module");
  assert.ok(manifest.permissions.includes("tabCapture"));
  assert.ok(manifest.permissions.includes("offscreen"));
  assert.ok(manifest.host_permissions.includes("http://127.0.0.1:8765/*"));
  assert.match(manifest.content_security_policy.extension_pages, /ws:\/\/127\.0\.0\.1:8765/);
  assert.equal(manifest.action.default_popup, "popup/index.html");
});

test("popup exposes a separate close subtitles action", async () => {
  const popupPath = join(__dirname, "..", "popup", "index.html");
  const popupHtml = await readFile(popupPath, "utf8");

  assert.match(popupHtml, /id="clearSubtitles"/);
});

test("offscreen capture releases browser resources after a backend error", async () => {
  const offscreenPath = join(__dirname, "..", "offscreen", "offscreen.js");
  const source = await readFile(offscreenPath, "utf8");

  assert.match(
    source,
    /payload\.type === "error"\) \{\s*reportError\(payload\);\s*await stopCapture\(\);/,
  );
});

test("popup subscribes to live session state updates", async () => {
  const popupPath = join(__dirname, "..", "popup", "popup.js");
  const workerPath = join(__dirname, "..", "service-worker.js");
  const popupSource = await readFile(popupPath, "utf8");
  const workerSource = await readFile(workerPath, "utf8");

  assert.match(popupSource, /MESSAGE\.SESSION_UPDATED/);
  assert.match(workerSource, /type: MESSAGE\.SESSION_UPDATED/);
});
