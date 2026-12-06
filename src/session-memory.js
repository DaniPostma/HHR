'use strict';

// ---------------------------------------------------------------------------
// Session memory (memoryflow.md). Every turn of a session is appended to a
// plain-text transcript at `.hhr/sessions/{SESSION_ID}_history.txt` (next to
// sessions.json, or under $HHR_HOME) and the session's live constraint sheet
// lives beside it at `.hhr/sessions/{SESSION_ID}_constraints.txt`, kept under
// 100 lines. Both files are per-session, so concurrent sessions in the same
// project never collide.
//
// The history file grows without bound during a session, so it is compacted
// in place once it passes MAX_HISTORY_BYTES: the transcript is rebuilt from the
// already-logged per-turn summaries in `turns.json` (written by the model, so
// nothing important is dropped) and capped at KEEP_RATIO of the limit.
//
// All IO is best-effort: a memory write can never throw into the TUI/agent
// loop. Search is in-process with no child process, so it stays well inside
// the interactive budget even on a multi-megabyte transcript.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SESSION_DIR = ['sessions'];
const MAX_HISTORY_BYTES = 10 * 1024 * 1024;
const KEEP_RATIO = 0.1;
const MAX_CONSTRAINT_LINES = 100;
const MAX_CONSTRAINT_LINE = 400;
const MAX_ENTRY_TEXT = 120 * 1024;
const MAX_INDEXED_ENTRIES = 400;
const MAX_SEARCH_MATCHES = 200;
const MAX_SEARCH_LINE = 2000;
const MAX_TURN_ENTRIES = 40;
const MAX_TURN_ENTRY_BYTES = 8 * 1024;

function cleanString(value, limit) {
  return String(value == null ? '' : value)
    .replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '')
    .slice(0, limit);
}

// Same base the other `.hhr/` state uses (run history, todos, sessions.json):
// the project's own `.hhr/` directory.
function memoryRoot(directory) {
  return directory || process.env.HHR_HOME || path.resolve('.hhr');
}

function shortId(value) {
  const digest = crypto.createHash('sha1').update(String(value)).digest('hex');
  return digest.slice(0, 6);
}

function stamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

// `{PROJECT}_{SHORT_ID}` — stable for a given session id, filename-safe, and
// unique per concurrent session. The id is derived from the session id only (no
// creation timestamp) so a later process resolving the same session id reopens
// the same transcript instead of starting a sibling one.
function sessionFileId(sessionId, project, stable) {
  const id = cleanString(sessionId, 200) || 'session';
  const projectPart = cleanString(project || process.cwd(), 200)
    .split(/[\\/]+/).filter(Boolean).pop() || 'project';
  const safeProject = projectPart.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60) || 'project';
  // Concurrent sessions still need distinct files, so the creation timestamp
  // stays for ids that change per launch; a caller that re-pins the same session
  // id (the agent loop) passes `stable` to reopen its own transcript instead.
  return stable ? `${safeProject}_${shortId(id)}` : `${safeProject}_${stamp()}_${shortId(id)}`;
}

