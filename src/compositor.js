'use strict';

const { visibleWidth, stripAnsi } = require('./ansi');

const COMPOSITOR_SEGMENTER = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

// brute-force double-buffered cell-grid terminal compositor + box/sparkline/split-pane renderer
// wrapped in synchronized DEC 2026 frames so fast TUI updates never tear on Kitty/WezTerm/Ghostty
const BOX_STYLES = {
  rounded: { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', lt: '├', rt: '┤', tt: '┬', bt: '┴', cross: '┼' },
  square: { tl: '┌', tr: '┐', bl: '└', br: '┘', h: '─', v: '│', lt: '├', rt: '┤', tt: '┬', bt: '┴', cross: '┼' },
  heavy: { tl: '┏', tr: '┓', bl: '┗', br: '┛', h: '━', v: '┃', lt: '┣', rt: '┫', tt: '┳', bt: '┻', cross: '╋' },
  double: { tl: '╔', tr: '╗', bl: '╚', br: '╝', h: '═', v: '║', lt: '╠', rt: '╣', tt: '╦', bt: '╩', cross: '╬' },
  ascii: { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', lt: '+', rt: '+', tt: '+', bt: '+', cross: '+' },
};

const SPARK_GLYPHS = [' ', '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
const SPARK_ASCII = [' ', '.', ':', '-', '=', '+', '*', '#', '@'];

function resolveBoxStyle(name = 'rounded') {
  if (process.env.HHR_ASCII === '1') return BOX_STYLES.ascii;
  return BOX_STYLES[name] || BOX_STYLES.rounded;
}

class CellGrid {
  constructor(width, height, fillChar = ' ') {
    this.width = Math.max(1, Math.floor(Number(width) || 80));
    this.height = Math.max(1, Math.floor(Number(height) || 24));
    const size = this.width * this.height;
    this.cells = new Array(size).fill(fillChar);
    this.fg = new Array(size).fill(null);
    this.bg = new Array(size).fill(null);
    this.attrs = new Array(size).fill(0); // bitmask: 1=bold, 2=dim, 4=italic, 8=underline, 16=inverse
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  index(x, y) {
    return y * this.width + x;
  }

  clear(fillChar = ' ') {
    this.cells.fill(fillChar);
    this.fg.fill(null);
    this.bg.fill(null);
    this.attrs.fill(0);
  }

  set(x, y, ch, style = null) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return;
    const idx = this.index(ix, iy);
    this.cells[idx] = ch === '' ? '' : (ch && ch.length > 0 ? ch : ' ');
    if (style) {
      this.fg[idx] = style.fg !== undefined ? style.fg : null;
      this.bg[idx] = style.bg !== undefined ? style.bg : null;
      this.attrs[idx] = style.attrs || 0;
    } else {
      this.fg[idx] = null;
      this.bg[idx] = null;
      this.attrs[idx] = 0;
    }
  }

  get(x, y) {
    if (!this.inBounds(x, y)) return null;
    const idx = this.index(x, y);
    return {
      ch: this.cells[idx],
      fg: this.fg[idx],
      bg: this.bg[idx],
      attrs: this.attrs[idx],
    };
  }

  fillRect(x, y, w, h, ch = ' ', style = null) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.floor(x + w));
    const y1 = Math.min(this.height, Math.floor(y + h));
    for (let row = y0; row < y1; row++) {
      for (let col = x0; col < x1; col++) {
        this.set(col, row, ch, style);
      }
    }
  }

  writeText(x, y, text, style = null, maxCols = Infinity) {
    const iy = Math.floor(y);
    if (iy < 0 || iy >= this.height) return 0;
    const clean = stripAnsi(String(text == null ? '' : text));
    let col = Math.floor(x);
    let written = 0;
    const putGlyph = (glyph) => {
      const gw = visibleWidth(glyph);
      if (gw === 0) return true;
      if (col >= this.width || written + gw > maxCols) return false;
      if (col >= 0) {
        this.set(col, iy, glyph, style);
        if (gw === 2 && col + 1 < this.width) {
          this.set(col + 1, iy, '', style);
        }
      }
      col += gw;
      written += gw;
      return true;
    };
    if (COMPOSITOR_SEGMENTER && /[^\x00-\x7f]/.test(clean)) {
      for (const { segment } of COMPOSITOR_SEGMENTER.segment(clean)) {
        if (!putGlyph(segment)) break;
      }
      return written;
    }
    for (let i = 0; i < clean.length && written < maxCols; ) {
      const cp = clean.codePointAt(i);
      const step = cp > 0xffff ? 2 : 1;
      const glyph = clean.slice(i, i + step);
      i += step;
      if (!putGlyph(glyph)) break;
    }
    return written;
  }

  writeRow(y, text, style = null) {
    const iy = Math.floor(y);
    if (iy < 0 || iy >= this.height) return;
    this.fillRect(0, iy, this.width, 1, ' ', null);
    this.writeText(0, iy, text, style, this.width);
  }

  drawBox(x, y, w, h, title = '', styleName = 'rounded', borderStyle = null, titleStyle = null) {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bw = Math.floor(w);
    const bh = Math.floor(h);
    if (bw < 2 || bh < 2) return;
    const box = resolveBoxStyle(styleName);

    this.set(bx, by, box.tl, borderStyle);
    for (let col = 1; col < bw - 1; col++) {
      this.set(bx + col, by, box.h, borderStyle);
    }
    this.set(bx + bw - 1, by, box.tr, borderStyle);

    for (let row = 1; row < bh - 1; row++) {
      this.set(bx, by + row, box.v, borderStyle);
      this.set(bx + bw - 1, by + row, box.v, borderStyle);
    }

    this.set(bx, by + bh - 1, box.bl, borderStyle);
    for (let col = 1; col < bw - 1; col++) {
      this.set(bx + col, by + bh - 1, box.h, borderStyle);
    }
    this.set(bx + bw - 1, by + bh - 1, box.br, borderStyle);

    if (title && bw > 6) {
      const label = ` ${String(title).slice(0, bw - 6)} `;
      this.writeText(bx + 2, by, label, titleStyle || borderStyle, bw - 4);
    }
  }

  drawHorizontalRule(x, y, w, styleName = 'rounded', style = null, teeEdges = false) {
    const box = resolveBoxStyle(styleName);
    const len = Math.floor(w);
    if (len <= 0) return;
    for (let i = 0; i < len; i++) {
      let glyph = box.h;
      if (teeEdges && i === 0) glyph = box.lt;
      else if (teeEdges && i === len - 1) glyph = box.rt;
      this.set(x + i, y, glyph, style);
    }
  }

  drawVerticalRule(x, y, h, styleName = 'rounded', style = null, teeEdges = false) {
    const box = resolveBoxStyle(styleName);
    const len = Math.floor(h);
    if (len <= 0) return;
    for (let i = 0; i < len; i++) {
      let glyph = box.v;
      if (teeEdges && i === 0) glyph = box.tt;
      else if (teeEdges && i === len - 1) glyph = box.bt;
      this.set(x, y + i, glyph, style);
    }
  }

  drawSparkline(x, y, w, values = [], style = null) {
    const count = Math.max(1, Math.floor(w));
    const glyphs = process.env.HHR_ASCII === '1' ? SPARK_ASCII : SPARK_GLYPHS;
    const nums = values.slice(-count).map((v) => Number(v) || 0);
    if (nums.length === 0) return;
    let min = Math.min(...nums);
    let max = Math.max(...nums);
    if (max === min) max = min + 1;
    const offset = Math.max(0, count - nums.length);
    for (let i = 0; i < count; i++) {
      if (i < offset) {
        this.set(x + i, y, ' ', style);
        continue;
      }
      const val = nums[i - offset];
      const norm = (val - min) / (max - min);
      const idx = Math.max(0, Math.min(glyphs.length - 1, Math.round(norm * (glyphs.length - 1))));
      this.set(x + i, y, glyphs[idx], style);
    }
  }

  blit(sourceGrid, destX = 0, destY = 0) {
    if (!sourceGrid) return;
    for (let sy = 0; sy < sourceGrid.height; sy++) {
      for (let sx = 0; sx < sourceGrid.width; sx++) {
        const cell = sourceGrid.get(sx, sy);
        if (!cell) continue;
        this.set(destX + sx, destY + sy, cell.ch, {
          fg: cell.fg,
          bg: cell.bg,
          attrs: cell.attrs,
        });
      }
    }
  }

  toLines() {
    const out = [];
    for (let y = 0; y < this.height; y++) {
      let line = '';
      for (let x = 0; x < this.width; x++) {
        line += this.cells[y * this.width + x];
      }
      out.push(line.replace(/\s+$/, ''));
    }
    return out;
  }

  clone() {
    const copy = new CellGrid(this.width, this.height);
    copy.cells = this.cells.slice();
    copy.fg = this.fg.slice();
    copy.bg = this.bg.slice();
    copy.attrs = this.attrs.slice();
    return copy;
  }
}

function colorToSgr(color, isBg = false) {
  if (color == null) return '';
  if (typeof color === 'number') {
    return isBg ? `48;5;${color}` : `38;5;${color}`;
  }
  if (Array.isArray(color) && color.length >= 3) {
    const [r, g, b] = color.map((n) => Math.max(0, Math.min(255, Math.floor(Number(n) || 0))));
    return isBg ? `48;2;${r};${g};${b}` : `38;2;${r};${g};${b}`;
  }
  if (typeof color === 'string' && color.startsWith('#') && color.length === 7) {
    const r = parseInt(color.slice(1, 3), 16) || 0;
    const g = parseInt(color.slice(3, 5), 16) || 0;
    const b = parseInt(color.slice(5, 7), 16) || 0;
    return isBg ? `48;2;${r};${g};${b}` : `38;2;${r};${g};${b}`;
  }
  return '';
}

function styleToSgr(fg, bg, attrs, noColor = false) {
  if (noColor) return '';
  const codes = [];
  if (attrs & 1) codes.push('1');
  if (attrs & 2) codes.push('2');
  if (attrs & 4) codes.push('3');
  if (attrs & 8) codes.push('4');
  if (attrs & 16) codes.push('7');
  const fgCode = colorToSgr(fg, false);
  const bgCode = colorToSgr(bg, true);
  if (fgCode) codes.push(fgCode);
  if (bgCode) codes.push(bgCode);
  if (codes.length === 0) return '';
  return `\x1b[${codes.join(';')}m`;
}

function sameStyle(aFg, aBg, aAttrs, bFg, bBg, bAttrs) {
  if (aAttrs !== bAttrs) return false;
  if (aFg !== bFg) {
    if (!Array.isArray(aFg) || !Array.isArray(bFg)) return false;
    if (aFg[0] !== bFg[0] || aFg[1] !== bFg[1] || aFg[2] !== bFg[2]) return false;
  }
  if (aBg !== bBg) {
    if (!Array.isArray(aBg) || !Array.isArray(bBg)) return false;
    if (aBg[0] !== bBg[0] || aBg[1] !== bBg[1] || aBg[2] !== bBg[2]) return false;
  }
  return true;
}

function diffGrids(prev, next) {
  const ops = [];
  const w = next.width;
  const h = next.height;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const changed = !prev ||
        prev.width !== w ||
        prev.height !== h ||
        prev.cells[idx] !== next.cells[idx] ||
        !sameStyle(prev.fg[idx], prev.bg[idx], prev.attrs[idx], next.fg[idx], next.bg[idx], next.attrs[idx]);
      if (changed) {
        ops.push({
          x,
          y,
          ch: next.cells[idx],
          fg: next.fg[idx],
          bg: next.bg[idx],
          attrs: next.attrs[idx],
        });
      }
    }
  }
  return ops;
}

