'use strict';

// R4 "Hooks-lite" (feature-gaps.md #20): user-configurable shell commands run
// at tool lifecycle points. Config lives in ~/.hhr/config.json under
// settings.hooks = { beforeTool: [{match, command}], afterTool: [...],
// afterVerify: [...] } where match is a tool name or '*'. A non-zero hook
// exit at the beforeTool point denies the tool; every other failure is only
// logged (dim) and never breaks the tool flow. Zero deps: node core only.

const path = require('path');
const { spawn } = require('child_process');

// One hook command gets 5s; a guard timer beyond Node's own spawn timeout
// guarantees runHook always resolves so the tool flow can never hang.
const HOOK_TIMEOUT_MS = 5000;
const HOOK_GUARD_MS = HOOK_TIMEOUT_MS + 1500;
// Captured hook output kept for denial feedback / dim logs.
const HOOK_OUTPUT_CHARS = 4000;
// HHR_HOOK_ARGS_JSON rides the process env, which has a hard per-string
// ceiling on every platform; over the cap the hook receives valid JSON that
// says the payload was truncated (never a broken string to parse).
const HOOK_ARGS_JSON_CHARS = 32 * 1024;
const HOOK_POINTS = ['beforeTool', 'afterTool', 'afterVerify'];

// Normalize one settings.hooks value into {beforeTool, afterTool,
// afterVerify} arrays of {match, command}. Unknown points, malformed entries
// and empty commands are dropped; match defaults to '*'.
function normalizeHooks(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const hooks = {};
  for (const point of HOOK_POINTS) {
    const list = Array.isArray(source[point]) ? source[point] : [];
    const clean = [];
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const command = typeof entry.command === 'string' ? entry.command.trim() : '';
      if (!command) continue;
      const match = typeof entry.match === 'string' && entry.match.trim() ? entry.match.trim() : '*';
      clean.push({ match, command });
    }
    hooks[point] = clean;
  }
  return hooks;
}

// loadHooks(settings) -> {beforeTool, afterTool, afterVerify}. Never throws;
// a missing or malformed settings object yields empty arrays.
function loadHooks(settings) {
  const source = settings && typeof settings === 'object' ? settings.hooks : null;
  return normalizeHooks(source);
}

// match is a literal tool name or '*'. Exact match only — no globs beyond
// the '*' wildcard, keeping the matcher deterministic and cheap.
function hookMatches(entry, tool) {
  const match = entry && typeof entry.match === 'string' && entry.match ? entry.match : '*';
  return match === '*' || match === String(tool == null ? '' : tool);
}