function createSessionMemory(options = {}) {
  const root = memoryRoot(options.directory);
  const dir = path.join(root, ...SESSION_DIR);
  const fileId = sessionFileId(options.sessionId, options.project, options.stable === true);
  const historyPath = path.join(dir, `${fileId}_history.txt`);
  const constraintsPath = path.join(dir, `${fileId}_constraints.txt`);
  const turnsPath = path.join(dir, `${fileId}_turns.json`);
  let historyBytes = -1;
  let turns = null;

  function writeAtomic(file, data) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, data, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, file);
      return true;
    } catch (_) {
      return false;
    }
  }

  function historySize() {
    if (historyBytes >= 0) return historyBytes;
    try {
      historyBytes = fs.statSync(historyPath).size;
    } catch (_) {
      historyBytes = 0;
    }
    return historyBytes;
  }

  function loadTurns() {
    if (turns) return turns;
    try {
      const parsed = JSON.parse(fs.readFileSync(turnsPath, 'utf8'));
      turns = Array.isArray(parsed && parsed.entries) ? parsed.entries.slice(-MAX_INDEXED_ENTRIES) : [];
    } catch (_) {
      turns = [];
    }
    return turns;
  }

  function saveTurns() {
    const body = { version: 1, session: fileId, entries: turns || [] };
    writeAtomic(turnsPath, `${JSON.stringify(body, null, 2)}\n`);
  }

  function append(entry = {}) {
    const role = cleanString(entry.role, 20) || 'note';
    const text = cleanString(entry.text, MAX_ENTRY_TEXT);
    if (!text.trim()) return null;
    const at = new Date().toISOString();
    const summary = cleanString(entry.summary || '', 600).replace(/\s+/g, ' ').trim();
    const log = [`\n### ${at} ${role}`, text.trimEnd()];
    if (summary) log.push(`> ${summary}`);
    const chunk = log.join('\n') + '\n';
    try {
      fs.mkdirSync(dir, { recursive: true });
      const size = historySize();
      if (size === 0 && !fs.existsSync(historyPath)) {
        fs.writeFileSync(historyPath, `# session ${fileId}\n`, { encoding: 'utf8', mode: 0o600 });
      }
      fs.appendFileSync(historyPath, chunk, 'utf8');
      historyBytes = size + Buffer.byteLength(chunk);
    } catch (_) {
      return null;
    }
    const record = { at, role, summary, lines: text.split('\n').length };
    const list = loadTurns();
    list.push(record);
    while (list.length > MAX_INDEXED_ENTRIES) list.shift();
    turns = list;
    saveTurns();
    if (historyBytes > MAX_HISTORY_BYTES) compact();
    return record;
  }

  // Rebuild the transcript from the per-turn summaries once it outgrows
  // MAX_HISTORY_BYTES: keeps the session header, a compaction note and every
  // logged summary, and caps the result at KEEP_RATIO of the limit. Full
  // entries survive in the session store; the summary sheet is the durable
  // "important stuff".
  function compact() {
    const limit = Math.floor(MAX_HISTORY_BYTES * KEEP_RATIO);
    const list = loadTurns();
    const head = [`# session ${fileId}`, `# compacted ${new Date().toISOString()} — earlier transcript replaced by one summary line per turn`];
    let total = Buffer.byteLength(head.join('\n') + '\n');
    const kept = [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const entry = list[i];
      if (!entry || !entry.summary) continue;
      const line = `- ${entry.at} ${entry.role}: ${entry.summary}`;
      const bytes = Buffer.byteLength(line + '\n');
      if (total + bytes > limit) break;
      kept.unshift(line);
      total += bytes;
    }
    writeAtomic(historyPath, `${head.join('\n')}\n${kept.join('\n')}${kept.length ? '\n' : ''}`);
    historyBytes = -1;
    return { entries: kept.length, bytes: total };
  }

  function readConstraints() {
    try {
      return fs.readFileSync(constraintsPath, 'utf8');
    } catch (_) {
      return '';
    }
  }

  function writeConstraints(lines) {
    const kept = lines
      .map((line) => String(line == null ? '' : line).replace(/\s+$/, '').slice(0, MAX_CONSTRAINT_LINE))
      .slice(0, MAX_CONSTRAINT_LINES);
    const body = `${kept.join('\n')}${kept.length ? '\n' : ''}`;
    return writeAtomic(constraintsPath, body);
  }

  // The constraint sheet holds active goals, hard constraints, file paths and
  // key decisions only. It is pruned (oldest first) below the 100-line cap
  // instead of being appended to forever.
  function addConstraints(lines = []) {
    const incoming = (Array.isArray(lines) ? lines : [lines])
      .map((line) => cleanString(line, MAX_CONSTRAINT_LINE).replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (!incoming.length) return { ok: false, lines: [] };
    const existing = readConstraints().split('\n').filter((line) => line !== '');
    const next = existing.concat(incoming);
    const pruned = next.slice(Math.max(0, next.length - MAX_CONSTRAINT_LINES));
    if (!writeConstraints(pruned)) return { ok: false, lines: [] };
    return { ok: true, lines: pruned, added: incoming.length, pruned: next.length - pruned.length };
  }

  // Narrow, line-numbered search over the transcript. Default is a literal
  // substring scan; `regex: true` switches to a RegExp. Never returns the
  // whole file — at most MAX_SEARCH_MATCHES matching lines.
  function searchHistory(query, opts = {}) {
    const needle = String(query == null ? '' : query);
    if (!needle) return { matches: [], scannedBytes: 0, truncated: false, error: 'query is required' };
    const matcher = opts.regex === true
      ? (() => {
        try {
          const re = new RegExp(needle, 'i');
          return (line) => re.test(line);
        } catch (_) {
          return null;
        }
      })()
      : (line) => line.toLowerCase().includes(needle.toLowerCase());
    if (!matcher) return { matches: [], scannedBytes: 0, truncated: false, error: 'invalid regular expression' };
    let text = '';
    let scannedBytes = 0;
    try {
      text = fs.readFileSync(historyPath, 'utf8');
      scannedBytes = Buffer.byteLength(text);
    } catch (_) {
      return { matches: [], scannedBytes: 0, truncated: false, error: 'no history for this session yet' };
    }
    const before = Math.max(0, Math.min(20, Math.floor(Number(opts.before)) || 2));
    const after = Math.max(0, Math.min(20, Math.floor(Number(opts.after)) || 2));
    const limit = Math.max(1, Math.min(MAX_SEARCH_MATCHES, Math.floor(Number(opts.maxMatches)) || 40));
    const lines = text.split('\n');
    const matches = [];
    for (let i = 0; i < lines.length && matches.length < limit; i += 1) {
      if (!matcher(lines[i])) continue;
      const from = Math.max(0, i - before);
      const to = Math.min(lines.length, i + after + 1);
      const block = [];
      for (let j = from; j < to; j += 1) {
        block.push({ line: j + 1, text: lines[j].slice(0, MAX_SEARCH_LINE) });
      }
      matches.push({ line: i + 1, block });
    }
    return {
      matches,
      scannedBytes,
      totalLines: lines.length,
      truncated: matches.length >= limit,
    };
  }

  return {
    fileId,
    root,
    directory: dir,
    historyPath,
    constraintsPath,
    turnsPath,
    append,
    appendTurn,
    compact,
    readConstraints,
    writeConstraints,
    addConstraints,
    searchHistory,
  };

  // Log one finished turn (user request, the tools it ran, the answer) as a
  // single history entry. Tool calls are summarised one line each and the run
  // is capped, so a turn with hundreds of calls still costs one bounded record
  // instead of hundreds of entries.
  function appendTurn(turn = {}) {
    const request = cleanString(turn.request, 2000).trim();
    const response = cleanString(turn.response, 2000).trim();
    const tools = Array.isArray(turn.tools) ? turn.tools : [];
    const lines = [];
    if (request) lines.push(`user: ${request}`);
    let toolBytes = 0;
    for (const tool of tools.slice(0, MAX_TURN_ENTRIES)) {
      const name = cleanString(tool && tool.name, 80) || 'tool';
      const detail = cleanString(tool && tool.detail, 240).replace(/\s+/g, ' ').trim();
      const line = `tool ${name}${tool && tool.ok === false ? ' [failed]' : ''}${detail ? ` — ${detail}` : ''}`;
      toolBytes += Buffer.byteLength(line) + 1;
      if (toolBytes > MAX_TURN_ENTRY_BYTES) break;
      lines.push(line);
    }
    if (tools.length > MAX_TURN_ENTRIES) lines.push(`tool … ${tools.length - MAX_TURN_ENTRIES} more call(s) not logged`);
    if (response) lines.push(`assistant: ${response}`);
    const text = lines.join('\n');
    if (!text.trim()) return null;
    return append({ role: 'turn', text, summary: turn.summary });
  }
}

// `turn` is { request, response, tools: [{ name, ok, detail }], summary }. The
// agent loop calls this when a turn finishes so every request lands in the
// transcript; it returns null when the memory instance is unavailable.
function formatTurn(memory, turn) {
  if (!memory || typeof memory.appendTurn !== 'function') return null;
  return memory.appendTurn(turn);
}

function formatSearch(result) {
  const source = result && typeof result === 'object' ? result : {};
  if (source.error) return `read_history: ${source.error}`;
  const matches = Array.isArray(source.matches) ? source.matches : [];
  if (!matches.length) return 'read_history: no matching lines in this session’s history';
  const out = [`read_history: ${matches.length} match(es)${source.truncated ? ' (truncated)' : ''}`];
  for (const match of matches) {
    out.push(`--- line ${match.line} ---`);
    for (const row of match.block || []) out.push(`${String(row.line).padStart(6, ' ')}| ${row.text}`);
  }
  return out.join('\n');
}

module.exports = {
  MAX_HISTORY_BYTES,
  MAX_CONSTRAINT_LINES,
  createSessionMemory,
  formatSearch,
  formatTurn,
  sessionFileId,
};
