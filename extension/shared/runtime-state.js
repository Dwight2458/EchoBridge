export const DEFAULT_SESSION = Object.freeze({
  running: false,
  tabId: null,
  sourceLanguage: "auto",
  phraseId: null,
  lastError: null
});

export const HEALTH_CACHE_TTL_MS = 5 * 60 * 1000;

export function normalizeSession(session) {
  return {
    ...DEFAULT_SESSION,
    ...(session || {}),
    running: Boolean(session?.running),
    tabId: Number.isInteger(session?.tabId) ? session.tabId : null,
    phraseId: session?.phraseId || null,
    lastError: session?.lastError || null
  };
}

export function reconcileSessionWithOffscreenProbe(session, hasOffscreenDocument) {
  return normalizeSession(session);
}

export function getSessionErrorMessage(session) {
  const normalized = normalizeSession(session);
  return !normalized.running && normalized.lastError ? normalized.lastError : null;
}

export function getStartCapturePlan(session, activeTabId, hasOffscreenDocument) {
  const normalized = normalizeSession(session);
  if (normalized.running) {
    return "reuse";
  }
  if (hasOffscreenDocument) {
    return "restart";
  }
  return "start";
}

export function cacheHealthPayload(health, checkedAt = Date.now()) {
  if (!health?.ok) {
    return null;
  }
  return {
    ...health,
    checkedAt
  };
}

export function resolveHealthStatus({
  liveHealth,
  cachedHealth,
  allowCached = false,
  now = Date.now(),
  ttlMs = HEALTH_CACHE_TTL_MS
}) {
  if (liveHealth?.ok) {
    return {
      ...liveHealth,
      stale: false
    };
  }

  if (allowCached && cachedHealth?.ok && Number.isFinite(cachedHealth.checkedAt)) {
    const ageMs = now - cachedHealth.checkedAt;
    if (ageMs >= 0 && ageMs <= ttlMs) {
      const { checkedAt, ...health } = cachedHealth;
      return {
        ...health,
        stale: true,
        last_error: liveHealth?.error || null
      };
    }
  }

  return liveHealth || {
    ok: false,
    error: "Unable to read backend health."
  };
}
