'use strict';

// extracted from agent.js — intent classification, argument parsing, stall guard, and soft budget telemetry
let localTools = null;
try { localTools = require('./tools'); } catch (_) {}
const summaryFor = typeof (localTools && localTools.summaryFor) === 'function' ? localTools.summaryFor : null;

let ATLAS = null;
function atlasModules() {
  if (ATLAS !== null) return ATLAS;
  try {
    ATLAS = {
      taskgraph: require('./taskgraph'),
      evidence: require('./evidence'),
      verify: require('./verify'),
      repair: require('./repair'),
      memory: require('./memory'),
      router: require('./router'),
    };
  } catch {
    ATLAS = false;
  }
  return ATLAS;
}

function envToolCap(name) {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Number.MAX_SAFE_INTEGER;
}

const PLANNER_TIMEOUT_MS = 120 * 1000;
const WORKFLOW_MIN_STEPS = 2;
const MAX_REPLAN_ATTEMPTS = 1;
const MAX_PLAN_STEPS = 12;
const MAX_LADDER_RUNGS = 5;
const MAX_LADDER_ESCALATIONS_PER_TURN = 2;
const MAX_TOOL_ROUNDS = envToolCap('HHR_MAX_TOOL_ROUNDS');
const MAX_TOOL_CALLS = envToolCap('HHR_MAX_TOOL_CALLS');
const MAX_TOOL_ARGUMENT_CHARS = 128 * 1024;
const MAX_TOOL_RESULT_CHARS = 32 * 1024;
const MAX_TOOL_HISTORY_CHARS = 256 * 1024;
const COMPACT_BUDGET_BYTES = Number.isFinite(Number.parseInt(process.env.HHR_COMPACT_BUDGET_BYTES ?? '', 10))
  ? Number.parseInt(process.env.HHR_COMPACT_BUDGET_BYTES, 10) * 1024
  : 256 * 1024;
const COMPACTION_TAIL_MESSAGES = 12;
const COMPACTION_SUMMARY_COOLDOWN_ROUNDS = 3;
const MAX_SUBAGENTS = 3;
const MAX_PARALLEL_READ_TOOLS = 4;
const SUBAGENT_TOOL_CALLS = Number.MAX_SAFE_INTEGER;
const SUBAGENT_TOOL_ROUNDS = Number.MAX_SAFE_INTEGER;

const READ_ONLY_TOOL_NAMES = new Set([
  'read_file',
  'list_files',
  'search_files',
  'find_files',
  'web_search',
  'fetch_url',
  'check_ports',
  'inspect_deps',
  'symbol_refs',
  'analyze_complexity',
  'inspect_env',
  'http_probe',
  'git_insights',
  'analyze_logs',
  'map_tests',
  'assess_diff_risk',
  'inspect_json_schema',
  'scan_code_smells',
  'analyze_call_graph',
  'security_scan',
  'release_check',
  'decide_architecture',
  'load_skill',
  'unload_skill',
]);

function classify(question) {
  const s = String(question || '').toLowerCase();
  const actions = '(fix|refactor|edit|modify|change|update|improve|polish|remove|delete|rename|replace|build|create|make|implement|add|write|style|design)';
  const directAction = new RegExp(`(?:^\\s*(?:please\\s+)?${actions}\\b|\\b(?:please|help me|go ahead and|i want you to|i need you to)\\s+(?:please\\s+)?${actions}\\b|^\\s*(?:can|could|would|will) you\\s+(?:please\\s+)?${actions}\\b)`);
  const directMatch = s.match(directAction);
  const requestedAction = directMatch && directMatch.slice(1).find(Boolean);
  if (requestedAction) return /^(?:build|create|make|implement|add|write|style|design)$/.test(requestedAction) ? 'build' : 'fix';
  if (/^\s*(?:should\s+(?:i|we)\b|would it help\b|would\s+(?:changing|fixing)\b|is it worth\b|do you think\s+(?:i|we)\s+should\b)/.test(s)) return 'what';
  if (/^\s*(?:what|how|why|when|where|who)\b|\b(?:explain|tell me about|what happens if|how to|how do i|how can i|how should i|how would i)\b/.test(s)) {
    if (/^\s*who\b/.test(s)) return 'who';
    return 'what';
  }
  if (/\b(?:fix|bug|error|crash|broken|refactor|edit|modify|change|update|improve|polish|remove|delete|rename|replace)\b/.test(s)) return 'fix';
  if (/\b(?:build|create|make|implement|add|write|style|design)\b/.test(s)) return 'build';
  if (/\bwho\b/.test(s)) return 'who';
  if (/\bwhat\b|\bhow\b|explain/.test(s)) return 'what';
  return 'idea';
}

