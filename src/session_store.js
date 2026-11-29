'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const VERSION = 1;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_SESSIONS = 100;
const MAX_MESSAGES = 160;
const MAX_TEXT = 48 * 1024;
const MAX_THINKING = 32 * 1024;
const SAVE_DEBOUNCE_MS = 350;
const SAVE_CHECKPOINT_MS = 3000;
// 1.5.0: workflow checkpoints (see workflow.js) live in a sibling file next to
// sessions.json so long-running workflows survive a restart.
const MAX_CHECKPOINTS = 25;
const MAX_CHECKPOINT_FILE_BYTES = 4 * 1024 * 1024;
const MAX_CHECKPOINT_DATA_BYTES = 512 * 1024;
const CHECKPOINT_DEBOUNCE_MS = 400;
// 1.5.3 (SPEC-153 A12): taskgraph + evidence persistence beside sessions and
// session branching/rewind. Both collections reuse the checkpoint durability
// model: debounced writes, JSON-sanitized payloads, byte budgets, atomic
// renames, best-effort IO that can never crash the TUI.
const MAX_TASKGRAPHS = 50;
const MAX_TASKGRAPH_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TASKGRAPH_DATA_BYTES = 512 * 1024;
const MAX_EVIDENCE = 200;
const MAX_EVIDENCE_FILE_BYTES = 4 * 1024 * 1024;
const MAX_EVIDENCE_DATA_BYTES = 512 * 1024;
// A fork created through the store is kept alive across the next debounced
// snapshot saves of callers that have not adopted it yet (A15's /fork wiring).
// TTL and count bounded, so a fork the caller deliberately dropped is never
// resurrected forever.
const MANAGED_FORK_LIMIT = 25;
const MANAGED_FORK_TTL_MS = 30 * 1000;

function cleanString(value, limit) {
  if (typeof value !== 'string') return '';
  return value.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '').slice(0, limit);
}

function normalizeMessage(message) {
  if (!message || typeof message !== 'object') return null;
  const allowedRoles = new Set(['user', 'assistant', 'system', 'tool', 'activity']);
  if (!allowedRoles.has(message.role) || typeof message.text !== 'string') return null;
  const result = { role: message.role, text: cleanString(message.text, MAX_TEXT) };
  if (typeof message.output === 'string') result.output = cleanString(message.output, MAX_TEXT);
  // 1.4.0: assistant messages may carry streamed model reasoning. Persist it
  // additively; sessions saved before 1.4.0 have no such field and load
  // exactly as before.
  if (typeof message.thinking === 'string' && message.thinking) {
    result.thinking = cleanString(message.thinking, MAX_THINKING);
  }
  if (typeof message.label === 'string') result.label = cleanString(message.label, 200);
  if (typeof message.toolId === 'string') result.toolId = cleanString(message.toolId, 200);
  if (['running', 'success', 'failed', 'denied', 'stopped'].includes(message.status)) result.status = message.status;
  if (typeof message.summary === 'string') result.summary = cleanString(message.summary, 1200);
  if (typeof message.collapsed === 'boolean') result.collapsed = message.collapsed;
  if (Number.isFinite(message.startedAt)) result.startedAt = Math.max(0, Number(message.startedAt));
  if (Number.isFinite(message.durationMs)) result.durationMs = Math.max(0, Number(message.durationMs));
  return result;
}

function normalizeUsage(usage) {
  const source = usage && typeof usage === 'object' && !Array.isArray(usage) ? usage : {};
  const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
  return {
    inputTokens: count(source.inputTokens),
    outputTokens: count(source.outputTokens),
    cacheReadTokens: count(source.cacheReadTokens),
    predictedTokens: count(source.predictedTokens),
    rejectedPredictedTokens: count(source.rejectedPredictedTokens),
    predictionMetricsComplete: source.predictionMetricsComplete === true,
  };
}

// 1.5.2: short single-line preview of the most recent user or assistant
// message, persisted per session for sidebar listings. Newest message with
// content wins; ANSI escapes are stripped and whitespace collapsed to one
// line, clipped to ~80 chars. Sessions saved before 1.5.2 simply load
// without the field until their next save — purely additive.
function lastMessagePreview(messages) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || (message.role !== 'user' && message.role !== 'assistant')) continue;
    const source = typeof message.text === 'string' && message.text.trim()
      ? message.text
      : (typeof message.output === 'string' && message.output.trim() ? message.output : '');
    if (!source) continue;
    const preview = cleanString(source.replace(/\s+/g, ' '), 80).trim();
    if (preview) return preview;
  }
  return '';
}

function normalizeSession(session) {
  if (!session || typeof session !== 'object' || typeof session.id !== 'string') return null;
  const id = cleanString(session.id, 100);
  if (!id) return null;
  const messages = Array.isArray(session.messages)
    ? session.messages.slice(-MAX_MESSAGES).map(normalizeMessage).filter(Boolean)
    : [];
  const timestamp = typeof session.startedAt === 'string' && !Number.isNaN(Date.parse(session.startedAt))
    ? new Date(session.startedAt).toISOString() : new Date(0).toISOString();
  return {
    id,
    title: cleanString(session.title, 200) || 'Untitled',
    startedAt: timestamp,
    preview: cleanString(session.preview, 500),
    lastMessage: lastMessagePreview(messages),
    messages,
    usage: normalizeUsage(session.usage),
  };
}

