'use strict';

// workflow-guard.js — stops the model from burning 200 req/h on 1-tool-at-a-time spam and hallucinated paths
// coalesces multi-step bash calls with &&, caches unchanged reads, and tracks rolling hourly request burn
const fs = require('node:fs');
const path = require('node:path');

// default hourly request cap for rate-limited providers (e.g. 200 req/h tiers)
const DEFAULT_HOURLY_REQ_CAP = 200;
const HOUR_MS = 3600 * 1000;

// tools whose output is safe to memoize until a file edit or shell mutation happens
const CACHEABLE_READ_TOOLS = new Set(['read_file', 'list_files', 'find_files', 'search_files']);
// tools that mutate disk state and therefore bust read caches immediately
const MUTATING_TOOLS = new Set(['write_file', 'edit_file', 'apply_patch', 'apply_multi', 'run_command', 'delete_file']);

// allocates per-session anti-spam, read-cache, path-grounding, and 200-req/h budget state
function createSessionGuardState(options = {}) {
  const hourlyCap = Math.max(10, Math.floor(Number(options && options.hourlyCap) || DEFAULT_HOURLY_REQ_CAP));
  const cwd = path.resolve(String((options && options.cwd) || process.cwd()));
  return {
    cwd,
    hourlyCap,
    startedAt: Date.now(),
    requestTimestamps: [],
    totalRequests: 0,
    totalToolCalls: 0,
    coalescedShellSaved: 0,
    readCacheHits: 0,
    hallucinationFlags: 0,
    consecutiveExploreRounds: 0,
    verifiedPaths: new Set(),
    readCache: new Map(),
    failedTargets: new Map(),
    lastWarningRound: -10,
  };
}

// prunes timestamps older than 1 hour and records a new model API request
function recordModelRequest(guard) {
  if (!guard || !Array.isArray(guard.requestTimestamps)) return null;
  const now = Date.now();
  const cutoff = now - HOUR_MS;
  // linear prune from front since timestamps are strictly non-decreasing
  while (guard.requestTimestamps.length > 0 && guard.requestTimestamps[0] < cutoff) {
    guard.requestTimestamps.shift();
  }
  guard.requestTimestamps.push(now);
  guard.totalRequests += 1;
  return getRateBudgetStatus(guard, now);
}

// computes remaining 200 req/h headroom and burn rate without mutating state
function getRateBudgetStatus(guard, nowMs = Date.now()) {
  if (!guard) return { used: 0, cap: DEFAULT_HOURLY_REQ_CAP, remaining: DEFAULT_HOURLY_REQ_CAP, pct: 0, burnPerMin: 0 };
  const cutoff = nowMs - HOUR_MS;
  let used = 0;
  for (let i = guard.requestTimestamps.length - 1; i >= 0; i -= 1) {
    if (guard.requestTimestamps[i] >= cutoff) used += 1;
    else break;
  }
  const cap = guard.hourlyCap || DEFAULT_HOURLY_REQ_CAP;
  const remaining = Math.max(0, cap - used);
  const pct = Math.min(100, Math.round((used / Math.max(1, cap)) * 100));
  // measure burn rate over the last 10 minutes so sudden tool-spam spikes show up fast
  const tenMinAgo = nowMs - 600000;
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
  };
}

// builds a short system nudge only when hourly budget gets tight or model is spamming turns
function buildEfficiencyNudge(guard, roundIndex = 0) {
  if (!guard) return null;
  if (roundIndex - guard.lastWarningRound < 3) return null;
  const st = getRateBudgetStatus(guard);
  if (st.pct >= 85) {
    guard.lastWarningRound = roundIndex;
    return `Rate budget critical (${st.used}/${st.cap} req/h used, ${st.remaining} left). Batch ALL remaining reads/edits into one round and chain shell commands with &&.`;
  }
  if (guard.consecutiveExploreRounds >= 4) {
    guard.lastWarningRound = roundIndex;
    return `Efficiency guard: ${guard.consecutiveExploreRounds} consecutive read/explore turns without an edit or answer. Batch any remaining reads together now and proceed to implementation.`;
  }
  return null;
}

// canonicalizes tool arguments into a deterministic cache key so key ordering doesn't miss hits
function canonicalCacheKey(toolName, args) {
  const safe = args && typeof args === 'object' ? args : {};
  const keys = Object.keys(safe).sort();
  const pairs = [];
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    const v = safe[k];
    pairs.push(`${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`);
  }
  return `${toolName}::${pairs.join('|')}`;
}

