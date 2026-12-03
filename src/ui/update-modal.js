'use strict';

// animated warm gold/amber Update Available modal with frosted backdrop and drifting ember particles
const { stripAnsi, visibleWidth, clip, padRight } = require('../ansi');
const { isNoColor, isAsciiMode, renderModalTopBorder, clipPreserveSurface, restoreSurfaceAfterReset } = require('./rich-widgets');

const EMBER_GLYPHS = ['▪', '▫', '✦', '·', '▪'];
const EMBER_PALETTE = [
  [255, 213, 79],  // bright gold #FFD54F
  [255, 179, 0],   // warm amber #FFB300
  [255, 111, 0],   // deep orange #FF6F00
  [92, 43, 0],     // burnt amber fade #5C2B00
];

function useTruecolor() {
  if (process.env.NO_COLOR || process.env.HHR_NO_COLOR === '1') return false;
  const ct = String(process.env.COLORTERM || '').toLowerCase();
  return ct.includes('truecolor') || ct.includes('24bit') || Boolean(process.stdout && process.stdout.isTTY);
}

function rgbFg(r, g, b) {
  if (process.env.NO_COLOR || process.env.HHR_NO_COLOR === '1') return '';
  return useTruecolor() ? `\x1b[38;2;${r};${g};${b}m` : '\x1b[38;5;214m';
}

function rgbBg(r, g, b) {
  if (process.env.NO_COLOR || process.env.HHR_NO_COLOR === '1') return '';
  return useTruecolor() ? `\x1b[48;2;${r};${g};${b}m` : '\x1b[48;5;234m';
}

// desaturate and dim one background row into deep frosted slate
function dimBackdropRow(rawRow, width) {
  const plain = padRight(clip(stripAnsi(String(rawRow || '')), width), width);
  if (process.env.NO_COLOR || process.env.HHR_NO_COLOR === '1') return plain;
  const fg = useTruecolor() ? '\x1b[38;2;70;74;84m' : '\x1b[38;5;240m';
  const bg = useTruecolor() ? '\x1b[48;2;12;13;17m' : '\x1b[48;5;233m';
  return `${fg}${bg}${plain}\x1b[39;49m`;
}

// initialize particle array around centered box perimeter
function createParticleField(count = 24) {
  const particles = [];
  for (let i = 0; i < count; i += 1) {
    particles.push({
      edge: i % 4,
      offset: (i * 0.37) % 1,
      x: 0,
      y: 0,
      vx: ((i % 7) - 3) * 0.08,
      vy: -(0.14 + (i % 5) * 0.05),
      age: (i * 3) % 24,
      maxLife: 20 + (i % 10),
      glyph: EMBER_GLYPHS[i % EMBER_GLYPHS.length],
    });
  }
  return particles;
}

// advance floating embers around boxRect = { startX, startY, width, height }
function stepParticleField(particles, boxRect, termW, termH) {
  const list = Array.isArray(particles) ? particles : createParticleField(24);
  const bx = boxRect.startX;
  const by = boxRect.startY;
  const bw = boxRect.width;
  const bh = boxRect.height;

  for (let i = 0; i < list.length; i += 1) {
    const p = list[i];
    if (p.age === 0 || p.age >= p.maxLife || p.y < 0 || p.x < 0 || p.x >= termW) {
      p.age = 1;
      const t = ((p.offset + i * 0.13) % 1);
      if (p.edge === 0) {
        p.x = bx + Math.floor(t * bw);
        p.y = Math.max(0, by - 1);
        p.vx = (t - 0.5) * 0.35;
        p.vy = -(0.18 + (i % 4) * 0.05);
      } else if (p.edge === 1) {
        p.x = Math.max(0, bx - 1);
        p.y = by + Math.floor(t * bh);
        p.vx = -(0.15 + (i % 3) * 0.06);
        p.vy = -0.14;
      } else if (p.edge === 2) {
        p.x = Math.min(termW - 1, bx + bw);
        p.y = by + Math.floor(t * bh);
        p.vx = 0.15 + (i % 3) * 0.06;
        p.vy = -0.14;
      } else {
        p.x = bx + Math.floor(t * bw);
        p.y = Math.min(termH - 2, by + bh);
        p.vx = (t - 0.5) * 0.25;
        p.vy = 0.08;
      }
      p.offset = (p.offset + 0.19) % 1;
    } else {
      p.x += p.vx;
      p.y += p.vy;
      p.age += 1;
    }
  }
  return list;
}

