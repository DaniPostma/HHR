'use strict';

// multiapply.js — atomic multi-file edits (the apply_multi tool engine).
//
// Closes the R4 feature-gap (docs/research/feature-gaps.md §3, "Multi-file
// atomic edit"): apply_patch accepts exactly one file and tools.js opens one
// transaction per call, so an N-file refactor could land half-applied when a
// turn dies midway. applyMulti() runs EVERY edit through ONE tx.js
// transaction with four phases:
//
//   1. verify — every precondition (existence, exact oldText match, size
//      caps) is checked against the current bytes of every file BEFORE
//      anything is staged or written; any mismatch rejects the whole call
//      and nothing on disk changes;
//   2. stage  — every original is snapshotted (tx.stage) before mutation,
//      so every file is rollback-able;
//   3. mutate — deletions are unlinked, then tx.commit applies every staged
//      rewrite atomically (temp file + rename per file);
//   4. or roll back — any failure anywhere restores every original
//      byte-exact (tx.rollback), leaving the tree untouched.
//
// planMulti() is the read-only half: it verifies preconditions, computes the
// per-file diffs and the before-hashes used for the approval preview.
// applyMulti() re-verifies against the live bytes at execution time and
// cross-checks the approval-time hashes (opts.expected), so a file that
// changed while the user was deciding fails the whole batch — nothing is
// applied against stale expectations. deleteFiles() is the pure-deletion
// form with the same one-transaction semantics.
//
// Pure module: zero npm deps, CommonJS, no timers. tx.js is a guarded
// sibling require (A10 pattern): absent or misshapen, applyMulti reports a
// typed error instead of mutating anything.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

let txFactory = null;
try {
  const candidate = require('./tx');
  if (candidate && typeof candidate.createTx === 'function') txFactory = candidate;
} catch (_) { txFactory = null; }

// Per-file byte caps mirror tools.js edit_file/write_file (256 KiB). The
// edit-count cap keeps a single approval card and transaction bounded.
const MAX_FILE_BYTES = 256 * 1024;
const MAX_EDITS = 50;
const MAX_DIFF_LINES_PER_FILE = 200;
const DIFF_CONTEXT_LINES = 3;

// Known edit-object keys; anything else is rejected so a mistyped key (e.g.
// old_text instead of oldText) can never silently degrade into a whole-file
// rewrite.
const EDIT_KEYS = new Set(['path', 'oldText', 'newText', 'oldLines', 'newLines', 'create', 'delete', 'replaceAll']);
const OP_GLYPH = { create: 'A', edit: 'M', replace: 'M', delete: 'D' };

class MultiApplyError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'MultiApplyError';
    this.code = code || 'invalid';
  }
}

function fail(message, code) {
  throw new MultiApplyError(message, code);
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

let pathUtilsModule = null;
try {
  const candidate = require('./tools/path-utils');
  if (candidate && typeof candidate.resolvePath === 'function') pathUtilsModule = candidate;
} catch (_) { pathUtilsModule = null; }

// Same resolution rule as tools.js resolvePath: normalize duplicated workspace
// prefix, resolve against base, then realpath the nearest existing ancestor.
function resolvePath(target, base = process.cwd()) {
  if (pathUtilsModule) return pathUtilsModule.resolvePath(target, base);
  const absolute = path.resolve(base, String(target || '.'));
  let cursor = absolute;
  const tail = [];
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    tail.unshift(path.basename(cursor));
    cursor = parent;
  }
  return path.join(fs.realpathSync(cursor), ...tail);
}

function txDataDir() {
  const configured = process.env.HHR_TX_DATA_DIR;
  return configured && String(configured).trim() ? path.resolve(String(configured)) : path.join(os.homedir(), '.hhr');
}

// Accept `key` (string) or `linesKey` (array of strings) and normalize to
// text. The task-facing names are asymmetric — oldText|oldLines and
// newText|newLines — so both keys are passed explicitly. Giving both forms
// for the same side is an error.
function normalizeSide(raw, key, linesKey, label) {
  const text = raw[key];
  const lines = raw[linesKey];
  const hasText = text !== undefined && text !== null;
  const hasLines = lines !== undefined && lines !== null;
  if (hasText && hasLines) fail(`${label}: ${key} and ${linesKey} are mutually exclusive; pass one`);
  if (hasLines) {
    if (!Array.isArray(lines) || lines.some((line) => typeof line !== 'string')) {
      fail(`${label}: ${linesKey} must be an array of strings`);
    }
    return lines.join('\n');
  }
  if (hasText) {
    if (typeof text !== 'string') fail(`${label}: ${key} must be a string`);
    return text;
  }
  return null;
}

