import test from "node:test";
import assert from "node:assert/strict";

import {
  cacheHealthPayload,
  getSessionErrorMessage,
  getStartCapturePlan,
  normalizeSession,
  reconcileSessionWithOffscreenProbe,
  resolveHealthStatus
} from "../shared/runtime-state.js";

test("normalizeSession restores missing service worker state safely", () => {
  assert.deepEqual(normalizeSession({ running: true, tabId: 42, sourceLanguage: "ja" }), {
    running: true,
    tabId: 42,
    sourceLanguage: "ja",
    phraseId: null,
    lastError: null
  });

  assert.equal(normalizeSession({ running: true, tabId: "42" }).tabId, null);
});

test("getSessionErrorMessage restores the last backend failure for a reopened popup", () => {
  assert.equal(
    getSessionErrorMessage({ running: false, lastError: "Gummy 免费额度已用完。" }),
    "Gummy 免费额度已用完。"
  );
  assert.equal(getSessionErrorMessage({ running: true, lastError: "stale" }), null);
});

test("resolveHealthStatus prefers live backend health", () => {
  const health = resolveHealthStatus({
    liveHealth: {
      ok: true,
      service: "EchoBridge",
      model: "gummy-realtime-v1"
    },
    cachedHealth: null,
    now: 1000
  });

  assert.equal(health.ok, true);
  assert.equal(health.stale, false);
  assert.equal(health.model, "gummy-realtime-v1");
});

test("resolveHealthStatus uses recent cached health for transient popup probes", () => {
  const cachedHealth = cacheHealthPayload({
    ok: true,
    service: "EchoBridge",
    model: "gummy-realtime-v1"
  }, 1000);

  const health = resolveHealthStatus({
    liveHealth: { ok: false, error: "Failed to fetch" },
    cachedHealth,
    allowCached: true,
    now: 1500,
    ttlMs: 1000
  });

  assert.equal(health.ok, true);
  assert.equal(health.stale, true);
  assert.equal(health.last_error, "Failed to fetch");
});

test("resolveHealthStatus does not use cache when no active session allows it", () => {
  const cachedHealth = cacheHealthPayload({
    ok: true,
    service: "EchoBridge",
    model: "gummy-realtime-v1"
  }, 1000);

  const health = resolveHealthStatus({
    liveHealth: { ok: false, error: "Failed to fetch" },
    cachedHealth,
    now: 1500,
    ttlMs: 1000
  });

  assert.equal(health.ok, false);
  assert.equal(health.error, "Failed to fetch");
});

test("resolveHealthStatus reports disconnected after cache expires", () => {
  const cachedHealth = cacheHealthPayload({
    ok: true,
    service: "EchoBridge",
    model: "gummy-realtime-v1"
  }, 1000);

  const health = resolveHealthStatus({
    liveHealth: { ok: false, error: "Failed to fetch" },
    cachedHealth,
    allowCached: true,
    now: 3000,
    ttlMs: 1000
  });

  assert.equal(health.ok, false);
  assert.equal(health.error, "Failed to fetch");
});

test("reconcileSessionWithOffscreenProbe preserves running sessions after popup closes", () => {
  const session = normalizeSession({
    running: true,
    tabId: 42,
    sourceLanguage: "en"
  });

  assert.deepEqual(reconcileSessionWithOffscreenProbe(session, false), session);
});

test("reconcileSessionWithOffscreenProbe keeps explicit stopped sessions stopped", () => {
  const session = normalizeSession({
    running: false,
    tabId: 42,
    sourceLanguage: "en"
  });

  assert.deepEqual(reconcileSessionWithOffscreenProbe(session, true), session);
});

test("getStartCapturePlan reuses an already running session", () => {
  const session = normalizeSession({
    running: true,
    tabId: 42,
    sourceLanguage: "en"
  });

  assert.equal(getStartCapturePlan(session, 42, true), "reuse");
  assert.equal(getStartCapturePlan(session, 99, true), "reuse");
});

test("getStartCapturePlan releases stale offscreen capture before starting", () => {
  const session = normalizeSession({
    running: false,
    tabId: 42,
    sourceLanguage: "en"
  });

  assert.equal(getStartCapturePlan(session, 42, true), "restart");
});

test("getStartCapturePlan starts directly when no stream is active", () => {
  assert.equal(getStartCapturePlan(normalizeSession(), 42, false), "start");
});