// ---------------------------------------------------------------------------
// 1.5.0 workflow checkpoints. A checkpoint is an opaque workflow state object
// keyed by its workflow/task id; the store treats the payload as JSON data
// only. Payloads are round-tripped through JSON before hitting disk, which
// drops non-serializable values and rejects cyclic or oversized data without
// ever crashing the TUI.
// ---------------------------------------------------------------------------
function normalizeCheckpointEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const id = cleanString(entry.id, 100);
  if (!id) return null;
  const data = entry.data && typeof entry.data === 'object' && !Array.isArray(entry.data) ? entry.data : null;
  if (!data) return null;
  const updatedAt = typeof entry.updatedAt === 'string' && !Number.isNaN(Date.parse(entry.updatedAt))
    ? new Date(entry.updatedAt).toISOString() : new Date(0).toISOString();
  return { id, updatedAt, data };
}

function sanitizeCheckpointData(data) {
  try {
    const json = JSON.stringify(data);
    if (typeof json !== 'string') return null;
    if (Buffer.byteLength(json) > MAX_CHECKPOINT_DATA_BYTES) return null;
    return JSON.parse(json);
  } catch (_) {
    return null; // Cyclic or otherwise unserializable payload: skip, never crash.
  }
}

function cloneCheckpointData(data) {
  try { return JSON.parse(JSON.stringify(data)); } catch (_) { return null; }
}