function groupDiffRuns(ops) {
  const runs = [];
  let cur = null;
  for (const op of ops) {
    const canExtend = cur &&
      cur.y === op.y &&
      cur.x + cur.colSpan === op.x &&
      sameStyle(cur.fg, cur.bg, cur.attrs, op.fg, op.bg, op.attrs);
    if (canExtend) {
      cur.text += op.ch;
      cur.colSpan += 1;
    } else {
      if (cur) runs.push(cur);
      cur = {
        x: op.x,
        y: op.y,
        colSpan: 1,
        text: op.ch,
        fg: op.fg,
        bg: op.bg,
        attrs: op.attrs,
      };
    }
  }
  if (cur) runs.push(cur);
  return runs;
}

function renderDiffAnsi(prev, next, options = {}) {
  const noColor = Boolean(options.noColor || process.env.NO_COLOR);
  const ops = diffGrids(prev, next);
  if (ops.length === 0) return '';
  const runs = groupDiffRuns(ops);
  let out = '\x1b[?2026h';
  for (const run of runs) {
    const sgr = styleToSgr(run.fg, run.bg, run.attrs, noColor);
    out += `\x1b[${run.y + 1};${run.x + 1}H`;
    if (sgr) out += `${sgr}${run.text}\x1b[0m`;
    else out += run.text;
  }
  return out + '\x1b[?2026l';
}