function verificationKind(command, changedPaths = [], question = '') {
  const source = String(command || '').trim();
  if (/^git\s+diff\s+--check(?:\s+--\s+[^;&|]+)?$/i.test(source)) return 'check';
  if (!source || /\|\||;/.test(source) || (source.includes('|') && !/^\s*set\s+-o\s+pipefail\b/.test(source))) return null;
  const stages = source.split(/\s+&&\s+/);
  const actionPattern = /^(?:test|tests|check|checks|lint|typecheck|type-check|validate|verify|build|compile|clippy|vet|audit|ci|format-check|format:check)(?:[._:-].*)?$/i;
  const noOp = /^(?:echo|printf|true|pwd|cd|cat|ls|head|tail|date|sleep|:)$/i;
  const wrappers = /^(?:npm|pnpm|yarn|bun|npx|node|deno|tsx|python(?:3)?|uv|tox|git|cargo|go|dotnet|mvn|gradle|make|cmake|just|sh|bash)$/i;
  const testScriptWrappers = /^(?:node|deno|bun|tsx|python(?:3)?)$/i;
  const testScriptPattern = /(?:^|\/)(?:run[-_.]?tests?|test[-_.]?runner|.*(?:\.|[-_])(?:test|spec))\.m?[jt]s$|(?:^|\/)(?:test|tests)\/[^/]+\.(?:m?[jt]s|py)$/i;
  let detected = null;
  for (const stage of stages) {
    const words = stage.match(/(?:[^\s"'`]|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|`(?:\\.|[^`])*`)+/g) || [];
    const clean = words.map((word) => word.replace(/^["'`]|["'`]$/g, '').toLowerCase());
    if (!clean.length || noOp.test(clean[0].split('/').pop())) continue;
    const executable = clean[0].split('/').pop();
    const directAction = /(?:test|lint|typecheck|validate|verify|build|compile|audit)/i.test(executable) ? executable : null;
    let action = directAction || (wrappers.test(executable)
      ? clean.slice(1, 5).find((word) => actionPattern.test(word.replace(/^--/, ''))
        || /^(?:vitest|jest|pytest|eslint|stylelint|markdownlint|ruff|mypy|pyright)$/i.test(word))
      : null);
    if (!action && testScriptWrappers.test(executable)) {
      const scriptArg = clean.slice(1, 5).find((word) => !word.startsWith('-') && testScriptPattern.test(word));
      if (scriptArg) action = 'test';
    }
    if (!action) continue;
    const normalized = action.replace(/^--/, '');
    detected = /test/i.test(normalized) ? 'test'
      : /lint|format/i.test(normalized) ? 'lint'
        : /type/i.test(normalized) ? 'typecheck'
          : /build|compile/i.test(normalized) ? 'build'
            : 'check';
  }
  if (!detected) return null;
  const paths = Array.isArray(changedPaths) ? changedPaths.map((value) => String(value || '').toLowerCase()) : [];
  const docsOnly = paths.length > 0 && paths.every((file) => /\.(?:md|mdx|txt|rst|adoc)$/.test(file))
    || /\b(?:docs?|documentation|release notes)\b/i.test(String(question || '')) && paths.length === 0;
  if (docsOnly && !/diff\s+--check|markdown|documentation|\bdocs?\b/i.test(source)) return null;
  return detected;
}

function extractChangedPathsFromToolArgs(toolName, args) {
  const out = [];
  const seen = new Set();
  const push = (raw) => {
    const p = String(raw || '').trim();
    if (p && !seen.has(p)) { seen.add(p); out.push(p); }
  };
  if (args && typeof args === 'object') {
    push(args.path || args.Path || args.file || args.target_file || args.TargetFile);
    if (toolName === 'apply_patch' && typeof args.patch === 'string') {
      const m = args.patch.match(/^\*\*\* (?:Update|Add) File: (.+)$/m);
      if (m) push(m[1]);
    }
    if (toolName === 'apply_multi' && Array.isArray(args.edits)) {
      for (const edit of args.edits) {
        if (edit && typeof edit === 'object') {
          push(edit.path || edit.Path || edit.file || edit.target_file || edit.TargetFile);
        }
      }
    }
  }
  return out;
}

function parseArguments(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (Buffer.byteLength(JSON.stringify(value)) > MAX_TOOL_ARGUMENT_CHARS) {
      throw new Error(`Tool arguments exceed ${MAX_TOOL_ARGUMENT_CHARS} characters.`);
    }
    return value;
  }
  if (typeof value !== 'string' || !value.trim()) return {};
  if (Buffer.byteLength(value) > MAX_TOOL_ARGUMENT_CHARS) {
    throw new Error(`Tool arguments exceed ${MAX_TOOL_ARGUMENT_CHARS} characters.`);
  }
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (strictError) {
    let loose = null;
    try { loose = require('./jsonrepair').parseLoose(value); } catch (_) { loose = null; }
    if (!loose || !loose.ok) throw strictError;
    if (loose.repaired.some((note) => /truncated|unterminated/.test(note))) {
      throw new Error('Tool arguments look cut off (incomplete JSON). Resend the call with complete, smaller arguments.');
    }
    parsed = loose.value;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Tool arguments must be a JSON object.');
  }
  return parsed;
}

function splitVerifyCommand(input) {
  const source = String(input || '');
  const parts = [];
  let current = '';
  let token = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      token = true;
      i += 1;
      while (i < source.length && source[i] !== quote) {
        if (quote === '"' && source[i] === '\\' && i + 1 < source.length) {
          current += source[i + 1];
          i += 2;
          continue;
        }
        current += source[i];
        i += 1;
      }
      if (i >= source.length) return null;
      continue;
    }
    if (/\s/.test(ch)) {
      if (token) { parts.push(current); current = ''; token = false; }
      continue;
    }
    if (/[|&;<>$`()]/.test(ch)) return null;
    current += ch;
    token = true;
  }
  if (token) parts.push(current);
  if (!parts.length) return null;
  return { command: parts[0], args: parts.slice(1) };
}

const TOOL_NAME_ALIASES = Object.freeze({
  view_file: 'read_file',
  read: 'read_file',
  cat_file: 'read_file',
  open_file: 'read_file',
  create_file: 'write_file',
  write_to_file: 'write_file',
  save_file: 'write_file',
  write: 'write_file',
  replace_file_content: 'edit_file',
  str_replace: 'edit_file',
  str_replace_editor: 'edit_file',
  patch_file: 'edit_file',
  edit: 'edit_file',
  list_dir: 'list_files',
  ls: 'list_files',
  dir_list: 'list_files',
  grep_search: 'search_files',
  grep: 'search_files',
  rg: 'search_files',
  ripgrep: 'search_files',
  search: 'search_files',
  glob: 'find_files',
  find_by_name: 'find_files',
  glob_files: 'find_files',
  bash: 'run_command',
  shell: 'run_command',
  exec: 'run_command',
  run_shell_command: 'run_command',
  terminal: 'run_command',
});

const PATH_ACCEPTING_TOOLS = new Set([
  'read_file', 'write_file', 'edit_file', 'list_files', 'search_files', 'find_files',
  'inspect_deps', 'symbol_refs', 'analyze_complexity', 'git_insights', 'analyze_logs',
  'map_tests', 'inspect_json_schema', 'scan_code_smells', 'analyze_call_graph', 'security_scan',
]);

function normalizeToolName(rawName, availableToolNames = null) {
  const clean = String(rawName || '').trim();
  if (!clean) return '';
  const avail = availableToolNames instanceof Set
    ? availableToolNames
    : (Array.isArray(availableToolNames) && availableToolNames.length ? new Set(availableToolNames) : null);
  if (avail && avail.has(clean)) return clean;
  const mapped = TOOL_NAME_ALIASES[clean] || TOOL_NAME_ALIASES[clean.toLowerCase()];
  if (mapped && (!avail || avail.has(mapped))) return mapped;
  return clean;
}

function promoteAlias(obj, canonicalKey, aliasKeys) {
  for (let i = 0; i < aliasKeys.length; i += 1) {
    const k = aliasKeys[i];
    if (Object.prototype.hasOwnProperty.call(obj, k)) {
      if (obj[canonicalKey] === undefined && obj[k] !== undefined) {
        obj[canonicalKey] = obj[k];
      }
      delete obj[k];
    }
  }
}

function smallDistance(a, b) {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 4) return 5;
  const dp = new Array(lb + 1);
  for (let j = 0; j <= lb; j += 1) dp[j] = j;
  for (let i = 1; i <= la; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= lb; j += 1) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[lb];
}

function normalizeToolInvocation(rawName, rawArgs, availableToolNames = null) {
  const avail = availableToolNames instanceof Set
    ? availableToolNames
    : (Array.isArray(availableToolNames) && availableToolNames.length ? new Set(availableToolNames) : null);
  const name = normalizeToolName(rawName, avail);
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? { ...rawArgs } : {};
  if (!name) {
    return { ok: false, name: '', args, error: 'Missing tool name.' };
  }
  if (avail && avail.size > 0 && !avail.has(name) && name !== 'spawn_subagents') {
    const candidates = Array.from(avail)
      .map((t) => ({ t, d: smallDistance(name.toLowerCase(), t.toLowerCase()) }))
      .filter((x) => x.d <= 4 || x.t.includes(name.toLowerCase()) || name.toLowerCase().includes(x.t))
      .sort((a, b) => a.d - b.d || a.t.localeCompare(b.t))
      .slice(0, 3)
      .map((x) => x.t);
    const hint = candidates.length ? ` Did you mean: ${candidates.join(', ')}?` : '';
    return {
      ok: false,
      name,
      args,
      error: `Tool "${name}" is not available.${hint} Available tools: ${Array.from(avail).slice(0, 20).join(', ')}.`,
    };
  }
  if (PATH_ACCEPTING_TOOLS.has(name)) {
    promoteAlias(args, 'path', ['Path', 'file', 'file_path', 'filePath', 'target_file', 'TargetFile', 'dir', 'directory']);
  }
  if (name === 'read_file') {
    promoteAlias(args, 'start_line', ['startLine', 'from_line']);
    promoteAlias(args, 'end_line', ['endLine', 'to_line']);
  } else if (name === 'write_file') {
    promoteAlias(args, 'content', ['Content', 'text', 'data']);
  } else if (name === 'edit_file') {
    promoteAlias(args, 'old_text', ['old_string', 'oldText', 'target_text']);
    promoteAlias(args, 'new_text', ['new_string', 'newText', 'replacement']);
    promoteAlias(args, 'replace_all', ['replaceAll']);
  } else if (name === 'run_command') {
    promoteAlias(args, 'command', ['CommandLine', 'cmd', 'shell_command']);
    promoteAlias(args, 'cwd', ['Cwd', 'workdir', 'dir']);
  } else if (name === 'search_files') {
    promoteAlias(args, 'query', ['pattern', 'q', 'needle']);
    promoteAlias(args, 'case_sensitive', ['caseSensitive']);
    promoteAlias(args, 'context_lines', ['contextLines']);
    promoteAlias(args, 'max_results', ['maxResults']);
  } else if (name === 'find_files') {
    promoteAlias(args, 'pattern', ['query', 'glob']);
  } else if (name === 'web_search') {
    promoteAlias(args, 'query', ['q']);
  } else if (name === 'fetch_url') {
    promoteAlias(args, 'url', ['uri', 'href']);
  }

  const requireNonEmptyString = (key) => typeof args[key] === 'string' && args[key].trim().length > 0;
  if (name === 'read_file' && !requireNonEmptyString('path')) {
    return { ok: false, name, args, error: 'Invalid arguments: read_file requires a non-empty "path" string.' };
  }
  if (name === 'write_file' && (!requireNonEmptyString('path') || typeof args.content !== 'string')) {
    return { ok: false, name, args, error: 'Invalid arguments: write_file requires "path" and string "content".' };
  }
  if (name === 'edit_file') {
    if (!requireNonEmptyString('path') || typeof args.old_text !== 'string' || !args.old_text.length || typeof args.new_text !== 'string') {
      return { ok: false, name, args, error: 'Invalid arguments: edit_file requires "path", non-empty "old_text", and string "new_text".' };
    }
    if (args.old_text === args.new_text) {
      return { ok: false, name, args, error: 'No-op edit rejected: old_text and new_text are identical.' };
    }
  }
  if (name === 'apply_patch' && !requireNonEmptyString('patch')) {
    return { ok: false, name, args, error: 'Invalid arguments: apply_patch requires a non-empty "patch" string.' };
  }
  if (name === 'apply_multi' && (!Array.isArray(args.edits) || args.edits.length === 0)) {
    return { ok: false, name, args, error: 'Invalid arguments: apply_multi requires a non-empty "edits" array.' };
  }
  if (name === 'search_files' && !requireNonEmptyString('query')) {
    return { ok: false, name, args, error: 'Invalid arguments: search_files requires a non-empty "query" string.' };
  }
  if (name === 'find_files' && !requireNonEmptyString('pattern')) {
    return { ok: false, name, args, error: 'Invalid arguments: find_files requires a non-empty "pattern" string.' };
  }
  if (name === 'web_search' && !requireNonEmptyString('query')) {
    return { ok: false, name, args, error: 'Invalid arguments: web_search requires a non-empty "query" string.' };
  }
  if (name === 'fetch_url' && !requireNonEmptyString('url')) {
    return { ok: false, name, args, error: 'Invalid arguments: fetch_url requires a non-empty "url" string.' };
  }
  if (name === 'run_command' && !requireNonEmptyString('command')) {
    return { ok: false, name, args, error: 'Invalid arguments: run_command requires a non-empty "command" string.' };
  }
  if ((name === 'load_skill' || name === 'unload_skill') && !requireNonEmptyString('name')) {
    return { ok: false, name, args, error: `Invalid arguments: ${name} requires a non-empty "name" string.` };
  }
  return { ok: true, name, args };
}

function toolCallParts(call, index) {
  const fn = (call && call.function) || {};
  return {
    id: String((call && call.id) || `hhr_tool_${Date.now()}_${index}`),
    name: String(fn.name || (call && call.name) || ''),
    rawArguments: fn.arguments == null ? (call && call.arguments) : fn.arguments,
  };
}

function resultContent(result) {
  if (typeof result === 'string') return result;
  if (result == null) return '';
  if (typeof result.content === 'string') return result.content;
  try { return JSON.stringify(result); } catch (_) { return String(result); }
}

function firstMeaningfulLine(value) {
  const text = typeof value === 'string' ? value : resultContent(value);
  for (const line of String(text).split(/\r?\n/)) {
    const flat = line.replace(/\s+/g, ' ').trim();
    if (flat) return flat;
  }
  return '';
}

function previewOfText(text, maxChars) {
  const flat = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? maxChars : 100;
  return flat.length <= limit ? flat : `${flat.slice(0, Math.max(0, limit - 1))}…`;
}

function toolSummary(name, args, result) {
  try {
    if (typeof summaryFor === 'function') {
      const derived = summaryFor(name, args, result);
      if (typeof derived === 'string' && derived.trim()) return previewOfText(derived, 100);
    }
  } catch (_) {}
  return previewOfText(firstMeaningfulLine(result), 100);
}

function lessonFromToolResult(result) {
  if (!result || result.canceled) return null;
  const name = String(result.name || 'tool');
  const text = String(result.result || '');
  if (/^Denied:/i.test(text)) {
    return `${name}: the user denied this action — do not retry it unchanged; explain or pick another path.`;
  }
  if (!result.ok) {
    return `${name} failed (${previewOfText(text, 200)}) — switch approach: different arguments, a different tool, or a different target path, never the identical call again.`;
  }
  if (/\b(?:error|failed|fatal|exception|traceback|permission denied|command not found|no such file|does not exist|cannot find|ENOENT|EACCES|EISDIR|ECONNREFUSED|segmentation fault)\b/i.test(text.slice(0, 600))) {
    return `${name} reported success but its output looks like an error (${previewOfText(text, 200)}) — treat it with suspicion and verify before building on it.`;
  }
  return null;
}

function stableStringify(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function stallCallSig(result) {
  const name = String((result && result.name) || 'tool');
  let args = '{}';
  try { args = stableStringify((result && result.args) || {}); } catch (_) { args = '?'; }
  const outcome = result && result.ok
    ? 'ok'
    : String((result && result.result) || 'error').split(/\r?\n/)[0].slice(0, 200);
  return `${name}|${args}|${outcome}`;
}

function createStallGuard() {
  const recent = [];
  let lastFailedSig = null;
  let failedRepeats = 0;
  let identicalNudged = false;
  let oscillationDetections = 0;
  let oscillationNudged = false;
  const failedCmdCounts = new Map();
  const semanticNudged = new Set();
  return {
    observe(result) {
      if (!result || result.canceled) return null;
      const sig = stallCallSig(result);
      recent.push(sig);
      if (recent.length > 6) recent.shift();
      if (!result.ok) {
        if (sig === lastFailedSig) failedRepeats += 1;
        else {
          lastFailedSig = sig;
          failedRepeats = 1;
          identicalNudged = false;
        }
        if (failedRepeats >= 5) {
          return {
            action: 'stop',
            reason: 'repeated-identical-failures',
            detail: `${failedRepeats} identical failing calls in a row made no progress (${previewOfText(sig, 140)})`,
          };
        }
        if (failedRepeats >= 3 && !identicalNudged) {
          identicalNudged = true;
          return {
            action: 'nudge',
            kind: 'identical',
            sig,
            text: 'This exact call failed 3 times. Change approach.',
          };
        }
        if (result.name === 'run_command') {
          const prevCount = (failedCmdCounts.get(sig) || 0) + 1;
          failedCmdCounts.set(sig, prevCount);
          if (prevCount >= 5 && failedRepeats < prevCount) {
            return {
              action: 'stop',
              reason: 'repeated-failure-after-edits',
              detail: `command failed ${prevCount} times with the same error across edit attempts (${previewOfText(sig, 140)})`,
            };
          }
          if (prevCount >= 3 && failedRepeats < prevCount && !semanticNudged.has(sig)) {
            semanticNudged.add(sig);
            return {
              action: 'nudge',
              kind: 'semantic-loop',
              sig,
              text: 'This command failed 3 times with the same error even after intermediate edits. Re-read the full failing code and output, then try a fundamentally different fix.',
            };
          }
        }
      } else {
        lastFailedSig = null;
        failedRepeats = 0;
        identicalNudged = false;
        if (result.name === 'run_command') {
          const cmdPrefix = sig.slice(0, sig.lastIndexOf('|') + 1);
          for (const k of Array.from(failedCmdCounts.keys())) {
            if (k.startsWith(cmdPrefix)) {
              failedCmdCounts.delete(k);
              semanticNudged.delete(k);
            }
          }
        }
      }
      if (recent.length === 6
        && recent[0] !== recent[1]
        && recent[0] === recent[2] && recent[2] === recent[4]
        && recent[1] === recent[3] && recent[3] === recent[5]) {
        oscillationDetections += 1;
        if (oscillationDetections >= 2) {
          return {
            action: 'stop',
            reason: 'repeated-oscillation',
            detail: 'tool calls kept alternating between two identical calls after a change-approach nudge',
          };
        }
        if (!oscillationNudged) {
          oscillationNudged = true;
          return {
            action: 'nudge',
            kind: 'oscillation',
            sig,
            text: 'The last 6 tool calls alternate between two identical calls (A→B→A→B). Break the cycle: different arguments, a different tool, or stop and report what is blocked.',
          };
        }
      }
      return null;
    },
  };
}

function envBudgetValue(name) {
  const raw = process.env[name];
  if (raw == null || !String(raw).trim()) return 0;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function createBudgetTelemetry(turnStartedAt) {
  const timeBudgetMs = envBudgetValue('HHR_TURN_TIME_BUDGET_MS');
  const tokenBudget = envBudgetValue('HHR_TURN_TOKEN_BUDGET');
  const sent = new Set();
  let tokensUsed = 0;
  return {
    note(usage) {
      const notes = [];
      if (!timeBudgetMs && !tokenBudget) return notes;
      if (usage && typeof usage === 'object' && !Array.isArray(usage)) {
        const count = (value) => (Number.isSafeInteger(value) && value > 0 ? value : 0);
        const perCall = count(usage.total_tokens);
        if (perCall > 0) tokensUsed += perCall;
        else {
          const input = count(usage.inputTokens ?? usage.input_tokens ?? usage.prompt_tokens);
          const output = count(usage.outputTokens ?? usage.output_tokens ?? usage.completion_tokens);
          if (input + output > 0) tokensUsed += input + output;
        }
      }
      const elapsedMs = Math.max(0, Date.now() - turnStartedAt);
      const timePercent = timeBudgetMs > 0 ? (elapsedMs / timeBudgetMs) * 100 : 0;
      const tokenPercent = tokenBudget > 0 ? (tokensUsed / tokenBudget) * 100 : 0;
      for (const threshold of [50, 80]) {
        if (timeBudgetMs > 0 && timePercent >= threshold && !sent.has(`time:${threshold}`)) {
          sent.add(`time:${threshold}`);
          notes.push({
            kind: 'time',
            percent: threshold,
            text: `budget note: ${threshold}% elapsed`,
            content: `budget note: ${threshold}% elapsed — ${Math.round(timeBudgetMs / 1000)}s advisory time budget. Advisory only, never a stop; wrap up gracefully if you are near completion.`,
          });
        }
        if (tokenBudget > 0 && tokenPercent >= threshold && !sent.has(`tokens:${threshold}`)) {
          sent.add(`tokens:${threshold}`);
          notes.push({
            kind: 'tokens',
            percent: threshold,
            text: `budget note: ${threshold}% of token budget used`,
            content: `budget note: ${threshold}% of token budget used — ${tokenBudget} token advisory budget. Advisory only, never a stop; wrap up gracefully if you are near completion.`,
          });
        }
      }
      return notes;
    },
  };
}

function authorized(decision) {
  if (decision === true || decision === 'allow' || decision === 'approved') return true;
  return Boolean(decision && typeof decision === 'object'
    && (decision.allowed === true || decision.approved === true || decision.allow === true));
}

function abortError() {
  const error = new Error('Request canceled by user.');
  error.name = 'AbortError';
  return error;
}

function looksMultiStep(question, intent) {
  if (intent !== 'build' && intent !== 'fix') return false;
  const text = String(question || '').trim();
  if (text.length < 24) return false;
  const s = text.toLowerCase();
  if (/\b(?:plan|steps?)\b/.test(s)) return true;
  const verbs = (s.match(/\b(?:fix|repair|refactor|edit|modify|change|update|improve|polish|remove|delete|rename|replace|build|create|make|implement|add|write|migrate|split|extract|move|install|configure|port|convert|test|document|clean)\b/g) || []).length;
  const connectors = (s.match(/\b(?:then|after that|afterwards|also|plus|next)\b/g) || []).length;
  const listItems = (text.match(/(?:^|\n)\s*(?:(?:\d+|[a-z])[.)]|[-*])\s+\S/gi) || []).length;
  return verbs >= 2 || connectors >= 1 || listItems >= 2 || text.length > 400;
}

function boundedSignal(userSignal, timeoutMs) {
  const controller = new AbortController();
  const onAbort = () => { try { controller.abort(); } catch (_) {} };
  const timer = setTimeout(onAbort, Math.max(1000, Number(timeoutMs) || PLANNER_TIMEOUT_MS));
  if (userSignal) {
    if (userSignal.aborted) onAbort();
    else if (typeof userSignal.addEventListener === 'function') userSignal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    done() {
      clearTimeout(timer);
      if (userSignal && typeof userSignal.removeEventListener === 'function') userSignal.removeEventListener('abort', onAbort);
    },
  };
}

module.exports = {
  atlasModules,
  envToolCap,
  PLANNER_TIMEOUT_MS,
  WORKFLOW_MIN_STEPS,
  MAX_REPLAN_ATTEMPTS,
  MAX_PLAN_STEPS,
  MAX_LADDER_RUNGS,
  MAX_LADDER_ESCALATIONS_PER_TURN,
  MAX_TOOL_ROUNDS,
  MAX_TOOL_CALLS,
  MAX_TOOL_ARGUMENT_CHARS,
  MAX_TOOL_RESULT_CHARS,
  MAX_TOOL_HISTORY_CHARS,
  COMPACT_BUDGET_BYTES,
  COMPACTION_TAIL_MESSAGES,
  COMPACTION_SUMMARY_COOLDOWN_ROUNDS,
  MAX_SUBAGENTS,
  MAX_PARALLEL_READ_TOOLS,
  SUBAGENT_TOOL_CALLS,
  SUBAGENT_TOOL_ROUNDS,
  READ_ONLY_TOOL_NAMES,
  classify,
  verificationKind,
  extractChangedPathsFromToolArgs,
  normalizeToolName,
  normalizeToolInvocation,
  parseArguments,
  splitVerifyCommand,
  toolCallParts,
  resultContent,
  firstMeaningfulLine,
  previewOfText,
  toolSummary,
  lessonFromToolResult,
  stableStringify,
  stallCallSig,
  createStallGuard,
  envBudgetValue,
  createBudgetTelemetry,
  authorized,
  abortError,
  looksMultiStep,
  boundedSignal,
};
