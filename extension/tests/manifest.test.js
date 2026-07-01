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