function computeSplitLayout(totalWidth, totalHeight, spec = {}) {
  const w = Math.max(20, Math.floor(Number(totalWidth) || 80));
  const h = Math.max(8, Math.floor(Number(totalHeight) || 24));
  const sidebarRatio = spec.showSidebar === false || w < 60 ? 0 : Math.min(0.4, Math.max(0.18, Number(spec.sidebarRatio) || 0.25));
  const sidebarWidth = sidebarRatio > 0 ? Math.max(18, Math.floor(w * sidebarRatio)) : 0;
  const mainWidth = w - sidebarWidth;
  const headerHeight = Math.max(1, Math.min(3, Number(spec.headerHeight) || 2));
  const footerHeight = Math.max(1, Math.min(4, Number(spec.footerHeight) || 2));
  const bodyHeight = Math.max(3, h - headerHeight - footerHeight);

  const panes = {
    header: { x: 0, y: 0, width: w, height: headerHeight },
    main: { x: 0, y: headerHeight, width: mainWidth, height: bodyHeight },
    sidebar: sidebarWidth > 0 ? { x: mainWidth, y: headerHeight, width: sidebarWidth, height: bodyHeight } : null,
    footer: { x: 0, y: headerHeight + bodyHeight, width: w, height: footerHeight },
  };

  if (spec.splitDiff && mainWidth >= 80) {
    const chatW = Math.floor(mainWidth * 0.55);
    panes.chat = { x: 0, y: headerHeight, width: chatW, height: bodyHeight };
    panes.diff = { x: chatW, y: headerHeight, width: mainWidth - chatW, height: bodyHeight };
  } else {
    panes.chat = panes.main;
    panes.diff = null;
  }

  return panes;
}

class DoubleBufferCompositor {
  constructor(width = 80, height = 24, stream = process.stdout) {
    this.width = width;
    this.height = height;
    this.stream = stream;
    this.front = null;
    this.back = new CellGrid(width, height);
    this.framesRendered = 0;
    this.lastDiffCells = 0;
  }

  resize(width, height) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height) return false;
    this.width = w;
    this.height = h;
    this.front = null;
    this.back = new CellGrid(w, h);
    return true;
  }

  beginFrame() {
    this.back.clear(' ');
    return this.back;
  }

  flush(options = {}) {
    const ops = diffGrids(this.front, this.back);
    this.lastDiffCells = ops.length;
    if (ops.length === 0) return '';
    const ansi = renderDiffAnsi(this.front, this.back, options);
    this.front = this.back.clone();
    this.framesRendered++;
    if (this.stream && this.stream.isTTY && !options.dryRun) {
      this.stream.write(ansi);
    }
    return ansi;
  }
}

