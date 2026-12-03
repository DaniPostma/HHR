'use strict';

function headerValue(headers, names) {
  if (!headers || typeof headers !== 'object') return null;
  const hasGet = typeof headers.get === 'function';
  for (const name of names) {
    let value = null;
    if (hasGet) {
      try { value = headers.get(name); } catch (_) { value = null; }
    } else {
      const target = String(name).toLowerCase();
      for (const [k, v] of Object.entries(headers)) {
        if (String(k).toLowerCase() === target) { value = v; break; }
      }
    }
    if (Array.isArray(value)) value = value[0];
    if (value != null && String(value).trim() !== '') return String(value).trim();
  }
  return null;
}

function parseCapacityHeaders(headers) {
  if (!headers || typeof headers !== 'object') return null;
  const remainingRaw = headerValue(headers, ['x-gateway-remaining', 'x-ratelimit-remaining-requests']);
  const limitRaw = headerValue(headers, ['x-gateway-limit', 'x-ratelimit-limit-requests']);
  const resetRaw = headerValue(headers, ['x-gateway-reset', 'x-ratelimit-reset-requests']);
  if (remainingRaw == null && limitRaw == null && resetRaw == null) return null;
  const remaining = Number(remainingRaw);
  const limit = Number(limitRaw);
  return {
    remaining: remainingRaw != null && Number.isFinite(remaining) ? remaining : null,
    limit: limitRaw != null && Number.isFinite(limit) ? limit : null,
    reset: resetRaw,
  };
}

let lastCapacityState = null;

function noteCapacity(capacity) {
  if (capacity) lastCapacityState = { ...capacity, seenAt: Date.now() };
}

function lastCapacity() {
  return lastCapacityState ? { ...lastCapacityState } : null;
}

function parseRetryAfterMs(headers, capMs = 10000) {
  const raw = headerValue(headers, ['retry-after']);
  if (raw == null) return null;
  let ms = null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    ms = seconds * 1000;
  } else {
    const when = Date.parse(raw);
    if (Number.isFinite(when)) ms = Math.max(0, when - Date.now());
  }
  if (ms == null) return null;
  return Math.min(Math.ceil(ms), capMs);
}

module.exports = {
  headerValue,
  parseCapacityHeaders,
  noteCapacity,
  lastCapacity,
  parseRetryAfterMs,
};
