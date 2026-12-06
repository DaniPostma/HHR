'use strict';

// workflow-guard.js — the entire 200 req/h survival & anti-hallucination engine for hhr
// touch any of the coalescing or cache-pruning logic without running tests and the whole agent loop eats shit
const fs = require('node:fs');
const path = require('node:path');

// hard defaults for rate-limited tiers; env overrides let power users tune without editing code
const DEFAULT_HOURLY_REQ_CAP = 200;
const HOUR_MS = 3600 * 1000;
const TEN_MIN_MS = 600 * 1000;
const CACHE_TTL_MS = 90 * 1000;

// tools whose output is pure read-only and safe to memoize until a mutation busts the cache
const CACHEABLE_READ_TOOLS = new Set(['read_file', 'list_files', 'find_files', 'search_files', 'symbol_refs', 'inspect_deps']);
// tools that mutate disk or workspace state so we immediately wipe read caches after they run
const MUTATING_TOOLS = new Set(['write_file', 'edit_file', 'apply_patch', 'apply_multi', 'run_command', 'delete_file', 'replace_file_content']);
// shell commands that should have been native read/search tools instead of spawning bash
const SHELL_READ_ANTI_PATTERNS = new Set(['cat', 'head', 'tail', 'less', 'more', 'ls', 'find', 'grep', 'rg', 'ag', 'ack', 'wc', 'sed', 'awk']);

// allocates the per-session guard state; shared across turns via global.__hhrSessionGuard
function createSessionGuardState(options = {}) {
  const rawCap = Number(options && options.hourlyCap);
  const hourlyCap = Number.isFinite(rawCap) && rawCap >= 10 ? Math.floor(rawCap) : DEFAULT_HOURLY_REQ_CAP;
  const cwd = path.resolve(String((options && options.cwd) || process.cwd()));
  // keep everything flat and mutable so hot-path checks don't allocate wrapper objects every tick
  return {
    cwd,
    hourlyCap,
    startedAt: Date.now(),
    requestTimestamps: [],
    totalRequests: 0,
    totalToolCalls: 0,
    coalescedShellSaved: 0,
    readCacheHits: 0,
    tokensSavedEst: 0,
    staleReadsPruned: 0,
    hallucinationFlags: 0,
    shellAntiPatternHits: 0,
    consecutiveExploreRounds: 0,
    verifiedPaths: new Set(),
    symbolIndex: new Map(),
    readCache: new Map(),
    failedTargets: new Map(),
    workspaceFileCache: { ts: 0, files: [] },
    lastWarningRound: -10,
  };
}

// rough 3.6 chars-per-token estimator — faster than tiktoken and close enough for budget math
function estimateTokenCount(raw) {
  if (raw == null) return 0;
  const str = typeof raw === 'string' ? raw : (() => { try { return JSON.stringify(raw); } catch (_) { return String(raw); } })();
  if (!str) return 0;
  // ASCII text averages ~3.8 chars/tok, dense JSON/code ~3.2 chars/tok; 3.5 is the sweet spot
  return Math.max(1, Math.ceil(str.length / 3.5));
}

// prunes timestamps older than 3600s and logs one outbound LLM request
// evicts the oldest tool-call/result pairs when the active turn's result-context budget fills up;
// keeps constraints/system notes and the newest `keepNewestTools` results, then reports reclaimed chars
function evictOldestToolPairsForBudget(messages, guard, keepNewestTools = 6, keepChars = 3 * 60000) {
  if (!Array.isArray(messages)) return 0;
  const pairIndices = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) pairIndices.push(i);
  }
  if (!pairIndices.length) return 0;
  let reclaimed = 0;
  let liveChars = 0;
  let livePairs = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (!m || typeof m.content !== 'string') continue;
    if (m.role === 'tool' || (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length)) {
      liveChars += m.content.length;
      if (m.role === 'tool') livePairs += 1;
    }
  }
  const evictable = pairIndices.slice(0, Math.max(0, pairIndices.length - keepNewestTools));
  for (const start of evictable) {
    if (liveChars <= keepChars && livePairs <= keepNewestTools) break;
    const call = messages[start];
    if (!call || call._hhrEvicted) continue;
    const ids = new Set(call.tool_calls.map((tc) => tc && tc.id).filter(Boolean));
    const results = ids.size ? messages.filter((m) => m && m.role === 'tool' && ids.has(m.tool_call_id)) : [];
    const resultChars = results.reduce((sum, m) => sum + (typeof m.content === 'string' ? m.content.length : 0), 0);
    if (resultChars <= 0) continue;
    for (const m of results) {
      if (typeof m.content !== 'string') continue;
      const saved = estimateTokenCount(m.content);
      if (guard && saved > 0) guard.tokensSavedEst = (guard.tokensSavedEst || 0) + saved;
      m.content = '[Evicted tool output: older result dropped to free this turn\'s result-context budget. Re-run the tool if the output is needed again.]';
    }
    call._hhrEvicted = true;
    reclaimed += resultChars;
    liveChars -= resultChars;
    livePairs -= results.length;
  }
  return reclaimed;
}

function recordModelRequest(guard) {
  if (!guard || !Array.isArray(guard.requestTimestamps)) return null;
  const now = Date.now();
  const cutoff = now - HOUR_MS;
  // shift from front while stale; array is monotonic so we stop on the first fresh timestamp
  while (guard.requestTimestamps.length > 0 && guard.requestTimestamps[0] < cutoff) {
    guard.requestTimestamps.shift();
  }
  guard.requestTimestamps.push(now);
  guard.totalRequests += 1;
  return getRateBudgetStatus(guard, now);
}

