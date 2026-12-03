'use strict';

/*
 * tui/src/compact.js — R4 in-turn context compaction (SPEC 1.6.0 "Goated";
 * docs/research/workflow-intelligence.md §R4 + §5.5).
 *
 * With UNLIMITED tool rounds a single turn can exceed any context budget, so
 * pressure is measured from the serialized message array (bytes), never from a
 * round counter:
 *
 *   createCompactor({ budgetBytes, gateway, model }) ->
 *     check(messages)        -> { level: 'ok'|'clear'|'summarize', pct, ... }
 *     clearingPass(messages) -> messages'  (elide all but the newest 6 tool
 *                                           results, preserving verbatim
 *                                           error lines; system messages and
 *                                           the first user message are never
 *                                           touched)
 *     summarize(messages)    -> Promise<summary>  (ONE no-tools gateway call,
 *                                                  recall-first prompt)
 *     safeTail(messages, max) -> largest message suffix that never orphans an
 *                                assistant tool_calls -> tool pairing
 *
 * check() and clearingPass() are pure and deterministic; summarize() is the
 * only model-dependent part. Zero deps. CommonJS.
 */

// Thresholds: soft (no-model clearing pass) at 70% of budget, hard (one
// summary model call) at 85%. Both overridable via env for experimentation.
function thresholdFromEnv(name, fallback) {
  const raw = Number.parseFloat(process.env[name] ?? '');
  return Number.isFinite(raw) && raw > 0 && raw < 1 ? raw : fallback;
}
const CLEAR_AT = thresholdFromEnv('HHR_COMPACT_CLEAR_AT', 0.70);
const SUMMARIZE_AT = thresholdFromEnv('HHR_COMPACT_SUMMARIZE_AT', 0.85);
const KEEP_NEWEST_TOOL_RESULTS = 6;
const DEFAULT_BUDGET_BYTES = 256 * 1024; // aligns with MAX_TOOL_HISTORY_CHARS
const MAX_ERROR_LINES_PER_RESULT = 8;
const MAX_ERROR_BLOCK_CHARS = 1200;
const MAX_ARGS_SUMMARY_CHARS = 80;
const MAX_TRANSCRIPT_MESSAGES = 240;
const RECENT_WINDOW = 8; // transcript entries that keep a larger allowance
const MUTATING_TOOL_NAMES = new Set(['write_file', 'edit_file', 'apply_patch', 'apply_multi']);

// A tool result whose content was written by the loop with one of these
// prefixes did not succeed (agent.js writes them verbatim into the tool
// message). Everything else counts as ok for stub purposes.
const FAILED_RESULT_RE = /^(?:Tool failed:|Invalid arguments:|Denied:|Plan mode allows inspection tools only|hook denied:|Multi-file patch (?:rejected|failed)|Command timed out|Exit code: (?!0\b)\d+)/;

// Verbatim error-line extraction via context.js (the A7 module contract).
// Guarded require + local fallback keeps this file working standalone.
let extractErrorLines = null;
try {
  const contextModule = require('./context');
  if (typeof (contextModule && contextModule.extractErrorLines) === 'function') {
    extractErrorLines = contextModule.extractErrorLines;
  }
} catch (_) {}
if (typeof extractErrorLines !== 'function') {
  const FALLBACK_ERROR_LINE_RE = new RegExp(
    '(^|[^a-zA-Z])(error|fatal|panic|exception|traceback|segmentation fault|failed|failure|permission denied|command not found|no such file|denied)' +
    '|\\b[a-zA-Z]+Error\\b' +
    '|\\b(ENOENT|EACCES|EPERM|EISDIR|ENOSPC|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ERR_[A-Z]+)\\b' +
    '|^\\s+at\\s+',
    'i'
  );
  extractErrorLines = (text) => {
    const src = typeof text === 'string' ? text : String(text == null ? '' : text);
    const out = [];
    for (const line of src.split(/\r?\n/)) {
      if (line.length > 0 && FALLBACK_ERROR_LINE_RE.test(line)) out.push(line);
    }
    return out;
  };
}

function toText(value) {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  return String(value);
}

// Measured, not counted: the whole message array serialized. This is the
// number compaction decisions are made on (JSON serialization length ≈ the
// payload the gateway actually sends).
function measureBytes(messages) {
  try {
    const json = JSON.stringify(messages);
    if (typeof json === 'string') return json.length;
  } catch (_) {}
  let total = 0;
  for (const m of Array.isArray(messages) ? messages : []) {
    total += toText(m && m.content).length + 24;
  }
  return total;
}

