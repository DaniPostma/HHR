'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const { StringDecoder } = require('string_decoder');

const execFileAsync = promisify(execFile);

const { resolvePath, statFingerprint, directoryIdentity, fileFingerprint, readTextFile } = require('./tools/path-utils');
const { truncatedNote, clipResult, clipHeadTail, previewDiffValue, redactSecrets } = require('./tools/text-clip');
const { hasUnifiedDiffMarkers, renderDiffLines: renderDiffLinesWith, attachDiffLines, buildUnifiedDiff, buildAddedFileDiff, seekHunkSequence, resolveHunkReplacement } = require('./tools/diff-helpers');
const { previewOf, firstMeaningfulLine, summaryFor } = require('./tools/summary');
const TOOL_DEFINITIONS = require('./tools/definitions');
const { classifyFailure, validateToolArgs: validateToolArgsWith } = require('./tools/validation');
const { createTxController: createTxControllerWith, stageForRollback, commitTxController, rollbackTxController } = require('./tools/tx-helpers');
const { clipViewLine, readFileWith } = require('./tools/file-read');

function safeRequire(modPath) {
  try {
    return require(modPath);
  } catch (_) {
    return null;
  }
}

const portInspectorModule = safeRequire('./devtools/port-inspector');
const depAuditModule = safeRequire('./devtools/dep-audit');
const symbolXrefModule = safeRequire('./devtools/symbol-xref');
const complexityRadarModule = safeRequire('./devtools/complexity-radar');
const envDoctorModule = safeRequire('./devtools/env-doctor');
const httpProbeModule = safeRequire('./devtools/http-probe');
const gitInsightsModule = safeRequire('./devtools/git-insights');
const logAnalyzerModule = safeRequire('./devtools/log-analyzer');
const testMapperModule = safeRequire('./devtools/test-mapper');
const diffRiskModule = safeRequire('./devtools/diff-risk');
const schemaSnifferModule = safeRequire('./devtools/schema-sniffer');
const codeSmellsModule = safeRequire('./devtools/code-smells');
const astQueriesModule = safeRequire('./devtools/ast-queries');
const securityScannerModule = safeRequire('./devtools/security-scanner');
const releaseChecklistModule = safeRequire('./devtools/release-checklist');
const treeOfThoughtModule = safeRequire('./reasoning/tree-of-thought');
const skillManagerModule = safeRequire('./skills/skill-manager');

// SPEC-160 "Obsidian" (T14): optional unified-diff renderer from T13's
// diffview.js, loaded with a guarded require. When the module is absent, or
// exposes no renderDiff function, every tool output below stays exactly as
// before and no diffLines property is attached — nothing else in this file
// depends on it.
let diffviewModule = null;
try {
  const candidate = require('./diffview');
  if (candidate && typeof candidate.renderDiff === 'function') diffviewModule = candidate;
} catch (_) { diffviewModule = null; }

// SPEC-153 "Foundry" (A10): guarded sibling requires. tool-contracts.js (A4)
// supplies validate(name, args) -> {ok, errors[]}; tx.js (A5) supplies
// createTx(dataDir) for transactional staging of file writes. Both modules
// land in parallel with this file, so every use stays guarded: when a module
// is absent or shaped unexpectedly, the legacy behavior below is preserved
// exactly and nothing here blocks a tool from running.
let contractsModule = null;
try {
  const candidate = require('./tool-contracts');
  if (candidate && typeof candidate.validate === 'function') contractsModule = candidate;
} catch (_) { contractsModule = null; }

let txFactory = null;
try {
  const candidate = require('./tx');
  if (candidate && typeof candidate.createTx === 'function') txFactory = candidate;
} catch (_) { txFactory = null; }

// 1.6.0 multi-file atomic edits (GOAT-2/CC18, R4 feature-gap): multiapply.js
// supplies planMulti/applyMulti for the apply_multi tool — every edit in ONE
// tx.js transaction, all-or-nothing. Guarded like the siblings: when the
// module is absent or shaped unexpectedly, apply_multi reports a typed
// unavailable error and every other tool below is unchanged.
let multiApplyModule = null;
try {
  const candidate = require('./multiapply');
  if (candidate && typeof candidate.applyMulti === 'function' && typeof candidate.planMulti === 'function') multiApplyModule = candidate;
} catch (_) { multiApplyModule = null; }

// Horizon 2.0 grounding guards: Read-Before-Edit + closest-match self-healing
// edit_file diagnostics. Guarded require so partial installs stay intact.
let webSearchModule = null;
try { webSearchModule = require('./websearch'); } catch (_) { webSearchModule = { webSearch: async () => ({ ok: false, content: 'web_search is unavailable in this install.' }), fetchUrl: async () => ({ ok: false, content: 'fetch_url is unavailable in this install.' }) }; }
let groundingModule = null;
try { groundingModule = require('./grounding'); } catch (_) { groundingModule = null; }

function currentGroundingLevel() {
  if (process.env.HHR_STRICT_GROUNDING === '0') return 'off';
  if (typeof settingsModule !== 'undefined' && settingsModule && typeof settingsModule.readSettings === 'function') {
    try {
      const cfg = settingsModule.readSettings();
      if (cfg && typeof cfg.grounding === 'string') return cfg.grounding;
    } catch (_) {}
  }
  return 'standard';
}

// R3 (workflow-intelligence §3): model-owned task state — the "task_state"
// tool, Claude Code's TodoWrite pattern. task-state.js lands with this wave,
// so the require is guarded like every sibling above: when the module is
// absent or shaped unexpectedly, task_state stays unregistered and every
// other tool below is unchanged. The shared instance holds the plan state
// across calls (the plan outlives a single tool call).
let taskStateModule = null;
try {
  const candidate = require('./task-state');
  if (candidate && candidate.shared && typeof candidate.shared.invoke === 'function') taskStateModule = candidate;
} catch (_) { taskStateModule = null; }

// (1.6.0, GOAT-2/CC16): guarded sibling require of ignorefile.js, which
// parses .gitignore files (root + nested, depth ≤ 3) into a path matcher.
// When the module is absent or shaped unexpectedly, list_files /
// search_files / find_files below keep the legacy IGNORED_DIRECTORIES-only
// behavior unchanged.
let ignorefileModule = null;
try {
  const candidate = require('./ignorefile');
  if (candidate && typeof candidate.parseGitignore === 'function') ignorefileModule = candidate;
} catch (_) { ignorefileModule = null; }

// R4 hooks-lite: user-configured shell commands at tool lifecycle points
// (hooks.js) plus the settings module they are configured in. Both guarded
// like every sibling above: when either is absent or shaped unexpectedly,
// executeTool runs with no hooks at all and nothing below changes.
let hooksModule = null;
try {
  const candidate = require('./hooks');
  if (candidate && typeof candidate.loadHooks === 'function' && typeof candidate.runHook === 'function') hooksModule = candidate;
} catch (_) { hooksModule = null; }

let settingsModule = null;
try {
  const candidate = require('./settings');
  if (candidate && typeof candidate.readSettings === 'function') settingsModule = candidate;
} catch (_) { settingsModule = null; }

// Session memory (memoryflow.md): the append-only transcript and constraint
// sheet behind the read_history / read_constraints tools. Guarded like every
// sibling above — when the module is absent the two tools report themselves
// unavailable and nothing else changes. One instance per project directory
// stands in for the session file because executeTool is stateless.
let sessionMemoryModule = null;
try {
  const candidate = require('./session-memory');
  if (candidate && typeof candidate.createSessionMemory === 'function' && typeof candidate.formatSearch === 'function' && typeof candidate.formatTurn === 'function') sessionMemoryModule = candidate;
} catch (_) { sessionMemoryModule = null; }

const sessionMemoryCache = new Map();
function sessionMemoryFor(base) {
  if (!sessionMemoryModule) return null;
  // createSessionMemory() takes the `.hhr/` root itself (see memoryRoot), so
  // resolve it against the same project base the other tools operate on. The
  // key and the directory are the same value: two different keys for one
  // directory would hand back a memory bound to a different transcript.
  const root = base || process.cwd();
  const directory = path.join(root, '.hhr');
  // createSessionMemory() mints a fresh session file per instance, so the
  // session id is pinned to the project root: every turn of one run must land
  // in the same transcript that read_history searches back through.
  const sessionId = process.env.HHR_SESSION_ID || `${process.pid}:${base || process.cwd()}`;
  if (!sessionMemoryCache.has(root)) {
    try {
      sessionMemoryCache.set(root, sessionMemoryModule.createSessionMemory({ directory, project: path.basename(base || process.cwd()), sessionId, stable: true }));
    } catch (_) {
      sessionMemoryCache.set(root, null);
    }
  }
  return sessionMemoryCache.get(root);
}