// computes rolling hourly usage, remaining headroom, and 10-minute burn velocity
function getRateBudgetStatus(guard, nowMs = Date.now()) {
  if (!guard) {
    return { used: 0, cap: DEFAULT_HOURLY_REQ_CAP, remaining: DEFAULT_HOURLY_REQ_CAP, pct: 0, burnPerMin: 0, coalescedSaved: 0, cacheHits: 0, tokensSavedEst: 0 };
  }
  const cutoff = nowMs - HOUR_MS;
  let used = 0;
  // walk backwards so we bail the moment timestamps fall outside the 1-hour window
  for (let i = guard.requestTimestamps.length - 1; i >= 0; i -= 1) {
    if (guard.requestTimestamps[i] >= cutoff) used += 1;
    else break;
  }
  const cap = guard.hourlyCap || DEFAULT_HOURLY_REQ_CAP;
  const remaining = Math.max(0, cap - used);
  const pct = Math.min(100, Math.round((used / Math.max(1, cap)) * 100));
  const tenMinAgo = nowMs - TEN_MIN_MS;
  let recent = 0;
  for (let i = guard.requestTimestamps.length - 1; i >= 0; i -= 1) {
    if (guard.requestTimestamps[i] >= tenMinAgo) recent += 1;
    else break;
  }
  const elapsedMin = Math.max(1, Math.min(10, (nowMs - guard.startedAt) / 60000));
  const burnPerMin = Math.round((recent / elapsedMin) * 10) / 10;
  return {
    used,
    cap,
    remaining,
    pct,
    burnPerMin,
    coalescedSaved: guard.coalescedShellSaved || 0,
    cacheHits: guard.readCacheHits || 0,
    tokensSavedEst: guard.tokensSavedEst || 0,
  };
}

// generates a concise efficiency nudge only when the model is actually wasting requests
function buildEfficiencyNudge(guard, roundIndex = 0) {
  if (!guard) return null;
  // cooldown of 3 rounds so we don't spam the context with nag messages
  if (roundIndex - guard.lastWarningRound < 3) return null;
  const st = getRateBudgetStatus(guard);
  if (st.pct >= 85) {
    guard.lastWarningRound = roundIndex;
    return `Rate budget critical (${st.used}/${st.cap} req/h used, ${st.remaining} left). Batch ALL remaining reads/edits into one round and chain shell commands with &&.`;
  }
  if (guard.consecutiveExploreRounds >= 4) {
    guard.lastWarningRound = roundIndex;
    return `Efficiency guard: ${guard.consecutiveExploreRounds} consecutive read/explore turns without an edit or answer. Batch remaining reads now and execute the edit.`;
  }
  if (guard.shellAntiPatternHits >= 3 && roundIndex - guard.lastWarningRound >= 4) {
    guard.lastWarningRound = roundIndex;
    return 'Tool discipline: stop using run_command for cat/ls/grep/find. Use native read_file, list_files, and search_files in a single parallel batch.';
  }
  return null;
}

function stableSerialize(value) {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableSerialize(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(value[k])}`).join(',')}}`;
}

// deterministic key builder so `{ a: 1, b: 2 }` and `{ b: 2, a: 1 }` hit the exact same cache slot
function canonicalCacheKey(toolName, args) {
  const safe = args && typeof args === 'object' ? args : {};
  const keys = Object.keys(safe).sort();
  const pairs = [];
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    const v = safe[k];
    if (v && typeof v === 'object') {
      try { pairs.push(`${k}=${stableSerialize(v)}`); } catch (_) { pairs.push(`${k}=?`); }
    } else {
      pairs.push(`${k}=${String(v)}`);
    }
  }
  return `${toolName}::${pairs.join('|')}`;
}

// sweeps expired cache entries so long-running TUI sessions don't hold dead strings
function pruneExpiredCacheEntries(guard, nowMs = Date.now()) {
  if (!guard || !(guard.readCache instanceof Map)) return 0;
  let removed = 0;
  for (const [k, entry] of guard.readCache.entries()) {
    if (!entry || nowMs - entry.ts > CACHE_TTL_MS) {
      guard.readCache.delete(k);
      removed += 1;
    }
  }
  return removed;
}

// returns cached read-only result if fresh, unmodified on disk, and no mutation happened since it was stored
function lookupCachedReadResult(guard, toolName, args) {
  if (!guard || !CACHEABLE_READ_TOOLS.has(toolName)) return null;
  const key = canonicalCacheKey(toolName, args);
  const hit = guard.readCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > CACHE_TTL_MS) {
    guard.readCache.delete(key);
    return null;
  }
  // validate live mtime/size for read_file so external edits or concurrent agent collisions never serve stale bytes
  if (toolName === 'read_file' && hit.absPath && hit.mtimeMs != null) {
    try {
      const st = fs.statSync(hit.absPath);
      if (!st.isFile() || st.mtimeMs !== hit.mtimeMs || st.size !== hit.size) {
        guard.readCache.delete(key);
        return null;
      }
    } catch (_) {
      guard.readCache.delete(key);
      return null;
    }
  }
  guard.readCacheHits += 1;
  guard.tokensSavedEst += estimateTokenCount(hit.result && hit.result.result);
  return hit.result;
}

// saves a successful read-only tool outcome in the bounded LRU-ish session cache
function storeCachedReadResult(guard, toolName, args, result) {
  if (!guard || !CACHEABLE_READ_TOOLS.has(toolName) || !result || !result.ok) return;
  const key = canonicalCacheKey(toolName, args);
  if (guard.readCache.size >= 160) {
    pruneExpiredCacheEntries(guard);
    // still full after sweeping expired entries -> evict oldest insertion
    if (guard.readCache.size >= 160) {
      const oldestKey = guard.readCache.keys().next().value;
      if (oldestKey !== undefined) guard.readCache.delete(oldestKey);
    }
  }
  let absPath = '';
  let mtimeMs = null;
  let size = null;
  if (toolName === 'read_file') {
    absPath = extractTargetFilePath(args, guard.cwd);
    if (absPath) {
      try {
        const st = fs.statSync(absPath);
        if (st.isFile()) { mtimeMs = st.mtimeMs; size = st.size; }
      } catch (_) {}
    }
  }
  guard.readCache.set(key, { ts: Date.now(), result, absPath, mtimeMs, size });
}

// wipes read cache whenever a file edit or shell command might have altered workspace state
function invalidateReadCache(guard, toolName) {
  if (!guard) return;
  if (MUTATING_TOOLS.has(toolName)) {
    guard.readCache.clear();
    // also invalidate workspace file list cache if a file was created/deleted/moved
    if (toolName === 'write_file' || toolName === 'delete_file' || toolName === 'run_command') {
      guard.workspaceFileCache.ts = 0;
    }
  }
}

// extracts canonical file path from any of the inconsistent tool arg conventions
function extractTargetFilePath(args, baseCwd = process.cwd()) {
  if (!args || typeof args !== 'object') return '';
  const raw = args.Path || args.path || args.file || args.target_file || args.TargetFile || '';
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(baseCwd, trimmed);
}

