'use strict';

// router.js (A8, SPEC-161) — model routing with measurement.
//
// Contract: createRouter() -> { route(taskKind) -> tierId, record({tier,
// latencyMs, success}), report() -> per-tier {requests, successRate,
// avgLatencyMs} }. Defaults route every task kind to DXN1-base (the anonymous
// free route). The measurement store is what makes any FUTURE tier
// differentiation honest: reroute a kind only when report() shows the
// alternative tier actually measures better (message(1) S3C — measure, do not
// assume). report()/stats also feed /health and status capacity segments
// (SPEC-153 A18).
//
// Pure module: zero deps, no timers. Stats persist synchronously (atomic
// tmp+rename) to <dataDir>/router.json on every record(); all IO is
// best-effort and never throws — routing must stay non-fatal.

const fs = require('fs');
const path = require('path');

const FILE_VERSION = 1;
const DEFAULT_TIER = 'DXN1-base';
const KNOWN_KINDS = Object.freeze(['explore', 'codegen', 'architecture', 'verify']);
const DEFAULT_ROUTES = Object.freeze({
  explore: DEFAULT_TIER,
  codegen: DEFAULT_TIER,
  architecture: DEFAULT_TIER,
  verify: DEFAULT_TIER,
});

const MAX_TIER_KEY = 64;
const MAX_TIERS = 64;
const MAX_LATENCY_MS = 60 * 60 * 1000; // clamp insane values, keep the store sane

function sanitizeTierKey(value) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, MAX_TIER_KEY);
}

function sanitizeLatency(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, MAX_LATENCY_MS);
}

function emptyEntry(now) {
  return {
    requests: 0,
    successes: 0,
    failures: 0,
    totalLatencyMs: 0,
    maxLatencyMs: 0,
    updatedAt: now,
  };
}

function createRouter(options) {
  const opts = options && typeof options === 'object' ? options : {};

  // Optional per-kind overrides over DEFAULT_ROUTES. Validated string values
  // only; anything else falls back to the default tier. Starts empty — the
  // shipped behavior is "everything to DXN1-base".
  const routes = {};
  if (opts.routes && typeof opts.routes === 'object') {
    for (const kind of Object.keys(opts.routes)) {
      const tier = sanitizeTierKey(opts.routes[kind]);
      if (tier) routes[sanitizeTierKey(kind)] = tier;
    }
  }

  const dataDir = typeof opts.dataDir === 'string' && opts.dataDir.trim()
    ? opts.dataDir
    : null;
  const file = dataDir ? path.join(dataDir, 'router.json') : null;

  // tier key -> aggregate entry (see emptyEntry). Loaded from disk once,
  // updated in memory, flushed on record().
  const tiers = new Map();
  let loadError = null;

  function sanitizeEntry(raw, now) {
    if (!raw || typeof raw !== 'object') return null;
    const requests = Math.max(0, Math.floor(Number(raw.requests) || 0));
    if (!requests) return null;
    const successes = Math.min(requests, Math.max(0, Math.floor(Number(raw.successes) || 0)));
    const entry = emptyEntry(now);
    entry.requests = requests;
    entry.successes = successes;
    entry.failures = requests - successes;
    entry.totalLatencyMs = sanitizeLatency(raw.totalLatencyMs);
    entry.maxLatencyMs = sanitizeLatency(raw.maxLatencyMs);
    entry.updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : now;
    return entry;
  }

  function load() {
    if (!file) return;
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      if (err && err.code !== 'ENOENT') loadError = err.message;
      return; // missing or unreadable store: start fresh, silently
    }
    if (!raw || typeof raw !== 'object' || raw.version !== FILE_VERSION) return;
    const stored = raw.tiers && typeof raw.tiers === 'object' ? raw.tiers : {};
    for (const key of Object.keys(stored).slice(0, MAX_TIERS)) {
      const tier = sanitizeTierKey(key);
      if (!tier) continue;
      const entry = sanitizeEntry(stored[key], Date.now());
      if (entry) tiers.set(tier, entry);
    }
  }

  function persist() {
    if (!file) return;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const out = { version: FILE_VERSION, updatedAt: Date.now(), tiers: {} };
      for (const [tier, entry] of tiers) out.tiers[tier] = entry;
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(out), 'utf8');
      fs.renameSync(tmp, file); // atomic on POSIX and Windows
    } catch (err) {
      // Telemetry must never break routing or the agent loop.
    }
  }

  function route(taskKind) {
    const kind = sanitizeTierKey(taskKind);
    if (routes[kind]) return routes[kind];
    if (KNOWN_KINDS.includes(kind)) return DEFAULT_ROUTES[kind] || DEFAULT_TIER;
    // Unknown kinds (callers may pass 'plan', 'repair', ...) ride the free route too.
    return DEFAULT_TIER;
  }

  function record(event) {
    const ev = event && typeof event === 'object' ? event : {};
    const tier = sanitizeTierKey(ev.tier) || DEFAULT_TIER;
    const latency = sanitizeLatency(ev.latencyMs);
    const success = ev.success === true;
    const now = Date.now();

    let entry = tiers.get(tier);
    if (!entry) {
      if (tiers.size >= MAX_TIERS) {
        // Evict the least-used tier to keep the store bounded.
        let victim = null;
        for (const [key, val] of tiers) {
          if (!victim || val.requests < tiers.get(victim).requests) victim = key;
        }
        if (victim) tiers.delete(victim);
      }
      entry = emptyEntry(now);
      tiers.set(tier, entry);
    }

    entry.requests += 1;
    if (success) entry.successes += 1;
    else entry.failures += 1;
    entry.totalLatencyMs += latency;
    if (latency > entry.maxLatencyMs) entry.maxLatencyMs = latency;
    entry.updatedAt = now;

    persist();
    return entry.requests;
  }

  function report() {
    const out = {};
    for (const [tier, entry] of tiers) {
      out[tier] = {
        requests: entry.requests,
        successes: entry.successes,
        failures: entry.failures,
        successRate: entry.requests
          ? Math.round((entry.successes / entry.requests) * 10000) / 10000
          : 0,
        avgLatencyMs: entry.requests
          ? Math.round(entry.totalLatencyMs / entry.requests)
          : 0,
        maxLatencyMs: entry.maxLatencyMs,
        updatedAt: entry.updatedAt,
      };
    }
    return out;
  }

  load();

  return {
    route,
    record,
    report,
    file,
    loadError: () => loadError,
    defaultTier: DEFAULT_TIER,
  };
}

function classifyTask(prompt) {
  const s = String(prompt || '').toLowerCase();
  if (/race|deadlock|concurrency|architecture|refactor\s+all/.test(s)) return 'heavy';
  if (/boilerplate|getter|setter|rename|format|typo/.test(s)) return 'boilerplate';
  return 'patch';
}

function selectTier(prompt, retryCount = 0) {
  if (retryCount >= 2) return 'heavy';
  const kind = classifyTask(prompt);
  return kind === 'heavy' ? 'heavy' : 'fast';
}

module.exports = { createRouter, DEFAULT_TIER, DEFAULT_ROUTES, KNOWN_KINDS, classifyTask, selectTier };