// pick warm gold -> amber -> deep orange -> burnt amber color based on particle age
function particleColorFor(p) {
  const ratio = Math.min(0.99, Math.max(0, p.age / Math.max(1, p.maxLife)));
  const idx = ratio < 0.25 ? 0 : ratio < 0.55 ? 1 : ratio < 0.80 ? 2 : 3;
  const [r, g, b] = EMBER_PALETTE[idx];
  return rgbFg(r, g, b);
}

// slice plain text by exact terminal cell columns so wide Unicode/emojis never misalign centered modals
function sliceCellsPlain(plainText, startCol, endCol) {
  const s = stripAnsi(String(plainText || ''));
  const targetW = Math.max(0, endCol - startCol);
  if (targetW === 0) return '';
  let out = '';
  let col = 0;
  for (let i = 0; i < s.length && col < endCol;) {
    const cp = s.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    const ch = s.slice(i, i + step);
    const cw = visibleWidth(ch);
    if (cw === 0) {
      if (col >= startCol && col < endCol) out += ch;
      i += step;
      continue;
    }
    const next = col + cw;
    if (next <= startCol) {
      col = next;
      i += step;
      continue;
    }
    if (col < startCol && next > startCol) {
      // wide glyph straddles startCol: emit one space for the visible right half
      out += ' ';
      col = next;
      i += step;
      continue;
    }
    if (next > endCol) {
      // wide glyph straddles endCol: emit one space so column count matches targetW
      out += ' ';
      col = endCol;
      break;
    }
    out += ch;
    col = next;
    i += step;
  }
  const curW = visibleWidth(out);
  return curW < targetW ? out + ' '.repeat(targetW - curW) : out;
}

// plot single ember glyphs onto dimmed backdrop cells without overflowing column width on wide glyphs
function injectEmbersOnRow(dimmedRow, width, embersOnRow, ascii) {
  if (!embersOnRow || !embersOnRow.length || width <= 0) return dimmedRow;
  const plain = sliceCellsPlain(stripAnsi(dimmedRow), 0, width);
  const noColor = isNoColor();
  const fgBase = noColor ? '' : (useTruecolor() ? '\x1b[38;2;70;74;84m' : '\x1b[38;5;240m');
  const bgBase = noColor ? '' : (useTruecolor() ? '\x1b[48;2;12;13;17m' : '\x1b[48;5;233m');
  const byCol = new Map();
  for (const p of embersOnRow) {
    const col = Math.round(p.x);
    if (col >= 0 && col < width) byCol.set(col, p);
  }
  // map backdrop text to 1-cell slots (replacing 2-cell chars with two 1-cell entries if overwritten by an ember)
  const cells = [];
  for (let i = 0; i < plain.length;) {
    const cp = plain.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    const ch = plain.slice(i, i + step);
    const cw = visibleWidth(ch);
    if (cw === 2) {
      cells.push(ch, '');
    } else if (cw === 1) {
      cells.push(ch);
    }
    i += step;
  }
  while (cells.length < width) cells.push(' ');
  let out = `${fgBase}${bgBase}`;
  for (let c = 0; c < width; c += 1) {
    const em = byCol.get(c);
    if (em) {
      const gl = ascii && em.glyph === '✦' ? '*' : (ascii && (em.glyph === '▪' || em.glyph === '▫') ? '.' : em.glyph);
      out += noColor ? gl : `${particleColorFor(em)}${gl}${fgBase}`;
      if (c + 1 < width && cells[c + 1] === '') cells[c + 1] = ' ';
    } else if (cells[c] !== '') {
      if (cells[c + 1] === '' && byCol.has(c + 1)) {
        out += ' ';
      } else {
        out += cells[c];
      }
    }
  }
  return noColor ? out : `${out}\x1b[39;49m`;
}