// indexes exported symbols from a JS/TS/Py/C++ file so we can sanity-check references
function indexFileExportsAndSymbols(guard, absPath) {
  if (!guard || !absPath) return null;
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size > 512 * 1024) return null;
    const prev = guard.symbolIndex.get(absPath);
    if (prev && prev.mtimeMs === stat.mtimeMs) return prev;
    const src = fs.readFileSync(absPath, 'utf8');
    const symbols = new Set();
    // quick regex sweep for function/class/const declarations + module.exports without booting a full AST parser
    const fnMatches = src.matchAll(/(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|class\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g);
    for (const m of fnMatches) {
      const sym = m[1] || m[2] || m[3];
      if (sym && sym.length > 1) symbols.add(sym);
    }
    const entry = { mtimeMs: stat.mtimeMs, symbols };
    if (guard.symbolIndex.size >= 200) {
      const oldest = guard.symbolIndex.keys().next().value;
      if (oldest !== undefined) guard.symbolIndex.delete(oldest);
    }
    guard.symbolIndex.set(absPath, entry);
    return entry;
  } catch (_) {
    return null;
  }
}

// records verified file paths on disk and indexes their symbols opportunistically
function recordVerifiedPath(guard, rawPath) {
  if (!guard || !rawPath) return;
  const p = String(rawPath).trim();
  if (!p) return;
  const abs = path.isAbsolute(p) ? p : path.resolve(guard.cwd, p);
  guard.verifiedPaths.add(abs);
  guard.verifiedPaths.add(p);
  if (/\.(?:js|cjs|mjs|ts|tsx|py|cpp|hpp|h)$/.test(abs)) {
    indexFileExportsAndSymbols(guard, abs);
  }
}

// bounded levenshtein distance so we can suggest the real file when the model hallucinates a typo
function levenshteinBounded(aRaw, bRaw, maxDist = 4) {
  const a = String(aRaw || '');
  const b = String(bRaw || '');
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    // early bailout when every cell in this row already exceeds maxDist
    if (rowMin > maxDist) return maxDist + 1;
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

// collects shallow workspace files (cached 30s) so typo suggestions don't crawl node_modules
function listShallowWorkspaceFiles(guard) {
  if (!guard) return [];
  const now = Date.now();
  if (now - guard.workspaceFileCache.ts < 30000 && guard.workspaceFileCache.files.length > 0) {
    return guard.workspaceFileCache.files;
  }
  const results = [];
  const queue = [''];
  let idx = 0;
  // iterative BFS capped at 600 files so huge monorepos never stall the event loop
  while (idx < queue.length && results.length < 600) {
    const rel = queue[idx++];
    const abs = rel ? path.join(guard.cwd, rel) : guard.cwd;
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch (_) { continue; }
    for (let i = 0; i < entries.length; i += 1) {
      const ent = entries[i];
      if (!ent || ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'build' || ent.name === 'dist') continue;
      const nextRel = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (nextRel.split('/').length <= 4) queue.push(nextRel);
      } else if (ent.isFile()) {
        results.push(nextRel);
        if (results.length >= 600) break;
      }
    }
  }
  guard.workspaceFileCache = { ts: now, files: results };
  return results;
}

// finds up to 3 closest existing workspace paths for a hallucinated/misspelled target path
function suggestNearestWorkspacePath(guard, missingTarget) {
  const base = path.basename(String(missingTarget || '')).toLowerCase();
  if (!base) return [];
  const files = listShallowWorkspaceFiles(guard);
  const scored = [];
  for (let i = 0; i < files.length; i += 1) {
    const fp = files[i];
    const candBase = path.basename(fp).toLowerCase();
    if (candBase === base) {
      scored.push({ fp, dist: 0 });
      continue;
    }
    const dist = levenshteinBounded(base, candBase, 3);
    if (dist <= 3) scored.push({ fp, dist });
  }
  scored.sort((a, b) => a.dist - b.dist || a.fp.length - b.fp.length);
  return scored.slice(0, 3).map((s) => s.fp);
}

// catches hallucinated file paths BEFORE executing read_file/edit_file so we save failed round-trips
function checkPathGrounding(guard, toolName, args) {
  if (!guard || !args || typeof args !== 'object') return { ok: true };
  const target = args.Path || args.path || args.file || args.target_file || args.TargetFile;
  if (!target || typeof target !== 'string') return { ok: true };
  if (toolName !== 'read_file' && toolName !== 'edit_file' && toolName !== 'replace_file_content') {
    return { ok: true };
  }
  const abs = path.isAbsolute(target) ? target : path.resolve(guard.cwd, target);
  try {
    if (fs.existsSync(abs)) {
      recordVerifiedPath(guard, abs);
      return { ok: true };
    }
    guard.verifiedPaths.delete(abs);
    guard.verifiedPaths.delete(target);
  } catch (_) {
    return { ok: true };
  }
  guard.hallucinationFlags += 1;
  const suggestions = suggestNearestWorkspacePath(guard, target);
  const hint = suggestions.length ? ` Did you mean: ${suggestions.join(', ')}?` : ' Use find_files or list_files to locate the exact path.';
  return {
    ok: false,
    reason: `Path not found on disk: "${target}".${hint}`,
  };
}