// checks if an identical read-only call already ran on an unmodified workspace
function lookupCachedReadResult(guard, toolName, args) {
  if (!guard || !CACHEABLE_READ_TOOLS.has(toolName)) return null;
  const key = canonicalCacheKey(toolName, args);
  const hit = guard.readCache.get(key);
  if (!hit) return null;
  // expire cache entries after 90 seconds so external edits aren't stale forever
  if (Date.now() - hit.ts > 90000) {
    guard.readCache.delete(key);
    return null;
  }
  guard.readCacheHits += 1;
  return hit.result;
}

// stores a successful read-only tool result in the session cache
function storeCachedReadResult(guard, toolName, args, result) {
  if (!guard || !CACHEABLE_READ_TOOLS.has(toolName) || !result || !result.ok) return;
  const key = canonicalCacheKey(toolName, args);
  // cap cache size so reading 500 files doesn't bloat memory
  if (guard.readCache.size >= 160) {
    const oldestKey = guard.readCache.keys().next().value;
    if (oldestKey !== undefined) guard.readCache.delete(oldestKey);
  }
  guard.readCache.set(key, { ts: Date.now(), result });
}

// busts cached reads whenever any file mutation or shell command runs
function invalidateReadCache(guard, toolName) {
  if (!guard) return;
  if (MUTATING_TOOLS.has(toolName)) {
    guard.readCache.clear();
  }
}

// records file paths seen by read/search/write tools so we know what's grounded on disk
function recordVerifiedPath(guard, rawPath) {
  if (!guard || !rawPath) return;
  const p = String(rawPath).trim();
  if (!p) return;
  const abs = path.isAbsolute(p) ? p : path.resolve(guard.cwd, p);
  guard.verifiedPaths.add(abs);
  guard.verifiedPaths.add(p);
}

// checks whether a read_file / edit_file target actually exists before burning a failed round-trip
function checkPathGrounding(guard, toolName, args) {
  if (!guard || !args || typeof args !== 'object') return { ok: true };
  const target = args.Path || args.path || args.file || args.target_file || args.TargetFile;
  if (!target || typeof target !== 'string') return { ok: true };
  // skip write_file because creating new files is obviously valid
  if (toolName === 'write_file') {
    recordVerifiedPath(guard, target);
    return { ok: true };
  }
  if (toolName !== 'read_file' && toolName !== 'edit_file' && toolName !== 'replace_file_content') {
    return { ok: true };
  }
  const abs = path.isAbsolute(target) ? target : path.resolve(guard.cwd, target);
  if (guard.verifiedPaths.has(abs)) return { ok: true };
  try {
    if (fs.existsSync(abs)) {
      recordVerifiedPath(guard, abs);
      return { ok: true };
    }
  } catch (_) {
    // if fs.existsSync throws due to permissions, let the real tool handle it
    return { ok: true };
  }
  guard.hallucinationFlags += 1;
  return {
    ok: false,
    reason: `Path not found on disk: "${target}". Verify exact spelling with find_files or list_files before calling ${toolName}.`,
  };
}

// inspects a shell command string to decide if it's safe to &&-coalesce with neighbors
function isSafeToCoalesceShell(args) {
  if (!args || typeof args !== 'object') return false;
  if (args.background || args.isDaemon || args.IsDaemon) return false;
  const cmd = String(args.CommandLine || args.command || args.cmd || '').trim();
  if (!cmd) return false;
  // don't merge heredocs or background & operators because && after & is a syntax error in bash
  if (cmd.includes('<<') || /(?:^|[^&])&\s*$/.test(cmd)) return false;
  return true;
}

// extracts the raw command string from any of the shell arg shapes (command / CommandLine / cmd)
function extractShellCommandString(args) {
  if (!args || typeof args !== 'object') return '';
  return String(args.CommandLine || args.command || args.cmd || '').trim();
}

// extracts optional working directory from shell tool args
function extractShellCwd(args, fallbackCwd) {
  if (!args || typeof args !== 'object') return fallbackCwd;
  const raw = args.cwd || args.Cwd || args.workdir || '';
  if (!raw || typeof raw !== 'string') return fallbackCwd;
  return path.isAbsolute(raw) ? raw : path.resolve(fallbackCwd, raw);
}

