'use strict';

// floating /model & provider quick-switcher overlay composited over live chat + sidebar
// keeps fg/bg escapes isolated so underlying frame cells stay untouched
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

function paint(open, close, text) {
  if (isNoColor()) return String(text == null ? '' : text);
  return `${open}${String(text == null ? '' : text)}${close}`;
}

// build centered floating overlay box for live /model filtering & instant hot-swap
function renderModelPickerOverlay(termW, termH, state = {}) {
  const w = Math.max(40, Math.floor(Number(termW) || 80));
  const h = Math.max(16, Math.floor(Number(termH) || 24));
  const boxW = Math.min(76, Math.max(44, w - 8));
  const inner = boxW - 4;
  const ascii = isAsciiMode();
  const noColor = isNoColor();
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };

  const query = String(state.query || '');
  const choices = Array.isArray(state.choices) ? state.choices : [];
  const sel = choices.length ? Math.max(0, Math.min(choices.length - 1, Math.floor(Number(state.selection) || 0))) : 0;
  const maxVisible = Math.max(4, Math.min(9, h - 10));
  const start = choices.length > maxVisible
    ? Math.min(Math.max(0, sel - Math.floor(maxVisible / 2)), choices.length - maxVisible)
    : 0;
  const visible = choices.slice(start, start + maxVisible);

  const border = (s) => paint('\x1b[38;5;141m', '\x1b[39m', s);
  const { wrapBg: bgWrap, fillRow } = createSurfaceRowFormatter({
    inner,
    borderChar: b.v,
    borderPaint: border,
    surfaceBg: '\x1b[48;5;235m',
    noColor,
  });

  const sep = ascii ? '|' : '·';
  const provLabel = String(state.provider || 'kilocode').toUpperCase();
  const statusTag = state.catalogState === 'loading'
    ? (ascii ? 'loading...' : 'loading…')
    : choices.length > maxVisible
      ? `${start + 1}-${start + visible.length}/${choices.length} models`
      : `${choices.length} models`;
  const title = ` Models ${sep} ${provLabel} (${statusTag}) `;
  const shownQuery = formatScrolledInputValue(query, Math.max(4, inner - 9));
  const lines = [
    bgWrap(renderModalTopBorder(boxW, b, title, border, (t) => paint('\x1b[1;38;5;255m', '\x1b[22;39m', t))),
    fillRow(`${paint('\x1b[38;5;209m', '\x1b[39m', 'Filter: ')}${paint('\x1b[38;5;255m', '\x1b[39m', shownQuery)}${paint('\x1b[7m', '\x1b[27m', ' ')}`),
    fillRow(paint('\x1b[38;5;240m', '\x1b[39m', b.h.repeat(inner))),
  ];

  const rowOffsets = [];
  if (!visible.length) {
    lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', query ? `No models match "${query}"` : 'No models listed for current gateway')));
  } else {
    const chev = ascii ? '> ' : '› ';
    const curDot = ascii ? ' *' : ' ●';
    const thumbChar = ascii ? '#' : '┃';
    const sb = computeScrollbarThumb(choices.length, visible.length, start, visible.length);
    for (let i = 0; i < visible.length; i += 1) {
      const idx = start + i;
      const m = visible[i] || {};
      const id = String(m.id || m);
      const isActive = idx === sel;
      const isCur = id === state.selectedId;
      const tierTag = m.free ? paint('\x1b[38;5;114m', '\x1b[39m', 'FREE') : paint('\x1b[2m', '\x1b[22m', 'PAID');
      const provTag = paint('\x1b[38;5;141m', '\x1b[39m', String(m.provider || state.provider || '').slice(0, 10));
      const curBadge = isCur ? paint('\x1b[38;5;209m', '\x1b[39m', curDot) : '';
      const suffix = ` ${tierTag} ${provTag}${curBadge}`;
      const idBudget = Math.max(12, inner - 3 - visibleWidth(suffix));
      const idStyled = highlightQueryMatches(id, query, idBudget, {
        baseOpen: isActive ? '\x1b[1;38;5;255m' : '\x1b[38;5;252m',
        baseClose: '\x1b[22;39m',
        matchOpen: '\x1b[1;38;5;214m',
        matchClose: '\x1b[22;39m',
      });
      const prefix = isActive ? paint('\x1b[1;38;5;255m', '\x1b[22;39m', chev) : '  ';
      const leftTxt = `${prefix}${idStyled}`;
      const midPad = ' '.repeat(Math.max(1, inner - visibleWidth(leftTxt) - visibleWidth(suffix)));
      const inThumb = sb.scrollable && i >= sb.thumbStart && i < sb.thumbStart + sb.thumbSize;
      rowOffsets.push({ index: idx, rowOffset: lines.length });
      lines.push(fillRow(leftTxt + midPad + suffix, isActive ? '\x1b[48;5;238m' : null, inThumb ? thumbChar : null));
    }
  }

  const arrows = ascii ? '^/v' : '↑/↓';
  lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', `Type filter ${sep} ${arrows} select ${sep} Enter/Click swap ${sep} Esc`)));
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

// Edit the picker's own filter string. The overlay has no visible caret, so
// Backspace/Delete trim the tail and every printable fragment (including a
// coalesced keystroke batch or paste) is appended in order. Keeping this pure
// lets app.js own the query without touching the hidden composer buffer.
function updateModelQuery(query, key, str) {
  const current = String(query == null ? '' : query);
  if (key === 'backspace' || key === 'delete') {
    return Array.from(current).slice(0, -1).join('');
  }
  const text = typeof str === 'string' ? str.replace(/[\x00-\x1f\x7f]/g, '') : '';
  return text ? current + text : current;
}

module.exports = { renderModelPickerOverlay, updateModelQuery };