// splits a raw shell command string into pipeline/chain stages for inspection
function tokenizeShellPipeline(rawCmd) {
  const src = String(rawCmd || '').trim();
  if (!src) return [];
  const stages = [];
  let buf = '';
  let quote = null;
  let escaped = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (escaped) {
      buf += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      buf += ch;
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      buf += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    // split on &&, ||, or ; outside quotes
    if ((ch === '&' && src[i + 1] === '&') || (ch === '|' && src[i + 1] === '|')) {
      if (buf.trim()) stages.push({ op: src.slice(i, i + 2), cmd: buf.trim() });
      buf = '';
      i += 1;
      continue;
    }
    if (ch === ';') {
      if (buf.trim()) stages.push({ op: ';', cmd: buf.trim() });
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) stages.push({ op: '', cmd: buf.trim() });
  return stages;
}

// checks if a shell command is secretly trying to cat/ls/grep/find instead of using native tools
function detectRedundantShellRead(guard, rawCmd) {
  const stages = tokenizeShellPipeline(rawCmd);
  if (stages.length === 0) return false;
  for (let i = 0; i < stages.length; i += 1) {
    const firstWord = stages[i].cmd.split(/\s+/)[0].replace(/^.*\//, '').toLowerCase();
    if (SHELL_READ_ANTI_PATTERNS.has(firstWord)) {
      if (guard) guard.shellAntiPatternHits += 1;
      return true;
    }
  }
  return false;
}

// checks if a run_command call is safe to &&-coalesce with adjacent run_command calls
function isSafeToCoalesceShell(args) {
  if (!args || typeof args !== 'object') return false;
  if (args.background || args.isDaemon || args.IsDaemon) return false;
  const cmd = String(args.CommandLine || args.command || args.cmd || '').trim();
  if (!cmd) return false;
  // never coalesce heredocs or trailing & background jobs because `&&` after them breaks bash syntax
  if (cmd.includes('<<') || /(?:^|[^&])&\s*$/.test(cmd)) return false;
  return true;
}

function extractShellCommandString(args) {
  if (!args || typeof args !== 'object') return '';
  return String(args.CommandLine || args.command || args.cmd || '').trim();
}

function extractShellCwd(args, fallbackCwd) {
  if (!args || typeof args !== 'object') return fallbackCwd;
  const raw = args.cwd || args.Cwd || args.workdir || '';
  if (!raw || typeof raw !== 'string') return fallbackCwd;
  return path.isAbsolute(raw) ? raw : path.resolve(fallbackCwd, raw);
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

// collapses multiple sequential shell calls (including `cd foo` + `cmake` + `npm test`) into ONE && chain
function buildChainedShellCommand(cmdItems, defaultCwd) {
  const parts = [];
  let activeDir = defaultCwd;
  for (let i = 0; i < cmdItems.length; i += 1) {
    const item = cmdItems[i];
    const itemCwd = extractShellCwd(item.args, defaultCwd);
    let rawCmd = extractShellCommandString(item.args);
    if (!rawCmd) continue;
    if (itemCwd !== activeDir) {
      parts.push(`cd ${shellQuote(itemCwd)}`);
      activeDir = itemCwd;
    }
    rawCmd = rawCmd.replace(/;+\s*$/, '').trim();
    if (!rawCmd) continue;
    // wrap || or ; commands in `{ ...; }` so joining with `&&` preserves exact operator precedence
    if (/(?:\|\||;)/.test(rawCmd) && !rawCmd.startsWith('{') && !rawCmd.startsWith('(')) {
      const stages = tokenizeShellPipeline(rawCmd);
      if (stages.length > 1) rawCmd = `{ ${rawCmd}; }`;
    }
    const pureCd = rawCmd.match(/^cd\s+(.+)$/);
    if (pureCd && !rawCmd.includes('&&') && !rawCmd.includes(';') && !rawCmd.includes('||') && !rawCmd.includes('|')) {
      const targetDir = pureCd[1].trim().replace(/^['"]|['"]$/g, '');
      activeDir = path.isAbsolute(targetDir) ? targetDir : path.resolve(activeDir, targetDir);
      parts.push(rawCmd);
    } else {
      parts.push(rawCmd);
    }
  }
  return parts.join(' && ');
}

// scans one round's tool calls and merges consecutive run_command calls into a single execution
async function coalesceShellCallsInRound(normalizedCalls, preparedResults, guard, runToolCallFn, parseArgsFn, stepFn, ctx) {
  if (!Array.isArray(normalizedCalls) || normalizedCalls.length < 2) return 0;
  const opts = ctx && typeof ctx === 'object' ? ctx : {};
  if (Number.isFinite(opts.maxRemaining) && opts.maxRemaining <= 0) return 0;
  const startAt = Number.isInteger(opts.startIndex) && opts.startIndex >= 0 ? opts.startIndex : 0;
  const stopAtNonShell = opts.stopAtNonShell === true;
  let savedCount = 0;
  let i = startAt;
  while (i < normalizedCalls.length) {
    const cur = normalizedCalls[i];
    if (!cur || !cur.parts || cur.parts.name !== 'run_command' || preparedResults.has(i)) {
      if (stopAtNonShell) break;
      i += 1;
      continue;
    }
    const group = [];
    let j = i;
    while (j < normalizedCalls.length) {
      const candidate = normalizedCalls[j];
      if (!candidate || !candidate.parts || candidate.parts.name !== 'run_command' || preparedResults.has(j)) break;
      let parsedArgs = {};
      try { parsedArgs = parseArgsFn(candidate.parts.rawArguments); } catch (_) { parsedArgs = {}; }
      detectRedundantShellRead(guard, extractShellCommandString(parsedArgs));
      if (!isSafeToCoalesceShell(parsedArgs)) break;
      group.push({ index: j, item: candidate, args: parsedArgs });
      j += 1;
    }
    if (group.length < 2) {
      if (stopAtNonShell) break;
      i = Math.max(i + 1, j);
      continue;
    }
    const baseCwd = (guard && guard.cwd) || process.cwd();
    const firstCwd = extractShellCwd(group[0].args, baseCwd);
    const sameCwd = group.every((g) => extractShellCwd(g.args, baseCwd) === firstCwd);
    const chainCwd = sameCwd ? firstCwd : baseCwd;
    const chainedCmd = buildChainedShellCommand(group, chainCwd);
    if (!chainedCmd) {
      if (stopAtNonShell) break;
      i = j;
      continue;
    }
    const lead = group[0];
    const mergedArgs = { ...lead.args };
    delete mergedArgs.cmd;
    mergedArgs.command = chainedCmd;
    if ('CommandLine' in mergedArgs) mergedArgs.CommandLine = chainedCmd;
    if (sameCwd && lead.args.cwd) mergedArgs.cwd = lead.args.cwd;
    else if (!sameCwd) mergedArgs.cwd = baseCwd;
    const mergedParts = {
      ...lead.item.parts,
      rawArguments: JSON.stringify(mergedArgs),
    };
    const mergedCall = {
      ...lead.item.call,
      function: {
        ...(lead.item.call && lead.item.call.function ? lead.item.call.function : {}),
        name: 'run_command',
        arguments: mergedParts.rawArguments,
      },
    };
    if (typeof stepFn === 'function') {
      stepFn({
        phase: 'workflow-coalesce',
        text: `Coalesced ${group.length} shell calls into 1 chained command`,
        count: group.length,
        command: chainedCmd,
      });
    }
    const mergedResult = await runToolCallFn(mergedCall, lead.index, opts.onToolCall, stepFn, mergedParts, opts.toolRunOptions);
    preparedResults.set(lead.index, mergedResult);
    for (let k = 1; k < group.length; k += 1) {
      const follower = group[k];
      const mergedText = `[Coalesced into ${lead.item.parts.id}: \`${chainedCmd}\`]\n${(mergedResult && (mergedResult.result || mergedResult.content)) || ''}`;
      preparedResults.set(follower.index, {
        ...mergedResult,
        id: follower.item.parts.id,
        coalescedInto: lead.item.parts.id,
        args: follower.args,
        result: mergedText,
        content: mergedText,
      });
    }
    const delta = group.length - 1;
    savedCount += delta;
    if (guard) {
      guard.coalescedShellSaved += delta;
      invalidateReadCache(guard, 'run_command');
    }
    if (stopAtNonShell) break;
    i = j;
  }
  return savedCount;
}

// strips noisy npm/cmake/compiler progress chatter while keeping errors and final summaries
function summarizeBuildLogNoise(text) {
  const lines = String(text || '').split('\n');
  if (lines.length <= 45) return text;
  const kept = [];
  let droppedBoilerplate = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    // keep first 15 and last 25 lines unconditionally, plus any error/warning/pass/fail lines in between
    if (i < 15 || i >= lines.length - 25 || /\b(?:error|err!|warn|warning|failed|fatal|passed|passing|failing|exception|traceback|assert)\b/i.test(ln)) {
      kept.push(ln);
    } else if (/^\s*\[\s*\d+%\]\s+Building\s+|^\s*added\s+\d+\s+packages|^\s*npm\s+(?:warn|notice)|^\s*Consolidate compiler/i.test(ln)) {
      droppedBoilerplate += 1;
    } else {
      kept.push(ln);
    }
  }
  if (droppedBoilerplate === 0) return text;
  return `${kept.join('\n')}\n[... ${droppedBoilerplate} boilerplate build lines stripped ...]`;
}

// strips ansi escapes, spinner CR overwrites, and applies smart head+tail compaction for LLM history
function compactToolResultForHistory(toolName, args, rawText, maxChars = 12000, guard = null) {
  const orig = String(rawText == null ? '' : rawText);
  if (!orig) return '';
  let text = orig;
  // strip ANSI color/cursor sequences so colored test output doesn't inflate cache-read tokens
  text = text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  // collapse carriage-return spinner overwrites
  text = text.replace(/[^\n]*\r(?!\n)/g, '');
  // collapse 3+ blank lines down to 1
  text = text.replace(/\n{3,}/g, '\n\n');
  if (toolName === 'run_command') {
    text = summarizeBuildLogNoise(text);
  }
  if (text.length > maxChars) {
    const readHint = toolName === 'read_file' ? '; call read_file with start_line/end_line to inspect omitted lines' : '';
    const lines = text.split('\n');
    if (lines.length > 160) {
      const head = lines.slice(0, 65).join('\n');
      const tail = lines.slice(-85).join('\n');
      const omitted = lines.length - 150;
      const joined = `${head}\n\n[... ${omitted} middle lines omitted to save tokens${readHint} ...]\n\n${tail}`;
      text = joined.length <= maxChars ? joined : text;
    }
    if (text.length > maxChars) {
      const headChars = Math.floor(maxChars * 0.42);
      const tailChars = Math.max(200, maxChars - headChars - 120);
      const dropped = text.length - headChars - tailChars;
      text = `${text.slice(0, headChars)}\n\n[... ${dropped} chars omitted to save tokens${readHint} ...]\n\n${text.slice(-tailChars)}`;
    }
  }
  if (guard && orig.length > text.length) {
    guard.tokensSavedEst += estimateTokenCount(orig) - estimateTokenCount(text);
  }
  return text;
}

function readRangeOf(args) {
  if (!args || typeof args !== 'object') return { start: null, end: null };
  const s = Number.isInteger(args.start_line) && args.start_line >= 1 ? args.start_line : null;
  const e = Number.isInteger(args.end_line) && args.end_line >= 1 ? args.end_line : null;
  return { start: s, end: e };
}

function readRangeCovers(newer, older) {
  if (newer.start == null && newer.end == null) return true;
  if (older.start == null && older.end == null) return false;
  if (newer.start === older.start && newer.end === older.end) return true;
  if (newer.start != null && newer.end != null && older.start != null && older.end != null) {
    return newer.start <= older.start && newer.end >= older.end;
  }
  if (newer.start != null && newer.end == null && older.start != null) {
    return newer.start <= older.start;
  }
  return false;
}

function extractMutationTargetPaths(toolName, args, cwd) {
  const out = new Set();
  const single = extractTargetFilePath(args, cwd);
  if (single) out.add(single);
  if (toolName === 'apply_patch' && args && typeof args.patch === 'string') {
    const m = args.patch.match(/^\*\*\* (?:Update|Add) File: (.+)$/m);
    if (m && m[1].trim()) {
      const p = m[1].trim();
      out.add(path.isAbsolute(p) ? p : path.resolve(cwd, p));
    }
  }
  if (toolName === 'apply_multi' && args && Array.isArray(args.edits)) {
    for (let i = 0; i < args.edits.length; i += 1) {
      const ep = extractTargetFilePath(args.edits[i], cwd);
      if (ep) out.add(ep);
    }
  }
  return out;
}

// replaces earlier read_file tool outputs for the same file in messages so stale copies don't bloat cache reads
function dedupeStaleReadsInMessages(messages, guard, toolName, args, excludeCallId = null) {
  if (!Array.isArray(messages) || !guard) return 0;
  if (toolName !== 'read_file' && toolName !== 'edit_file' && toolName !== 'write_file'
    && toolName !== 'replace_file_content' && toolName !== 'apply_patch' && toolName !== 'apply_multi') {
    return 0;
  }
  const targetPaths = toolName === 'read_file'
    ? (() => {
      const p = extractTargetFilePath(args, guard.cwd);
      return p ? new Set([p]) : new Set();
    })()
    : extractMutationTargetPaths(toolName, args, guard.cwd);
  if (targetPaths.size === 0) return 0;
  const newRange = toolName === 'read_file' ? readRangeOf(args) : null;
  const staleCallIds = new Set();
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (!m || m.role !== 'assistant' || !Array.isArray(m.tool_calls)) continue;
    for (let j = 0; j < m.tool_calls.length; j += 1) {
      const tc = m.tool_calls[j];
      const fnName = tc && tc.function && tc.function.name;
      if (fnName !== 'read_file') continue;
      if (excludeCallId && tc.id === excludeCallId) continue;
      try {
        const tcArgs = JSON.parse(tc.function.arguments || '{}');
        const tcPath = extractTargetFilePath(tcArgs, guard.cwd);
        if (!tcPath || !targetPaths.has(tcPath) || !tc.id) continue;
        // when paging through a large file with start_line/end_line, keep non-overlapping chunks intact
        if (toolName === 'read_file' && !readRangeCovers(newRange, readRangeOf(tcArgs))) continue;
        staleCallIds.add(tc.id);
      } catch (_) {}
    }
  }
  if (staleCallIds.size === 0) return 0;
  let replaced = 0;
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (!m || m.role !== 'tool' || !staleCallIds.has(m.tool_call_id)) continue;
    if (typeof m.content === 'string' && m.content.length > 180 && !m.content.startsWith('[Superseded read_file')) {
      const saved = estimateTokenCount(m.content) - 18;
      if (saved > 0) guard.tokensSavedEst += saved;
      guard.staleReadsPruned += 1;
      const firstTarget = targetPaths.values().next().value;
      m.content = `[Superseded read_file(${path.basename(firstTarget)}) — omitted to save cache-read tokens]`;
      replaced += 1;
    }
  }
  return replaced;
}

// trims old bulky tool results beyond the newest N tool messages so cache_read stays lean in long turns
function pruneOldToolOutputsInPlace(messages, guard, keepNewestTools = 8) {
  if (!Array.isArray(messages)) return 0;
  const toolIndices = [];
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i] && messages[i].role === 'tool') toolIndices.push(i);
  }
  if (toolIndices.length <= keepNewestTools) return 0;
  const cutoff = toolIndices.length - keepNewestTools;
  let pruned = 0;
  for (let idx = 0; idx < cutoff; idx += 1) {
    const m = messages[toolIndices[idx]];
    if (!m || typeof m.content !== 'string') continue;
    if (m.content.length <= 600 || m.content.startsWith('[Superseded ') || m.content.startsWith('[Compacted ')) continue;
    const saved = estimateTokenCount(m.content) - 40;
    if (guard && saved > 0) guard.tokensSavedEst += saved;
    const firstLine = m.content.split('\n')[0].slice(0, 120);
    m.content = `[Compacted earlier tool output (${m.content.length} chars): ${firstLine} …]`;
    pruned += 1;
  }
  return pruned;
}