// The agent loop records each finished turn through this export. It reuses the
// cached instance for the project root, so the transcript the read_history tool
// searches is exactly the one turns are appended to. Never throws: a recording
// failure must not take down a completed turn.
function recordTurn(base, turn) {
  const memory = sessionMemoryFor(base);
  if (!memory || !sessionMemoryModule || typeof sessionMemoryModule.formatTurn !== 'function') return null;
  try {
    return sessionMemoryModule.formatTurn(memory, turn);
  } catch (_) {
    return null;
  }
}

// Hook config is session-level (loaded once, on the first executeTool call
// that can run hooks). With no hooks configured the steady-state cost of the
// integration is two array-length checks — no settings I/O and no spawns.
let hooksCache = null;
function activeHooks() {
  if (!hooksModule) return null;
  if (!hooksCache) {
    try {
      hooksCache = hooksModule.loadHooks(settingsModule ? settingsModule.readSettings() : null);
    } catch (_) {
      hooksCache = { beforeTool: [], afterTool: [], afterVerify: [] };
    }
  }
  return hooksCache;
}

const MAX_READ_BYTES = 256 * 1024;
const MAX_PATCH_BYTES = 128 * 1024;
// Smart large-file read (1.6.0): read_file on a file over MAX_READ_BYTES no
// longer hard-fails with "too large"; it returns a bounded view made of the
// first LARGE_READ_HEAD_LINES lines, a truncation marker, the last
// LARGE_READ_TAIL_LINES lines, and metadata. Line counting scans at most
// One oversized line (e.g. minified JSON) must not eat the whole result
// budget and crowd out the other half of the view; clip it in place.
const MAX_SEARCH_FILE_BYTES = 512 * 1024;
const MAX_SEARCH_FILES = 1800;
const MAX_FIND_ENTRIES = 5000;
const MAX_FIND_RESULTS = 500;
const MAX_RESULT_CHARS = 64 * 1024;
const COMMAND_TIMEOUT_MS = 120_000;
// Total streaming command output kept in the final result: head + marker +
// tail stay within this budget, which is deliberately below the 32 KiB
// per-result history clip in agent.js so the model sees the beginning AND
// the end of long output instead of only its first page.
const COMMAND_OUTPUT_CHARS = 28 * 1024;
// Streaming keeps this many characters verbatim from the start, then an
// early truncation marker, then the newest output (kept on line boundaries)
// up to the tail budget; head + tail stay within COMMAND_OUTPUT_CHARS.
const COMMAND_OUTPUT_HEAD_CHARS = 19 * 1024;
const COMMAND_OUTPUT_TAIL_CHARS = 8 * 1024;
// diffLines attachment (SPEC-160): the generated unified diff handed to
// renderDiff is capped so a whole-file rewrite cannot flood the renderer.
// These caps affect only the optional diffLines UI attachment — never the
// plain result text, the streaming buffers, or the budgets above.
const MAX_DIFF_LINES = 800;
const MAX_DIFF_CONTEXT_LINES = 3;
const DIFFVIEW_DEFAULT_WIDTH = 80;
const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules', '.next', '.cache', 'dist', 'build', 'proc', 'sys', 'dev']);
const activeCommands = new Set();

// Process-wide cap for tool calls that may execute at the same time, shared
// by the main agent and its subagents so parallel I/O cannot oversubscribe.
// Tunable with HHR_TOOL_PARALLEL_CAP (clamped to 1-8; default 4).
const DEFAULT_TOOL_PARALLEL_CAP = 4;
const MAX_TOOL_PARALLEL_CAP = 8;
function toolParallelCap() {
  const raw = Number(process.env.HHR_TOOL_PARALLEL_CAP);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_TOOL_PARALLEL_CAP;
  return Math.min(MAX_TOOL_PARALLEL_CAP, Math.floor(raw));
}
let parallelLanesInUse = 0;
const parallelLaneQueue = [];
async function acquireToolLane() {
  if (parallelLanesInUse < toolParallelCap()) {
    parallelLanesInUse += 1;
    return;
  }
  await new Promise((resume) => parallelLaneQueue.push(resume));
}
function releaseToolLane() {
  const resume = parallelLaneQueue.shift();
  if (resume) resume(); // hand the lane straight to the next waiter
  else parallelLanesInUse = Math.max(0, parallelLanesInUse - 1);
}


function result(ok, content) {
  return { ok, content: String(content == null ? '' : content).slice(0, MAX_RESULT_CHARS) };
}

function argumentString(args, key, required = true) {
  const value = args && args[key];
  if (typeof value !== 'string') {
    if (!required && value == null) return '';
    throw new Error(`Tool argument "${key}" must be a string.`);
  }
  if (required && !value.trim()) throw new Error(`Tool argument "${key}" cannot be empty.`);
  return value;
}

function renderDiffLines(diffText, width) {
  return renderDiffLinesWith(diffviewModule, diffText, width);
}

async function authorize(options, details) {
  if (!options || typeof options.authorize !== 'function') return false;
  try {
    const response = await options.authorize(details);
    return response === true || Boolean(response && response.approved === true);
  } catch (_) {
    return false;
  }
}

// ---------------------------------------------------------------------------
// SPEC-153 "Foundry" (A10): typed contract validation, failure
// classification, transactional writes, and write_file idempotency. All of
// this is additive and best-effort: when tool-contracts.js or tx.js are
// absent or misbehave, the legacy tool behavior is preserved exactly.
// ---------------------------------------------------------------------------

// Mutating tools run inside a transaction (SPEC-161 §tx.js): the original
// bytes are staged before the write, the transaction commits after success,
// and it rolls back when a write fails. Non-mutating tools never open one.
const MUTATING_TOOLS = new Set(['write_file', 'edit_file', 'apply_patch', 'apply_multi']);

// In-process idempotency memo for write_file: sha256(target + "\0" + content)
// -> requested content. A repeated identical write whose target still holds
// those exact bytes is skipped instead of rewritten. The persistent
// cross-process layer is tx.idempotencyKey when tx.js is available; both
// layers verify the live file bytes before reporting a write as skipped.
const WRITE_MEMO_MAX = 128;
const writeMemo = new Map();

function writeMemoKey(target, content) {
  return crypto.createHash('sha256').update(String(target)).update('\0').update(String(content)).digest('hex');
}

function rememberWrite(key, content) {
  try {
    writeMemo.delete(key); // refresh insertion order on re-use
    writeMemo.set(key, content);
    while (writeMemo.size > WRITE_MEMO_MAX) {
      const oldest = writeMemo.keys().next().value;
      if (oldest === undefined) break;
      writeMemo.delete(oldest);
    }
  } catch (_) {}
}

// True when the target currently holds exactly `content` (size-checked first
// so a huge unrelated file is never read just to confirm a mismatch).
function currentFileMatches(target, content) {
  try {
    const stat = fs.statSync(target);
    if (!stat.isFile() || stat.size !== Buffer.byteLength(content)) return false;
    return readTextFile(target) === content;
  } catch (_) {
    return false;
  }
}

function idempotentSkipOutcome(target, content) {
  const skipped = result(true, `✓ Idempotent skip: ${target} already contains this exact content (${Buffer.byteLength(content)} bytes).`);
  skipped.idempotent = true; // additive; consumers may ignore
  return skipped;
}

// Mutating tools stay serialized even when a caller funnels them through the
// parallel executor, so approval prompts keep request order and batch
// transaction staging cannot interleave. Read-only tools are untouched.
let mutationChain = Promise.resolve();
function runSerialized(operation) {
  const run = mutationChain.then(operation, operation);
  mutationChain = run.then(() => {}, () => {});
  return run;
}

function validateToolArgs(name, args) {
  return validateToolArgsWith(contractsModule, TOOL_DEFINITIONS, name, args);
}

function createTxController() {
  return createTxControllerWith(txFactory);
}

function readFile(args, base) {
  return readFileWith(args, base, { argumentString, maxReadBytes: MAX_READ_BYTES, groundingModule, makeResult: result });
}