// Read current file state for verification: raw bytes + sha256 (computed
// over the bytes on disk, never a re-encoding) + decoded text. Non-files,
// oversize files, binaries, and invalid UTF-8 all fail the precondition.
function readCurrent(target, label) {
  let stat;
  try {
    stat = fs.statSync(target);
  } catch (_) {
    return { exists: false, stat: null, text: '', hash: null };
  }
  if (!stat.isFile()) fail(`${label}: not a regular file: ${target}`, 'precondition');
  if (stat.size > MAX_FILE_BYTES) {
    fail(`${label}: file is too large to edit (${stat.size} bytes; limit ${MAX_FILE_BYTES}): ${target}`, 'precondition');
  }
  let bytes;
  try {
    bytes = fs.readFileSync(target);
  } catch (error) {
    fail(`${label}: cannot read ${target}: ${error && error.message ? error.message : error}`, 'precondition');
  }
  if (bytes.includes(0)) fail(`${label}: cannot process a binary file as UTF-8 text: ${target}`, 'precondition');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (_) {
    fail(`${label}: file is not valid UTF-8 text: ${target}`, 'precondition');
  }
  return { exists: true, stat, text, hash: sha256Hex(bytes) };
}

// Verify one edit against the CURRENT bytes and resolve it into a planned
// op (before/after text, diff, counts, before-hash). Read-only.
function planOne(raw, index, base) {
  const label = `edits[${index}]`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(`${label}: must be an object`);
  for (const key of Object.keys(raw)) {
    if (!EDIT_KEYS.has(key)) fail(`${label}: unknown key "${key}" (expected: ${[...EDIT_KEYS].join(', ')})`);
  }
  if (typeof raw.path !== 'string' || !raw.path.trim()) fail(`${label}.path: required, non-empty string`);
  if (raw.create === true && raw.delete === true) fail(`${label}: create and delete are mutually exclusive`);
  const create = raw.create === true;
  const del = raw.delete === true;
  const replaceAll = raw.replaceAll === true;
  if (raw.replaceAll !== undefined && typeof raw.replaceAll !== 'boolean') fail(`${label}.replaceAll must be a boolean`);
  if (raw.create !== undefined && typeof raw.create !== 'boolean') fail(`${label}.create must be a boolean`);
  if (raw.delete !== undefined && typeof raw.delete !== 'boolean') fail(`${label}.delete must be a boolean`);

  const target = resolvePath(raw.path, base);
  const current = readCurrent(target, label);
  const oldText = normalizeSide(raw, 'oldText', 'oldLines', label);
  const newText = normalizeSide(raw, 'newText', 'newLines', label);

  if (create) {
    if (current.exists) fail(`${label}: file already exists: ${target}`, 'precondition');
    if (oldText !== null) fail(`${label}: create does not take oldText/oldLines; newText/newLines is the whole content`);
    if (newText === null) fail(`${label}: create requires newText or newLines`);
    if (newText === '' ) fail(`${label}: create with empty content makes no change; omit the edit instead`);
    if (Buffer.byteLength(newText) > MAX_FILE_BYTES) fail(`${label}: created file exceeds ${MAX_FILE_BYTES} bytes`);
    return {
      path: target, op: 'create', exists: false, beforeText: null, afterText: newText,
      expectedHash: null, additions: newText.split('\n').length, removals: 0,
      diff: addedFileDiff(newText, target), stat: null,
    };
  }

  if (!current.exists) fail(`${label}: file does not exist: ${target}`, 'precondition');

  if (del) {
    if (oldText !== null && current.text.split(oldText).length - 1 < 1) {
      fail(`${label}: oldText was not found in ${target} (delete precondition)`, 'precondition');
    }
    return {
      path: target, op: 'delete', exists: true, beforeText: current.text, afterText: null,
      expectedHash: current.hash, additions: 0, removals: current.text.split('\n').length,
      diff: deletedFileDiff(current.text, target), stat: current.stat,
    };
  }

  let afterText;
  let op;
  if (oldText === null) {
    // No oldText: whole-file replace (write_file semantics inside the tx).
    if (newText === null) {
      fail(`${label}: give oldText (with newText) for an in-place edit, newText alone for a whole-file replace, create:true to add, or delete:true to remove`);
    }
    op = 'replace';
    afterText = newText;
  } else {
    if (!oldText) fail(`${label}: oldText cannot be empty`);
    if (newText === null) fail(`${label}: newText or newLines is required when oldText is given`);
    let searchNeedle = oldText;
    let replaceNeedle = newText;
    let matches = current.text.split(searchNeedle).length - 1;
    if (!matches && current.text.includes('\r\n') && !oldText.includes('\r')) {
      const crlfOld = oldText.replace(/\n/g, '\r\n');
      const crlfMatches = current.text.split(crlfOld).length - 1;
      if (crlfMatches > 0) {
        searchNeedle = crlfOld;
        replaceNeedle = !newText.includes('\r') ? newText.replace(/\n/g, '\r\n') : newText;
        matches = crlfMatches;
      }
    }
    if (!matches) fail(`${label}: the exact oldText was not found in ${target}`, 'precondition');
    if (matches > 1 && !replaceAll) {
      fail(`${label}: found ${matches} matches in ${target}; set replaceAll:true or include more surrounding text`, 'precondition');
    }
    op = 'edit';
    afterText = replaceAll ? current.text.split(searchNeedle).join(replaceNeedle) : current.text.replace(searchNeedle, replaceNeedle);
  }
  if (Buffer.byteLength(afterText) > MAX_FILE_BYTES) fail(`${label}: edited file exceeds ${MAX_FILE_BYTES} bytes`);
  if (afterText === current.text) fail(`${label}: edit makes no change to ${target}`);
  const delta = lineDelta(current.text, afterText);
  return {
    path: target, op, exists: true, beforeText: current.text, afterText,
    expectedHash: current.hash, additions: delta.additions, removals: delta.removals,
    diff: unifiedDiff(current.text, afterText, target), stat: current.stat,
  };
}

