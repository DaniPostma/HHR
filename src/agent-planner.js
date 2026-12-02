'use strict';

// agent-planner.js — HHR 1.6.0 "Goated" (X19, extends K13)
//
// Contract (SPEC-150, preserved):
//   createPlanner(gateway) -> { plan(question, context, signal) }
//     -> { summary, question, steps: [{ id, title, toolHint, constraints? }], source }
//
// 1.6.0 additions (additive — old consumers that only read id/title/toolHint
// are unaffected):
//   - The planning prompt now carries real file context: the working
//     directory and a bounded file listing, so plans can reference actual
//     files. `context` may also be an object { cwd, files } to supply these.
//   - Steps may carry `constraints: { verify: 'command' }` meaning "after
//     this step, verify by running a command".
//   - The plan echoes the original request as `question`.
//   - The heuristic fallback classifies the task type (bugfix/feature/test/
//     refactor/docs/explore/run) and picks per-step tools from a playbook.
//   - Steps stay capped at MAX_STEPS (8).
//
// Asks the model for a compact ordered JSON plan, parses defensively, and
// falls back to the heuristic plan on ANY failure. This module never throws
// and never rejects: plan() always resolves to a usable plan object.
// Consumed by agent.js (K12).

const fs = require('fs');
const path = require('path');

const PLANNER_TIMEOUT_MS = 20000; // planner budget, independent of gateway's own 45s
const MAX_STEPS = 8;
const MIN_MODEL_STEPS = 2; // below this a "plan" is degenerate noise -> heuristic
const MAX_QUESTION_CHARS = 2000;
const MAX_CONTEXT_CHARS = 1500;
const MAX_TITLE_CHARS = 110;
const MAX_HINT_CHARS = 40;
const MAX_SUMMARY_CHARS = 160;

// File-context bounds (planner prompt only; never used to touch the disk
// beyond readdir).
const FILE_LIST_MAX_ENTRIES = 48;
const FILE_LIST_MAX_CHARS = 900;
const FILE_LIST_MAX_DEPTH = 2;
const SKIP_LIST_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'coverage',
  'vendor', 'target', '__pycache__', '.cache', '.next', '.venv',
]);

// Real tool names exported by tools.js (kept in sync for toolHint values).
const KNOWN_TOOLS = new Set([
  'read_file', 'write_file', 'edit_file', 'apply_patch', 'apply_multi',
  'list_files', 'search_files', 'find_files', 'run_command',
]);

const PLANNER_SYSTEM_PROMPT = [
  'You are the planning module of HHR, a terminal coding agent.',
  'Produce a compact ordered execution plan for the user request.',
  'Respond with STRICT JSON only: no prose before or after, no markdown fences.',
  'Shape: {"summary": "<one short sentence>", "question": "<echo of the user request>", "steps": [{"id": "s1", "title": "<short imperative step>", "toolHint": "<tool name or empty string>", "constraints": {"verify": "command"}}]}',
  'Rules:',
  '- Exactly 3 to 8 steps, in execution order.',
  '- Titles are short imperative clauses (max 80 characters), no numbering.',
  '- Reference actual files from the workspace listing when they matter.',
  '- toolHint must be one of: read_file, search_files, find_files, list_files, write_file, edit_file, apply_patch, apply_multi, run_command, or "" when unsure.',
  '- constraints is optional: include {"verify": "command"} only on steps that should be verified by running a command right after them.',
  '- ids are s1, s2, ... s8 in order. No extra fields, no comments, no trailing text.',
].join('\n');

function safeString(value) {
  return typeof value === 'string' ? value : (value == null ? '' : String(value));
}

function cleanText(value, max) {
  const text = safeString(value).replace(/[\r\n\x00-\x1f]+/g, ' ').trim();
  return text.length > max ? text.slice(0, max - 1).trimEnd() + '\u2026' : text;
}

// ------------------------------------------------------------ file context

// Bounded shallow listing of the workspace so the planner can name real
// files. Read-only, depth-limited, never throws.
function listWorkspaceFiles() {
  const out = [];
  try {
    const walk = (dir, depth, prefix) => {
      if (depth > FILE_LIST_MAX_DEPTH || out.length >= FILE_LIST_MAX_ENTRIES) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (_) {
        return;
      }
      entries.sort((a, b) => safeString(a.name).localeCompare(safeString(b.name)));
      for (const entry of entries) {
        if (out.length >= FILE_LIST_MAX_ENTRIES) break;
        const name = safeString(entry && entry.name);
        if (!name || name === '.' || name === '..') continue;
        const rel = prefix ? `${prefix}/${name}` : name;
        if (entry.isFile && entry.isFile() && entry.isDirectory && entry.isDirectory()) continue;
        if (entry.isDirectory && entry.isDirectory()) {
          if (SKIP_LIST_DIRS.has(name) || name.startsWith('.')) continue;
          walk(path.join(dir, name), depth + 1, rel);
        } else if (entry.isFile && entry.isFile()) {
          if (name.startsWith('.')) continue;
          out.push(rel);
        }
      }
    };
    walk(process.cwd(), 1, '');
  } catch (_) { /* never throw */ }
  return out;
}