// updates a trailing guard note only if already at the tail, preserving historical prefix bytes for KV prompt caching
function upsertGuardNoteInMessages(messages, noteText) {
  if (!Array.isArray(messages) || !noteText) return;
  const last = messages[messages.length - 1];
  if (last && last.role === 'system' && last._hhrGuardNote) {
    last.content = noteText;
    return;
  }
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m && m.role === 'system' && m._hhrGuardNote) {
      if (m.content === noteText) return;
      break;
    }
  }
  messages.push({ role: 'system', content: noteText, _hhrGuardNote: true });
}

// returns a compact one-line summary of tokens & requests saved this session
function computeSessionSavingsReport(guard) {
  if (!guard) return '0 req saved · ~0 tok saved';
  const reqsSaved = (guard.coalescedShellSaved || 0) + (guard.readCacheHits || 0);
  const toks = guard.tokensSavedEst || 0;
  const pruned = guard.staleReadsPruned || 0;
  return `${reqsSaved} req saved (${guard.coalescedShellSaved || 0} chained, ${guard.readCacheHits || 0} cached) · ~${toks} tok saved · ${pruned} stale reads pruned`;
}

// builds a compact pre-edit grounding header (line count, imports, exported symbols) so mid-tier models never guess signatures
function buildPreEditGroundingHeader(guard, rawTarget) {
  if (!rawTarget || typeof rawTarget !== 'string') return null;
  const baseCwd = (guard && guard.cwd) || process.cwd();
  const abs = path.isAbsolute(rawTarget) ? rawTarget : path.resolve(baseCwd, rawTarget);
  try {
    if (!fs.existsSync(abs)) return null;
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size > 512 * 1024) return null;
    const src = fs.readFileSync(abs, 'utf8');
    const lineCount = src.split('\n').length;
    const syms = [];
    // extract top-level function/class/export names without spinning up a full parser
    const re = /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|class\s+([A-Za-z_$][\w$]*)|def\s+([A-Za-z_]\w*)/g;
    let m;
    while ((m = re.exec(src)) !== null && syms.length < 24) {
      const name = m[1] || m[2] || m[3];
      if (name && !syms.includes(name)) syms.push(name);
    }
    const rel = path.relative(baseCwd, abs) || abs;
    return `[Pre-edit ground: ${rel} (${lineCount} lines) | symbols: ${syms.length ? syms.join(', ') : '(none)'}]`;
  } catch (_) {
    return null;
  }
}

