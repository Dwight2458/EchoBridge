import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { chromium } from "playwright";

const __dirname = dirname(fileURLToPath(import.meta.url));
const extensionPath = join(__dirname, "..");
const pythonPath = "C:\\Users\\24582\\Projects\\EchoBridge\\.venv\\Scripts\\python.exe";

test("EchoBridge End-to-End Test Suite", async (t) => {
  console.log("[E2E] Starting FastAPI Mock Backend...");
  const backend = spawn(pythonPath, [
    "-m",
    "uvicorn",
    "echobridge.app:app",
    "--app-dir",
    join(__dirname, "../../backend"),
    "--host",
    "127.0.0.1",
    "--port",
    "8765"
  ], {
    env: { ...process.env, ECHOBRIDGE_MOCK_GUMMY: "1" }
  });

  // Pipe stdout and stderr to console for debugging
  backend.stdout.on("data", (data) => console.log(`[Backend Log] ${data.toString().trim()}`));
  backend.stderr.on("data", (data) => console.error(`[Backend Err] ${data.toString().trim()}`));

  // Wait for backend healthcheck to be green
  await t.test("Backend health check", async () => {
    for (let i = 0; i < 20; i++) {
      try {
        const res = await fetch("http://127.0.0.1:8765/health");
        if (res.ok) {
          console.log("[E2E] Backend ready!");
          return;
        }
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error("Backend failed to start in time.");
  });

  console.log("[E2E] Launching browser...");
  const context = await chromium.launchPersistentContext("", {
    headless: false,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream"
    ]
  });

  // Set up console and error logging from the browser context
  context.on("console", (msg) => {
    console.log(`[Browser Console] [${msg.type()}] ${msg.text()}`);
  });
  context.on("pageerror", (err) => {
    console.error(`[Browser PageError] ${err.stack || err.message}`);
  });

  // Set up service worker logging
  context.on("serviceworker", (worker) => {
    console.log(`[E2E SW Registered] ${worker.url()}`);
    worker.on("console", (msg) => console.log(`[SW Console] [${msg.type()}] ${msg.text()}`));
  });
  for (const worker of context.serviceWorkers()) {
    console.log(`[E2E SW Active] ${worker.url()}`);
    worker.on("console", (msg) => console.log(`[SW Console] [${msg.type()}] ${msg.text()}`));
  }

  try {
    // Find extension ID
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent("serviceworker");
    }
    const extensionId = serviceWorker.url().split("/")[2];
    console.log(`[E2E] Loaded extension with ID: ${extensionId}`);

    // Open a tab to overlay subtitles on
    const targetPage = await context.newPage();
    await targetPage.goto("https://www.bilibili.com/video/BV1xx411c7m9");
    await targetPage.waitForLoadState("domcontentloaded");

    // Open popup
    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup/index.html`);
    await popupPage.waitForLoadState("domcontentloaded");

    // Set testing flag in storage so the extension knows to mock tab capture APIs
    await popupPage.evaluate(() => chrome.storage.local.set({ isTesting: true }));

    // 1. Verify connection status
    await t.test("Verify popup status shows connected", async () => {
      const statusEl = popupPage.locator("#serviceStatus");
      await popupPage.waitForTimeout(1000); // Wait for popup to fetch health
      const statusText = await statusEl.innerText();
      assert.ok(statusText.includes("本地服务已连接"), `Expected connection status, got: ${statusText}`);
    });

    // 2. Phrase addition and synchronization
    await t.test("Verify hot word phrase synchronization", async () => {
      await popupPage.fill("#phraseText", "EchoBridgeTest");
      await popupPage.fill("#phraseWeight", "80");
      await popupPage.click("#addPhrase");

      // Verify it was added to list
      const phraseWord = popupPage.locator(".phrase-word");
      assert.equal(await phraseWord.innerText(), "EchoBridgeTest");

      // Click sync
      await popupPage.click("#savePhrases");
      const msgEl = popupPage.locator("#message");
      await popupPage.waitForFunction(
        (el) => el.innerText.includes("热词已同步"),
        await msgEl.elementHandle()
      );
      const msgText = await msgEl.innerText();
      assert.ok(msgText.includes("热词已同步"), `Expected sync success message, got: ${msgText}`);
    });

    // 3. Start subtitle session
    await t.test("Verify start subtitle session", async () => {
      await popupPage.selectOption("#sourceLanguage", "en");
      // Bring targetPage to the front so it becomes the active tab queried by the service worker
      await targetPage.bringToFront();
      await popupPage.click("#startButton");

      const msgEl = popupPage.locator("#message");
      await popupPage.waitForFunction(
        (el) => el.innerText.includes("字幕已开始") || el.innerText.includes("失败"),
        await msgEl.elementHandle()
      );
      const msgText = await msgEl.innerText();
      assert.ok(!msgText.includes("失败"), `Expected start success, but got: ${msgText}`);
      
      const badgeEl = popupPage.locator("#sessionBadge");
      assert.equal(await badgeEl.innerText(), "运行中");
    });

    // 4. Verify subtitle overlays in targetPage
    await t.test("Verify subtitle overlay rendering in the tab", async () => {
      await targetPage.bringToFront();
      const rootOverlay = targetPage.locator("#echobridge-subtitle-root");
      await rootOverlay.waitFor({ state: "attached", timeout: 8000 });

      // Wait for partial subtitle
      const partialText = targetPage.locator("[data-partial-text]");
      await targetPage.waitForFunction(
        (el) => el.innerText !== "",
        await partialText.elementHandle(),
        { timeout: 8000 }
      );
      assert.equal(await partialText.innerText(), "欢迎来到 EchoBridge 端到端测试");

      // Wait for final subtitle
      const finalText = targetPage.locator("[data-final-text]");
      await targetPage.waitForFunction(
        (el) => el.innerText !== "",
        await finalText.elementHandle(),
        { timeout: 8000 }
      );
      assert.equal(await finalText.innerText(), "欢迎来到 EchoBridge 端到端测试。");
    });

    // 5. Stop subtitle session
    await t.test("Verify stop subtitle session", async () => {
      await popupPage.bringToFront();
      await popupPage.click("#stopButton");

      const msgEl = popupPage.locator("#message");
      await popupPage.waitForFunction(
        (el) => el.innerText.includes("字幕已停止"),
        await msgEl.elementHandle()
      );
      
      const badgeEl = popupPage.locator("#sessionBadge");
      assert.equal(await badgeEl.innerText(), "待机");
    });

    // 6. Close subtitles and check overlay visibility
    await t.test("Verify clear/close subtitles overlay", async () => {
      await popupPage.click("#clearSubtitles");
      const msgEl = popupPage.locator("#message");
      await popupPage.waitForFunction(
        (el) => el.innerText.includes("字幕已关闭"),
        await msgEl.elementHandle()
      );

      await targetPage.bringToFront();
      const rootOverlay = targetPage.locator("#echobridge-subtitle-root");
      const isHidden = await rootOverlay.evaluate((el) => el.classList.contains("echobridge-hidden"));
      assert.ok(isHidden, "Subtitle overlay should be hidden after closing");
    });

  } finally {
    console.log("[E2E] Cleaning up browser context...");
    await context.close();
    console.log("[E2E] Terminating FastAPI backend...");
    backend.kill();
  }
});
