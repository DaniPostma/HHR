'use strict';

// persistent Ctrl+R prompt history (~/.local/share/hhr-ai/history.json) & floating search overlay
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { visibleWidth, clip } = require('../ansi');

const MAX_HISTORY_ENTRIES = 500;

function paint(open, close, text) {
  if (process.env.NO_COLOR) return String(text == null ? '' : text);
  return `${open}${String(text == null ? '' : text)}${close}`;
}

function defaultHistoryPath() {
  return process.env.HHR_HISTORY_PATH || path.join(os.homedir(), '.local', 'share', 'hhr-ai', 'history.json');
}

// safely load deduplicated newest-first prompt list
function loadPromptHistory(filePath = defaultHistoryPath()) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === 'string' && s.trim()) : [];
  } catch (_) {
    return [];
  }
}

// atomically save prompt at top of history list capped at 500 entries
function appendPromptHistory(promptText, filePath = defaultHistoryPath(), cap = MAX_HISTORY_ENTRIES) {
  const clean = String(promptText == null ? '' : promptText).replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const existing = loadPromptHistory(filePath).filter((item) => item !== clean);
  const next = [clean, ...existing].slice(0, Math.max(1, Number(cap) || MAX_HISTORY_ENTRIES));
  try {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch (_) {}
  return next;
}

// rank matches by prefix > substring > fuzzy subsequence
function fuzzyScoreHistory(query, candidate) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return 1;
  const hay = String(candidate || '').toLowerCase();
  if (hay.startsWith(q)) return 4;
  if (hay.includes(q)) return 3;
  let pos = 0;
  for (const ch of hay) {
    if (ch === q[pos]) pos += 1;
    if (pos >= q.length) return 2;
  }
  return 0;
}

function filterPromptHistory(query, sessionPrompts = [], filePath = defaultHistoryPath()) {
  const merged = [];
  const seen = new Set();
  for (const item of [...(Array.isArray(sessionPrompts) ? sessionPrompts : []), ...loadPromptHistory(filePath)]) {
    const clean = String(item || '').replace(/\s+/g, ' ').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    merged.push(clean);
  }
  const q = String(query || '').trim();
  if (!q) return merged;
  return merged
    .map((entry) => ({ entry, score: fuzzyScoreHistory(q, entry) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((row) => row.entry);
}

// build centered floating Ctrl+R fuzzy history search box + click regions
function renderHistoryOverlay(termW, termH, state = {}) {
  const w = Math.max(40, Math.floor(Number(termW) || 80));
  const h = Math.max(14, Math.floor(Number(termH) || 24));
  const boxW = Math.min(76, Math.max(44, w - 8));
  const inner = boxW - 4;
  const ascii = process.env.HHR_ASCII === '1';
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };

  const query = String(state.query || '');
  const matches = Array.isArray(state.matches) ? state.matches : [];
  const sel = matches.length ? Math.max(0, Math.min(matches.length - 1, Math.floor(Number(state.selection) || 0))) : 0;
  const maxVisible = Math.max(4, Math.min(8, h - 10));
  const start = matches.length > maxVisible
    ? Math.min(Math.max(0, sel - Math.floor(maxVisible / 2)), matches.length - maxVisible)
    : 0;
  const slice = matches.slice(start, start + maxVisible);

  const bgWrap = (txt) => (process.env.NO_COLOR ? txt : `\x1b[48;5;235m${txt}\x1b[49m`);
  const border = (s) => paint('\x1b[38;5;75m', '\x1b[39m', s);
  const fillRow = (content, rowBg = null) => {
    const body = visibleWidth(content) > inner ? clip(content, inner) : `${content}${' '.repeat(Math.max(0, inner - visibleWidth(content)))}`;
    if (rowBg && !process.env.NO_COLOR) return `${border(b.v)} ${rowBg}${body}\x1b[39;48;5;235m ${border(b.v)}`;
    return bgWrap(`${border(b.v)} ${body} ${border(b.v)}`);
  };

  const title = ` Prompt History (${matches.length}) `;
  const topDashes = Math.max(1, boxW - 2 - visibleWidth(title));
  const lines = [
    bgWrap(border(`${b.tl}${b.h}`) + paint('\x1b[1;38;5;255m', '\x1b[22;39m', clip(title, boxW - 4)) + border(`${b.h.repeat(Math.max(0, topDashes - 1))}${b.tr}`)),
    fillRow(`${paint('\x1b[38;5;209m', '\x1b[39m', 'Search: ')}${paint('\x1b[38;5;255m', '\x1b[39m', query)}${paint('\x1b[7m', '\x1b[27m', ' ')}`),
    fillRow(paint('\x1b[38;5;240m', '\x1b[39m', (ascii ? '-' : '─').repeat(inner))),
  ];
  const rowOffsets = [];
  if (!slice.length) {
    lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', query ? `No prompts matching "${query}"` : 'No saved prompt history yet.')));
  } else {
    for (let i = 0; i < slice.length; i += 1) {
      const idx = start + i;
      const active = idx === sel;
      rowOffsets.push({ index: idx, rowOffset: lines.length });
      lines.push(fillRow(paint(active ? '\x1b[1;38;5;255m' : '\x1b[38;5;252m', '\x1b[22;39m', `${active ? '› ' : '  '}${clip(slice[i], inner - 3)}`), active ? '\x1b[48;5;238m' : null));
    }
  }
  lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', 'Type fuzzy filter · ↑/↓ select · Enter/Click fill · Esc close')));
  lines.push(bgWrap(border(`${b.bl}${b.h.repeat(Math.max(1, boxW - 2))}${b.br}`)));

  const startY = Math.max(1, Math.min(Math.max(1, h - lines.length - 1), Math.floor((h - lines.length) / 2)));
  const startX = Math.max(0, Math.floor((w - boxW) / 2));
  const regions = rowOffsets.map((r) => ({
    index: r.index,
    y: startY + r.rowOffset + 1,
    x1: startX + 1,
    x2: startX + boxW,
  }));
  return { startX, startY, width: boxW, lines, regions };
}

module.exports = {
  defaultHistoryPath,
  loadPromptHistory,
  appendPromptHistory,
  fuzzyScoreHistory,
  filterPromptHistory,
  renderHistoryOverlay,
};