function checkpointIdFor(data) {
  const candidate = typeof data.taskId === 'string' && data.taskId
    ? data.taskId
    : (typeof data.id === 'string' && data.id ? data.id : '');
  return cleanString(candidate, 100)
    || `workflow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// ---------------------------------------------------------------------------
// 1.5.3 keyed collections (SPEC-153 A12). Taskgraph states and evidence
// records live beside sessions in their own sibling files (taskgraphs.json /
// evidence.json). Entries are { id, updatedAt, data } — the same shape as
// workflow checkpoints — with data JSON-roundtripped and byte-capped before it
// ever reaches the write queue.
// ---------------------------------------------------------------------------
function sanitizeStoredData(data, maxBytes) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  try {
    const json = JSON.stringify(data);
    if (typeof json !== 'string') return null;
    if (Buffer.byteLength(json) > maxBytes) return null;
    return JSON.parse(json);
  } catch (_) {
    return null; // Cyclic or otherwise unserializable payload: skip, never crash.
  }
}

function cloneStoredData(data) {
  try { return JSON.parse(JSON.stringify(data)); } catch (_) { return null; }
}

function normalizeStoredEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const id = cleanString(entry.id, 100).trim();
  if (!id) return null;
  const data = entry.data && typeof entry.data === 'object' && !Array.isArray(entry.data) ? entry.data : null;
  if (!data) return null;
  const updatedAt = typeof entry.updatedAt === 'string' && !Number.isNaN(Date.parse(entry.updatedAt))
    ? new Date(entry.updatedAt).toISOString() : new Date(0).toISOString();
  return { id, updatedAt, data };
}

// ---------------------------------------------------------------------------
// 1.5.3 session branching + rewind. A "checkpoint marker" is a point in a
// session's message history. Markers are located using only the fields
// normalizeMessage preserves (role, text, label, toolId, summary) so they
// survive persistence: a message matches a checkpoint id when its label or
// toolId equals the id exactly, or its label/text/summary mentions the id on
// word-ish boundaries. As a fallback, a workflow checkpoint entry from
// workflows.json (which already exists) maps its updatedAt onto the newest
// message written at or before that moment.
// ---------------------------------------------------------------------------
function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mentionsCheckpointId(haystack, id) {
  if (typeof haystack !== 'string' || !haystack) return false;
  if (haystack === id) return true;
  if (haystack.includes(`checkpoint:${id}`) || haystack.includes(`checkpoint ${id}`)) return true;
  try {
    return new RegExp(`(^|[^A-Za-z0-9_-])${escapeRegExp(id)}([^A-Za-z0-9_-]|$)`).test(haystack);
  } catch (_) {
    return haystack.includes(id);
  }
}

function messageCheckpointFields(message) {
  if (!message || typeof message !== 'object') return {};
  return {
    label: typeof message.label === 'string' ? message.label : '',
    toolId: typeof message.toolId === 'string' ? message.toolId : '',
    text: typeof message.text === 'string' ? message.text : '',
    summary: typeof message.summary === 'string' ? message.summary : '',
  };
}

function messageMatchesCheckpoint(message, id) {
  if (!id) return false;
  const fields = messageCheckpointFields(message);
  if (fields.label === id || fields.toolId === id) return true;
  return mentionsCheckpointId(`${fields.label}\n${fields.text}\n${fields.summary}`, id);
}

// Marker without a known id (default fork point): only system/activity
// messages worded like a checkpoint count, never plain user/assistant turns.
function looksLikeCheckpointMarker(message) {
  if (!message || typeof message !== 'object') return false;
  if (message.role !== 'system' && message.role !== 'activity') return false;
  const fields = messageCheckpointFields(message);
  return `${fields.label}\n${fields.text}`.toLowerCase().includes('checkpoint');
}

function createSessionStore(options = {}) {
  const directory = options.directory || path.join(os.homedir(), '.hhr');
  const file = options.file || path.join(directory, 'sessions.json');
  const checkpointFile = options.workflowFile || path.join(directory, 'workflows.json');
  // 1.5.3 (A12): taskgraph states and evidence records persist beside the
  // sessions in sibling files; both paths are overridable for tests.
  const taskGraphFile = options.taskGraphFile || path.join(directory, 'taskgraphs.json');
  const evidenceFile = options.evidenceFile || path.join(directory, 'evidence.json');
  let pending = null;
  let timer = null;
  let checkpointTimer = null;
  let latest = null;
  let revision = 0;
  let checkpointQueue = Promise.resolve();
  // Workflow checkpoint state (1.5.0).
  let cpCache = null;
  let cpPending = null;
  let cpLatest = null;
  let cpTimer = null;
  let cpRevision = 0;
  let cpWaiters = [];
  // 1.7.0 perf (R5): { size, mtimeMs } of the store cpCache was parsed from;
  // null when unknown. Lets loadWorkflowCheckpoints skip re-read+parse while
  // the on-disk file is unchanged.
  let cpStatCache = null;

  function load() {
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return { sessions: [], activeId: null };
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!parsed || parsed.version !== VERSION || !Array.isArray(parsed.sessions)) return { sessions: [], activeId: null };
      const seen = new Set();
      const sessions = parsed.sessions.slice(-MAX_SESSIONS).map(normalizeSession).filter((session) => {
        if (!session || seen.has(session.id)) return false;
        seen.add(session.id);
        return true;
      });
      const activeId = typeof parsed.activeId === 'string' && seen.has(parsed.activeId) ? parsed.activeId : null;
      return { sessions, activeId };
    } catch (_) {
      return { sessions: [], activeId: null };
    }
  }

  function serialize(snapshot) {
    const sessions = (Array.isArray(snapshot.sessions) ? snapshot.sessions : [])
      .slice(-MAX_SESSIONS).map(normalizeSession).filter(Boolean);
    const known = new Set(sessions.map((session) => session.id));
    let activeId = typeof snapshot.activeId === 'string' && known.has(snapshot.activeId) ? snapshot.activeId : null;
    let payload = JSON.stringify({ version: VERSION, activeId, sessions });
    // Keep the newest sessions and messages if an unusually large history exceeds the disk budget.
    while (Buffer.byteLength(payload) > MAX_FILE_BYTES && sessions.length) {
      const oldest = sessions[0];
      if (oldest.messages.length > 1) oldest.messages.shift();
      else sessions.shift();
      if (activeId && !sessions.some((session) => session.id === activeId)) activeId = null;
      payload = JSON.stringify({ version: VERSION, activeId, sessions });
    }
    return payload;
  }

  function makeTempPath() {
    return `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  }

  function makeCheckpointTempPath() {
    return `${checkpointFile}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  }

  function serializeCheckpoints(entries) {
    const byId = new Map();
    for (const entry of (Array.isArray(entries) ? entries : []).map(normalizeCheckpointEntry)) {
      if (entry) byId.set(entry.id, entry); // Last write per workflow id wins.
    }
    // Oldest first, newest last; cap the collection, then the byte budget.
    const ordered = [...byId.values()].slice(-MAX_CHECKPOINTS);
    let payload = JSON.stringify({ version: VERSION, checkpoints: ordered });
    while (Buffer.byteLength(payload) > MAX_CHECKPOINT_FILE_BYTES && ordered.length) {
      ordered.shift();
      payload = JSON.stringify({ version: VERSION, checkpoints: ordered });
    }
    return payload;
  }

  function writeSnapshotSync(entry) {
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const directoryStat = fs.lstatSync(directory);
      if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) return;
      try { fs.chmodSync(directory, 0o700); } catch (_) {}
      const payload = serialize(entry.snapshot);
      const temp = makeTempPath();
      const fd = fs.openSync(temp, 'wx', 0o600);
      try { fs.writeFileSync(fd, payload, 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      try { fs.renameSync(temp, file); } catch (error) { try { fs.unlinkSync(temp); } catch (_) {} throw error; }
      try { fs.chmodSync(file, 0o600); } catch (_) {}
    } catch (_) {
      // Persistence is best effort; a full/read-only disk must not stop the TUI.
    }
  }

  async function writeSnapshotAsync(entry) {
    let temp = null;
    try {
      await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 });
      const directoryStat = await fs.promises.lstat(directory);
      if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) return;
      try { await fs.promises.chmod(directory, 0o700); } catch (_) {}
      const payload = serialize(entry.snapshot);
      temp = makeTempPath();
      const handle = await fs.promises.open(temp, 'wx', 0o600);
      try { await handle.writeFile(payload, 'utf8'); await handle.sync(); } finally { await handle.close(); }
      // Do not let a delayed checkpoint replace a newer snapshot.
      if (entry.revision !== revision) return;
      await fs.promises.rename(temp, file);
      temp = null;
      try { await fs.promises.chmod(file, 0o600); } catch (_) {}
      // If a save raced the atomic rename, enqueue its latest snapshot now.
      if (entry.revision !== revision && latest) enqueueCheckpoint(latest);
    } catch (_) {
      // Persistence is best effort; a full/read-only disk must not stop the TUI.
    } finally {
      if (temp) { try { await fs.promises.unlink(temp); } catch (_) {} }
    }
  }

  function enqueueCheckpoint(entry) {
    checkpointQueue = checkpointQueue.then(() => writeSnapshotAsync(entry), () => writeSnapshotAsync(entry));
  }

  function scheduleCheckpoint() {
    if (checkpointTimer) return;
    checkpointTimer = setTimeout(() => {
      checkpointTimer = null;
      const entry = pending;
      pending = null;
      if (entry) enqueueCheckpoint(entry);
    }, SAVE_CHECKPOINT_MS);
    if (typeof checkpointTimer.unref === 'function') checkpointTimer.unref();
  }

  async function writeCheckpointsAsync(entry) {
    let temp = null;
    try {
      await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 });
      const directoryStat = await fs.promises.lstat(directory);
      if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) return;
      try { await fs.promises.chmod(directory, 0o700); } catch (_) {}
      const payload = serializeCheckpoints(entry.snapshot);
      temp = makeCheckpointTempPath();
      const handle = await fs.promises.open(temp, 'wx', 0o600);
      try { await handle.writeFile(payload, 'utf8'); await handle.sync(); } finally { await handle.close(); }
      // A newer debounced checkpoint supersedes this one; its queued write wins.
      if (entry.revision !== cpRevision) return;
      await fs.promises.rename(temp, checkpointFile);
      temp = null;
      try { await fs.promises.chmod(checkpointFile, 0o600); } catch (_) {}
    } catch (_) {
      // Persistence is best effort; a full/read-only disk must not stop the TUI.
    } finally {
      if (temp) { try { await fs.promises.unlink(temp); } catch (_) {} }
    }
  }

  function enqueueCheckpointWrite(entry) {
    // Serialized behind the same queue as session snapshots: one writer at a
    // time, no concurrent IO on the disk.
    checkpointQueue = checkpointQueue.then(() => writeCheckpointsAsync(entry), () => writeCheckpointsAsync(entry));
    return checkpointQueue;
  }

  function resolveCheckpointWaiters(ok) {
    const waiters = cpWaiters;
    cpWaiters = [];
    for (const resolve of waiters) resolve(ok === true);
  }

  function writeCheckpoints() {
    cpTimer = null;
    const entry = cpPending;
    cpPending = null;
    if (!entry) return;
    enqueueCheckpointWrite(entry).then(
      () => resolveCheckpointWaiters(true),
      () => resolveCheckpointWaiters(false)
    );
  }

  function writeCheckpointsSync(entry) {
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const directoryStat = fs.lstatSync(directory);
      if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) return false;
      try { fs.chmodSync(directory, 0o700); } catch (_) {}
      const payload = serializeCheckpoints(entry.snapshot);
      const temp = makeCheckpointTempPath();
      const fd = fs.openSync(temp, 'wx', 0o600);
      try { fs.writeFileSync(fd, payload, 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      try { fs.renameSync(temp, checkpointFile); } catch (error) { try { fs.unlinkSync(temp); } catch (_) {} throw error; }
      try { fs.chmodSync(checkpointFile, 0o600); } catch (_) {}
      return true;
    } catch (_) {
      // Persistence is best effort; a full/read-only disk must not stop the TUI.
      return false;
    }
  }

  function flushCheckpointsSync() {
    if (cpTimer) { clearTimeout(cpTimer); cpTimer = null; }
    const entry = cpPending || cpLatest;
    cpPending = null;
    resolveCheckpointWaiters(entry ? writeCheckpointsSync(entry) : true);
  }

  function readCheckpoints() {
    try {
      const stat = fs.statSync(checkpointFile);
      if (!stat.isFile() || stat.size > MAX_CHECKPOINT_FILE_BYTES) return [];
      const parsed = JSON.parse(fs.readFileSync(checkpointFile, 'utf8'));
      if (!parsed || parsed.version !== VERSION || !Array.isArray(parsed.checkpoints)) return [];
      const seen = new Set();
      return parsed.checkpoints.map(normalizeCheckpointEntry).filter((entry) => {
        if (!entry || seen.has(entry.id)) return false;
        seen.add(entry.id);
        return true;
      });
    } catch (_) {
      // Missing, truncated, or corrupt store: tolerate and start from empty.
      return [];
    }
  }

  // Returns [{ id, updatedAt, data }] for every valid checkpoint, oldest
  // first. Corrupt individual entries are skipped; a corrupt store yields [].
  // 1.7.0 perf (R5): the store is re-read+parsed only when its size+mtime
  // changed (the 400ms render-path poll was sync-parsing up to 4MiB of
  // unchanged JSON every call). A save invalidates the cache so a load before
  // the debounced flush still observes the on-disk state, exactly as before.
  function loadWorkflowCheckpoints() {
    let stat = null;
    try { stat = fs.statSync(checkpointFile); } catch (_) { stat = null; }
    const unchanged = Boolean(stat && stat.isFile() && cpCache && cpStatCache
      && cpStatCache.size === stat.size && cpStatCache.mtimeMs === stat.mtimeMs);
    if (!unchanged) {
      cpCache = readCheckpoints();
      cpStatCache = stat && stat.isFile() ? { size: stat.size, mtimeMs: stat.mtimeMs } : null;
    }
    return cpCache.map((entry) => {
      const data = cloneCheckpointData(entry.data);
      return data ? { id: entry.id, updatedAt: entry.updatedAt, data } : null;
    }).filter(Boolean);
  }

  function ensureCheckpointCache() {
    if (!cpCache) cpCache = readCheckpoints();
    return cpCache;
  }

  // Debounced, asynchronous checkpoint write. Resolves once the debounced
  // write for this (or a newer) state completed; false when persistence was
  // skipped. Best effort by design: never throws, never blocks the TUI.
  function saveWorkflowCheckpoint(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return Promise.resolve(false);
    const sanitized = sanitizeCheckpointData(data);
    if (!sanitized) return Promise.resolve(false);
    const cache = ensureCheckpointCache();
    const entry = normalizeCheckpointEntry({
      id: checkpointIdFor(sanitized),
      updatedAt: new Date().toISOString(),
      data: sanitized,
    });
    if (!entry) return Promise.resolve(false);
    // Upsert by workflow id; the newest entry lands at the end of the history.
    const next = cache.filter((existing) => existing.id !== entry.id);
    next.push(entry);
    cpCache = next;
    cpStatCache = null; // 1.7.0 perf (R5): force the next load to re-read disk.
    cpLatest = { snapshot: next, revision: ++cpRevision };
    cpPending = cpLatest;
    const written = new Promise((resolve) => cpWaiters.push(resolve));
    if (cpTimer) clearTimeout(cpTimer);
    cpTimer = setTimeout(writeCheckpoints, CHECKPOINT_DEBOUNCE_MS);
    if (typeof cpTimer.unref === 'function') cpTimer.unref();
    return written;
  }

  // -----------------------------------------------------------------------
  // 1.5.3 (SPEC-153 A12): keyed collections (taskgraph + evidence) and
  // session branching/rewind. All additive; the session snapshot and workflow
  // checkpoint machinery above is untouched.
  // -----------------------------------------------------------------------
  let selfSaveDepth = 0; // >0 while forkSession/rewindToCheckpoint save internally.
  const managedForks = new Map(); // fork id -> { session, expiresAt }
  const rewinds = new Map(); // session id -> { cut, tail }

  // Generic debounced keyed collection, modeled one-for-one on the workflow
  // checkpoint machinery (debounce -> shared write queue -> atomic rename,
  // revision-guarded; sync flush path for exit-time durability).
  function createKeyedCollection(config) {
    let cache = null;
    let pendingEntry = null;
    let latestEntry = null;
    let timer = null;
    let revision = 0;
    let waiters = [];

    function readAll() {
      try {
        const stat = fs.statSync(config.file);
        if (!stat.isFile() || stat.size > config.maxFileBytes) return [];
        const parsed = JSON.parse(fs.readFileSync(config.file, 'utf8'));
        if (!parsed || parsed.version !== VERSION || !Array.isArray(parsed[config.key])) return [];
        const seen = new Set();
        return parsed[config.key].map(normalizeStoredEntry).filter((entry) => {
          if (!entry || seen.has(entry.id)) return false;
          seen.add(entry.id);
          return true;
        });
      } catch (_) {
        // Missing, truncated, or corrupt store: tolerate and start from empty.
        return [];
      }
    }

    function ensureCache() {
      if (!cache) cache = readAll();
      return cache;
    }

    function serialize(entries) {
      const byId = new Map();
      for (const entry of (Array.isArray(entries) ? entries : []).map(normalizeStoredEntry)) {
        if (entry) byId.set(entry.id, entry); // Last write per id wins.
      }
      const ordered = [...byId.values()].slice(-config.maxEntries);
      let payload = JSON.stringify({ version: VERSION, [config.key]: ordered });
      while (Buffer.byteLength(payload) > config.maxFileBytes && ordered.length) {
        ordered.shift();
        payload = JSON.stringify({ version: VERSION, [config.key]: ordered });
      }
      return payload;
    }

    function makeTempPath() {
      return `${config.file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
    }

    async function writeAsync(entry) {
      let temp = null;
      try {
        await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 });
        const directoryStat = await fs.promises.lstat(directory);
        if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) return;
        try { await fs.promises.chmod(directory, 0o700); } catch (_) {}
        const payload = serialize(entry.snapshot);
        temp = makeTempPath();
        const handle = await fs.promises.open(temp, 'wx', 0o600);
        try { await handle.writeFile(payload, 'utf8'); await handle.sync(); } finally { await handle.close(); }
        // A newer debounced save supersedes this one; its queued write wins.
        if (entry.revision !== revision) return;
        await fs.promises.rename(temp, config.file);
        temp = null;
        try { await fs.promises.chmod(config.file, 0o600); } catch (_) {}
      } catch (_) {
        // Persistence is best effort; a full/read-only disk must not stop the TUI.
      } finally {
        if (temp) { try { await fs.promises.unlink(temp); } catch (_) {} }
      }
    }

    function enqueueWrite(entry) {
      // Serialized behind the same queue as session snapshots and workflow
      // checkpoints: one writer at a time, no concurrent IO on the disk.
      checkpointQueue = checkpointQueue.then(() => writeAsync(entry), () => writeAsync(entry));
      return checkpointQueue;
    }

    function resolveWaiters(ok) {
      const waiting = waiters;
      waiters = [];
      for (const resolve of waiting) resolve(ok === true);
    }

    function drain() {
      timer = null;
      const entry = pendingEntry;
      pendingEntry = null;
      if (!entry) return;
      enqueueWrite(entry).then(
        () => resolveWaiters(true),
        () => resolveWaiters(false)
      );
    }

    function writeSync(entry) {
      try {
        fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
        const directoryStat = fs.lstatSync(directory);
        if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) return false;
        try { fs.chmodSync(directory, 0o700); } catch (_) {}
        const payload = serialize(entry.snapshot);
        const temp = makeTempPath();
        const fd = fs.openSync(temp, 'wx', 0o600);
        try { fs.writeFileSync(fd, payload, 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        try { fs.renameSync(temp, config.file); } catch (error) { try { fs.unlinkSync(temp); } catch (_) {} throw error; }
        try { fs.chmodSync(config.file, 0o600); } catch (_) {}
        return true;
      } catch (_) {
        // Persistence is best effort; a full/read-only disk must not stop the TUI.
        return false;
      }
    }

    // Debounced, asynchronous save. Resolves once the debounced write for this
    // (or a newer) entry completed; false when persistence was skipped or the
    // payload was rejected (no id, unserializable, oversized). Never throws.
    function save(id, data) {
      const cleanId = cleanString(typeof id === 'string' ? id : '', 100).trim();
      if (!cleanId) return Promise.resolve(false);
      const sanitized = sanitizeStoredData(data, config.maxDataBytes);
      if (!sanitized) return Promise.resolve(false);
      const store = ensureCache();
      const entry = normalizeStoredEntry({ id: cleanId, updatedAt: new Date().toISOString(), data: sanitized });
      if (!entry) return Promise.resolve(false);
      // Upsert by id; the newest entry lands at the end of the history.
      const next = store.filter((existing) => existing.id !== entry.id);
      next.push(entry);
      cache = next;
      latestEntry = { snapshot: next, revision: ++revision };
      pendingEntry = latestEntry;
      const written = new Promise((resolve) => waiters.push(resolve));
      if (timer) clearTimeout(timer);
      timer = setTimeout(drain, config.debounceMs);
      if (typeof timer.unref === 'function') timer.unref();
      return written;
    }

    // Cache first (freshest for this instance, covers save-then-load before
    // the debounce fires), then a fresh disk read so entries persisted by
    // another store instance (agent.js keeps its own) stay visible.
    function get(id) {
      const wanted = cleanString(typeof id === 'string' ? id : '', 100).trim();
      if (!wanted) return null;
      const cached = ensureCache().find((entry) => entry.id === wanted);
      if (cached) return cloneStoredData(cached.data);
      const onDisk = readAll().find((entry) => entry.id === wanted);
      return onDisk ? cloneStoredData(onDisk.data) : null;
    }

    // [{ id, updatedAt, data }] oldest first (disk order, cache merged in).
    function getAll() {
      const byId = new Map();
      for (const entry of readAll()) byId.set(entry.id, entry);
      if (cache) {
        for (const entry of cache) {
          const existing = byId.get(entry.id);
          if (!existing || entry.updatedAt >= existing.updatedAt) byId.set(entry.id, entry);
        }
      }
      return [...byId.values()].map((entry) => {
        const data = cloneStoredData(entry.data);
        return data ? { id: entry.id, updatedAt: entry.updatedAt, data } : null;
      }).filter(Boolean);
    }

    function flushSync() {
      if (timer) { clearTimeout(timer); timer = null; }
      const entry = pendingEntry || latestEntry;
      pendingEntry = null;
      resolveWaiters(entry ? writeSync(entry) : true);
    }

    return { save, get, getAll, flushSync };
  }

  const taskGraphCollection = createKeyedCollection({
    file: taskGraphFile,
    key: 'taskgraphs',
    maxEntries: MAX_TASKGRAPHS,
    maxFileBytes: MAX_TASKGRAPH_FILE_BYTES,
    maxDataBytes: MAX_TASKGRAPH_DATA_BYTES,
    debounceMs: CHECKPOINT_DEBOUNCE_MS,
  });

  const evidenceCollection = createKeyedCollection({
    file: evidenceFile,
    key: 'evidence',
    maxEntries: MAX_EVIDENCE,
    maxFileBytes: MAX_EVIDENCE_FILE_BYTES,
    maxDataBytes: MAX_EVIDENCE_DATA_BYTES,
    debounceMs: CHECKPOINT_DEBOUNCE_MS,
  });

  // Taskgraph states arrive from taskgraph.js toJSON(); the id follows the
  // checkpoint convention: explicit taskId, else id, else sessionId, else a
  // generated stable-enough key.
  function taskGraphIdFor(state) {
    const source = state && typeof state === 'object' && !Array.isArray(state) ? state : {};
    const candidate = typeof source.taskId === 'string' && source.taskId
      ? source.taskId
      : typeof source.id === 'string' && source.id
        ? source.id
        : typeof source.sessionId === 'string' && source.sessionId ? source.sessionId : '';
    return cleanString(candidate, 100).trim()
      || `taskgraph-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  // Evidence records arrive from evidence.js toJson(); id is explicit, with
  // tolerant fallbacks to fields on the payload itself.
  function evidenceIdFor(id, data) {
    if (typeof id === 'string' && cleanString(id, 100).trim()) return id;
    const source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    const candidate = typeof source.id === 'string' && source.id
      ? source.id
      : typeof source.evidenceId === 'string' && source.evidenceId
        ? source.evidenceId
        : typeof source.sessionId === 'string' && source.sessionId ? source.sessionId : '';
    return cleanString(candidate, 100).trim()
      || `evidence-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  // Promise<boolean>, debounced like saveWorkflowCheckpoint. Never throws.
  function saveTaskGraph(state) {
    return taskGraphCollection.save(taskGraphIdFor(state), state);
  }

  // The taskgraph state (deep clone) or null. Sync, like loadWorkflowCheckpoints.
  function loadTaskGraph(id) {
    return taskGraphCollection.get(typeof id === 'string' ? id : taskGraphIdFor(id));
  }

  // [{ id, updatedAt, data }] for every persisted taskgraph, oldest first.
  function loadTaskGraphs() {
    return taskGraphCollection.getAll();
  }

  function saveEvidence(id, data) {
    return evidenceCollection.save(evidenceIdFor(id, data), data);
  }

  function loadEvidence(id) {
    return evidenceCollection.get(id);
  }

  function loadEvidenceList() {
    return evidenceCollection.getAll();
  }

  // Resolve a fork/rewind reference to a message index (inclusive: the cut
  // keeps everything up to and including that message). Returns -1 when a
  // named checkpoint cannot be found. Accepts a number (message index, Array
  // semantics for negatives), a numeric string, a checkpoint id, or
  // null/undefined (last checkpoint marker, else end of history).
  function resolveHistoryCut(messages, ref) {
    let value = ref;
    if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) value = Number(value.trim());
    if (typeof value === 'number' && Number.isFinite(value)) {
      if (!messages.length) return -1;
      let index = Math.trunc(value);
      if (index < 0) index += messages.length;
      if (index < 0) index = 0;
      if (index > messages.length - 1) index = messages.length - 1;
      return index;
    }
    if (typeof value === 'string' && cleanString(value, 100).trim()) {
      const wanted = cleanString(value, 100).trim();
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (messageMatchesCheckpoint(messages[i], wanted)) return i;
      }
      // Fallback: workflow checkpoint entries exist beside sessions; map the
      // checkpoint's updatedAt onto the newest message written at/before it.
      let entries = [];
      try { entries = loadWorkflowCheckpoints(); } catch (_) { entries = []; }
      let time = NaN;
      for (const entry of entries) {
        if (!entry || (entry.id !== wanted
          && !(entry.data && (entry.data.taskId === wanted || entry.data.id === wanted)))) continue;
        const parsed = Date.parse(entry.updatedAt);
        if (Number.isFinite(parsed)) { time = parsed; break; }
      }
      if (Number.isFinite(time)) {
        for (let i = messages.length - 1; i >= 0; i -= 1) {
          const at = Number(messages[i] && messages[i].startedAt);
          if (Number.isFinite(at) && at <= time) return i;
        }
      }
      return -1;
    }
    // No reference: branch/rewind at the last recognizable checkpoint marker;
    // without any marker, the whole history is the branch point.
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (looksLikeCheckpointMarker(messages[i])) return i;
    }
    return messages.length - 1;
  }

  function currentSessionsSnapshot() {
    if (latest && latest.snapshot && Array.isArray(latest.snapshot.sessions)) return latest.snapshot;
    return load();
  }

  function forkIdFor(existingIds) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const candidate = `fork-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      if (!existingIds.has(candidate)) return candidate;
    }
    return `fork-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }

  // Track forks this store created so a caller that has not adopted the fork
  // into its own session list yet cannot clobber it away with the next
  // debounced snapshot save. Dropped once the caller's snapshot contains the
  // fork, or after MANAGED_FORK_TTL_MS (a deliberately closed fork stays closed).
  function rememberManagedFork(session) {
    if (!session || typeof session.id !== 'string') return;
    if (managedForks.size >= MANAGED_FORK_LIMIT) {
      const oldest = managedForks.keys().next().value;
      if (oldest !== undefined) managedForks.delete(oldest);
    }
    managedForks.set(session.id, { session, expiresAt: Date.now() + MANAGED_FORK_TTL_MS });
  }

  function mergeManagedForks(snapshot) {
    if (!managedForks.size) return snapshot;
    const sessions = Array.isArray(snapshot.sessions) ? snapshot.sessions.slice() : [];
    const present = new Set();
    for (const session of sessions) {
      if (session && typeof session === 'object' && typeof session.id === 'string') present.add(session.id);
    }
    const now = Date.now();
    let changed = false;
    for (const [id, entry] of [...managedForks]) {
      if (present.has(id)) { managedForks.delete(id); continue; } // caller adopted it
      if (now >= entry.expiresAt) { managedForks.delete(id); continue; } // protection expired
      sessions.push(entry.session);
      changed = true;
    }
    return changed ? { ...snapshot, sessions } : snapshot;
  }

  function rewoundTailMatches(incomingTail, rememberedTail) {
    if (!Array.isArray(incomingTail) || !Array.isArray(rememberedTail)) return false;
    if (incomingTail.length !== rememberedTail.length) return false;
    const normalized = incomingTail.map(normalizeMessage).filter(Boolean);
    if (normalized.length !== rememberedTail.length) return false;
    try {
      return JSON.stringify(normalized) === JSON.stringify(rememberedTail);
    } catch (_) {
      return false;
    }
  }

  // After rewindToCheckpoint, a caller still holding the pre-rewind history in
  // memory would silently resurrect the truncated messages with its next
  // debounced save. While the post-cut content is byte-identical to what was
  // removed, keep it truncated; any genuinely new content releases the guard.
  function enforceRewinds(snapshot) {
    if (!rewinds.size) return snapshot;
    const sessions = Array.isArray(snapshot.sessions) ? snapshot.sessions.slice() : [];
    let changed = false;
    const next = sessions.map((session) => {
      if (!session || typeof session !== 'object') return session;
      const guard = rewinds.get(session.id);
      if (!guard) return session;
      const messages = Array.isArray(session.messages) ? session.messages : [];
      if (messages.length <= guard.cut) return session;
      if (!rewoundTailMatches(messages.slice(guard.cut), guard.tail)) {
        rewinds.delete(session.id);
        return session;
      }
      changed = true;
      return { ...session, messages: messages.slice(0, guard.cut) };
    });
    return changed ? { ...snapshot, sessions: next } : snapshot;
  }

  // Fork a session at a point in history into a NEW session; the original is
  // left untouched. atMessageIndex: number (message index, inclusive — the
  // fork keeps messages[0..index]), numeric string, checkpoint id (matched
  // against message label/toolId/text/summary, then workflow checkpoints), or
  // omitted (last checkpoint marker, else the full history). Returns the new
  // normalized session object, or null when the session/checkpoint is unknown
  // or there is no history to branch from. Persists through the normal
  // debounced save path.
  function forkSession(sessionId, atMessageIndex) {
    const snapshot = currentSessionsSnapshot();
    const wanted = cleanString(typeof sessionId === 'string' ? sessionId : '', 100).trim();
    if (!wanted) return null;
    const source = (snapshot.sessions || []).find((session) => session
      && (session.id === wanted || cleanString(session.id, 100).trim() === wanted));
    if (!source) return null;
    const normalizedSource = normalizeSession(source);
    if (!normalizedSource || !normalizedSource.messages.length) return null;
    const cut = resolveHistoryCut(normalizedSource.messages, atMessageIndex);
    if (cut < 0) return null;
    const existingIds = new Set();
    for (const session of (snapshot.sessions || [])) {
      if (session && typeof session === 'object' && typeof session.id === 'string') existingIds.add(session.id);
    }
    const baseTitle = cleanString(normalizedSource.title, 193) || 'Untitled';
    const forkedSession = normalizeSession({
      id: forkIdFor(existingIds),
      title: `${baseTitle} (fork)`,
      startedAt: new Date().toISOString(),
      preview: normalizedSource.preview,
      messages: normalizedSource.messages.slice(0, cut + 1),
      usage: normalizedSource.usage,
    });
    if (!forkedSession) return null;
    const sessions = (snapshot.sessions || []).slice();
    sessions.push(forkedSession);
    rememberManagedFork(forkedSession);
    selfSaveDepth += 1;
    try { save({ ...snapshot, sessions, activeId: forkedSession.id }); } finally { selfSaveDepth -= 1; }
    return forkedSession;
  }

  // Rewind a session to a checkpoint: drops every message AFTER the resolved
  // point (inclusive cut, same resolution rules as forkSession). Only the
  // named session is modified; other sessions are untouched. Returns
  // { ok: true, session, index, removedCount, removed } with the rewound
  // normalized session (adopt it to stay in sync), or { ok: false, error }.
  // Persists through the normal debounced save path.
  function rewindToCheckpoint(sessionId, checkpointId) {
    const snapshot = currentSessionsSnapshot();
    const wanted = cleanString(typeof sessionId === 'string' ? sessionId : '', 100).trim();
    if (!wanted) return { ok: false, error: 'session-not-found' };
    const index = (snapshot.sessions || []).findIndex((session) => session
      && (session.id === wanted || cleanString(session.id, 100).trim() === wanted));
    if (index < 0) return { ok: false, error: 'session-not-found' };
    const normalized = normalizeSession(snapshot.sessions[index]);
    if (!normalized) return { ok: false, error: 'session-not-found' };
    const cut = resolveHistoryCut(normalized.messages, checkpointId);
    if (cut < 0) return { ok: false, error: 'checkpoint-not-found' };
    const removed = normalized.messages.slice(cut + 1);
    const rewound = normalizeSession({ ...normalized, messages: normalized.messages.slice(0, cut + 1) });
    if (!rewound) return { ok: false, error: 'rewind-failed' };
    const sessions = (snapshot.sessions || []).slice();
    sessions[index] = rewound;
    if (removed.length) rewinds.set(rewound.id, { cut: cut + 1, tail: removed });
    else rewinds.delete(rewound.id);
    selfSaveDepth += 1;
    try { save({ ...snapshot, sessions }); } finally { selfSaveDepth -= 1; }
    return { ok: true, session: rewound, index: cut, removedCount: removed.length, removed };
  }

  function write() {
    timer = null;
    if (checkpointTimer) clearTimeout(checkpointTimer);
    checkpointTimer = null;
    const entry = pending;
    pending = null;
    // Perf (1.5.0): the debounced session save no longer blocks the TUI thread
    // with synchronous IO — it rides the async write queue instead. flush()
    // keeps the synchronous path for exit-time durability.
    if (entry) enqueueCheckpoint(entry);
  }

  function save(snapshot) {
    // 1.5.3: internal saves (fork/rewind) pass through untouched; external
    // saves keep store-managed forks alive and hold the rewind truncation
    // until the caller's content genuinely moves past it (see those fns).
    const effective = selfSaveDepth > 0
      ? snapshot
      : enforceRewinds(mergeManagedForks(snapshot));
    latest = { snapshot: effective, revision: ++revision };
    pending = latest;
    if (timer) clearTimeout(timer);
    timer = setTimeout(write, SAVE_DEBOUNCE_MS);
    if (typeof timer.unref === 'function') timer.unref();
    scheduleCheckpoint();
  }

  function flush() {
    if (timer) clearTimeout(timer);
    if (checkpointTimer) clearTimeout(checkpointTimer);
    timer = null;
    checkpointTimer = null;
    const entry = latest || pending;
    pending = null;
    if (entry) writeSnapshotSync(entry);
    // Exit-time durability for workflow checkpoints too (sync on purpose:
    // flush() runs inside process 'exit' handlers).
    flushCheckpointsSync();
    // 1.5.3: same exit-time durability for taskgraph + evidence collections.
    taskGraphCollection.flushSync();
    evidenceCollection.flushSync();
  }

  return {
    load, save, flush, file, checkpointFile, saveWorkflowCheckpoint, loadWorkflowCheckpoints,
    // 1.5.3 (SPEC-153 A12): taskgraph/evidence persistence + branching/rewind.
    taskGraphFile, evidenceFile,
    saveTaskGraph, loadTaskGraph, loadTaskGraphs,
    saveEvidence, loadEvidence, loadEvidenceList,
    forkSession, rewindToCheckpoint,
  };
}

module.exports = { createSessionStore };