function capText(text, maxChars) {
  const flat = toText(text);
  if (flat.length <= maxChars) return flat;
  return `${flat.slice(0, Math.max(0, maxChars - 1))}…`;
}

// Deterministic one-line argument summary for a tool call ("path=..., command=...").
function argsSummaryFrom(call) {
  let raw = call && call.function && call.function.arguments;
  if (raw == null) raw = call && call.arguments;
  let obj = null;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed;
    } catch (_) {}
  }
  let summary = '';
  if (obj) {
    const parts = [];
    for (const key of ['path', 'file', 'command', 'query', 'pattern', 'cwd', 'url']) {
      if (typeof obj[key] === 'string' && obj[key].trim()) {
        parts.push(`${key}=${obj[key].replace(/\s+/g, ' ').trim()}`);
        if (parts.length >= 2) break;
      }
    }
    if (!parts.length && Array.isArray(obj.edits) && obj.edits.length) {
      const firstPath = obj.edits.map((e) => e && e.path).find((p) => typeof p === 'string' && p.trim());
      if (firstPath) {
        parts.push(`edits=${firstPath}${obj.edits.length > 1 ? `(+${obj.edits.length - 1})` : ''}`);
      } else {
        parts.push(`edits=${obj.edits.length}`);
      }
    }
    summary = parts.join(' ');
  }
  if (!summary) summary = capText(toText(raw).replace(/\s+/g, ' ').trim(), MAX_ARGS_SUMMARY_CHARS);
  return capText(summary, MAX_ARGS_SUMMARY_CHARS);
}

function statusOfContent(content) {
  return FAILED_RESULT_RE.test(toText(content)) ? 'failed' : 'ok';
}

// The elided stub: what the tool did, whether it worked, how much was dropped,
// and — verbatim — any error lines the model may still need. Mirrors the
// §5.5 clearing-pass pattern and context.js' error-preservation contract.
function elideToolMessage(message, callInfo) {
  const content = toText(message && message.content);
  const name = (callInfo && callInfo.name) || 'tool';
  const argsSummary = (callInfo && callInfo.argsSummary) || '';
  const failed = statusOfContent(content) === 'failed';
  let lines = extractErrorLines(content).slice(0, MAX_ERROR_LINES_PER_RESULT);
  if (!lines.length && failed) {
    const first = content.split(/\r?\n/).find((line) => line.trim());
    lines = first ? [capText(first, 200)] : [];
  }
  let block = lines.join('\n');
  if (block.length > MAX_ERROR_BLOCK_CHARS) {
    block = `${block.slice(0, MAX_ERROR_BLOCK_CHARS)}\n…[further error lines elided]`;
  }
  const head = `[tool ${name}${argsSummary ? `(${argsSummary})` : ''} → ${failed ? 'failed' : 'ok'}, ${content.length} chars, elided to save context]`;
  return { ...message, content: block ? `${head}\nverbatim error lines:\n${block}` : head };
}

// Largest suffix of `messages` (≈ maxMessages entries) that starts at a safe
// boundary. The only invalid cut is in front of a `tool` message (its
// assistant tool_calls parent would be orphaned); when the natural cut lands
// inside a tool run we walk BACK to the run's parent assistant, so the cap is
// soft but pairing is never broken.
function safeTail(messages, maxMessages) {
  const list = Array.isArray(messages) ? messages : [];
  const max = Number.isFinite(maxMessages) && maxMessages > 0 ? Math.floor(maxMessages) : list.length;
  if (list.length <= max) return list.slice();
  let start = list.length - max;
  while (start > 0 && list[start] && list[start].role === 'tool') start -= 1;
  return list.slice(start);
}

// Deterministic clearing pass: rewrite every tool result except the newest
// `keepNewest` into a one-line stub + verbatim error lines. Returns a NEW
// array (input untouched); returns the SAME reference when there is nothing
// to elide. System messages and the first user message are never rewritten
// (only role 'tool' entries are), so the original request always survives.
function clearingPass(messages, keepNewest) {
  const list = Array.isArray(messages) ? messages : [];
  const keep = Number.isFinite(keepNewest) && keepNewest >= 0
    ? Math.floor(keepNewest)
    : KEEP_NEWEST_TOOL_RESULTS;
  const callsById = new Map();
  for (const m of list) {
    if (m && m.role === 'assistant' && Array.isArray(m.tool_calls)) {
      for (const c of m.tool_calls) {
        if (c && c.id != null && !callsById.has(String(c.id))) {
          callsById.set(String(c.id), {
            name: String((c.function && c.function.name) || c.name || 'tool'),
            argsSummary: argsSummaryFrom(c),
          });
        }
      }
    }
  }
  const toolIndexes = [];
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] && list[i].role === 'tool') toolIndexes.push(i);
  }
  const elideCount = toolIndexes.length - keep;
  if (elideCount <= 0) return list;
  const elideSet = new Set(toolIndexes.slice(0, elideCount));
  return list.map((m, i) => (elideSet.has(i)
    ? elideToolMessage(m, callsById.get(String(m && m.tool_call_id)))
    : m));
}

