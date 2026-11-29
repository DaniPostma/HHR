'use strict';

// ---------------------------------------------------------------------------
// exporter.js — pure, deterministic session exporter (/export in index.js).
//
//   exportSession(session, format) -> string
//     'md'   -> markdown transcript: `# title`, `## You` / `## hhr` sections,
//               tool calls as fenced blocks with durations, evidence summary
//               at the end when evidence is present.
//     'json' -> full structured dump: messages, usage, evidence, workflow.
//
// Purity contract (AGENTS.md "Determinism over cleverness"): no timers, no
// ambient state, no I/O, no Date.now()/Math.random — identical input always
// produces byte-identical output. The caller (index.js) owns the file write.
// All text passes through ANSI/control stripping so an export never embeds
// terminal bytes, no matter what HHR_NO_COLOR state the caller had.
// ---------------------------------------------------------------------------

// Same stripping as session_store.js: ANSI CSI/OSC sequences plus C0/C1
// control characters, kept verbatim so stored sessions re-export identically.
const ANSI_CONTROL = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;

function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(ANSI_CONTROL, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
}

// Deterministic duration rendering: sub-second values in whole milliseconds,
// one second and above in seconds with two decimals.
function formatDuration(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return '';
  if (value < 1000) return `${Math.round(value)} ms`;
  return `${(Math.round(value / 10) / 100).toFixed(2)} s`;
}

// ISO timestamps only; Date instances and numeric epochs are normalized,
// anything else is dropped so the output never depends on locale formats.
function formatTimestamp(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? cleanText(value) : new Date(parsed).toISOString();
  }
  return '';
}

// CommonMark-safe fence: longer than the longest backtick run in the body,
// so tool output containing triple backticks can never break the block.
function fenceFor(body) {
  let longest = 0;
  const runs = body.match(/`+/g) || [];
  for (const run of runs) longest = Math.max(longest, run.length);
  return '`'.repeat(Math.max(3, longest + 1));
}

const TOOL_STATUSES = new Set(['running', 'success', 'failed', 'denied', 'stopped']);

// Tool call block: `⎿ <tool> · <status> · <duration>` header, output fenced
// beneath it. Header parts are included only when the message carries them.
function renderToolBlock(message) {
  const label = cleanText(message.label) || cleanText(message.toolId) || 'tool call';
  const parts = [];
  if (TOOL_STATUSES.has(message.status)) parts.push(message.status);
  const duration = formatDuration(message.durationMs);
  if (duration) parts.push(duration);
  const header = `⎿ ${label}${parts.length ? ` · ${parts.join(' · ')}` : ''}`;
  // include clean unified diff blocks when structured diffLines are attached
  const hasDiff = Array.isArray(message.diffLines) && message.diffLines.length > 0;
  const body = hasDiff
    ? message.diffLines.map((l) => cleanText(l)).join('\n')
    : (typeof message.output === 'string' && message.output
      ? cleanText(message.output)
      : (cleanText(message.text) || ''));
  if (!body) return [header, ''];
  const fence = fenceFor(body);
  const lang = hasDiff ? 'diff' : '';
  return [header, `${fence}${lang}\n${body}\n${fence}`];
}

const SECTION_ROLES = new Set(['user', 'assistant']);
const SECTION_HEADINGS = { user: '## You', assistant: '## hhr' };

function renderMarkdown(session) {
  const lines = [`# ${cleanText(session.title) || 'Untitled session'}`, ''];
  const meta = [];
  const id = cleanText(session.id);
  if (id) meta.push(`Session \`${id}\``);
  const started = formatTimestamp(session.startedAt);
  if (started) meta.push(`started ${started}`);
  if (meta.length) lines.push(meta.join(' · '), '');

  let lastHeadingRole = null;
  const messages = Array.isArray(session.messages) ? session.messages : [];
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    const role = cleanText(message.role);
    if (role === 'tool') {
      const [header, body] = renderToolBlock(message);
      lines.push(header, '');
      if (body) lines.push(body, '');
      continue;
    }
    if (SECTION_ROLES.has(role)) {
      const text = cleanText(message.text);
      if (!text) continue;
      if (role !== lastHeadingRole) {
        lines.push(SECTION_HEADINGS[role], '');
        lastHeadingRole = role;
      }
      lines.push(text, '');
      continue;
    }
    // system / activity notes render as inline italics under the open section.
    const note = cleanText(message.text);
    if (note) lines.push(`*${note}*`, '');
  }

  const evidence = evidenceData(session.evidence);
  const summary = evidenceSummary(evidence);
  if (summary.length) {
    lines.push('---', '', '## Evidence summary', '');
    const request = cleanText(evidence.request);
    if (request) lines.push(`Request: ${request}`, '');
    lines.push(...summary, '');
  }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return `${lines.join('\n')}\n`;
}