module.exports = {
  BOX_STYLES,
  SPARK_GLYPHS,
  SPARK_ASCII,
  resolveBoxStyle,
  CellGrid,
  colorToSgr,
  styleToSgr,
  diffGrids,
  groupDiffRuns,
  renderDiffAnsi,
  computeSplitLayout,
  DoubleBufferCompositor,
};

function lerpColorRgb(rgbA, rgbB, t) {
  const clamped = Math.max(0, Math.min(1, Number(t) || 0));
  const r = Math.round(rgbA[0] + (rgbB[0] - rgbA[0]) * clamped);
  const g = Math.round(rgbA[1] + (rgbB[1] - rgbA[1]) * clamped);
  const b = Math.round(rgbA[2] + (rgbB[2] - rgbA[2]) * clamped);
  return [r, g, b];
}

function drawGradientText(grid, x, y, text, rgbStart = [56, 189, 248], rgbEnd = [168, 85, 247], attrs = 1) {
  const clean = stripAnsi(String(text || ''));
  const len = Math.max(1, clean.length - 1);
  let col = Math.floor(x);
  for (let i = 0; i < clean.length; ) {
    const cp = clean.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    const glyph = clean.slice(i, i + step);
    const gw = visibleWidth(glyph);
    const color = lerpColorRgb(rgbStart, rgbEnd, i / len);
    if (gw > 0 && col >= 0 && col < grid.width && y >= 0 && y < grid.height) {
      grid.set(col, y, glyph, { fg: color, attrs });
    }
    col += gw;
    i += step;
  }
  return col - Math.floor(x);
}

function drawProgressGauge(grid, x, y, width, ratio, label = '', detail = '', options = {}) {
  const w = Math.max(10, Math.floor(width));
  const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
  const pctText = `${Math.round(clamped * 100)}%`;
  const ascii = Boolean(options.ascii || process.env.HHR_ASCII === '1');
  const eighths = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉', '█'];

  const labelPart = label ? `${label} ` : '';
  const detailPart = detail ? ` ${detail}` : '';
  const reserved = labelPart.length + pctText.length + detailPart.length + 2;
  const barWidth = Math.max(4, w - reserved);

  let fillColor = [56, 189, 248];
  if (clamped >= 0.85) fillColor = [248, 113, 113];
  else if (clamped >= 0.6) fillColor = [250, 204, 21];

  let col = Math.floor(x);
  if (labelPart) {
    col += grid.writeText(col, y, labelPart, { fg: [203, 213, 225] }, w);
  }

  const filledExact = clamped * barWidth;
  const full = Math.floor(filledExact);
  const rem = Math.round((filledExact - full) * 8);

  for (let i = 0; i < barWidth && col < x + w; i++) {
    if (ascii) {
      const ch = i < full ? '#' : '-';
      grid.set(col++, y, ch, { fg: i < full ? fillColor : [100, 116, 139] });
    } else if (i < full) {
      grid.set(col++, y, '█', { fg: fillColor });
    } else if (i === full && rem > 0) {
      grid.set(col++, y, eighths[rem], { fg: fillColor });
    } else {
      grid.set(col++, y, '░', { fg: [71, 85, 105] });
    }
  }

  if (col + 1 < x + w) {
    grid.set(col++, y, ' ', null);
    col += grid.writeText(col, y, pctText, { fg: fillColor, attrs: 1 }, x + w - col);
  }
  if (detailPart && col < x + w) {
    grid.writeText(col, y, detailPart, { fg: [148, 163, 184] }, x + w - col);
  }
}

function drawTable(grid, x, y, width, columns = [], rows = [], options = {}) {
  const bx = Math.floor(x);
  const by = Math.floor(y);
  const bw = Math.max(10, Math.floor(width));
  if (!columns.length) return 0;

  const totalSpecWidth = columns.reduce((s, c) => s + (c.width || 12), 0);
  const scale = totalSpecWidth > 0 ? Math.min(1, (bw - (columns.length - 1)) / totalSpecWidth) : 1;
  const colWidths = columns.map((c) => Math.max(4, Math.floor((c.width || 12) * scale)));

  let cx = bx;
  for (let c = 0; c < columns.length; c++) {
    const col = columns[c];
    const cw = colWidths[c];
    const header = String(col.header || col.key || '').slice(0, cw);
    grid.writeText(cx, by, header.padEnd(cw, ' '), { fg: [56, 189, 248], attrs: 1 }, cw);
    cx += cw + 1;
  }

  grid.drawHorizontalRule(bx, by + 1, bw, options.boxStyle || 'rounded', { fg: [71, 85, 105] }, false);

  const maxRows = options.maxRows ? Math.min(rows.length, options.maxRows) : rows.length;
  for (let r = 0; r < maxRows; r++) {
    const rowY = by + 2 + r;
    if (rowY >= grid.height) break;
    const rowData = rows[r] || {};
    const isSelected = options.selectedIndex === r;
    const rowStyle = isSelected ? { fg: [15, 23, 42], bg: [56, 189, 248], attrs: 1 } : { fg: [226, 232, 240] };
    if (isSelected) grid.fillRect(bx, rowY, bw, 1, ' ', rowStyle);

    let rx = bx;
    for (let c = 0; c < columns.length; c++) {
      const col = columns[c];
      const cw = colWidths[c];
      const rawVal = rowData[col.key] == null ? '' : String(rowData[col.key]);
      const cellText = rawVal.length > cw ? rawVal.slice(0, Math.max(1, cw - 1)) + '…' : rawVal.padEnd(cw, ' ');
      grid.writeText(rx, rowY, cellText, rowStyle, cw);
      rx += cw + 1;
    }
  }
  return 2 + maxRows;
}