function createCompactor(options) {
  const opts = options || {};
  const rawBudget = Number(opts.budgetBytes);
  const budgetBytes = Number.isFinite(rawBudget) && rawBudget > 0 ? rawBudget : DEFAULT_BUDGET_BYTES;
  const gateway = opts.gateway || null;
  const model = opts.model || null;

  // Pressure check: run each round, before the gateway call.
  function check(messages, budgetOverride) {
    const budget = Number.isFinite(budgetOverride) && budgetOverride > 0
      ? budgetOverride
      : budgetBytes;
    if (!(budget > 0)) return { level: 'ok', pct: 0, bytes: 0, budget: 0 };
    const bytes = measureBytes(messages);
    const pct = Math.round((bytes / budget) * 10000) / 10000;
    const level = pct >= SUMMARIZE_AT ? 'summarize' : pct >= CLEAR_AT ? 'clear' : 'ok';
    return { level, pct, bytes, budget };
  }

  // Deterministic clearing pass (module-level implementation above); wired
  // here so callers can treat the compactor as the single entry point.
  const clearingPassForMessages = (messages, keepNewest) => clearingPass(messages, keepNewest);

  // ---- summarize: the ONE model-dependent part --------------------------
  // Deterministic extraction first, then a single no-tools gateway call with
  // a recall-first prompt (keep every unresolved error verbatim; drop
  // redundant tool output only afterwards).
  function collectFacts(messages) {
    const list = Array.isArray(messages) ? messages : [];
    const facts = { request: '', planState: '', changedFiles: [], errorLines: [] };
    const seenFiles = new Set();
    const seenErrors = new Set();
    let fallbackRequest = '';
    for (const m of list) {
      if (!m) continue;
      if (m.role === 'user') {
        const msgText = toText(m.content);
        if (!fallbackRequest) fallbackRequest = capText(msgText, 2000);
        if (!facts.request && !m._hhrGuardNote && !/^(?:Automatic replan:|Revised plan:|HHR (?:Grounding|Guard|Workflow):)/.test(msgText.trimStart())) {
          facts.request = capText(msgText, 2000);
        }
        if (/(?:^|\n)\s*(?:Automatic replan:|Revised plan:)/.test(msgText)) {
          facts.planState = capText(msgText, 800);
        }
      }
      if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
        for (const c of m.tool_calls) {
          const name = String((c && c.function && c.function.name) || '');
          if (!MUTATING_TOOL_NAMES.has(name)) continue;
          const raw = (c && c.function && c.function.arguments) || '';
          const paths = [];
          let parsedObj = null;
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            parsedObj = raw;
          } else if (typeof raw === 'string' && raw.trim()) {
            try { parsedObj = JSON.parse(raw); } catch (_) {}
          }
          if (parsedObj && typeof parsedObj === 'object') {
            if (typeof parsedObj.path === 'string' && parsedObj.path) paths.push(parsedObj.path);
            if (typeof parsedObj.file === 'string' && parsedObj.file) paths.push(parsedObj.file);
            if (Array.isArray(parsedObj.edits)) {
              for (const ed of parsedObj.edits) {
                if (ed && typeof ed.path === 'string' && ed.path) paths.push(ed.path);
              }
            }
          }
          const text = typeof raw === 'string' ? raw : JSON.stringify(raw || {});
          if (!paths.length) {
            for (const mPath of text.matchAll(/"(?:path|file)"\s*:\s*"([^"]+)"/g)) {
              if (mPath[1]) paths.push(mPath[1]);
            }
          }
          for (const patchMatch of text.match(/\*\*\* (?:Update|Add|Delete) File: (.+)/g) || []) {
            const p = patchMatch.replace(/\*\*\* (?:Update|Add|Delete) File: /, '').trim();
            if (p) paths.push(p);
          }
          for (const p of paths) {
            if (p && !seenFiles.has(p)) { seenFiles.add(p); facts.changedFiles.push(p); }
          }
        }
      }
      if (m.role === 'tool' && statusOfContent(m.content) === 'failed' && facts.errorLines.length < 20) {
        for (const line of extractErrorLines(toText(m.content)).slice(0, 6)) {
          if (!seenErrors.has(line)) { seenErrors.add(line); facts.errorLines.push(line); }
          if (facts.errorLines.length >= 20) break;
        }
      }
    }
    if (!facts.request) facts.request = fallbackRequest;
    facts.changedFiles = facts.changedFiles.slice(0, 30);
    return facts;
  }

  function transcriptFor(messages) {
    const list = Array.isArray(messages) ? messages : [];
    const view = list.length > MAX_TRANSCRIPT_MESSAGES ? safeTail(list, MAX_TRANSCRIPT_MESSAGES) : list;
    const lines = [];
    view.forEach((m, viewIndex) => {
      if (!m || typeof m !== 'object') return;
      const recent = viewIndex >= view.length - RECENT_WINDOW;
      if (m.role === 'system') {
        lines.push(`[system note] ${capText(toText(m.content), 400)}`);
        return;
      }
      if (m.role === 'assistant') {
        const text = capText(toText(m.content), recent ? 4000 : 1200);
        const calls = Array.isArray(m.tool_calls)
          ? m.tool_calls.map((c) => {
            const name = String((c && c.function && c.function.name) || 'tool');
            return `${name}(${argsSummaryFrom(c)})`;
          }).join('; ')
          : '';
        lines.push(`[assistant] ${calls ? `called: ${calls}. ` : ''}${text}`.trim());
        return;
      }
      if (m.role === 'tool') {
        const content = toText(m.content);
        const errors = extractErrorLines(content).slice(0, recent ? 6 : 3).join(' | ');
        lines.push(`[tool result] ${capText(content, recent ? 1500 : 300)}${errors ? `\n  error lines: ${errors}` : ''}`);
        return;
      }
      lines.push(`[user] ${capText(toText(m.content), recent ? 4000 : 1200)}`);
    });
    return lines.join('\n').slice(0, 60000);
  }

  async function summarize(messages, callOptions) {
    const callOpts = callOptions || {};
    const facts = collectFacts(messages);
    const transcript = transcriptFor(messages);
    const systemMessage = {
      role: 'system',
      content: [
        'You are the HHR context compactor. Summarize the work-in-progress turn below so an agent can continue it seamlessly with a smaller context.',
        'RECALL FIRST: the original user request (near-verbatim), the current plan/task-graph state, every file changed so far, and ALL unresolved error messages VERBATIM (never paraphrase an active error).',
        'THEN PRECISION: compress successful tool output to one-line outcomes; drop redundant exploration and repeated reads.',
        'End with an explicit "Next step:" line naming exactly what the agent should do next.',
        'Output plain text sections: Request / Plan state / Files changed / Unresolved errors (verbatim) / What worked / What failed / Next step.',
      ].join(' '),
    };
    const userMessage = {
      role: 'user',
      content: [
        'Original request:', facts.request || '(not found)', '',
        facts.planState ? `Latest plan state:\n${facts.planState}\n` : '',
        `Files changed so far: ${facts.changedFiles.length ? facts.changedFiles.join(', ') : '(none recorded)'}`, '',
        `Unresolved errors (verbatim): ${facts.errorLines.length ? `\n${facts.errorLines.join('\n')}` : '(none recorded)'}`, '',
        'Turn transcript (oldest first, truncated for the summarizer only):',
        transcript,
      ].filter((part) => part !== '').join('\n'),
    };
    if (!gateway || (typeof gateway.askWithTools !== 'function' && typeof gateway.ask !== 'function')) {
      throw new Error('Compaction summary unavailable: no gateway.');
    }
    let text = '';
    if (typeof gateway.askWithTools === 'function') {
      const res = await gateway.askWithTools({
        messages: [systemMessage, userMessage],
        tools: [],
        model,
        signal: callOpts.signal,
      });
      text = toText(res && res.text);
    } else {
      const res = await gateway.ask({
        prompt: userMessage.content,
        messages: [systemMessage, userMessage],
        model,
        signal: callOpts.signal,
      });
      text = toText(res && res.text);
    }
    const summary = text.trim();
    if (!summary) throw new Error('Compaction summary returned no text.');
    return summary;
  }

  return {
    budgetBytes,
    check,
    clearingPass: clearingPassForMessages,
    summarize,
    safeTail,
  };
}

module.exports = {
  createCompactor,
  clearingPass,
  safeTail,
  measureBytes,
  DEFAULT_BUDGET_BYTES,
  KEEP_NEWEST_TOOL_RESULTS,
  CLEAR_AT,
  SUMMARIZE_AT,
};