// Accepts a live evidence instance (toJson(), the view-evidence.js precedent)
// or a plain persisted record; anything else is treated as absent.
function evidenceData(evidence) {
  if (!evidence || typeof evidence !== 'object') return null;
  let data = evidence;
  if (typeof evidence.toJson === 'function') {
    try { data = evidence.toJson(); } catch (_) { return null; }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  return data;
}

function evidenceSummary(evidence) {
  if (!evidence) return [];
  const changes = Array.isArray(evidence.fileChanges) ? evidence.fileChanges : [];
  const verifications = Array.isArray(evidence.verifications) ? evidence.verifications : [];
  const observations = Array.isArray(evidence.observations) ? evidence.observations : [];
  if (!changes.length && !verifications.length && !observations.length) return [];
  const paths = new Set();
  for (const change of changes) {
    const path = cleanText(change && change.path);
    if (path) paths.add(path);
  }
  let passed = 0;
  let failed = 0;
  for (const verification of verifications) {
    if (verification && verification.passed === true) passed += 1;
    else failed += 1;
  }
  const lines = [];
  if (paths.size) lines.push(`Files changed: ${paths.size}`);
  if (verifications.length) {
    lines.push(`Verifications: ${passed} passed${failed ? `, ${failed} failed` : ''}`);
  }
  if (observations.length) lines.push(`Observations: ${observations.length}`);
  return lines;
}

// Full structured dump. Messages keep every persisted field (role, text,
// output, thinking, label, toolId, status, summary, collapsed, startedAt,
// durationMs); evidence and workflow state ride along when the caller found
// any. Key order is fixed by the literal, so output is byte-deterministic.
function sanitizeMessage(message) {
  if (!message || typeof message !== 'object') return null;
  const role = cleanText(message.role);
  const result = {
    role: role || 'activity',
    text: cleanText(message.text),
  };
  if (typeof message.output === 'string' && message.output) result.output = cleanText(message.output);
  if (typeof message.thinking === 'string' && message.thinking) result.thinking = cleanText(message.thinking);
  if (typeof message.label === 'string' && message.label) result.label = cleanText(message.label);
  if (typeof message.toolId === 'string' && message.toolId) result.toolId = cleanText(message.toolId);
  if (typeof message.summary === 'string' && message.summary) result.summary = cleanText(message.summary);
  if (TOOL_STATUSES.has(message.status)) result.status = message.status;
  if (message.collapsed === true) result.collapsed = true;
  const startedAt = Number(message.startedAt);
  if (Number.isFinite(startedAt) && startedAt >= 0) result.startedAt = startedAt;
  const durationMs = Number(message.durationMs);
  if (Number.isFinite(durationMs) && durationMs >= 0) result.durationMs = durationMs;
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

// JSON-roundtrip drops cyclic / unserializable payloads; a hostile workflow
// state can never break the dump. Returns undefined so absent state omits
// the key entirely.
function sanitizeJson(value) {
  try {
    const json = JSON.stringify(value);
    if (typeof json !== 'string') return undefined;
    return JSON.parse(json);
  } catch (_) {
    return undefined;
  }
}

function renderJson(session) {
  const messages = (Array.isArray(session.messages) ? session.messages : [])
    .map(sanitizeMessage).filter(Boolean);
  const dump = {
    format: 'hhr-session-export',
    version: 1,
    id: cleanText(session.id),
    title: cleanText(session.title) || 'Untitled',
    startedAt: formatTimestamp(session.startedAt) || null,
    messageCount: messages.length,
    messages,
    usage: normalizeUsage(session.usage),
  };
  const evidence = evidenceData(session.evidence);
  if (evidence) {
    const sanitized = sanitizeJson(evidence);
    if (sanitized !== undefined) dump.evidence = sanitized;
  }
  const workflow = session.workflow;
  if (workflow && typeof workflow === 'object') {
    const sanitized = sanitizeJson(workflow);
    if (sanitized !== undefined) dump.workflow = sanitized;
  }
  return `${JSON.stringify(dump, null, 2)}\n`;
}

function exportSession(session, format) {
  const source = session && typeof session === 'object' ? session : {};
  if (format === 'md' || format === 'markdown') return renderMarkdown(source);
  if (format === 'json') return renderJson(source);
  throw new RangeError(`exportSession: unknown format ${JSON.stringify(format)} (expected 'md' or 'json')`);
}

module.exports = { exportSession };