class ScrollViewport {
  constructor(lines = [], viewHeight = 20) {
    this.lines = Array.isArray(lines) ? lines : String(lines || '').split('\n');
    this.viewHeight = Math.max(1, Math.floor(viewHeight));
    this.scrollTop = 0;
    this.followBottom = true;
  }

  setLines(lines) {
    this.lines = Array.isArray(lines) ? lines : String(lines || '').split('\n');
    if (this.followBottom) this.scrollToBottom();
    else this.clamp();
  }

  setViewHeight(height) {
    this.viewHeight = Math.max(1, Math.floor(height));
    this.clamp();
  }

  maxScroll() {
    return Math.max(0, this.lines.length - this.viewHeight);
  }

  clamp() {
    this.scrollTop = Math.max(0, Math.min(this.maxScroll(), this.scrollTop));
  }

  scrollBy(delta) {
    this.followBottom = false;
    this.scrollTop += Math.trunc(delta);
    this.clamp();
    if (this.scrollTop >= this.maxScroll()) this.followBottom = true;
  }

  scrollToTop() {
    this.followBottom = false;
    this.scrollTop = 0;
  }

  scrollToBottom() {
    this.followBottom = true;
    this.scrollTop = this.maxScroll();
  }

  visibleSlice() {
    return this.lines.slice(this.scrollTop, this.scrollTop + this.viewHeight);
  }

  scrollbarMetrics() {
    const total = this.lines.length;
    if (total <= this.viewHeight) return { show: false, thumbStart: 0, thumbSize: this.viewHeight };
    const thumbSize = Math.max(1, Math.round((this.viewHeight / total) * this.viewHeight));
    const maxOffset = Math.max(1, this.maxScroll());
    const thumbStart = Math.round((this.scrollTop / maxOffset) * (this.viewHeight - thumbSize));
    return { show: true, thumbStart, thumbSize };
  }

  paint(grid, x, y, width, style = null) {
    const slice = this.visibleSlice();
    const sb = this.scrollbarMetrics();
    const contentW = sb.show ? Math.max(1, width - 1) : width;

    for (let row = 0; row < this.viewHeight; row++) {
      if (y + row >= grid.height) break;
      const line = slice[row] !== undefined ? slice[row] : '';
      grid.fillRect(x, y + row, width, 1, ' ', null);
      grid.writeText(x, y + row, line, style, contentW);
      if (sb.show) {
        const inThumb = row >= sb.thumbStart && row < sb.thumbStart + sb.thumbSize;
        const barGlyph = process.env.HHR_ASCII === '1' ? (inThumb ? '#' : '|') : (inThumb ? '┃' : '│');
        grid.set(x + width - 1, y + row, barGlyph, { fg: inThumb ? [56, 189, 248] : [71, 85, 105] });
      }
    }
  }
}

class OverlayStack {
  constructor() {
    this.stack = [];
  }

  push(id, title, lines, options = {}) {
    this.remove(id);
    this.stack.push({
      id,
      title: String(title || id),
      lines: Array.isArray(lines) ? lines : String(lines || '').split('\n'),
      maxWidth: options.maxWidth || 96,
      maxHeight: options.maxHeight || 28,
      borderColor: options.borderColor || [56, 189, 248],
    });
  }

  pop() {
    return this.stack.pop() || null;
  }

  remove(id) {
    this.stack = this.stack.filter((item) => item.id !== id);
  }

  top() {
    return this.stack.length > 0 ? this.stack[this.stack.length - 1] : null;
  }

  renderTop(grid) {
    const modal = this.top();
    if (!modal) return false;
    const w = Math.min(modal.maxWidth, Math.max(24, grid.width - 6));
    const h = Math.min(modal.maxHeight, Math.max(8, grid.height - 4));
    const x = Math.floor((grid.width - w) / 2);
    const y = Math.floor((grid.height - h) / 2);

    grid.fillRect(x, y, w, h, ' ', { bg: [15, 23, 42] });
    grid.drawBox(x, y, w, h, modal.title, 'rounded', { fg: modal.borderColor, bg: [15, 23, 42] }, { fg: [248, 250, 252], bg: [15, 23, 42], attrs: 1 });

    const innerH = Math.max(1, h - 3);
    const innerW = Math.max(1, w - 4);
    for (let i = 0; i < innerH && i < modal.lines.length; i++) {
      grid.writeText(x + 2, y + 1 + i, modal.lines[i], { fg: [226, 232, 240], bg: [15, 23, 42] }, innerW);
    }
    grid.writeText(x + 2, y + h - 2, 'Esc: close', { fg: [148, 163, 184], bg: [15, 23, 42] }, innerW);
    return true;
  }
}

class FrameTelemetry {
  constructor(windowSize = 60) {
    this.windowSize = Math.max(5, windowSize);
    this.samples = [];
    this.totalFrames = 0;
    this.totalBytes = 0;
  }

  record(durationMs, bytesWritten, changedCells) {
    this.totalFrames++;
    this.totalBytes += bytesWritten;
    this.samples.push({ ts: Date.now(), durationMs, bytesWritten, changedCells });
    if (this.samples.length > this.windowSize) this.samples.shift();
  }