async function writeFile(args, options, base) {
  const requested = argumentString(args, 'path');
  const content = argumentString(args, 'content', false);
  if (Buffer.byteLength(content) > MAX_READ_BYTES) throw new Error(`File content exceeds ${MAX_READ_BYTES} bytes.`);
  const target = resolvePath(requested, base);
  const existing = fs.existsSync(target);
  const existingStat = existing ? fs.statSync(target) : null;
  if (existingStat && !existingStat.isFile()) throw new Error(`Not a file: ${target}`);
  // SPEC-153 (A10) write_file idempotency: a repeated identical write whose
  // target still holds the exact requested bytes is skipped — no approval,
  // no rewrite. In-process memo first, then the persistent tx.js registry;
  // both verify the live bytes before skipping.
  const writeKey = writeMemoKey(target, content);
  if (existing && writeMemo.has(writeKey) && currentFileMatches(target, content)) {
    return idempotentSkipOutcome(target, content);
  }
  if (existing) {
    try {
      const registry = txFactory && typeof txFactory.createTx === 'function' ? txFactory.createTx(txDataDir()) : null;
      if (registry && typeof registry.idempotencyKey === 'function'
        && registry.idempotencyKey(writeKey)
        && currentFileMatches(target, content)) {
        return idempotentSkipOutcome(target, content);
      }
    } catch (_) {}
  }
  const approvedFingerprint = existing ? await fileFingerprint(target) : null;
  const fileMode = existingStat ? existingStat.mode & 0o777 : 0o600;
  const approved = await authorize(options, {
    name: 'write_file', args, target,
    summary: `${existing ? 'Replace' : 'Create'} ${target} (${Buffer.byteLength(content)} bytes)`,
  });
  if (!approved) return result(false, 'Denied: the user did not approve this file write.');
  let currentTarget;
  try { currentTarget = resolvePath(requested, base); } catch (_) {
    throw new Error(`Write conflict: ${target} path changed while approval was pending; review the file again.`);
  }
  if (currentTarget !== target) throw new Error(`Write conflict: ${target} path changed while approval was pending; review the file again.`);
  if (existing) {
    let currentFingerprint;
    try { currentFingerprint = await fileFingerprint(target); } catch (_) {}
    if (!fs.existsSync(target) || currentFingerprint !== approvedFingerprint) {
      throw new Error(`Write conflict: ${target} was replaced or modified while approval was pending; review the file again.`);
    }
  } else if (fs.existsSync(target)) {
    throw new Error(`Write conflict: ${target} was created while approval was pending; review the file again.`);
  }
  // Snapshot the previous text (when the target is a readable text file) so
  // the optional diffLines attachment can show what this write changed.
  // Purely additive — a failed or skipped snapshot changes nothing else.
  let previousContent = '';
  if (existing && existingStat && existingStat.size <= MAX_READ_BYTES) {
    try { previousContent = readTextFile(target); } catch (_) { previousContent = ''; }
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  stageForRollback(options, target); // SPEC-153 A10: snapshot originals before the write
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(temp, content, { encoding: 'utf8', mode: fileMode, flag: 'wx' });
    if (existingStat) fs.chmodSync(temp, fileMode);
    fs.renameSync(temp, target);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch (_) {}
    throw error;
  }
  rememberWrite(writeKey, content);
  if (groundingModule && groundingModule.sharedReadTracker) {
    try { groundingModule.sharedReadTracker.markCreated(target); } catch (_) {}
  }
  const syntaxCheck = await runFastSyntaxCheckForFile(target);
  const msg = formatWithSyntaxCheck(`✓ ${existing ? 'Updated' : 'Created'} ${target} (${Buffer.byteLength(content)} bytes).`, syntaxCheck);
  const outcome = result(true, msg);
  attachDiffLines(outcome, existing ? buildUnifiedDiff(previousContent, content, target) : buildAddedFileDiff(content, target));
  return outcome;
}

function formatWithSyntaxCheck(baseMsg, syntaxCheck) {
  if (syntaxCheck && !syntaxCheck.ok) {
    return `${baseMsg}\n⚠ Auto-syntax check FAILED:\n${syntaxCheck.error}`;
  }
  return `${baseMsg}${syntaxCheck && syntaxCheck.label ? ` [${syntaxCheck.label}]` : ''}`;
}

// runs fast per-extension syntax validation inside the same mutation call so models never burn a round discovering syntax errors
async function runFastSyntaxCheckForFile(targetPath) {
  const ext = path.extname(String(targetPath || '')).toLowerCase();
  try {
    if (ext === '.js' || ext === '.cjs' || ext === '.mjs') {
      await execFileAsync(process.execPath, ['--check', targetPath], { timeout: 4000 });
      return { ok: true, label: 'node --check OK' };
    }
    if (ext === '.py') {
      await execFileAsync('python3', ['-m', 'py_compile', targetPath], { timeout: 4000 });
      return { ok: true, label: 'py_compile OK' };
    }
    if (ext === '.sh' || ext === '.bash') {
      await execFileAsync('bash', ['-n', targetPath], { timeout: 4000 });
      return { ok: true, label: 'bash -n OK' };
    }
    if (ext === '.json') {
      JSON.parse(fs.readFileSync(targetPath, 'utf8'));
      return { ok: true, label: 'JSON valid' };
    }
    return null;
  } catch (err) {
    if (err && err.code === 'ENOENT' && (ext === '.py' || ext === '.sh' || ext === '.bash')) return null;
    const out = String((err && (err.stderr || err.stdout || err.message)) || err).trim();
    return { ok: false, error: out.slice(0, 1200) };
  }
}

async function editFile(args, options, base) {
  const requested = argumentString(args, 'path');
  const oldText = argumentString(args, 'old_text');
  const newText = argumentString(args, 'new_text', false);
  const target = resolvePath(requested, base);
  const stat = fs.statSync(target);
  if (!stat.isFile()) throw new Error(`Not a file: ${target}`);
  if (stat.size > MAX_READ_BYTES) throw new Error(`File is too large to edit (${stat.size} bytes; limit ${MAX_READ_BYTES}): ${target}`);
  if (groundingModule && groundingModule.sharedReadTracker && currentGroundingLevel() === 'strict') {
    const pre = groundingModule.sharedReadTracker.checkEditPrecondition(target);
    if (!pre.ok) throw new Error(pre.hint || pre.message || pre.reason);
  }
  const original = readTextFile(target);
  const originalFingerprint = statFingerprint(fs.statSync(target, { bigint: true }));
  const matches = original.split(oldText).length - 1;
  if (!matches) {
    let hint = '';
    if (groundingModule && typeof groundingModule.findClosestSnippet === 'function') {
      try {
        const closest = groundingModule.findClosestSnippet(original, oldText);
        if (closest && closest.snippet) {
          hint = `\n\nClosest match in ${target} (lines ${closest.startLine}-${closest.endLine}, similarity ${Math.round(closest.score * 100)}%):\n${closest.snippet}\n\nRe-read the file or copy the exact text above into old_text.`;
        }
      } catch (_) {}
    }
    throw new Error(`The exact old_text was not found in ${target}.${hint}`);
  }
  const replaceAll = args.replace_all === true;
  if (matches > 1 && !replaceAll) throw new Error(`Found ${matches} matches in ${target}; set replace_all=true or include more surrounding text.`);
  const updated = replaceAll ? original.split(oldText).join(newText) : original.replace(oldText, newText);
  if (Buffer.byteLength(updated) > MAX_READ_BYTES) throw new Error(`Edited file exceeds ${MAX_READ_BYTES} bytes.`);
  const approved = await authorize(options, {
    name: 'edit_file', args, target,
    summary: [
      `Edit ${target} (${matches} exact match${matches === 1 ? '' : 'es'})`,
      `- ${previewDiffValue(oldText)}`,
      `+ ${previewDiffValue(newText)}`,
    ].join('\n'),
  });
  if (!approved) return result(false, 'Denied: the user did not approve this file edit.');
  let currentTarget;
  try { currentTarget = resolvePath(requested, base); } catch (_) {
    throw new Error(`Edit conflict: ${target} path changed while approval was pending; review the file again.`);
  }
  if (currentTarget !== target) throw new Error(`Edit conflict: ${target} path changed while approval was pending; review the file again.`);
  let currentFingerprint;
  let currentContent;
  try {
    currentFingerprint = statFingerprint(fs.statSync(target, { bigint: true }));
    currentContent = fs.readFileSync(target, 'utf8');
  } catch (_) {
    throw new Error(`Edit conflict: ${target} disappeared or changed type while approval was pending; review the file again.`);
  }
  if (currentFingerprint !== originalFingerprint || currentContent !== original) {
    throw new Error(`Edit conflict: ${target} changed while approval was pending; review the file again.`);
  }
  stageForRollback(options, target); // SPEC-153 A10: snapshot originals before the write
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(temp, updated, { encoding: 'utf8', mode: stat.mode & 0o777, flag: 'wx' });
    fs.renameSync(temp, target);
    try { fs.chmodSync(target, stat.mode & 0o777); } catch (_) {}
  } catch (error) {
    try { fs.unlinkSync(temp); } catch (_) {}
    throw error;
  }
  const syntaxCheck = await runFastSyntaxCheckForFile(target);
  const msg = formatWithSyntaxCheck(`✓ Edited ${target}; replaced ${matches} match${matches === 1 ? '' : 'es'}.`, syntaxCheck);
  return attachDiffLines(result(true, msg), buildUnifiedDiff(original, updated, target));
}