// Read-only verification of a whole batch: every edit is checked, ALL errors
// are collected, and nothing is staged or written. Returns
// {ok, edits:[planned], summary} or {ok:false, errors}.
function planMulti(edits, opts = {}) {
  const base = path.resolve(opts.cwd || process.cwd());
  const list = Array.isArray(edits) ? edits : null;
  if (!list || !list.length) return { ok: false, errors: ['edits: must be a non-empty array of edit objects'] };
  if (list.length > MAX_EDITS) return { ok: false, errors: [`edits: too many (${list.length}); limit ${MAX_EDITS} per call`] };
  const planned = [];
  const errors = [];
  for (let index = 0; index < list.length; index += 1) {
    try {
      planned.push(planOne(list[index], index, base));
    } catch (error) {
      errors.push(error && error.name === 'MultiApplyError' ? error.message : String(error && error.message || error));
    }
  }
  const seen = new Set();
  for (const entry of planned) {
    if (seen.has(entry.path)) errors.push(`duplicate target path in one patch: ${entry.path}`);
    else seen.add(entry.path);
  }
  if (errors.length) return { ok: false, errors };
  const summary = planned.reduce(
    (acc, entry) => ({ files: acc.files + 1, additions: acc.additions + entry.additions, removals: acc.removals + entry.removals }),
    { files: 0, additions: 0, removals: 0 },
  );
  return { ok: true, base, edits: planned, summary };
}

