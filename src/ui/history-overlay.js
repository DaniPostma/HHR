'use strict';

// persistent Ctrl+R prompt history (~/.local/share/hhr-ai/history.json) & floating search overlay
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { visibleWidth, clip } = require('../ansi');
const {
  isNoColor,
  isAsciiMode,
  renderModalTopBorder,
  formatScrolledInputValue,
  createSurfaceRowFormatter,
  computeScrollbarThumb,
  highlightQueryMatches,
} = require('./rich-widgets');

const MAX_HISTORY_ENTRIES = 500;

function paint(open, close, text) {
  if (isNoColor()) return String(text == null ? '' : text);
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
  const ascii = isAsciiMode();
  const noColor = isNoColor();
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

  const border = (s) => paint('\x1b[38;5;75m', '\x1b[39m', s);
  const { wrapBg: bgWrap, fillRow } = createSurfaceRowFormatter({
    inner,
    borderChar: b.v,
    borderPaint: border,
    surfaceBg: '\x1b[48;5;235m',
    noColor,
  });

  const countLabel = matches.length > maxVisible
    ? `${start + 1}-${start + slice.length}/${matches.length}`
    : `${matches.length}`;
  const title = ` Prompt History (${countLabel}) `;
  const shownQuery = formatScrolledInputValue(query, Math.max(4, inner - 9));
  const lines = [
    bgWrap(renderModalTopBorder(boxW, b, title, border, (t) => paint('\x1b[1;38;5;255m', '\x1b[22;39m', t))),
    fillRow(`${paint('\x1b[38;5;209m', '\x1b[39m', 'Search: ')}${paint('\x1b[38;5;255m', '\x1b[39m', shownQuery)}${paint('\x1b[7m', '\x1b[27m', ' ')}`),
    fillRow(paint('\x1b[38;5;240m', '\x1b[39m', b.h.repeat(inner))),
  ];
  const rowOffsets = [];
  if (!slice.length) {
    lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', query ? `No prompts matching "${query}"` : 'No saved prompt history yet.')));
  } else {
    const chev = ascii ? '> ' : '› ';
    const thumbChar = ascii ? '#' : '┃';
    const sb = computeScrollbarThumb(matches.length, slice.length, start, slice.length);
    for (let i = 0; i < slice.length; i += 1) {
      const idx = start + i;
      const active = idx === sel;
      const prefix = active ? paint('\x1b[1;38;5;255m', '\x1b[22;39m', chev) : '  ';
      const entryStyled = highlightQueryMatches(slice[i], query, inner - 3, {
        baseOpen: active ? '\x1b[1;38;5;255m' : '\x1b[38;5;252m',
        baseClose: '\x1b[22;39m',
        matchOpen: '\x1b[1;38;5;214m',
        matchClose: '\x1b[22;39m',
      });
      const inThumb = sb.scrollable && i >= sb.thumbStart && i < sb.thumbStart + sb.thumbSize;
      rowOffsets.push({ index: idx, rowOffset: lines.length });
      lines.push(fillRow(`${prefix}${entryStyled}`, active ? '\x1b[48;5;238m' : null, inThumb ? thumbChar : null));
    }
  }
  const sep = ascii ? '|' : '·';
  const arrows = ascii ? '^/v' : '↑/↓';
  lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', `Type fuzzy filter ${sep} ${arrows} select ${sep} Enter/Click fill ${sep} Esc close`)));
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