  summary() {
    if (!this.samples.length) {
      return { totalFrames: 0, avgFrameMs: 0, fpsEstimate: 0, avgChangedCells: 0, totalBytes: 0 };
    }
    const sumMs = this.samples.reduce((s, x) => s + x.durationMs, 0);
    const sumCells = this.samples.reduce((s, x) => s + x.changedCells, 0);
    const avgMs = sumMs / this.samples.length;
    const spanMs = Math.max(1, this.samples[this.samples.length - 1].ts - this.samples[0].ts);
    const fpsEstimate = this.samples.length > 1 ? Math.round((this.samples.length - 1) / (spanMs / 1000)) : 60;
    return {
      totalFrames: this.totalFrames,
      avgFrameMs: Number(avgMs.toFixed(2)),
      fpsEstimate,
      avgChangedCells: Math.round(sumCells / this.samples.length),
      totalBytes: this.totalBytes,
    };
  }
}

function paintCockpitHeader(grid, meta = {}) {
  const version = meta.version || '3.5.2';
  const model = meta.model || 'default';
  const branch = meta.branch || '';
  const status = meta.status || 'idle';
  grid.fillRect(0, 0, grid.width, 1, ' ', { bg: [15, 23, 42] });
  const left = `HHR v${version}`;
  drawGradientText(grid, 1, 0, left, [56, 189, 248], [168, 85, 247], 1);
  const rightParts = [];
  if (branch) rightParts.push(`git:${branch}`);
  rightParts.push(`model:${model}`);
  rightParts.push(status);
  const rightText = rightParts.join(' │ ');
  const rx = Math.max(left.length + 3, grid.width - rightText.length - 1);
  grid.writeText(rx, 0, rightText, { fg: [148, 163, 184], bg: [15, 23, 42] }, grid.width - rx);
  grid.drawHorizontalRule(0, 1, grid.width, 'rounded', { fg: [51, 65, 85] }, false);
}

function paintCockpitStatusBar(grid, state = {}) {
  const y = Math.max(0, grid.height - 1);
  grid.fillRect(0, y, grid.width, 1, ' ', { bg: [15, 23, 42] });
  const stage = state.stage || 'ready';
  const tokens = state.tokens ? `${state.tokens} tok` : '0 tok';
  const cost = '$0.00';
  const fps = state.fps ? `${state.fps} fps` : '';
  const left = `● ${stage}`;
  const right = [tokens, cost, fps].filter(Boolean).join(' │ ');
  grid.writeText(1, y, left, { fg: [52, 211, 153], bg: [15, 23, 42], attrs: 1 }, Math.floor(grid.width / 2));
  const rx = Math.max(left.length + 3, grid.width - right.length - 1);
  grid.writeText(rx, y, right, { fg: [148, 163, 184], bg: [15, 23, 42] }, grid.width - rx);
}