// Build the "Working directory / Files:" prompt block. Callers may override
// via an object context ({ cwd, files }); otherwise the workspace is listed.
function buildFileContextBlock(context) {
  let cwd = '';
  let files = null;
  if (context && typeof context === 'object' && !Array.isArray(context)) {
    if (typeof context.cwd === 'string' && context.cwd.trim()) cwd = context.cwd.trim();
    if (Array.isArray(context.files)) {
      files = context.files.map((entry) => safeString(entry).trim()).filter(Boolean);
    }
  }
  if (!files) files = listWorkspaceFiles();
  if (!cwd) {
    try { cwd = process.cwd(); } catch (_) { /* stay empty */ }
  }
  const lines = [];
  if (cwd) lines.push(`Working directory: ${cleanText(cwd, 300)}`);
  if (files.length) {
    const shown = files.slice(0, FILE_LIST_MAX_ENTRIES).map((entry) => cleanText(entry, 120));
    const extra = files.length - shown.length;
    const listing = shown.join(', ') + (extra > 0 ? ` (+${extra} more)` : '');
    lines.push(`Files: ${cleanText(listing, FILE_LIST_MAX_CHARS)}`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------- model plan

// Best-effort JSON extraction: raw text, fenced block, or outermost braces.
function extractJsonObject(text) {
  const raw = safeString(text);
  if (!raw.trim()) return null;
  const candidates = [raw.trim()];
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence && fence[1].trim()) candidates.push(fence[1].trim());
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(raw.slice(first, last + 1));
  for (const candidate of candidates) {
    // Tolerate trailing commas, the most common near-valid slip.
    for (const variant of [candidate, candidate.replace(/,\s*([}\]])/g, '$1')]) {
      try {
        const parsed = JSON.parse(variant);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch (_) { /* try next variant */ }
    }
  }
  return null;
}

// Only the one supported constraint shape survives sanitization; anything
// else is dropped rather than guessed at.
function sanitizeConstraints(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const verify = typeof value.verify === 'string' ? value.verify.trim().toLowerCase() : '';
  return verify === 'command' ? { verify: 'command' } : null;
}

function sanitizeSteps(steps) {
  if (!Array.isArray(steps)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of steps) {
    if (!entry || typeof entry !== 'object') continue;
    // Tolerate common alternate keys for the title.
    const title = cleanText(entry.title || entry.step || entry.name || entry.action, MAX_TITLE_CHARS);
    if (!title) continue;
    let id = safeString(entry.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
    if (!id || seen.has(id)) id = `s${out.length + 1}`;
    let suffix = 2;
    while (seen.has(id)) id = `${id.slice(0, 22)}_${suffix++}`;
    seen.add(id);
    let hint = cleanText(entry.toolHint || entry.tool || '', MAX_HINT_CHARS);
    if (hint && !KNOWN_TOOLS.has(hint)) hint = hint.toLowerCase().replace(/\s+/g, '_');
    const constraints = sanitizeConstraints(entry.constraints);
    out.push({ id, title, toolHint: hint, ...(constraints ? { constraints } : {}) });
    if (out.length >= MAX_STEPS) break;
  }
  return out;
}

// ---------------------------------------------------------- heuristic plan

// Sentence-ish splitting: newlines and sentence punctuation. Tolerates
// bullets and numbering ("1.", "-", "*") by stripping leading markers.
function splitSentences(question) {
  const chunks = safeString(question)
    .split(/(?:\r?\n+|(?<=[.!?;:])\s+|,\s+(?:then|and then)\b)+/i)
    .map((part) => part.replace(/^[\s\-*#\d.)\]]+/, '').trim())
    .filter((part) => part.length >= 6 && /[a-z]/i.test(part));
  return chunks;
}

// Map imperative verbs to the most plausible tools.js tool name.
function hintFor(text) {
  const t = text.toLowerCase();
  if (/\b(read|open|view|show|display|explain|describe|inspect|review)\b/.test(t)) return 'read_file';
  if (/\b(find|search|grep|locate|look for|where)\b/.test(t)) return 'search_files';
  if (/\b(list|enumerate|inventory)\b/.test(t)) return 'list_files';
  if (/\b(create|add|implement|write|scaffold|generate)\b/.test(t)) return 'write_file';
  if (/\b(edit|change|modify|update|refactor|fix|rename|replace|remove)\b/.test(t)) return 'edit_file';
  if (/\b(patch|apply)\b/.test(t)) return 'apply_patch';
  if (/\b(run|execute|test|build|install|check|verify|lint|measure)\b/.test(t)) return 'run_command';
  return '';
}

function truncateTitle(text, max) {
  let title = cleanText(text, max);
  if (title.length >= max && title.includes(' ')) {
    title = title.slice(0, max - 1);
    const cut = title.lastIndexOf(' ');
    if (cut > max * 0.5) title = title.slice(0, cut);
    title += '\u2026';
  }
  return title.replace(/[.;:,]+$/, '');
}

// Classify the request into a coarse task type so the fallback plan uses a
// matching playbook instead of one generic skeleton. First match wins; the
// rules are ordered most-specific first.
function classifyTask(question) {
  const t = ` ${safeString(question).toLowerCase()} `;
  const rules = [
    ['docs', /\b(docs?|documentation|readme|changelog|comment s?|guide|tutorial)\b/],
    ['test', /\b(unit ?tests?|tests?|specs?|coverage|jest|vitest|mocha|pytest|tdd)\b/],
    ['bugfix', /\b(fix|bug|bugs|error|crash|crashes|fails?|failing|failure|broken|regression|stack ?trace|exception|throw|leak|hangs?)\b/],
    ['refactor', /\b(refactor|cleanup|clean up|reorganize|rename|extract|split|inline|simplify|dedupe|deduplicate|tidy)\b/],
    ['run', /\b(run|execute|install|deploy|launch|lint|typecheck|compile|benchmark)\b/],
    ['feature', /\b(add|implement|create|new|feature|support|introduce|scaffold|generate|write)\b/],
    ['explore', /\b(explain|how does|what does|understand|review|audit|analyze|investigate|where is|which files|summar)\b/],
  ];
  for (const [kind, pattern] of rules) {
    try { if (pattern.test(t)) return kind; } catch (_) { /* skip bad rule */ }
  }
  return 'general';
}

// Per-type playbooks: leading reconnaissance steps and a closing verification
// step, each with the appropriate tool and verify constraint.
const TASK_PLAYBOOKS = {
  bugfix: {
    label: 'Bugfix',
    lead: [
      { title: 'Read the failing code and any error output', toolHint: 'read_file' },
      { title: 'Search for the root cause across the repo', toolHint: 'search_files' },
    ],
    act: { title: 'Apply the minimal fix', toolHint: 'edit_file' },
    verify: { title: 'Reproduce the original failure to confirm it is gone', toolHint: 'run_command', constraints: { verify: 'command' } },
  },
  test: {
    label: 'Testing',
    lead: [
      { title: 'Read the code under test and existing test setup', toolHint: 'read_file' },
      { title: 'Run the current test suite for a baseline', toolHint: 'run_command', constraints: { verify: 'command' } },
    ],
    act: { title: 'Write or adjust the tests', toolHint: 'write_file' },
    verify: { title: 'Re-run the tests and confirm they pass', toolHint: 'run_command', constraints: { verify: 'command' } },
  },
  feature: {
    label: 'Feature',
    lead: [
      { title: 'Survey the project layout and conventions', toolHint: 'list_files' },
      { title: 'Read the files this feature will touch', toolHint: 'read_file' },
    ],
    act: { title: 'Implement the feature', toolHint: 'write_file' },
    verify: { title: 'Exercise the feature and check for regressions', toolHint: 'run_command', constraints: { verify: 'command' } },
  },
  refactor: {
    label: 'Refactor',
    lead: [
      { title: 'Find all usages of the code being changed', toolHint: 'search_files' },
      { title: 'Read the target files and their call sites', toolHint: 'read_file' },
    ],
    act: { title: 'Apply the refactor', toolHint: 'edit_file' },
    verify: { title: 'Run tests or build to confirm behavior is unchanged', toolHint: 'run_command', constraints: { verify: 'command' } },
  },
  docs: {
    label: 'Docs',
    lead: [
      { title: 'Read the existing documentation and related code', toolHint: 'read_file' },
    ],
    act: { title: 'Update the documentation', toolHint: 'edit_file' },
    verify: { title: 'Proofread and check that examples and links hold', toolHint: 'read_file' },
  },
  explore: {
    label: 'Exploration',
    lead: [
      { title: 'List the project structure', toolHint: 'list_files' },
      { title: 'Search for the relevant code', toolHint: 'search_files' },
    ],
    act: { title: 'Read the key files in detail', toolHint: 'read_file' },
    verify: { title: 'Summarize findings and answer the question', toolHint: '' },
  },
  run: {
    label: 'Run',
    lead: [
      { title: 'Check configuration and prerequisites', toolHint: 'read_file' },
      { title: 'Run the requested command', toolHint: 'run_command' },
    ],
    act: { title: 'Inspect the output and fix any issue it reveals', toolHint: 'edit_file' },
    verify: { title: 'Re-run until the command exits cleanly', toolHint: 'run_command', constraints: { verify: 'command' } },
  },
  general: {
    label: 'Plan',
    lead: [
      { title: 'Inspect the request and relevant code', toolHint: 'read_file' },
    ],
    act: { title: 'Carry out the requested change', toolHint: 'edit_file' },
    verify: { title: 'Verify the result and report back', toolHint: 'run_command', constraints: { verify: 'command' } },
  },
};

// Task-type-aware fallback: playbook lead steps, one step per sentence/verb
// cluster (tool chosen per step), the playbook action, then its verification.
function heuristicPlan(question) {
  const q = safeString(question).trim();
  const kind = classifyTask(q);
  const playbook = TASK_PLAYBOOKS[kind] || TASK_PLAYBOOKS.general;
  const steps = [];
  let slot = 1;
  const push = (entry) => {
    if (steps.length >= MAX_STEPS || !entry) return;
    const constraints = sanitizeConstraints(entry.constraints);
    steps.push({
      id: `s${slot++}`,
      title: truncateTitle(entry.title, MAX_TITLE_CHARS),
      toolHint: KNOWN_TOOLS.has(entry.toolHint) ? entry.toolHint : '',
      ...(constraints ? { constraints } : {}),
    });
  };
  for (const lead of playbook.lead) push(lead);
  const sentences = splitSentences(q);
  for (const sentence of sentences) {
    if (steps.length >= MAX_STEPS - 2) break; // keep room for act + verify
    push({ title: sentence, toolHint: hintFor(sentence) });
  }
  if (steps.length < MAX_STEPS - 1) push(playbook.act);
  push(playbook.verify);
  const summary = q
    ? `${playbook.label} plan: ${truncateTitle(q, 100)}`
    : `${playbook.label} plan (no request detail available).`;
  return { summary, question: q, steps, taskType: kind, source: 'heuristic' };
}

// ------------------------------------------------------------------ planner

function createPlanner(gateway) {
  async function plan(question, context, signal) {
    const q = safeString(question).trim().slice(0, MAX_QUESTION_CHARS);
    try {
      if (!q || (signal && signal.aborted) || !gateway || typeof gateway.ask !== 'function') {
        return heuristicPlan(q);
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('planner timeout')), PLANNER_TIMEOUT_MS);
      const onCallerAbort = () => controller.abort(new Error('planner canceled'));
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onCallerAbort, { once: true });
      }
      let response = null;
      try {
        const contextText = context == null ? '' : cleanText(typeof context === 'string' ? context : JSON.stringify(context), MAX_CONTEXT_CHARS);
        const fileBlock = buildFileContextBlock(context && typeof context === 'object' && !Array.isArray(context) ? context : null);
        const userPrompt = [
          `Request: ${q}`,
          fileBlock,
          contextText ? `Context:\n${contextText}` : '',
          'Return the STRICT JSON plan now.',
        ].filter(Boolean).join('\n\n');
        response = await gateway.ask({
          prompt: userPrompt,
          messages: [
            { role: 'system', content: PLANNER_SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
          ],
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onCallerAbort);
        }
      }
      const text = response && typeof response.text === 'string' ? response.text : '';
      const canceled = Boolean(response && response.canceled);
      const parsed = (!canceled && text) ? extractJsonObject(text) : null;
      const steps = parsed ? sanitizeSteps(parsed.steps) : [];
      if (steps.length >= MIN_MODEL_STEPS) {
        const summary = cleanText(parsed.summary, MAX_SUMMARY_CHARS) || `Plan for: ${truncateTitle(q, 100)}`;
        const echoed = cleanText(parsed.question, MAX_QUESTION_CHARS);
        return { summary, question: echoed || q, steps, source: 'model' };
      }
    } catch (_) { /* never throw: fall through to heuristic */ }
    return heuristicPlan(q);
  }

  return { plan };
}

module.exports = { createPlanner };