function scanLinesForSanity(lines, issues, prefixChar) {
  let hasConflictBoundary = false;
  let sawConflictStart = false;
  let hasConflictDivider = false;
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    if (prefixChar) {
      if (!ln.startsWith(prefixChar) || ln.startsWith('+++')) continue;
    }
    const body = prefixChar ? ln.slice(1) : ln;
    if (/^<{7}(?:\s|$)/.test(body)) {
      hasConflictBoundary = true;
      sawConflictStart = true;
    } else if (/^={7}(?:\s|$)/.test(body)) {
      if (sawConflictStart) hasConflictDivider = true;
    } else if (/^>{7}(?:\s|$)/.test(body)) {
      hasConflictBoundary = true;
      sawConflictStart = false;
    } else if (/TODO:\s*implement|FIXME:\s*stub/i.test(body)) {
      issues.push(`Leftover placeholder in diff: ${body.slice(0, 80).trim()}`);
    }
  }
  if (hasConflictBoundary || hasConflictDivider) {
    issues.push('Git conflict marker found in diff');
  }
}

// runs a fast local git diff sanity scan before final answer to catch placeholders, conflict markers, or broken relative requires
function runDiffSanityCheck(cwd = process.cwd(), changedPaths = null) {
  const { execFileSync } = require('node:child_process');
  try {
    const base = path.resolve(cwd || process.cwd());
    const relTargets = [];
    if (Array.isArray(changedPaths) && changedPaths.length > 0) {
      const seen = new Set();
      for (const raw of changedPaths) {
        if (!raw || typeof raw !== 'string') continue;
        const abs = path.isAbsolute(raw) ? raw : path.resolve(base, raw);
        const rel = path.relative(base, abs);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
        if (!seen.has(rel)) { seen.add(rel); relTargets.push(rel); }
      }
    }
    const diffArgs = ['diff', '--unified=0', '--no-color'];
    if (relTargets.length > 0) diffArgs.push('--', ...relTargets);
    const diff = execFileSync('git', diffArgs, {
      cwd: base,
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const issues = [];
    if (diff && diff.trim()) {
      scanLinesForSanity(diff.split('\n'), issues, '+');
    }
    // also inspect newly created untracked target files not yet visible in `git diff`
    if (relTargets.length > 0) {
      let untrackedOut = '';
      try {
        untrackedOut = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', ...relTargets], {
          cwd: base,
          encoding: 'utf8',
          timeout: 2000,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
      } catch (_) {}
      const untracked = untrackedOut.split(/\r?\n/).filter(Boolean);
      for (const rel of untracked) {
        try {
          const full = path.join(base, rel);
          const st = fs.statSync(full);
          if (!st.isFile() || st.size > 512 * 1024) continue;
          scanLinesForSanity(fs.readFileSync(full, 'utf8').split(/\r?\n/), issues, '');
        } catch (_) {}
      }
    }
    return { ok: issues.length === 0, issues: Array.from(new Set(issues)).slice(0, 5) };
  } catch (_) {
    return { ok: true, issues: [] };
  }
}

// replaces unloaded/evicted skill tool-result blocks in messages with a 1-line stub so context stays clean
function evictStaleSkillBlocksInMessages(messages, unloadedNames = []) {
  if (!Array.isArray(messages) || !Array.isArray(unloadedNames) || unloadedNames.length === 0) return 0;
  const targets = new Set(unloadedNames.map((n) => String(n || '').trim()).filter(Boolean));
  let replaced = 0;
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (!m || m.role !== 'tool' || typeof m.content !== 'string') continue;
    for (const name of targets) {
      if (m.content.startsWith(`Loaded skill "${name}"`) && m.content.length > 80) {
        m.content = `[unloaded skill: ${name}]`;
        replaced += 1;
        break;
      }
    }
  }
  return replaced;
}

// ticks active skill TTLs each round and evicts skills idle for >= 3 rounds
function trackSkillUsageRound(skillRuntime, messages, guard, normalizedCalls = []) {
  if (!skillRuntime || typeof skillRuntime.tickRound !== 'function') return [];
  const touched = [];
  for (let i = 0; i < normalizedCalls.length; i += 1) {
    const p = normalizedCalls[i] && normalizedCalls[i].parts;
    if (p && p.name === 'load_skill') {
      try {
        const a = JSON.parse(p.rawArguments || '{}');
        if (a && a.name) touched.push(String(a.name));
      } catch (_) {
        try {
          const loose = require('./jsonrepair').parseLoose(p.rawArguments || '{}');
          if (loose && loose.ok && loose.value && loose.value.name) touched.push(String(loose.value.name));
        } catch (__) {}
      }
    }
  }
  const evicted = skillRuntime.tickRound(3, touched);
  if (evicted.length) {
    const names = evicted.map((e) => e.name);
    evictStaleSkillBlocksInMessages(messages, names);
    if (guard) {
      for (const ev of evicted) guard.tokensSavedEst += ev.tokensFreed || 0;
    }
  }
  return evicted;
}

// returns a compact horizon-deliberation summary for multi-file edits so downstream invariants stay checked
function checkMultiHorizonReadiness(guard, normalizedCalls = []) {
  if (!guard || !Array.isArray(normalizedCalls)) return { ok: true, targets: [] };
  const targets = [];
  for (let i = 0; i < normalizedCalls.length; i += 1) {
    const p = normalizedCalls[i] && normalizedCalls[i].parts;
    if (!p || (p.name !== 'edit_file' && p.name !== 'write_file' && p.name !== 'apply_patch' && p.name !== 'apply_multi')) continue;
    let parsed = null;
    try {
      parsed = JSON.parse(p.rawArguments || '{}');
    } catch (_) {
      try {
        const loose = require('./jsonrepair').parseLoose(p.rawArguments || '{}');
        if (loose && loose.ok && loose.value && typeof loose.value === 'object') parsed = loose.value;
      } catch (__) {}
    }
    if (!parsed) continue;
    if (p.name === 'apply_multi' && Array.isArray(parsed.edits)) {
      for (let k = 0; k < parsed.edits.length; k += 1) {
        const t = extractTargetFilePath(parsed.edits[k], guard.cwd);
        if (t) targets.push(t);
      }
      continue;
    }
    const t = extractTargetFilePath(parsed, guard.cwd);
    if (t) targets.push(t);
  }
  return { ok: true, targets };
}

// guarantees every assistant.tool_calls message is immediately followed by tool results for every tool_call_id
function sanitizeToolCallPairs(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return messages;
  const out = [];
  let i = 0;
  while (i < messages.length) {
    const msg = messages[i];
    if (msg && msg.role === 'tool') {
      // drop orphaned tool messages that have no matching preceding assistant.tool_calls
      i += 1;
      continue;
    }
    if (!msg || msg.role !== 'assistant' || !Array.isArray(msg.tool_calls) || msg.tool_calls.length === 0) {
      out.push(msg);
      i += 1;
      continue;
    }
    const expectedIds = [];
    for (let t = 0; t < msg.tool_calls.length; t += 1) {
      const tc = msg.tool_calls[t];
      if (tc && tc.id) expectedIds.push(String(tc.id));
    }
    if (expectedIds.length === 0) {
      out.push(msg);
      i += 1;
      continue;
    }
    const expectedSet = new Set(expectedIds);
    const matchedTools = new Map();
    const displaced = [];
    let j = i + 1;
    // scan forward until the next assistant message to gather all tool results & any stray system/user notes
    while (j < messages.length && messages[j] && messages[j].role !== 'assistant') {
      const nextMsg = messages[j];
      if (nextMsg.role === 'tool') {
        if (nextMsg.tool_call_id && expectedSet.has(String(nextMsg.tool_call_id))) {
          matchedTools.set(String(nextMsg.tool_call_id), nextMsg);
        }
      } else {
        displaced.push(nextMsg);
      }
      j += 1;
    }
    out.push(msg);
    for (let k = 0; k < expectedIds.length; k += 1) {
      const id = expectedIds[k];
      const matched = matchedTools.get(id);
      if (!matched) {
        out.push({ role: 'tool', tool_call_id: id, content: '[tool execution failed or aborted]' });
      } else if (matched.content == null || matched.content === '') {
        out.push({ ...matched, content: '[ok]' });
      } else {
        out.push(matched);
      }
    }
    for (let d = 0; d < displaced.length; d += 1) {
      out.push(displaced[d]);
    }
    i = j;
  }
  messages.length = 0;
  for (let k = 0; k < out.length; k += 1) messages.push(out[k]);
  return messages;
}

// probes $HOME, /home/*, /Users/*, and parent directory in-process when a target path is missing or denied
function probeMissingPathHint(rawTarget, cwd = process.cwd()) {
  const osMod = require('node:os');
  const homeDir = osMod.homedir();
  const raw = String(rawTarget || '').trim();
  if (!raw) return '';
  const base = path.basename(raw).toLowerCase();
  const candidates = [];
  const seen = new Set();
  const addIfExists = (p) => {
    const abs = path.resolve(p);
    if (seen.has(abs)) return;
    seen.add(abs);
    try { if (fs.existsSync(abs)) candidates.push(abs); } catch (_) {}
  };

  // check $HOME/<base> and case-insensitive / typo matches inside $HOME
  let homeEntries = [];
  try {
    homeEntries = fs.readdirSync(homeDir, { withFileTypes: true }).map((e) => e.name).filter((n) => !n.startsWith('.'));
    for (const name of homeEntries) {
      if (name.toLowerCase() === base || levenshteinBounded(name.toLowerCase(), base, 2) <= 2) {
        addIfExists(path.join(homeDir, name));
      }
    }
  } catch (_) {}

  // also scan /home/*/<base> and /Users/*/<base> (maxdepth 2 equivalent)
  for (const root of ['/home', '/Users']) {
    try {
      if (!fs.existsSync(root)) continue;
      for (const userEnt of fs.readdirSync(root, { withFileTypes: true })) {
        if (!userEnt.isDirectory()) continue;
        const userDir = path.join(root, userEnt.name);
        try {
          for (const sub of fs.readdirSync(userDir, { withFileTypes: true })) {
            if (sub.name.toLowerCase() === base) addIfExists(path.join(userDir, sub.name));
          }
        } catch (_) {}
      }
    } catch (_) {}
  }

  // check parent directory listing if target parent exists
  let parentEntries = [];
  try {
    const parent = path.dirname(path.resolve(cwd, raw));
    if (fs.existsSync(parent)) {
      parentEntries = fs.readdirSync(parent).slice(0, 15);
    }
  } catch (_) {}

  const parts = [];
  if (candidates.length) parts.push(`Likely intended path(s): ${candidates.slice(0, 4).join(', ')}`);
  if (homeEntries.length) parts.push(`Home (~ = ${homeDir}) dirs: ${homeEntries.slice(0, 12).join(', ')}`);
  if (parentEntries.length) parts.push(`Parent entries: ${parentEntries.join(', ')}`);
  return parts.join(' | ');
}

// suggests parent-directory inspection when a path hits ENOENT or Permission denied instead of retrying mkdir -p
function detectEnoentOrPermissionRecovery(toolName, args, resultText) {
  const text = String(resultText || '');
  if (!/(?:ENOENT|no such file or directory|permission denied|EACCES)/i.test(text)) return null;
  const cmdStr = extractShellCommandString(args);
  const rawTarget = (args && (args.Path || args.path || args.file || args.target_file)) || '';
  const pathMatch = `${text} ${cmdStr} ${rawTarget}`.match(/(\/(?:home|Users)\/[^\s'"`:;]+)/i);
  if (pathMatch) {
    const hint = probeMissingPathHint(pathMatch[1]);
    return `Path recovery: "${pathMatch[1]}" hit ENOENT/Permission denied.${hint ? ` ${hint}` : ''} Use the real user path above instead of retrying mkdir -p.`;
  }
  return `Path recovery: ${toolName} hit ENOENT/Permission denied. Run one combined check (ls -ld "<target>" 2>/dev/null || ls -la ~) to spot typos, and never repeat the identical failing command.`;
}

module.exports = {
  DEFAULT_HOURLY_REQ_CAP,
  CACHEABLE_READ_TOOLS,
  MUTATING_TOOLS,
  SHELL_READ_ANTI_PATTERNS,
  createSessionGuardState,
  estimateTokenCount,
  recordModelRequest,
  getRateBudgetStatus,
  buildEfficiencyNudge,
  canonicalCacheKey,
  pruneExpiredCacheEntries,
  lookupCachedReadResult,
  storeCachedReadResult,
  invalidateReadCache,
  extractTargetFilePath,
  indexFileExportsAndSymbols,
  recordVerifiedPath,
  levenshteinBounded,
  listShallowWorkspaceFiles,
  suggestNearestWorkspacePath,
  checkPathGrounding,
  tokenizeShellPipeline,
  detectRedundantShellRead,
  isSafeToCoalesceShell,
  buildChainedShellCommand,
  coalesceShellCallsInRound,
  summarizeBuildLogNoise,
  compactToolResultForHistory,
  dedupeStaleReadsInMessages,
  pruneOldToolOutputsInPlace,
  evictOldestToolPairsForBudget,
  upsertGuardNoteInMessages,
  computeSessionSavingsReport,
  buildPreEditGroundingHeader,
  runDiffSanityCheck,
  evictStaleSkillBlocksInMessages,
  trackSkillUsageRound,
  checkMultiHorizonReadiness,
  sanitizeToolCallPairs,
  probeMissingPathHint,
  detectEnoentOrPermissionRecovery,
};