function clipText(text, maxChars) {
  const value = String(text == null ? '' : text);
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}…`;
}

// HHR_HOOK_ARGS_JSON must always be parseable JSON. Oversized payloads become
// a small {truncated, length, preview} object instead of a clipped string.
function argsJsonFor(args) {
  let text = '{}';
  try {
    text = JSON.stringify(args && typeof args === 'object' ? args : {});
  } catch (_) {
    try { text = JSON.stringify({ unserializable: true }); } catch (_) { text = '{}'; }
  }
  if (typeof text !== 'string' || !text.length) text = '{}';
  if (text.length <= HOOK_ARGS_JSON_CHARS) return text;
  return JSON.stringify({ truncated: true, length: text.length, preview: text.slice(0, 2048) });
}

// Dim logging: failures are reported without color when HHR_NO_COLOR is set
// (theme painters no-op there) and never throw, even if theme.js is absent.
function logDim(message) {
  let text = String(message == null ? '' : message);
  try {
    const theme = require('./theme');
    if (theme && typeof theme.dim === 'function') text = theme.dim(text);
  } catch (_) { /* plain text fallback */ }
  try {
    process.stderr.write(`${text}\n`);
  } catch (_) { /* stderr closed — logging must never break the flow */ }
}

// Kill the hook's whole process tree: with shell:true the direct child is
// only the shell — grandchildren (e.g. `sleep`) hold the stdio pipes, and
// killing the shell alone would leave 'close' pending until they exit.
// Same process-group pattern tools.js uses in cancelActiveCommands.
function killTree(child) {
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch (_) { /* already gone */ }
}

// Run one hook command. Resolves (never rejects) with {ok, exit, output,
// timedOut}: ok is true only for a clean exit 0. A command still running at
// HOOK_TIMEOUT_MS is group-killed and reported as a timeout denial.
function runOneHook(entry, env, cwd) {
  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let child;
    const spawnOptions = {
      shell: true,
      cwd: typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : process.cwd(),
      env: Object.assign({}, process.env, env),
      windowsHide: true,
      // Own process group on POSIX so a timed-out command's grandchildren
      // die with it instead of holding the pipes open (see killTree).
      detached: process.platform !== 'win32',
    };
    try {
      child = spawn(entry.command, spawnOptions);
    } catch (error) {
      logDim(`hook spawn failed (${entry.command}): ${error && error.message ? error.message : error}`);
      resolve({ ok: false, exit: null, output: '', timedOut: false });
      return;
    }
    // Tracked through wrappers so bounded clipping sticks across chunks.
    const out = { text: '' };
    const err = { text: '' };
    if (child.stdout) child.stdout.on('data', (chunk) => {
      out.text += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (out.text.length > HOOK_OUTPUT_CHARS * 2) out.text = out.text.slice(-HOOK_OUTPUT_CHARS);
    });
    if (child.stderr) child.stderr.on('data', (chunk) => {
      err.text += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (err.text.length > HOOK_OUTPUT_CHARS * 2) err.text = err.text.slice(-HOOK_OUTPUT_CHARS);
    });
    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      try { clearTimeout(killer); } catch (_) {}
      try { clearTimeout(guard); } catch (_) {}
      const elapsed = Date.now() - started;
      if (!timedOut && code === null && signal && elapsed >= HOOK_TIMEOUT_MS - 100) timedOut = true;
      const combined = clipText(`${out.text}${out.text && err.text ? '\n' : ''}${err.text}`.trim(), HOOK_OUTPUT_CHARS);
      resolve({ ok: code === 0, exit: code, output: combined, timedOut });
    };
    child.on('error', (error) => {
      logDim(`hook error (${entry.command}): ${error && error.message ? error.message : error}`);
      finish(null, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
    // 5s cap, enforced here rather than via spawn's timeout option: Node's
    // builtin timeout kills only the direct child, leaving pipe-holding
    // grandchildren alive (observed: `sleep 30` resolved at 30s, not 5s).
    const killer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, HOOK_TIMEOUT_MS);
    if (typeof killer.unref === 'function') killer.unref();
    // Guard beyond the cap: even a group kill can theoretically leave the
    // pipes held; force-settle so executeTool is never blocked by a hook.
    const guard = setTimeout(() => {
      timedOut = true;
      killTree(child);
      if (child.stdout && typeof child.stdout.destroy === 'function') child.stdout.destroy();
      if (child.stderr && typeof child.stderr.destroy === 'function') child.stderr.destroy();
      finish(null, 'SIGKILL');
    }, HOOK_GUARD_MS);
    if (typeof guard.unref === 'function') guard.unref();
  });
}

// runHook(point, ctx) -> {point, matched, denied, output, timedOut}.
// ctx = {tool, args, cwd, result?, hooks?}. When ctx.hooks is omitted the
// settings file is read (guarded) so the function also works standalone.
// Env given to every hook command: HHR_HOOK_TOOL, HHR_HOOK_ARGS_JSON,
// HHR_HOOK_EXIT ('' before the tool ran, 0/1 after), HHR_HOOK_CWD. Any
// non-zero exit sets denied=true; command failures are logged dim and never
// throw.
async function runHook(point, ctx) {
  const data = ctx && typeof ctx === 'object' ? ctx : {};
  let hooks = data.hooks && typeof data.hooks === 'object' ? data.hooks : null;
  if (!hooks) {
    try {
      const settingsModule = require('./settings');
      hooks = loadHooks(typeof settingsModule.readSettings === 'function' ? settingsModule.readSettings() : null);
    } catch (_) {
      hooks = loadHooks(null);
    }
  }
  const pointName = HOOK_POINTS.includes(point) ? point : '';
  const entries = pointName && Array.isArray(hooks[pointName]) ? hooks[pointName] : [];
  const tool = String(data.tool == null ? '' : data.tool);
  const matched = entries.filter((entry) => hookMatches(entry, tool));
  const verdict = { point: pointName || String(point == null ? '' : point), matched: matched.length, denied: false, output: '', timedOut: false };
  if (!matched.length) return verdict;
  const exitCode = data.result && typeof data.result === 'object'
    ? (data.result.ok === false ? '1' : '0')
    : ''; // beforeTool / afterVerify: the tool has not run yet
  const env = {
    HHR_HOOK_TOOL: tool,
    HHR_HOOK_ARGS_JSON: argsJsonFor(data.args),
    HHR_HOOK_EXIT: exitCode,
    HHR_HOOK_CWD: typeof data.cwd === 'string' ? data.cwd : process.cwd(),
  };
  for (const entry of matched) {
    const outcome = await runOneHook(entry, env, env.HHR_HOOK_CWD);
    if (outcome.timedOut) verdict.timedOut = true;
    if (!outcome.ok) {
      verdict.denied = true;
      if (!verdict.output && outcome.output) verdict.output = outcome.output;
      const why = outcome.timedOut
        ? `timed out after ${HOOK_TIMEOUT_MS}ms`
        : `exit ${outcome.exit == null ? 'unknown' : outcome.exit}`;
      logDim(`hook ${verdict.point}/${entry.command} ${why}${outcome.output ? `: ${clipText(outcome.output, 200)}` : ''}`);
    }
  }
  return verdict;
}

module.exports = { HOOK_TIMEOUT_MS, loadHooks, runHook, hookMatches, normalizeHooks };