async function applyPatch(args, options, base) {
  const patch = argumentString(args, 'patch');
  if (Buffer.byteLength(patch) > MAX_PATCH_BYTES) throw new Error(`Patch exceeds ${MAX_PATCH_BYTES} bytes.`);
  const lines = patch.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  if (lines[0] !== '*** Begin Patch' || lines[lines.length - 1] !== '*** End Patch') {
    throw new Error('Patch must start with *** Begin Patch and end with *** End Patch.');
  }
  const header = lines[1] || '';
  const adding = header.startsWith('*** Add File: ');
  const updating = header.startsWith('*** Update File: ');
  if (!adding && !updating) throw new Error('Patch requires one Add File or Update File header.');
  const requested = header.slice(adding ? 14 : 17).trim();
  if (!requested || requested.includes('\0')) throw new Error('Patch file path is empty or invalid.');
  const target = resolvePath(requested, base);
  if (lines.slice(2, -1).some((line) => line.startsWith('*** '))) throw new Error('Patch may modify only one file.');
  const exists = fs.existsSync(target);
  if (adding && exists) throw new Error(`File already exists: ${target}`);
  if (updating && !exists) throw new Error(`File does not exist: ${target}`);
  const stat = exists ? fs.statSync(target) : null;
  if (stat && (!stat.isFile() || stat.size > MAX_READ_BYTES)) throw new Error(`File is not a text file within ${MAX_READ_BYTES} bytes: ${target}`);
  const original = exists ? readTextFile(target) : '';
  const source = original.split('\n');
  let output = [];
  let cursor = 0;
  let additions = 0;
  let removals = 0;
  let matchMode = 'exact';
  if (adding) {
    for (const line of lines.slice(2, -1)) {
      if (!line.startsWith('+')) throw new Error('Add File lines must begin with +.');
      output.push(line.slice(1));
      additions += 1;
    }
    if (!additions) throw new Error('Add File patch has no content.');
  } else {
    let index = 2;
    let hunks = 0;
    while (index < lines.length - 1) {
      if (!lines[index].startsWith('@@')) throw new Error('Update File requires @@ before each hunk.');
      hunks += 1;
      index += 1;
      const before = [];
      const hunkOps = [];
      while (index < lines.length - 1 && !lines[index].startsWith('@@')) {
        const line = lines[index++];
        const marker = line[0];
        if (![' ', '+', '-'].includes(marker)) throw new Error('Hunk lines must start with a space, +, or -.');
        const textLine = line.slice(1);
        hunkOps.push({ marker, text: textLine });
        if (marker !== '+') before.push(textLine);
        if (marker === '+') additions += 1;
        if (marker === '-') removals += 1;
      }
      if (!before.length) throw new Error('Each update hunk needs context or removed lines.');
      const sought = seekHunkSequence(source, before, cursor);
      const match = sought.index;
      const after = match >= 0 ? resolveHunkReplacement(source, hunkOps, match, sought.mode) : null;
      if (match < 0 || !after) {
        let hint = '';
        if (groundingModule && typeof groundingModule.findClosestSnippet === 'function') {
          try {
            const closest = groundingModule.findClosestSnippet(original, before.join('\n'));
            if (closest && closest.snippet) {
              hint = `\n\nClosest match in ${target} (lines ${closest.startLine}-${closest.endLine}, similarity ${Math.round(closest.score * 100)}%):\n${closest.snippet}`;
            }
          } catch (_) {}
        }
        throw new Error(`Hunk ${hunks} does not match ${target}.${hint}`);
      }
      if (sought.mode !== 'exact') matchMode = sought.mode;
      output.push(...source.slice(cursor, match), ...after);
      cursor = match + before.length;
    }
    if (!hunks || !additions && !removals) throw new Error('Patch has no changes.');
    output.push(...source.slice(cursor));
  }
  const updated = output.join('\n');
  if (Buffer.byteLength(updated) > MAX_READ_BYTES) throw new Error(`Patched file exceeds ${MAX_READ_BYTES} bytes.`);
  if (updated === original) throw new Error('Patch makes no change.');
  const preview = lines.slice(2, -1).filter((line) => line.startsWith('+') || line.startsWith('-'));
  const approved = await authorize(options, {
    name: 'apply_patch', args, target,
    summary: `${adding ? 'Create' : 'Patch'} ${target} (+${additions}/-${removals} lines)\n${clipResult(preview.join('\n'), 4000)}`,
  });
  if (!approved) return result(false, 'Denied: the user did not approve this patch.');
  if (resolvePath(requested, base) !== target) throw new Error('Patch path changed while awaiting approval.');
  if (adding ? fs.existsSync(target) : !fs.existsSync(target) || readTextFile(target) !== original) {
    throw new Error('Patch target changed while awaiting approval.');
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  stageForRollback(options, target); // SPEC-153 A10: snapshot originals before the write
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`);
  try {
    fs.writeFileSync(temp, updated, { encoding: 'utf8', mode: stat ? stat.mode & 0o777 : 0o600, flag: 'wx' });
    if (stat) fs.chmodSync(temp, stat.mode & 0o777);
    fs.renameSync(temp, target);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch (_) {}
    throw error;
  }
  const syntaxCheck = await runFastSyntaxCheckForFile(target);
  const diffText = adding
    ? [`--- /dev/null`, `+++ b/${requested}`, `@@ -0,0 +1,${Math.max(additions, 1)} @@`, ...lines.slice(2, -1)].join('\n')
    : matchMode === 'exact'
      ? [`--- a/${requested}`, `+++ b/${requested}`, ...lines.slice(2, -1)].join('\n')
      : buildUnifiedDiff(original, updated, requested);
  const msg = formatWithSyntaxCheck(`✓ ${adding ? 'Created' : 'Patched'} ${target} (+${additions}/-${removals} lines).`, syntaxCheck);
  return attachDiffLines(result(true, msg), diffText);
}

// (1.6.0, GOAT-2/CC18) apply_multi: refactor across files atomically. The
// flow mirrors the single-file tools: a read-only plan verifies every
// precondition against current bytes and builds the full approval preview,
// ONE authorize() call covers the whole batch (the approval card lists every
// file), then multiapply.applyMulti stages all originals into ONE tx.js
// transaction it owns and commits — or rolls back everything — with the
// approval-time hashes re-verified so nothing lands against stale bytes.
// (A deliberately separate transaction: the outer per-call controller stays
// empty, because a committed delete would be flagged "missing" by
// verifyStaged and rolled back by commitTxController.)
async function applyMultiTool(args, options, base) {
  if (!multiApplyModule) {
    return result(false, 'apply_multi is unavailable: multiapply.js failed to load; no files were touched.');
  }
  const edits = args && Array.isArray(args.edits) ? args.edits : null;
  if (!edits || !edits.length) throw new Error('Tool argument "edits" must be a non-empty array of edit objects.');
  const plan = multiApplyModule.planMulti(edits, { cwd: base });
  if (!plan.ok) {
    const rejected = result(false, ['Multi-file patch rejected, nothing applied (all-or-nothing):', ...plan.errors.map((line) => `- ${line}`)].join('\n'));
    rejected.category = 'invalid_args';
    return rejected;
  }
  const summaryLines = multiApplyModule.planPreview(plan);
  const approved = await authorize(options, {
    name: 'apply_multi', args, target: base,
    paths: plan.edits.map((entry) => entry.path),
    summary: clipResult(summaryLines.join('\n'), 4000),
  });
  if (!approved) return result(false, 'Denied: the user did not approve this multi-file patch.');
  const expected = {};
  for (const entry of plan.edits) expected[entry.path] = entry.expectedHash; // null pins create-absence
  let applied;
  try {
    applied = multiApplyModule.applyMulti(edits, { cwd: base, expected });
  } catch (error) {
    const detail = error && error.errors && error.errors.length ? error.errors.join('; ') : (error && error.message ? error.message : String(error));
    throw new Error(`Multi-file patch failed, every file rolled back: ${detail}`);
  }
  const stats = applied.diffStats;
  const outcome = result(true, [
    `✓ Applied multi-file patch across ${stats.files} file(s) in one transaction (+${stats.additions}/-${stats.removals} lines).`,
    ...stats.perFile.map((entry) => `${{ create: 'A', delete: 'D', edit: 'M', replace: 'M' }[entry.op] || '?'} ${entry.path} (+${entry.additions}/-${entry.removals})`),
    `tx: ${applied.txId}`,
  ].join('\n'));
  return attachDiffLines(outcome, applied.diffs.map((entry) => entry.diff).filter(Boolean).join('\n'));
}

// (1.6.0, GOAT-2/CC16) posix-style relative path between two absolute
// directories, used to build gitignore matcher queries (posix-separated).
function relativePosix(from, to) {
  const rel = path.relative(from, to);
  return rel ? rel.split(path.sep).join('/') : '';
}

// (1.6.0, GOAT-2/CC16) .gitignore matcher for a discovery root, or null when
// ignorefile.js is unavailable or unusable. Never throws. Gitignore patterns
// ADD to IGNORED_DIRECTORIES — every call site below keeps the hardcoded
// defaults (node_modules, .git, …) and only layers gitignore on top, so a
// negation can never re-include those defaults.
function ignoreMatcherFor(root) {
  if (!ignorefileModule) return null;
  try {
    const matcher = ignorefileModule.parseGitignore(root);
    if (matcher && typeof matcher.ignored === 'function') return matcher;
  } catch (_) {}
  return null;
}

function listFiles(args, base) {
  const requested = argumentString(args, 'path', false) || '.';
  const target = resolvePath(requested, base);
  if (!fs.existsSync(target)) {
    let hint = '';
    try { hint = require('./workflow-guard').probeMissingPathHint(target, base); } catch (_) {}
    throw new Error(`Directory not found: ${target}.${hint ? ` ${hint}` : ''}`);
  }
  const matcher = ignoreMatcherFor(target);
  const visible = [];
  let hidden = 0;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))) {
    const isDirectory = entry.isDirectory();
    if ((isDirectory && IGNORED_DIRECTORIES.has(entry.name.toLowerCase()))
      || (matcher && matcher.ignored(entry.name, isDirectory))) {
      hidden += 1;
      continue;
    }
    visible.push(entry);
  }
  const entries = visible
    .slice(0, 500)
    .map((entry) => `${entry.isDirectory() ? 'd' : entry.isFile() ? 'f' : entry.isSymbolicLink() ? 'l' : '?'} ${entry.name}`);
  const output = `Directory: ${target}\n${entries.join('\n') || '(empty)'}`
    + (hidden > 0 ? `\n(${hidden} hidden by ignore rules)` : '')
    + (entries.length >= 500 ? `\n${truncatedNote('showing first 500 entries')}` : '');
  return result(true, output);
}

// (1.6.0) search_files returned zero matches: append concrete alternative
// strategies so the model pivots instead of repeating the same search. The
// base "(no matches)" output is unchanged; this only adds guidance lines.
function searchNoMatchSuggestions(root, rootIsFile, args) {
  const query = String(args && args.query || '').trim();
  const lines = ['Alternative search strategies:'];
  lines.push(rootIsFile
    ? `- You searched a single file; pass its parent directory as path to search the whole tree instead.`
    : `- Try a different path: narrow to a likely subdirectory (e.g. src/) to cut noise, or widen to the project root if you searched a subtree.`);
  lines.push(`- Confirm the path exists and holds text files: run list_files on ${root} (or its parent) first.`);
  const extensionMatch = query.match(/\.[A-Za-z0-9]{1,8}$/);
  if (extensionMatch && query.length <= 120) {
    lines.push(`- If "${query}" is a file name, use find_files with pattern "**/${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" instead of searching contents.`);
  }
  if (args && args.regex === true) {
    lines.push(`- The query ran as a regular expression; retry with regex omitted to search the literal text, or simplify the pattern to one distinctive substring.`);
  } else {
    lines.push(`- Long phrases rarely match verbatim; retry with a shorter distinctive substring, or regex:true with alternatives (e.g. "foo|bar") and case_sensitive if needed.`);
  }
  lines.push(`- search_files skips binary files and generated directories (node_modules, dist, build, .git …); to search inside those, pass a path directly under them.`);
  return lines;
}

async function searchFiles(args, base) {
  const query = argumentString(args, 'query');
  if (query.length > 300) throw new Error('Search query must be 300 characters or fewer.');
  const flags = args.case_sensitive === true ? '' : 'i';
  let matcher;
  try {
    matcher = new RegExp(args.regex === true ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
  } catch (error) {
    throw new Error(`Invalid search expression: ${error.message}`);
  }
  const contextLines = Math.max(0, Math.min(5, Math.floor(Number(args.context_lines) || 0)));
  const maxResults = Math.max(1, Math.min(200, Math.floor(Number(args.max_results) || 100)));
  const requested = argumentString(args, 'path', false) || '.';
  const root = resolvePath(requested, base);
  if (!fs.existsSync(root)) {
    let hint = '';
    try { hint = require('./workflow-guard').probeMissingPathHint(root, base); } catch (_) {}
    throw new Error(`Search path not found: ${root}.${hint ? ` ${hint}` : ''}`);
  }
  const ignoreMatcher = ignoreMatcherFor(root);
  const stat = await fs.promises.stat(root);
  const matches = [];
  let filesSeen = 0;
  let truncated = false;
  let resultCount = 0;
  let outputChars = 0;
  const visit = async (target) => {
    if (truncated) return;
    const current = await fs.promises.stat(target);
    if (current.isFile()) {
      filesSeen += 1;
      if (filesSeen > MAX_SEARCH_FILES) { truncated = true; return; }
      if (current.size > MAX_SEARCH_FILE_BYTES) return;
      const sample = await fs.promises.readFile(target);
      if (sample.includes(0)) return;
      const lines = sample.toString('utf8').split(/\r?\n/);
      const selected = new Set();
      for (let index = 0; index < lines.length; index += 1) {
        matcher.lastIndex = 0;
        if (!matcher.test(lines[index])) continue;
        resultCount += 1;
        for (let line = Math.max(0, index - contextLines); line <= Math.min(lines.length - 1, index + contextLines); line += 1) selected.add(line);
        if (resultCount >= maxResults) { truncated = true; break; }
      }
      let previous = -2;
      for (const index of Array.from(selected).sort((a, b) => a - b)) {
        if (index > previous + 1) { matches.push('…'); outputChars += 2; }
        const match = `${target}:${index + 1}: ${lines[index].trimEnd()}`;
        matches.push(match);
        outputChars += match.length + 1;
        previous = index;
        if (outputChars >= MAX_RESULT_CHARS) { truncated = true; break; }
      }
      if (truncated) return;
      return;
    }
    if (!current.isDirectory()) return;
    const relativePrefix = relativePosix(root, target);
    for (const entry of await fs.promises.readdir(target, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory() && IGNORED_DIRECTORIES.has(entry.name.toLowerCase())) continue;
      const relativePath = relativePrefix ? `${relativePrefix}/${entry.name}` : entry.name;
      if (ignoreMatcher && ignoreMatcher.ignored(relativePath, entry.isDirectory())) continue;
      await visit(path.join(target, entry.name));
      if (truncated) return;
    }
  };
  if (stat.isFile()) await visit(root);
  else if (stat.isDirectory()) await visit(root);
  else throw new Error(`Cannot search this path: ${root}`);
  const baseOutput = `Search: ${args.regex === true ? '/' : ''}${query}${args.regex === true ? '/' + flags : ''} in ${root}\n${matches.join('\n') || '(no matches)'}${truncated ? `\n${truncatedNote(`${resultCount} matching lines or the output limit`)}` : ''}`;
  if (!matches.length && !truncated) {
    const notes = searchNoMatchSuggestions(root, stat.isFile(), args);
    if (stat.isDirectory() && args.regex !== true && query.trim().length >= 3) {
      try {
        const hybrid = require('./hybrid-search');
        if (hybrid && typeof hybrid.WorkspaceHybridSearcher === 'function') {
          const searcher = new hybrid.WorkspaceHybridSearcher(root, { maxFiles: 600 });
          const hits = searcher.search(query, { limit: 5 });
          if (hits.length && typeof hybrid.formatHybridHits === 'function') {
            notes.push('- Fuzzy/hybrid code matches:');
            notes.push(...hybrid.formatHybridHits(hits, 5));
          }
        }
      } catch (_) {}
    }
    return result(true, `${baseOutput}\n${notes.join('\n')}`);
  }
  return result(true, baseOutput);
}

function globRegex(pattern) {
  const source = String(pattern).replace(/\\/g, '/').replace(/^\.\//, '');
  if (!source || source.length > 300) throw new Error('Glob pattern must be between 1 and 300 characters.');
  let expression = '^';
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '*') {
      if (source[index + 1] === '*') {
        index += 1;
        if (source[index + 1] === '/') {
          expression += '(?:.*/)?';
          index += 1;
        } else expression += '.*';
      } else expression += '[^/]*';
    } else if (char === '?') expression += '[^/]';
    else expression += /[|\\{}()[\]^$+?.]/.test(char) ? `\\${char}` : char;
  }
  return new RegExp(`${expression}$`, process.platform === 'win32' ? 'i' : '');
}

function findFiles(args, base) {
  const pattern = argumentString(args, 'pattern');
  const matcher = globRegex(pattern);
  const requested = argumentString(args, 'path', false) || '.';
  const root = resolvePath(requested, base);
  if (!fs.existsSync(root)) {
    let hint = '';
    try { hint = require('./workflow-guard').probeMissingPathHint(root, base); } catch (_) {}
    throw new Error(`Search path not found: ${root}.${hint ? ` ${hint}` : ''}`);
  }
  const ignoreMatcher = ignoreMatcherFor(root);
  const rootStat = fs.lstatSync(root);
  if (!rootStat.isDirectory()) throw new Error(`Search path is not a directory: ${root}`);
  const normalizedPattern = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  const matchBaseName = !normalizedPattern.includes('/');
  const matches = [];
  let entriesSeen = 0;
  let truncated = false;
  const visit = (directory, relativeDirectory, depth) => {
    if (truncated || depth > 64) return;
    const entries = fs.readdirSync(directory, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      entriesSeen += 1;
      if (entriesSeen > MAX_FIND_ENTRIES) { truncated = true; return; }
      if (entry.isSymbolicLink()) continue;
      const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        // (1.6.0, GOAT-2/CC16) hardcoded defaults stay excluded first; the
        // gitignore matcher only adds more pruned directories.
        if (IGNORED_DIRECTORIES.has(entry.name.toLowerCase())
          || (ignoreMatcher && ignoreMatcher.ignored(relativePath, true))) continue;
        visit(absolutePath, relativePath, depth + 1);
      } else if (entry.isFile()
        && !(ignoreMatcher && ignoreMatcher.ignored(relativePath, false))
        && matcher.test(matchBaseName ? entry.name : relativePath)) {
        matches.push(path.join(root, relativePath));
        if (matches.length >= MAX_FIND_RESULTS) { truncated = true; return; }
      }
      if (truncated) return;
    }
  };
  visit(root, '', 0);
  return result(true, `Files matching ${JSON.stringify(pattern)} in ${root}\n${matches.join('\n') || '(no matches)'}${truncated ? `\n${truncatedNote(`stopped at ${entriesSeen} entries or ${MAX_FIND_RESULTS} results`)}` : ''}`);
}

function createCommandOutputBuffer() {
  let seen = 0;
  let head = '';
  let tail = '';
  return {
    push(text) {
      let incoming = String(text == null ? '' : text);
      if (!incoming) return;
      seen += incoming.length;
      if (head.length < COMMAND_OUTPUT_HEAD_CHARS) {
        const take = incoming.slice(0, COMMAND_OUTPUT_HEAD_CHARS - head.length);
        head += take;
        incoming = incoming.slice(take.length);
      }
      if (!incoming) return;
      tail += incoming;
      if (tail.length > COMMAND_OUTPUT_TAIL_CHARS) {
        tail = tail.slice(tail.length - COMMAND_OUTPUT_TAIL_CHARS);
        const newlineAt = tail.indexOf('\n');
        if (newlineAt !== -1 && newlineAt < tail.length - 1) tail = tail.slice(newlineAt + 1);
      }
    },
    view() {
      const hidden = seen - head.length - tail.length;
      return hidden > 0
        ? `${head}\n${truncatedNote(`${hidden} more characters`)} …\n${tail}`
        : head + tail;
    },
  };
}

async function runCommand(args, options, base) {
  const command = argumentString(args, 'command');
  const requestedCwd = argumentString(args, 'cwd', false) || base;
  const cwd = resolvePath(requestedCwd, base);
  const approvedCwdStat = fs.statSync(cwd, { bigint: true });
  if (!approvedCwdStat.isDirectory()) throw new Error(`Command working directory is not a directory: ${cwd}`);
  const approvedCwdFingerprint = directoryIdentity(approvedCwdStat);
  const approved = await authorize(options, {
    name: 'run_command', args, target: cwd, cwd,
    summary: `Run command in ${cwd}: ${command}`,
  });
  if (!approved) return result(false, 'Denied: the user did not approve this shell command.');
  let currentCwd;
  try { currentCwd = resolvePath(requestedCwd, base); } catch (_) {
    throw new Error(`Command working directory changed while approval was pending: ${cwd}`);
  }
  if (currentCwd !== cwd) throw new Error(`Command working directory changed while approval was pending: ${cwd}`);
  let currentCwdStat;
  try { currentCwdStat = fs.statSync(cwd, { bigint: true }); } catch (_) {
    throw new Error(`Command working directory disappeared while awaiting approval: ${cwd}`);
  }
  if (!currentCwdStat.isDirectory() || directoryIdentity(currentCwdStat) !== approvedCwdFingerprint) {
    throw new Error(`Command working directory was replaced while approval was pending: ${cwd}`);
  }
  if (options.signal && options.signal.aborted) {
    const canceled = result(false, 'Command canceled before it started.');
    canceled.canceled = true;
    return canceled;
  }

  return new Promise((resolve) => {
    const shell = resolveShell();
    const shellArgs = process.platform === 'win32'
      ? ['/d', '/s', '/c', command]
      : ['-c', command];
    const child = spawn(shell, shellArgs, {
      cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    activeCommands.add(child);
    const stdoutBuffer = createCommandOutputBuffer();
    const stderrBuffer = createCommandOutputBuffer();
    const stdoutDecoder = new StringDecoder('utf8');
    const stderrDecoder = new StringDecoder('utf8');
    let timedOut = false;
    let canceled = false;
    let settled = false;
    let forceKillTimer = null;
    const terminate = (signalName) => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signalName);
        else child.kill(signalName);
      } catch (_) {}
    };
    const stopProcess = () => {
      terminate('SIGTERM');
      if (forceKillTimer) return;
      forceKillTimer = setTimeout(() => {
        forceKillTimer = null;
        terminate('SIGKILL');
      }, 1200);
      if (typeof forceKillTimer.unref === 'function') forceKillTimer.unref();
    };
    const onAbort = () => {
      if (settled || canceled) return;
      canceled = true;
      stopProcess();
    };
    const liveView = () => [stdoutBuffer.view(), stderrBuffer.view()].filter(Boolean).join('\n');
    let publishPending = null;
    const flushOutput = () => {
      if (publishPending) { clearImmediate(publishPending); publishPending = null; }
      if (typeof options.onOutput !== 'function') return;
      try { options.onOutput(redactSecrets(liveView()).slice(-1200)); } catch (_) {}
    };
    // Coalesce streaming previews to one publish per event-loop turn so a
    // chatty command cannot flood the render loop.
    const publishOutput = () => {
      if (typeof options.onOutput !== 'function' || publishPending) return;
      publishPending = setImmediate(flushOutput);
    };
    child.stdout.on('data', (chunk) => { stdoutBuffer.push(stdoutDecoder.write(chunk)); publishOutput(); });
    child.stderr.on('data', (chunk) => { stderrBuffer.push(stderrDecoder.write(chunk)); publishOutput(); });
    child.stdout.once('end', () => { stdoutBuffer.push(stdoutDecoder.end()); });
    child.stderr.once('end', () => { stderrBuffer.push(stderrDecoder.end()); });
    const timeout = setTimeout(() => {
      timedOut = true;
      stopProcess();
    }, COMMAND_TIMEOUT_MS);
    const signal = options.signal;
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    }
    const finish = (code, error) => {
      if (settled) return;
      settled = true;
      activeCommands.delete(child);
      clearTimeout(timeout);
      if (forceKillTimer) clearTimeout(forceKillTimer);
      if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', onAbort);
      flushOutput();
      if (error) return resolve(result(false, `Could not start command: ${error.message}`));
      const stdoutView = stdoutBuffer.view();
      const stderrView = stderrBuffer.view();
      const output = clipHeadTail([
        stdoutView && `stdout:\n${stdoutView}`,
        stderrView && `stderr:\n${stderrView}`,
      ].filter(Boolean).join('\n\n'));
      const suffix = canceled
        ? 'Command canceled.'
        : timedOut
          ? `Command timed out after ${COMMAND_TIMEOUT_MS / 1000}s.`
          : code === 0 ? '✓ Exit code: 0.' : `Exit code: ${code == null ? 1 : code}.`;
      const response = result(!canceled && !timedOut && code === 0, `${suffix}\n${redactSecrets(output) || '(no output)'}`);
      if (canceled) response.canceled = true;
      resolve(response);
    };
    child.once('error', (error) => finish(1, error));
    child.once('close', (code) => finish(code));
  });
}

function cancelActiveCommands() {
  for (const child of activeCommands) {
    try {
      if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGTERM');
      else child.kill('SIGTERM');
    } catch (_) {}
    // HHR may exit immediately after Ctrl+C/SIGTERM. Force-stop the process
    // group now as well so a command cannot remain detached from the TUI.
    try {
      if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch (_) {}
  }
  activeCommands.clear();
}

function resolveShell() {
  const configured = typeof process.env.SHELL === 'string' ? process.env.SHELL.trim() : '';
  const candidates = process.platform === 'win32'
    ? [process.env.ComSpec, configured, 'C:\\Windows\\System32\\cmd.exe']
    : [configured, '/bin/sh'];
  for (const candidate of candidates) {
    if (!candidate || !path.isAbsolute(candidate)) continue;
    try {
      const resolved = fs.realpathSync(candidate);
      const stat = fs.statSync(resolved);
      const name = path.basename(resolved).toLowerCase();
      const recognized = process.platform === 'win32'
        ? name === 'cmd.exe'
        : ['sh', 'bash', 'zsh', 'fish', 'dash'].includes(name);
      if (!recognized || !stat.isFile()) continue;
      if (process.platform !== 'win32') fs.accessSync(resolved, fs.constants.X_OK);
      return resolved;
    } catch (_) {}
  }
  return process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
}

// track last task_state payload so duplicate/all-done no-op loops halt immediately
let lastTaskStateSig = '';
let taskStateRepeatCount = 0;

async function executeTool(name, args = {}, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const base = path.resolve(opts.cwd || process.cwd());
  // SPEC-153 (A10): typed contract validation runs before anything executes.
  // An invalid call fails fast as {category:'invalid_args', errors} — the
  // tool body, including its approval prompt, never runs.
  const verdict = validateToolArgs(name, args);
  if (verdict && verdict.ok === false) {
    const errors = verdict.errors.map((error) => (error && typeof error === 'object' ? JSON.stringify(error) : String(error)));
    const invalid = result(false, [`Invalid arguments for ${String(name)}:`, ...errors.map((line) => `- ${line}`)].join('\n'));
    invalid.category = 'invalid_args';
    invalid.errors = errors;
    return Object.assign(invalid, { summary: summaryFor(name, args, invalid) });
  }
  const mutating = MUTATING_TOOLS.has(String(name));
  // R4 hooks-lite (beforeTool): matched user commands run before dispatch;
  // any non-zero exit denies the tool with a typed 'hook_denied' result, so
  // the tool body (and its transaction) never starts. Failures inside the
  // hook layer itself never reach here — runHook resolves, never rejects.
  const hooks = activeHooks();
  if (hooks && hooks.beforeTool.length) {
    let verdict = null;
    try {
      verdict = await hooksModule.runHook('beforeTool', { tool: name, args, cwd: base, hooks });
    } catch (_) { verdict = null; } // hooks must never break the tool flow
    if (verdict && verdict.denied) {
      const lines = [`hook denied: ${String(name)} blocked by a beforeTool hook`];
      if (verdict.output) lines.push(clipViewLine(verdict.output));
      const denied = result(false, lines.join('\n'));
      denied.category = 'hook_denied';
      return Object.assign(denied, { summary: summaryFor(name, args, denied) });
    }
  }
  const dispatch = async () => {
    // Standalone mutating calls get a per-call transaction; executeToolsParallel
    // supplies a batch-owned one via options.txController so every write in
    // the batch commits or rolls back together. Stage happens inside each
    // mutating tool right before its write (stageForRollback).
    const controller = mutating ? (opts.txController || createTxController()) : null;
    const toolOptions = controller ? Object.assign({}, opts, { txController: controller }) : opts;
    let outcome;
    try {
      switch (name) {
        case 'read_file': outcome = readFile(args, base); break;
        case 'list_files': outcome = listFiles(args, base); break;
        case 'search_files': outcome = await searchFiles(args, base); break;
        case 'find_files': outcome = findFiles(args, base); break;
        case 'web_search': { const r = await webSearchModule.webSearch(args); outcome = result(r.ok, r.content); break; }
        case 'fetch_url': { const r = await webSearchModule.fetchUrl(args); outcome = result(r.ok, r.content); break; }
        case 'check_ports': {
          if (!portInspectorModule) { outcome = result(false, 'port-inspector module unavailable'); break; }
          const r = await portInspectorModule.inspectPorts({
            port: args.port,
            filter: args.filter,
            includeEstablished: args.include_established,
            host: args.host,
          });
          outcome = result(r.ok, portInspectorModule.formatPortsReport(r));
          break;
        }
        case 'inspect_deps': {
          if (!depAuditModule) { outcome = result(false, 'dep-audit module unavailable'); break; }
          const target = args.path ? resolvePath(args.path, base) : base;
          const r = depAuditModule.auditWorkspaceDeps({ cwd: target, checkGraph: args.check_graph });
          outcome = result(r.ok, depAuditModule.formatDepsReport(r));
          break;
        }
        case 'symbol_refs': {
          if (!symbolXrefModule) { outcome = result(false, 'symbol-xref module unavailable'); break; }
          const target = args.path ? resolvePath(args.path, base) : base;
          const r = symbolXrefModule.findSymbolReferences(args.symbol, { cwd: base, path: target, maxMatches: args.max_matches });
          outcome = result(r.ok, symbolXrefModule.formatSymbolRefsReport(r));
          break;
        }
        case 'analyze_complexity': {
          if (!complexityRadarModule) { outcome = result(false, 'complexity-radar module unavailable'); break; }
          const r = complexityRadarModule.analyzeComplexity({ cwd: base, targetPath: args.path, topN: args.top_n });
          outcome = result(r.ok, complexityRadarModule.formatComplexityReport(r));
          break;
        }
        case 'inspect_env': {
          if (!envDoctorModule) { outcome = result(false, 'env-doctor module unavailable'); break; }
          const target = args.path ? resolvePath(args.path, base) : base;
          const r = envDoctorModule.auditEnvAndToolchain({ cwd: target });
          outcome = result(r.ok, envDoctorModule.formatEnvReport(r));
          break;
        }
        case 'http_probe': {
          if (!httpProbeModule) { outcome = result(false, 'http-probe module unavailable'); break; }
          const r = await httpProbeModule.probeHttpEndpoint(args.url, { method: args.method, timeoutMs: args.timeout_ms });
          outcome = result(r.ok, httpProbeModule.formatHttpProbeReport(r));
          break;
        }
        case 'git_insights': {
          if (!gitInsightsModule) { outcome = result(false, 'git-insights module unavailable'); break; }
          const target = args.path ? resolvePath(args.path, base) : base;
          const r = await gitInsightsModule.analyzeGitInsights({ cwd: target, maxCommits: args.max_commits, sinceDays: args.since_days });
          outcome = result(r.ok, gitInsightsModule.formatGitInsightsReport(r));
          break;
        }
        case 'analyze_logs': {
          if (!logAnalyzerModule) { outcome = result(false, 'log-analyzer module unavailable'); break; }
          const r = logAnalyzerModule.analyzeLogFile(args.file, { cwd: base, maxClusters: args.max_clusters });
          outcome = result(r.ok, logAnalyzerModule.formatLogReport(r));
          break;
        }
        case 'map_tests': {
          if (!testMapperModule) { outcome = result(false, 'test-mapper module unavailable'); break; }
          const target = args.path ? resolvePath(args.path, base) : base;
          const r = testMapperModule.mapTestsToSources({ cwd: base, path: target });
          outcome = result(r.ok, testMapperModule.formatTestMapReport(r));
          break;
        }
        case 'assess_diff_risk': {
          if (!diffRiskModule) { outcome = result(false, 'diff-risk module unavailable'); break; }
          const target = args.path ? resolvePath(args.path, base) : base;
          const r = await diffRiskModule.assessDiffRisk({ cwd: target, base: args.base });
          outcome = result(r.ok, diffRiskModule.formatDiffRiskReport(r));
          break;
        }
        case 'inspect_json_schema': {
          if (!schemaSnifferModule) { outcome = result(false, 'schema-sniffer module unavailable'); break; }
          const r = schemaSnifferModule.inspectDataSchema(args.file, { cwd: base, maxDepth: args.max_depth });
          outcome = result(r.ok, schemaSnifferModule.formatSchemaReport(r));
          break;
        }
        case 'scan_code_smells': {
          if (!codeSmellsModule) { outcome = result(false, 'code-smells module unavailable'); break; }
          const r = codeSmellsModule.scanWorkspaceSmells({ cwd: base, path: args.path, maxResults: args.max_results });
          outcome = result(r.ok, codeSmellsModule.formatSmellsReport(r));
          break;
        }
        case 'analyze_call_graph': {
          if (!astQueriesModule) { outcome = result(false, 'ast-queries module unavailable'); break; }
          const r = astQueriesModule.analyzeModuleCallGraph({ cwd: base, path: args.path, topN: args.top_n });
          outcome = result(r.ok, astQueriesModule.formatCallGraphReport(r));
          break;
        }
        case 'security_scan': {
          if (!securityScannerModule) { outcome = result(false, 'security-scanner module unavailable'); break; }
          const r = securityScannerModule.scanWorkspaceSecurity({ cwd: base, path: args.path, maxFindings: args.max_findings });
          outcome = result(r.ok, securityScannerModule.formatSecurityReport(r));
          break;
        }
        case 'release_check': {
          if (!releaseChecklistModule) { outcome = result(false, 'release-checklist module unavailable'); break; }
          const target = args.path ? resolvePath(args.path, base) : base;
          const r = releaseChecklistModule.checkReleaseReadiness({ cwd: target, targetVersion: args.target_version });
          outcome = result(true, releaseChecklistModule.formatReleaseReport(r));
          break;
        }
        case 'decide_architecture': {
          if (!treeOfThoughtModule) { outcome = result(false, 'tree-of-thought module unavailable'); break; }
          const r = treeOfThoughtModule.evaluateThoughtBranches(args.topic, args.branches);
          outcome = result(r.ok, treeOfThoughtModule.formatDecisionReport(r));
          break;
        }
        case 'load_skill': {
          if (!skillManagerModule) { outcome = result(false, 'skill-manager module unavailable'); break; }
          const runtime = opts.skillRuntime || skillManagerModule.createSkillRuntime({ cwd: base });
          const res = runtime.load(args.name, args.reason);
          outcome = result(res.ok, res.ok ? res.content : (res.error || 'Failed loading skill'));
          outcome.skillEvent = res;
          break;
        }
        case 'unload_skill': {
          if (!skillManagerModule) { outcome = result(false, 'skill-manager module unavailable'); break; }
          const runtime = opts.skillRuntime || skillManagerModule.createSkillRuntime({ cwd: base });
          const res = runtime.unload(args.name, args.summary);
          outcome = result(res.ok, res.ok ? res.content : (res.error || 'Failed unloading skill'));
          outcome.skillEvent = res;
          break;
        }
        case 'read_constraints': {
          const memory = sessionMemoryFor(base);
          if (!memory) { outcome = result(false, 'session memory is unavailable in this install.'); break; }
          const sheet = memory.readConstraints();
          outcome = result(true, sheet.trim()
            ? sheet
            : 'Constraint sheet is empty. Record goals and hard constraints by editing '
              + `${memory.constraintsPath.replace(`${base}${path.sep}`, '')} (keep it under 100 lines).`);
          break;
        }
        case 'read_history': {
          const memory = sessionMemoryFor(base);
          if (!memory) { outcome = result(false, 'session memory is unavailable in this install.'); break; }
          const found = memory.searchHistory(args.query, {
            regex: args.regex === true,
            before: args.before,
            after: args.after,
            maxMatches: args.max_matches,
          });
          if (found.error) { outcome = result(false, found.error); outcome.category = 'invalid_args'; break; }
          outcome = result(true, sessionMemoryModule.formatSearch(found, args.query));
          break;
        }
        case 'write_file': outcome = await writeFile(args, toolOptions, base); break;
        case 'edit_file': outcome = await editFile(args, toolOptions, base); break;
        case 'apply_patch': outcome = await applyPatch(args, toolOptions, base); break;
        case 'apply_multi': outcome = await applyMultiTool(args, toolOptions, base); break;
        case 'run_command': outcome = await runCommand(args, toolOptions, base); break;
        case 'task_state': {
          // R3: in-memory plan state, no filesystem, no approval. invoke
          // never throws (validation returns typed invalid_args outcomes).
          // options.onStep, when a caller forwards it, receives the change
          // event { phase:'tasks', tasks } directly for agent step events.
          outcome = taskStateModule
            ? taskStateModule.shared.invoke(args, typeof opts.onStep === 'function' ? opts.onStep : null)
            : Object.assign(result(false, 'task_state is unavailable in this install.'), { category: 'invalid_args' });
          // halt identical consecutive task_state calls or all-done (unchanged) updates
          const sig = JSON.stringify(args || {});
          taskStateRepeatCount = sig === lastTaskStateSig ? taskStateRepeatCount + 1 : 0;
          lastTaskStateSig = sig;
          const allDone = Array.isArray(outcome && outcome.tasks) && outcome.tasks.length > 0
            && outcome.tasks.every((t) => t && t.status === 'done');
          const unchangedOnly = Boolean(outcome && outcome.content && /\(unchanged\)/.test(outcome.content) && !/→/.test(outcome.content));
          if (outcome && outcome.ok && (taskStateRepeatCount >= 1 || (allDone && unchangedOnly))) {
            outcome.stopTurn = true;
            outcome.content = `STOP: All tasks are already marked done (unchanged). Do NOT call task_state again — output your final answer to the user now.\n${outcome.content || ''}`;
          }
          break;
        }
        default:
          outcome = result(false, `Unknown tool: ${String(name)}`);
          outcome.category = 'invalid_args'; // an unknown tool name is an invocation error
          break;
      }
      if (controller && controller.owns) await commitTxController(controller);
    } catch (error) {
      outcome = result(false, `${error && error.message ? error.message : String(error)}`);
      if (controller && controller.owns) await rollbackTxController(controller);
    }
    return outcome;
  };
  let outcome;
  try {
    outcome = mutating ? await runSerialized(dispatch) : await dispatch();
  } catch (error) {
    outcome = result(false, `${error && error.message ? error.message : String(error)}`);
  }
  if (outcome && outcome.ok === false && outcome.category == null) outcome.category = classifyFailure(outcome);
  // R4 hooks-lite (afterTool): informational only — a non-zero exit is
  // logged dim by the hook layer, never alters the result below.
  if (hooks && hooks.afterTool.length) {
    try {
      await hooksModule.runHook('afterTool', { tool: name, args, cwd: base, result: outcome, hooks });
    } catch (_) { /* hooks must never break the tool flow */ }
  }
  // Summary generation happens once here; consumers reuse outcome.summary
  // (or call summaryFor directly) instead of re-deriving it per module.
  return Object.assign(outcome, { summary: summaryFor(name, args, outcome) });
}

// Run several tool calls with bounded parallelism, preserving call order in
// the returned array (one entry per call). Only pass non-mutating calls;
// mutating tools must stay serialized so approval order matches the order
// the model requested. Shares the process-wide toolParallelCap lanes with
// every other executor in this process.
async function executeToolsParallel(calls, options = {}) {
  const list = Array.isArray(calls) ? calls : [];
  // SPEC-153 (A10) batch transaction: when the batch touches mutating tools,
  // all staged writes commit together on full success and roll back together
  // if any mutating call fails (all-or-nothing per batch). Guarded — without
  // tx.js the batch simply runs legacy.
  const batchMutating = list.some((call) => MUTATING_TOOLS.has(String(call && call.name || '')));
  const batchController = batchMutating ? createTxController() : null;
  const batchOptions = batchController ? Object.assign({}, options, { txController: batchController }) : options;
  const results = new Array(list.length).fill(null);
  let cursor = 0;
  const runOne = async () => {
    while (cursor < list.length) {
      const index = cursor;
      cursor += 1;
      const call = list[index] && typeof list[index] === 'object' ? list[index] : {};
      const callName = String(call.name || '');
      const callArgs = call.args && typeof call.args === 'object' ? call.args : {};
      await acquireToolLane();
      let outcome;
      try {
        outcome = await executeTool(callName, callArgs, batchOptions);
      } catch (error) {
        outcome = result(false, `${error && error.message ? error.message : String(error)}`);
      } finally {
        releaseToolLane();
      }
      const entry = {
        id: call.id == null ? index : call.id,
        name: callName,
        args: callArgs,
        ok: outcome.ok === true,
        content: outcome.content,
        summary: outcome.summary || summaryFor(callName, callArgs, outcome),
      };
      if (outcome.canceled) entry.canceled = true;
      // SPEC-160: forward the optional diffLines attachment so parallel
      // consumers see the same additive field executeTool returns.
      if (Array.isArray(outcome.diffLines)) entry.diffLines = outcome.diffLines;
      // R3: forward the additive task snapshot ({ phase:'tasks', tasks }
      // tasks array) so parallel consumers see the same field executeTool
      // returns for task_state calls; other tools never set it.
      if (Array.isArray(outcome.tasks)) entry.tasks = outcome.tasks;
      // SPEC-153 (A10): forward the failure classification, validation
      // errors, and idempotency flag additively so batch consumers see the
      // same typed fields executeTool returns.
      if (outcome.category) entry.category = outcome.category;
      if (Array.isArray(outcome.errors)) entry.errors = outcome.errors;
      if (outcome.idempotent) entry.idempotent = true;
      results[index] = entry;
    }
  };
  const workers = Math.max(1, Math.min(toolParallelCap(), list.length));
  await Promise.all(Array.from({ length: workers }, () => runOne()));
  if (batchController) {
    const failedMutation = results.some((entry, index) => entry
      && entry.ok === false
      && MUTATING_TOOLS.has(String(list[index] && list[index].name || '')));
    if (failedMutation) await rollbackTxController(batchController);
    else await commitTxController(batchController);
  }
  return results;
}

// SPEC-153 (A10): the two trailing exports are additive helpers (typed args
// validation fallback + failure classifier) for repair.js / index.js reuse;
// every pre-existing export and shape is unchanged. R3 adds the `taskState`
// shared instance (null when task-state.js is absent) so the agent layer can
// subscribe to { phase:'tasks', tasks } change events via taskState.onChange
// or reset the plan between turns via taskState.reset().
module.exports = { TOOL_DEFINITIONS, TOOLS: TOOL_DEFINITIONS, executeTool, executeToolsParallel, toolParallelCap, cancelActiveCommands, summaryFor, previewOf, validateArgs: validateToolArgs, classifyFailure, recordTurn, taskState: taskStateModule ? taskStateModule.shared : null };