function createAnimationClock(fps = 30) {
  let targetFps = Math.max(1, Math.min(120, Math.floor(fps)));
  let frameNum = 0;
  let timer = null;
  const listeners = new Set();

  function tick() {
    frameNum++;
    for (const fn of listeners) {
      try { fn(frameNum); } catch (_) {}
    }
  }

  function start(onFrame) {
    if (typeof onFrame === 'function') listeners.add(onFrame);
    if (!timer) {
      timer = setInterval(tick, Math.max(8, Math.round(1000 / targetFps)));
      if (typeof timer.unref === 'function') timer.unref();
    }
    return () => {
      if (typeof onFrame === 'function') listeners.delete(onFrame);
      if (listeners.size === 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    listeners.clear();
  }

  function setFps(nextFps) {
    const clamped = Math.max(1, Math.min(120, Math.floor(nextFps)));
    if (clamped === targetFps) return;
    targetFps = clamped;
    if (timer) {
      clearInterval(timer);
      timer = setInterval(tick, Math.max(8, Math.round(1000 / targetFps)));
      if (typeof timer.unref === 'function') timer.unref();
    }
  }

  return {
    frame: () => frameNum,
    fps: () => targetFps,
    setFps,
    tick,
    start,
    stop,
  };
}

module.exports.lerpColorRgb = lerpColorRgb;
module.exports.drawGradientText = drawGradientText;
module.exports.drawProgressGauge = drawProgressGauge;
module.exports.drawTable = drawTable;
module.exports.ScrollViewport = ScrollViewport;
module.exports.OverlayStack = OverlayStack;
module.exports.FrameTelemetry = FrameTelemetry;
module.exports.paintCockpitHeader = paintCockpitHeader;
module.exports.paintCockpitStatusBar = paintCockpitStatusBar;
module.exports.createAnimationClock = createAnimationClock;

function drawTreeView(grid, x, y, width, maxRows, nodes = [], options = {}) {
  const bx = Math.floor(x);
  const by = Math.floor(y);
  const bw = Math.max(12, Math.floor(width));
  const limit = Math.max(1, Math.min(nodes.length, Math.floor(maxRows)));
  const ascii = Boolean(options.ascii || process.env.HHR_ASCII === '1');
  const branchGlyph = ascii ? '|-- ' : '├─ ';
  const lastGlyph = ascii ? '`-- ' : '└─ ';
  const pipeGlyph = ascii ? '|   ' : '│  ';

  for (let i = 0; i < limit; i++) {
    const rowY = by + i;
    if (rowY >= grid.height) break;
    const node = nodes[i] || {};
    const depth = Math.max(0, Math.floor(Number(node.depth) || 0));
    let prefix = '';
    for (let d = 0; d < depth; d++) {
      prefix += d === depth - 1 ? (node.isLast ? lastGlyph : branchGlyph) : pipeGlyph;
    }
    const icon = node.isDir ? (ascii ? '[D] ' : '▸ ') : (ascii ? '    ' : '  ');
    const label = `${prefix}${icon}${String(node.name || '')}`;
    const style = node.selected
      ? { fg: [15, 23, 42], bg: [56, 189, 248], attrs: 1 }
      : node.isDir
        ? { fg: [56, 189, 248], attrs: 1 }
        : { fg: [226, 232, 240] };
    if (node.selected) grid.fillRect(bx, rowY, bw, 1, ' ', style);
    grid.writeText(bx, rowY, label, style, bw);
  }
  return limit;
}

function paintDiffHunkView(grid, x, y, width, height, diffLines = []) {
  const bx = Math.floor(x);
  const by = Math.floor(y);
  const bw = Math.max(16, Math.floor(width));
  const bh = Math.max(4, Math.floor(height));
  grid.drawBox(bx, by, bw, bh, 'Diff Preview', 'rounded', { fg: [71, 85, 105] }, { fg: [56, 189, 248], attrs: 1 });

  const innerW = Math.max(1, bw - 4);
  const innerH = Math.max(1, bh - 2);
  for (let i = 0; i < innerH && i < diffLines.length; i++) {
    const line = String(diffLines[i] || '');
    const rowY = by + 1 + i;
    let style = { fg: [203, 213, 225] };
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) {
      style = { fg: [56, 189, 248], attrs: 1 };
    } else if (line.startsWith('+')) {
      style = { fg: [74, 222, 128], bg: [20, 45, 30] };
      grid.fillRect(bx + 1, rowY, bw - 2, 1, ' ', style);
    } else if (line.startsWith('-')) {
      style = { fg: [248, 113, 113], bg: [55, 22, 26] };
      grid.fillRect(bx + 1, rowY, bw - 2, 1, ' ', style);
    }
    grid.writeText(bx + 2, rowY, line, style, innerW);
  }
}

class TerminalTitleUpdater {
  constructor(stream = process.stdout) {
    this.stream = stream;
    this.lastTitle = '';
    this.lastUpdateMs = 0;
    this.enabled = true;
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
  }

  update(stateLabel, sessionName = '') {
    if (!this.enabled || !this.stream || !this.stream.isTTY) return false;
    const now = Date.now();
    if (now - this.lastUpdateMs < 1000) return false;
    const cleanState = String(stateLabel || 'idle').replace(/[\x00-\x1f\x7f]/g, '');
    const cleanSession = String(sessionName || '').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 40);
    const title = cleanSession ? `HHR - ${cleanState} (${cleanSession})` : `HHR - ${cleanState}`;
    if (title === this.lastTitle) return false;
    this.lastTitle = title;
    this.lastUpdateMs = now;
    this.stream.write(`\x1b]0;${title}\x07`);
    return true;
  }
}

function paintUsagePanel(grid, x, y, width, metrics = []) {
  const bx = Math.floor(x);
  const by = Math.floor(y);
  const bw = Math.max(24, Math.floor(width));
  const bh = Math.max(5, metrics.length + 4);
  grid.drawBox(bx, by, bw, bh, 'Session Usage', 'rounded', { fg: [56, 189, 248] }, { fg: [248, 250, 252], attrs: 1 });

  const innerW = Math.max(10, bw - 4);
  for (let i = 0; i < metrics.length; i++) {
    const m = metrics[i] || {};
    const rowY = by + 2 + i;
    if (rowY >= grid.height - 1) break;
    const label = String(m.label || 'metric').padEnd(12, ' ').slice(0, 12);
    const detail = String(m.detail || '');
    const ratio = Number(m.ratio) || 0;
    // Drop the bar before dropping numbers when narrow
    if (innerW < 34) {
      const pct = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
      grid.writeText(bx + 2, rowY, `${label} ${pct} ${detail}`, { fg: [226, 232, 240] }, innerW);
    } else {
      drawProgressGauge(grid, bx + 2, rowY, innerW, ratio, label, detail);
    }
  }
  return bh;
}

function renderGridSnapshotText(grid) {
  return grid.toLines().join('\n');
}

module.exports.drawTreeView = drawTreeView;
module.exports.paintDiffHunkView = paintDiffHunkView;
module.exports.TerminalTitleUpdater = TerminalTitleUpdater;
module.exports.paintUsagePanel = paintUsagePanel;
module.exports.renderGridSnapshotText = renderGridSnapshotText;

function paintStatusToast(grid, message, level = 'info', options = {}) {
  const text = String(message || '').trim();
  if (!text) return false;
  const maxW = Math.min(grid.width - 4, Math.max(24, text.length + 6));
  const x = Math.max(1, grid.width - maxW - 2);
  const y = Math.max(2, grid.height - 4);
  const colors = {
    info: [56, 189, 248],
    ok: [74, 222, 128],
    warn: [250, 204, 21],
    error: [248, 113, 113],
  };
  const borderFg = colors[level] || colors.info;
  grid.fillRect(x, y, maxW, 3, ' ', { bg: [15, 23, 42] });
  grid.drawBox(x, y, maxW, 3, level.toUpperCase(), options.boxStyle || 'rounded', { fg: borderFg, bg: [15, 23, 42] }, { fg: borderFg, bg: [15, 23, 42], attrs: 1 });
  grid.writeText(x + 2, y + 1, text, { fg: [248, 250, 252], bg: [15, 23, 42] }, Math.max(1, maxW - 4));
  return true;
}