// render centered golden Update Available modal + full frosted/particle composited frame
function renderUpdateModalOverlay(termW, termH, bgRows = [], state = {}) {
  const w = Math.max(46, Math.floor(Number(termW) || 80));
  const h = Math.max(16, Math.floor(Number(termH) || 24));
  const boxW = Math.min(68, Math.max(44, w - 10));
  const inner = boxW - 4;
  const ascii = isAsciiMode();
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', spark: '*', bolt: '>', barFull: '#', barEmpty: '-' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', spark: '✦', bolt: '⚡', barFull: '━', barEmpty: '─' };

  const noColor = isNoColor();
  const surfaceBg = rgbBg(23, 20, 16);
  const goldBorder = rgbFg(255, 202, 40);
  const amberBorder = rgbFg(255, 143, 0);
  const goldBold = noColor ? '' : `\x1b[1m${rgbFg(255, 213, 79)}`;
  const ink = rgbFg(245, 240, 232);
  const muted = rgbFg(180, 172, 160);
  const reset = noColor ? '' : '\x1b[39;49m';
  const resetAttr = noColor ? '' : '\x1b[22;39m';

  const fillCardRow = (styledContent, activeRow = false) => {
    const rowBg = activeRow && !noColor ? rgbBg(48, 38, 22) : surfaceBg;
    const clipped = clipPreserveSurface(styledContent, inner, noColor ? '' : rowBg);
    const gap = ' '.repeat(Math.max(0, inner - visibleWidth(clipped)));
    const body = restoreSurfaceAfterReset(`${clipped}${gap}`, rowBg);
    return `${surfaceBg}${amberBorder}${b.v}${rowBg} ${body} ${surfaceBg}${amberBorder}${b.v}${reset}`;
  };

  const badge = ` ${b.spark} UPDATE AVAILABLE `;
  const topLine = `${surfaceBg}${renderModalTopBorder(boxW, b, badge, (s) => `${amberBorder}${s}`, (t) => `${goldBold}${t}${resetAttr}`)}${reset}`;

  const curVer = String(state.currentVersion || '3.5.4').replace(/^v/i, '');
  const nextVer = String(state.nextVersion || 'latest').replace(/^v/i, '');
  const commitTag = state.commitHash ? ` (${state.commitHash})` : '';
  const sep = ascii ? '|' : '·';
  const arrow = ascii ? '->' : '→';
  const nextDisplay = /^\d/.test(nextVer) ? `v${nextVer}` : nextVer;
  const delta = state.delta && typeof state.delta === 'object' ? state.delta : null;
  const countsText = delta
    ? `+${(delta.added || []).length} added ${sep} ~${(delta.updated || []).length} updated ${sep} -${(delta.removed || []).length} removed`
    : (state.summary || 'Atomic staged update ready');

  const lines = [
    topLine,
    fillCardRow(`${ink}v${curVer} ${arrow} ${goldBold}${nextDisplay}${resetAttr}${muted}${commitTag}`),
    fillCardRow(`${muted}${clip(countsText, inner)}`),
    fillCardRow(''),
  ];

  const optionOffsets = [];
  if (state.updating) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(state.progressPct) || 0)));
    const barW = Math.max(10, inner - 8);
    const filled = Math.round((pct / 100) * barW);
    const bar = `${rgbFg(255, 202, 40)}${b.barFull.repeat(filled)}${rgbFg(92, 65, 28)}${b.barEmpty.repeat(Math.max(0, barW - filled))}${ink}`;
    lines.push(fillCardRow(`${bar} ${String(pct).padStart(3)}%`));
    lines.push(fillCardRow(`${muted}${clip(state.progressLabel || 'Applying update…', inner)}`));
  } else {
    const sel = Math.max(0, Math.min(1, Number(state.selection) || 0));
    const opts = [
      `1. ${b.bolt} Update Now & Relaunch`,
      '2. Later (Esc)',
    ];
    const activeArrow = ascii ? '> ' : '❯ ';
    for (let i = 0; i < opts.length; i += 1) {
      optionOffsets.push({ index: i, rowOffset: lines.length });
      const active = i === sel;
      const label = `${active ? activeArrow : '  '}${opts[i]}`;
      lines.push(fillCardRow(active ? `${goldBold}${label}${resetAttr}` : `${muted}${label}`, active));
    }
    if (state.error) {
      lines.push(fillCardRow(`${rgbFg(255, 107, 107)}${clip(state.error, inner)}`));
    }
    lines.push(fillCardRow(''));
    const navArrows = ascii ? '^/v' : '↑/↓';
    lines.push(fillCardRow(`${muted}${clip(`1/2 ${sep} ${navArrows} ${sep} Enter ${sep} Click ${sep} Esc`, inner)}`));
  }

  lines.push(`${surfaceBg}${amberBorder}${b.bl}${b.h.repeat(Math.max(1, boxW - 2))}${b.br}${reset}`);

  const boxH = lines.length;
  const startY = Math.max(1, Math.min(Math.max(1, h - boxH - 1), Math.floor((h - boxH) / 2)));
  const startX = Math.max(0, Math.floor((w - boxW) / 2));

  // advance particles and composite onto frosted backdrop outside card bounds
  const particles = stepParticleField(state.particles, { startX, startY, width: boxW, height: boxH }, w, h);
  const frameRows = [];
  for (let y = 0; y < h; y += 1) {
    if (y >= startY && y < startY + boxH) {
      const cardRow = lines[y - startY];
      const bgDim = dimBackdropRow(bgRows[y] || '', w);
      const plainBg = stripAnsi(bgDim);
      const leftStr = sliceCellsPlain(plainBg, 0, startX);
      const rightStr = sliceCellsPlain(plainBg, startX + boxW, w);
      const leftEmbers = particles.filter((p) => Math.round(p.y) === y && Math.round(p.x) < startX);
      const rightEmbers = particles.filter((p) => Math.round(p.y) === y && Math.round(p.x) >= startX + boxW)
        .map((p) => ({ ...p, x: p.x - (startX + boxW) }));
      const leftOut = leftEmbers.length ? injectEmbersOnRow(leftStr, startX, leftEmbers, ascii) : dimBackdropRow(leftStr, startX);
      const rightW = Math.max(0, w - startX - boxW);
      const rightOut = rightEmbers.length ? injectEmbersOnRow(rightStr, rightW, rightEmbers, ascii) : dimBackdropRow(rightStr, rightW);
      frameRows.push(`${leftOut}${cardRow}${rightOut}`);
    } else if (y === h - 1 && bgRows[y]) {
      frameRows.push(bgRows[y]);
    } else {
      const bgDim = dimBackdropRow(bgRows[y] || '', w);
      const rowEmbers = particles.filter((p) => Math.round(p.y) === y);
      frameRows.push(injectEmbersOnRow(bgDim, w, rowEmbers, ascii));
    }
  }

  const regions = optionOffsets.map((o) => ({
    index: o.index,
    y: startY + o.rowOffset + 1,
    x1: startX + 1,
    x2: startX + boxW,
  }));
  return { startX, startY, width: boxW, height: boxH, lines, frameRows, regions, particles };
}

module.exports = {
  EMBER_GLYPHS,
  EMBER_PALETTE,
  createParticleField,
  stepParticleField,
  dimBackdropRow,
  renderUpdateModalOverlay,
};