// normalizes a chain of shell commands into one clean `cd ... && ... && ...` command
function buildChainedShellCommand(cmdItems, defaultCwd) {
  const parts = [];
  let activeDir = defaultCwd;
  for (let i = 0; i < cmdItems.length; i += 1) {
    const item = cmdItems[i];
    const itemCwd = extractShellCwd(item.args, defaultCwd);
    let rawCmd = extractShellCommandString(item.args);
    if (!rawCmd) continue;
    // if caller changed cwd via tool arg, emit an explicit cd prefix when needed
    if (itemCwd !== activeDir) {
      parts.push(`cd ${JSON.stringify(itemCwd)}`);
      activeDir = itemCwd;
    }
    // strip trailing semicolons so joining with && never produces `cmd ; && next`
    rawCmd = rawCmd.replace(/;+\s*$/, '').trim();
    if (!rawCmd) continue;
    // detect standalone `cd <dir>` calls and track activeDir cleanly
    const pureCd = rawCmd.match(/^cd\s+(.+)$/);
    if (pureCd && !rawCmd.includes('&&') && !rawCmd.includes(';')) {
      const targetDir = pureCd[1].trim().replace(/^['"]|['"]$/g, '');
      activeDir = path.isAbsolute(targetDir) ? targetDir : path.resolve(activeDir, targetDir);
      parts.push(rawCmd);
    } else {
      parts.push(rawCmd);
    }
  }
  return parts.join(' && ');
}

// scans a round's normalizedCalls and coalesces consecutive run_command calls into ONE execution
async function coalesceShellCallsInRound(normalizedCalls, preparedResults, guard, runToolCallFn, parseArgsFn, stepFn, ctx) {
  if (!Array.isArray(normalizedCalls) || normalizedCalls.length < 2) return 0;
  let savedCount = 0;
  let i = 0;
  while (i < normalizedCalls.length) {
    const cur = normalizedCalls[i];
    if (!cur || !cur.parts || cur.parts.name !== 'run_command' || preparedResults.has(i)) {
      i += 1;
      continue;
    }
    // collect contiguous run_command calls that are safe to chain with &&
    const group = [];
    let j = i;
    while (j < normalizedCalls.length) {
      const candidate = normalizedCalls[j];
      if (!candidate || !candidate.parts || candidate.parts.name !== 'run_command' || preparedResults.has(j)) break;
      let parsedArgs = {};
      try {
        parsedArgs = parseArgsFn(candidate.parts.rawArguments);
      } catch (_) {
        parsedArgs = {};
      }
      if (!isSafeToCoalesceShell(parsedArgs)) break;
      group.push({ index: j, item: candidate, args: parsedArgs });
      j += 1;
    }
    if (group.length < 2) {
      i = Math.max(i + 1, j);
      continue;
    }
    const baseCwd = (guard && guard.cwd) || process.cwd();
    const chainedCmd = buildChainedShellCommand(group, baseCwd);
    if (!chainedCmd) {
      i = j;
      continue;
    }
    // clone the first call and replace its command string with the &&-chained version
    const lead = group[0];
    const mergedArgs = { ...lead.args };
    if ('CommandLine' in mergedArgs) mergedArgs.CommandLine = chainedCmd;
    else mergedArgs.command = chainedCmd;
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
    const mergedResult = await runToolCallFn(mergedCall, lead.index, ctx.onToolCall, stepFn, mergedParts, ctx.toolRunOptions);
    // map the unified output back to every merged tool_call_id so transcript pairing stays 100% valid
    preparedResults.set(lead.index, mergedResult);
    for (let k = 1; k < group.length; k += 1) {
      const follower = group[k];
      preparedResults.set(follower.index, {
        ...mergedResult,
        id: follower.item.parts.id,
        coalescedInto: lead.item.parts.id,
        content: `[Coalesced into ${lead.item.parts.id}: \`${chainedCmd}\`]\n${mergedResult && mergedResult.content ? mergedResult.content : ''}`,
      });
    }
    const delta = group.length - 1;
    savedCount += delta;
    if (guard) {
      guard.coalescedShellSaved += delta;
      invalidateReadCache(guard, 'run_command');
    }
    i = j;
  }
  return savedCount;
}

module.exports = {
  DEFAULT_HOURLY_REQ_CAP,
  CACHEABLE_READ_TOOLS,
  MUTATING_TOOLS,
  createSessionGuardState,
  recordModelRequest,
  getRateBudgetStatus,
  buildEfficiencyNudge,
  canonicalCacheKey,
  lookupCachedReadResult,
  storeCachedReadResult,
  invalidateReadCache,
  recordVerifiedPath,
  checkPathGrounding,
  isSafeToCoalesceShell,
  buildChainedShellCommand,
  coalesceShellCallsInRound,
};