// Acquire a FRESH transaction owned by this call. applyMulti deliberately
// never adopts a caller-supplied controller: tx.js verifyStaged() treats an
// absent non-created target as unusable, so a committed delete inside a
// shared controller would be flagged "missing" and rolled back by the
// caller's post-commit verification. One call = one transaction = one
// journal, which is exactly the all-or-nothing contract.
function acquireController(opts) {
  if (!txFactory) fail('apply_multi is unavailable: tx.js failed to load; refusing to mutate files non-transactionally', 'unavailable');
  const tx = txFactory.createTx((opts && opts.dataDir) ? path.resolve(opts.dataDir) : txDataDir());
  const txId = `multi-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  tx.begin(txId);
  return { tx, txId };
}

function rollbackQuietly(tx, txId) {
  try {
    return tx.rollback(txId);
  } catch (_) {
    return null; // best effort; the journal already records the failure
  }
}

// Execute a whole batch as ONE transaction. Throws MultiApplyError on any
// failure — after rolling the transaction back, so the tree is byte-exact.
// opts: {cwd, dataDir, expected} where expected maps resolved path ->
// before-hash from planMulti (null for creates) and enforces that the file
// still matches what the user approved.
function applyMulti(edits, opts = {}) {
  const plan = planMulti(edits, opts);
  if (!plan.ok) {
    const error = new MultiApplyError(`Multi-file patch rejected, nothing applied (all-or-nothing): ${plan.errors.join('; ')}`, 'precondition');
    error.errors = plan.errors;
    throw error;
  }
  const expected = opts.expected && typeof opts.expected === 'object' ? opts.expected : null;
  // Approval staleness guard: every file must still hold the exact bytes
  // (same sha256) that planMulti/approval saw, and create targets must
  // still be absent. Checked for ALL edits before anything is staged.
  if (expected) {
    for (const entry of plan.edits) {
      if (!Object.prototype.hasOwnProperty.call(expected, entry.path)) continue;
      const expectedHash = expected[entry.path];
      const current = readCurrent(entry.path, entry.path);
      if (expectedHash === null) {
        if (current.exists) {
          fail(`${entry.path} was created while approval was pending; review the files again`, 'conflict');
        }
      } else if (!current.exists) {
        fail(`${entry.path} disappeared or changed type while approval was pending; review the files again`, 'conflict');
      } else if (current.hash !== expectedHash) {
        fail(`${entry.path} changed while awaiting approval; review the files again`, 'conflict');
      }
    }
  }
  const controller = acquireController(opts);
  const { tx, txId } = controller;
  const modes = new Map();
  try {
    // Phase 2: stage ALL originals + intended next bytes before ANY target
    // is touched. tx.stage snapshots the current bytes; commit() applies the
    // staged rewrites atomically.
    for (const entry of plan.edits) {
      if (entry.op === 'delete') tx.stage(txId, entry.path);
      else tx.stage(txId, entry.path, entry.afterText);
      if (entry.stat) modes.set(entry.path, entry.stat.mode & 0o777);
    }
    // Verify the snapshots are usable BEFORE mutating anything: after the
    // unlink phase tx.verifyStaged would rightly consider a deleted target
    // "missing", so this check belongs here.
    if (typeof tx.verifyStaged === 'function') {
      const missing = tx.verifyStaged(txId);
      if (Array.isArray(missing) && missing.length) {
        fail(`transaction snapshots unusable for: ${missing.join(', ')}`, 'tx');
      }
    }
    // Phase 3a: deletions first (independent paths; duplicates were
    // rejected). If any unlink fails, rollback restores everything.
    for (const entry of plan.edits) {
      if (entry.op === 'delete') fs.unlinkSync(entry.path);
    }
    // Phase 3b: commit — applies every staged rewrite via temp-file + rename.
    tx.commit(txId);
    // tx.js writeAtomic does not carry the old mode across the rename;
    // restore it best-effort so executables stay executable.
    for (const entry of plan.edits) {
      const mode = modes.get(entry.path);
      if (mode != null && entry.op !== 'delete' && fs.existsSync(entry.path)) {
        try { fs.chmodSync(entry.path, mode); } catch (_) {}
      }
    }
  } catch (error) {
    rollbackQuietly(tx, txId);
    if (error && error.name === 'MultiApplyError') throw error;
    fail(`multi-file transaction failed and was rolled back: ${error && error.message ? error.message : error}`, 'tx');
  }
  return {
    ok: true,
    applied: plan.edits.map((entry) => entry.path),
    txId,
    diffStats: {
      files: plan.summary.files,
      additions: plan.summary.additions,
      removals: plan.summary.removals,
      perFile: plan.edits.map((entry) => ({ path: entry.path, op: entry.op, additions: entry.additions, removals: entry.removals })),
    },
    diffs: plan.edits.map((entry) => ({ path: entry.path, op: entry.op, diff: entry.diff })),
  };
}

// Delete several files in ONE transaction: every path must exist and is
// snapshotted before the first unlink; any failure restores everything.
function deleteFiles(paths, opts = {}) {
  const list = Array.isArray(paths) ? paths : (typeof paths === 'string' ? [paths] : null);
  if (!list || !list.length) fail('paths: must be a non-empty array (or single string)');
  return applyMulti(list.map((p) => ({ path: p, delete: true })), opts);
}

// Human-readable preview lines for the approval card: header counts plus
// one line per file, so every touched file is listed before approval.
function planPreview(plan) {
  if (!plan || plan.ok === false) return ['Multi-file patch rejected — nothing applied'];
  const header = `Multi-file patch (one atomic transaction): ${plan.summary.files} file(s), +${plan.summary.additions}/-${plan.summary.removals} lines`;
  const lines = [header];
  for (const entry of plan.edits) {
    const count = entry.op === 'create'
      ? `+${entry.additions} line${entry.additions === 1 ? '' : 's'}`
      : entry.op === 'delete'
        ? `-${entry.removals} line${entry.removals === 1 ? '' : 's'}`
        : `(+${entry.additions}/-${entry.removals} lines)`;
    lines.push(`${OP_GLYPH[entry.op] || '?'} ${entry.path} ${count}`);
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Diff helpers (text-level, capped). tools.js keeps its own copies because
// requiring it here would be circular; these are behavior-compatible for
// preview/result rendering.
// ---------------------------------------------------------------------------

function splitLines(text) {
  return String(text == null ? '' : text).replace(/\r\n/g, '\n').split('\n');
}

function trimCommon(before, after) {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start += 1;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore -= 1;
    endAfter -= 1;
  }
  return { start, endBefore, endAfter };
}

function lineDelta(beforeText, afterText) {
  const { start, endBefore, endAfter } = trimCommon(splitLines(beforeText), splitLines(afterText));
  return { additions: endAfter - start, removals: endBefore - start };
}

function unifiedDiff(beforeText, afterText, label) {
  const before = splitLines(beforeText);
  const after = splitLines(afterText);
  const { start, endBefore, endAfter } = trimCommon(before, after);
  if (endBefore === start && endAfter === start) return ''; // identical
  const body = [];
  const hunkStart = Math.max(0, start - DIFF_CONTEXT_LINES);
  for (let index = hunkStart; index < start; index += 1) body.push(` ${before[index]}`);
  const changed = (endBefore - start) + (endAfter - start);
  let budget = MAX_DIFF_LINES_PER_FILE;
  let shown = 0;
  for (let index = start; index < endBefore && budget > 0; index += 1) { body.push(`-${before[index]}`); budget -= 1; shown += 1; }
  for (let index = start; index < endAfter && budget > 0; index += 1) { body.push(`+${after[index]}`); budget -= 1; shown += 1; }
  if (shown < changed) body.push(`… truncated (${changed - shown} more changed lines)`);
  for (let index = endAfter; index < Math.min(after.length, endAfter + DIFF_CONTEXT_LINES); index += 1) body.push(` ${after[index]}`);
  return [
    `--- a/${label}`,
    `+++ b/${label}`,
    `@@ -${hunkStart + 1},${start - hunkStart + (endBefore - start) + (Math.min(after.length, endAfter + DIFF_CONTEXT_LINES) - endAfter)} +${hunkStart + 1},${start - hunkStart + (endAfter - start) + (Math.min(after.length, endAfter + DIFF_CONTEXT_LINES) - endAfter)} @@`,
    ...body,
  ].join('\n');
}

function addedFileDiff(content, label) {
  const lines = splitLines(content);
  const shown = lines.slice(0, MAX_DIFF_LINES_PER_FILE).map((line) => `+${line}`);
  if (lines.length > MAX_DIFF_LINES_PER_FILE) {
    shown.push(`… truncated (${lines.length - MAX_DIFF_LINES_PER_FILE} more changed lines)`);
  }
  return [`--- /dev/null`, `+++ b/${label}`, `@@ -0,0 +1,${lines.length} @@`, ...shown].join('\n');
}

function deletedFileDiff(content, label) {
  const lines = splitLines(content);
  const shown = lines.slice(0, MAX_DIFF_LINES_PER_FILE).map((line) => `-${line}`);
  if (lines.length > MAX_DIFF_LINES_PER_FILE) {
    shown.push(`… truncated (${lines.length - MAX_DIFF_LINES_PER_FILE} more changed lines)`);
  }
  return [`--- a/${label}`, `+++ /dev/null`, `@@ -1,${lines.length} +0,0 @@`, ...shown].join('\n');
}

module.exports = { planMulti, applyMulti, deleteFiles, planPreview, MultiApplyError, MAX_EDITS };
