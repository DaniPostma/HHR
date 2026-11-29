'use strict';

// floating /model & provider quick-switcher overlay composited over live chat + sidebar
// keeps fg/bg escapes isolated so underlying frame cells stay untouched
const { visibleWidth, clip, padRight } = require('../ansi');

function paint(open, close, text) {
  if (process.env.NO_COLOR) return String(text == null ? '' : text);
  return `${open}${String(text == null ? '' : text)}${close}`;
}

// build centered floating overlay box for live /model filtering & instant hot-swap
function renderModelPickerOverlay(termW, termH, state = {}) {
  const w = Math.max(40, Math.floor(Number(termW) || 80));
  const h = Math.max(16, Math.floor(Number(termH) || 24));
  const boxW = Math.min(76, Math.max(44, w - 8));
  const inner = boxW - 4;
  const ascii = process.env.HHR_ASCII === '1';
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

  const bgWrap = (txt) => (process.env.NO_COLOR ? txt : `\x1b[48;5;235m${txt}\x1b[49m`);
  const border = (s) => paint('\x1b[38;5;141m', '\x1b[39m', s);
  const fillRow = (content, rowBg = null) => {
    const gap = ' '.repeat(Math.max(0, inner - visibleWidth(content)));
    const body = visibleWidth(content) > inner ? clip(content, inner) : `${content}${gap}`;
    if (rowBg && !process.env.NO_COLOR) return `${border(b.v)} ${rowBg}${body}\x1b[39;48;5;235m ${border(b.v)}`;
    return bgWrap(`${border(b.v)} ${body} ${border(b.v)}`);
  };

  const provLabel = String(state.provider || 'kilocode').toUpperCase();
  const statusTag = state.catalogState === 'loading' ? 'loading…' : `${choices.length} models`;
  const title = ` Models · ${provLabel} (${statusTag}) `;
  const topDashes = Math.max(1, boxW - 2 - visibleWidth(title));
  const lines = [
    bgWrap(border(`${b.tl}${b.h}`) + paint('\x1b[1;38;5;255m', '\x1b[22;39m', clip(title, boxW - 4)) + border(`${b.h.repeat(Math.max(0, topDashes - 1))}${b.tr}`)),
    fillRow(`${paint('\x1b[38;5;209m', '\x1b[39m', 'Filter: ')}${paint('\x1b[38;5;255m', '\x1b[39m', query || '')}${paint('\x1b[7m', '\x1b[27m', ' ')}`),
    fillRow(paint('\x1b[38;5;240m', '\x1b[39m', (ascii ? '-' : '─').repeat(inner))),
  ];

  const rowOffsets = [];
  if (!visible.length) {
    lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', query ? `No models match "${query}"` : 'No models listed for current gateway')));
  } else {
    for (let i = 0; i < visible.length; i += 1) {
      const idx = start + i;
      const m = visible[i] || {};
      const id = String(m.id || m);
      const isActive = idx === sel;
      const isCur = id === state.selectedId;
      const tierTag = m.free ? paint('\x1b[38;5;114m', '\x1b[39m', 'FREE') : paint('\x1b[2m', '\x1b[22m', 'PAID');
      const provTag = paint('\x1b[38;5;141m', '\x1b[39m', String(m.provider || state.provider || '').slice(0, 10));
      const curBadge = isCur ? paint('\x1b[38;5;209m', '\x1b[39m', ' ●') : '';
      const suffix = ` ${tierTag} ${provTag}${curBadge}`;
      const idBudget = Math.max(12, inner - 3 - visibleWidth(suffix));
      const leftTxt = `${isActive ? '› ' : '  '}${clip(id, idBudget)}`;
      const midPad = ' '.repeat(Math.max(1, inner - visibleWidth(leftTxt) - visibleWidth(suffix)));
      rowOffsets.push({ index: idx, rowOffset: lines.length });
      lines.push(fillRow(paint(isActive ? '\x1b[1;38;5;255m' : '\x1b[38;5;252m', '\x1b[22;39m', leftTxt) + midPad + suffix, isActive ? '\x1b[48;5;238m' : null));
    }
  }

  lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', 'Type filter · ↑/↓ select · Enter/Click swap · Esc')));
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

module.exports = { renderModelPickerOverlay };