function paintKeyhintFooter(grid, hints = []) {
  const y = Math.max(0, grid.height - 1);
  if (!Array.isArray(hints) || hints.length === 0) return 0;
  let col = 1;
  for (let i = 0; i < hints.length; i++) {
    const item = hints[i] || {};
    const key = String(item.key || '');
    const label = String(item.label || '');
    if (!key) continue;
    const needed = key.length + label.length + 4;
    if (col + needed >= grid.width) break;
    col += grid.writeText(col, y, key, { fg: [56, 189, 248], bg: [15, 23, 42], attrs: 1 }, grid.width - col);
    col += grid.writeText(col, y, ` ${label}`, { fg: [148, 163, 184], bg: [15, 23, 42] }, grid.width - col);
    if (i < hints.length - 1 && col + 3 < grid.width) {
      col += grid.writeText(col, y, ' · ', { fg: [71, 85, 105], bg: [15, 23, 42] }, grid.width - col);
    }
  }
  return col;
}

function paintPalettePopup(grid, query = '', items = [], selection = 0) {
  const maxItems = Math.min(10, Math.max(3, grid.height - 8));
  const w = Math.min(84, Math.max(36, grid.width - 8));
  const h = Math.min(grid.height - 4, maxItems + 5);
  const x = Math.floor((grid.width - w) / 2);
  const y = Math.max(2, Math.floor((grid.height - h) / 2));

  grid.fillRect(x, y, w, h, ' ', { bg: [15, 23, 42] });
  grid.drawBox(x, y, w, h, 'Command Palette', 'rounded', { fg: [56, 189, 248], bg: [15, 23, 42] }, { fg: [248, 250, 252], bg: [15, 23, 42], attrs: 1 });
  grid.writeText(x + 2, y + 1, `> ${query}`, { fg: [248, 250, 252], bg: [15, 23, 42], attrs: 1 }, w - 4);
  grid.drawHorizontalRule(x + 1, y + 2, w - 2, 'rounded', { fg: [51, 65, 85], bg: [15, 23, 42] }, false);

  const visible = items.slice(0, Math.max(1, h - 4));
  for (let i = 0; i < visible.length; i++) {
    const rowY = y + 3 + i;
    const item = visible[i] || {};
    const active = i === selection;
    const rowBg = active ? [56, 189, 248] : [15, 23, 42];
    const rowFg = active ? [15, 23, 42] : [226, 232, 240];
    grid.fillRect(x + 1, rowY, w - 2, 1, ' ', { bg: rowBg });
    const cmd = String(item.command || item[0] || '').padEnd(16, ' ');
    const desc = String(item.description || item[1] || '');
    grid.writeText(x + 2, rowY, `${cmd} ${desc}`, { fg: rowFg, bg: rowBg, attrs: active ? 1 : 0 }, w - 4);
  }
  return { x, y, w, h, shown: visible.length };
}

function buildDiagnosticCompositorSnapshot(width = 80, height = 24, payload = {}) {
  const comp = new DoubleBufferCompositor(width, height, null);
  const grid = comp.beginFrame();
  paintCockpitHeader(grid, {
    version: payload.version || '3.5.2',
    model: payload.model || 'default',
    branch: payload.branch || 'main',
    status: payload.status || 'ready',
  });
  const panes = computeSplitLayout(width, height, { showSidebar: true, splitDiff: false });
  if (panes.main) {
    grid.drawBox(panes.main.x, panes.main.y, panes.main.width, panes.main.height, 'Workspace', 'rounded', { fg: [56, 189, 248] });
    drawProgressGauge(grid, panes.main.x + 2, panes.main.y + 2, Math.max(16, panes.main.width - 4), Number(payload.progress) || 0.72, 'Index', payload.indexDetail || 'ready');
  }
  if (panes.sidebar) {
    grid.drawBox(panes.sidebar.x, panes.sidebar.y, panes.sidebar.width, panes.sidebar.height, 'Telemetry', 'rounded', { fg: [148, 163, 184] });
    grid.drawSparkline(panes.sidebar.x + 2, panes.sidebar.y + 2, Math.max(6, panes.sidebar.width - 4), payload.samples || [10, 25, 18, 40, 32, 55, 48]);
  }
  paintCockpitStatusBar(grid, { stage: payload.status || 'ready', tokens: payload.tokens || 0, fps: payload.fps || 60 });
  const ansi = comp.flush({ dryRun: true, noColor: Boolean(payload.noColor) });
  return { lines: grid.toLines(), ansi, diffCells: comp.lastDiffCells };
}

module.exports.paintStatusToast = paintStatusToast;
module.exports.paintKeyhintFooter = paintKeyhintFooter;
module.exports.paintPalettePopup = paintPalettePopup;
module.exports.buildDiagnosticCompositorSnapshot = buildDiagnosticCompositorSnapshot;
