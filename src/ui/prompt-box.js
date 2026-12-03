'use strict';

// standalone zero-flicker prompt box renderer — owns outer box, wrapping, and reverse-video single-cell cursor
// never emits inner │ pipes around the > chevron and never clears the whole line on blink ticks
const { visibleWidth, stripAnsi, clip, padRight } = require('../ansi');
const { isNoColor, isAsciiMode } = require('./rich-widgets');

// border glyph presets — rounded default, sharp optional, ascii when HHR_ASCII=1
const BORDER_PRESETS = {
  rounded: { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' },
  sharp: { tl: '┌', tr: '┐', bl: '└', br: '┘', h: '─', v: '│' },
  ascii: { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' },
};

// ANSI mode color codes so prompt-box still renders cleanly even if chalk isn't passed
const MODE_ANSI = {
  normal: '\x1b[38;5;244m',
  plan: '\x1b[38;5;75m',
  'auto-accept': '\x1b[38;5;114m',
  shell: '\x1b[38;5;215m',
  god: '\x1b[38;5;203m',
};

// mode labels shown in top-right border when width permits
const MODE_LABELS = {
  normal: 'normal',
  plan: '⏸ plan',
  'auto-accept': '⏵⏵ auto-accept',
  shell: '! shell',
  god: '⚡ god',
};

// ascii-safe mode labels so HHR_ASCII=1 never leaks unicode pause/play/bolt glyphs into the border
const MODE_LABELS_ASCII = {
  normal: 'normal',
  plan: '|| plan',
  'auto-accept': '>> auto-accept',
  shell: '! shell',
  god: '* god',
};

// resolve active border glyphs honoring HHR_ASCII=1 fallback
function pickBorderSet(style = 'rounded') {
  if (isAsciiMode()) return BORDER_PRESETS.ascii;
  return BORDER_PRESETS[style] || BORDER_PRESETS.rounded;
}

// measure visible terminal cell width of a single Unicode grapheme/codepoint
function glyphWidth(ch) {
  if (!ch) return 0;
  return visibleWidth(ch);
}

// wrap raw prompt value into visual lines constrained to maxTextCols, tracking exact codepoint spans
function wrapPromptLines(rawValue, maxTextCols) {
  const width = Math.max(1, Math.floor(Number(maxTextCols) || 1));
  const raw = String(rawValue == null ? '' : rawValue).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const logicalLines = raw.split('\n');
  const rows = [];
  let offset = 0;

  // walk each logical newline-delimited paragraph
  for (let lIdx = 0; lIdx < logicalLines.length; lIdx++) {
    const lineText = logicalLines[lIdx];
    const cps = Array.from(lineText);
    if (cps.length === 0) {
      // empty logical line still owns a 0-length cursor slot
      rows.push({ text: '', start: offset, end: offset, logicalLine: lIdx });
      offset += 1; // account for '\n' separator
      continue;
    }

    // greedy cell-width wrapper with word-boundary lookback when line overflows
    let idx = 0;
    while (idx < cps.length) {
      let used = 0;
      let cut = idx;
      let lastSpace = -1;
      // advance codepoint by codepoint until cell budget fills
      while (cut < cps.length) {
        const w = glyphWidth(cps[cut]);
        if (used + w > width && cut > idx) break;
        if (cps[cut] === ' ') lastSpace = cut;
        used += w;
        cut++;
      }
      // snap back to last space if mid-word wrap and space isn't right at start
      let nextStart = cut;
      if (cut < cps.length && lastSpace > idx) {
        cut = lastSpace;
        nextStart = lastSpace + 1;
      }
      const sliceStr = cps.slice(idx, cut).join('');
      rows.push({
        text: sliceStr,
        start: offset + idx,
        end: offset + cut,
        logicalLine: lIdx,
      });
      idx = nextStart;
    }

    // jump past paragraph text plus its trailing '\n'
    offset += cps.length + 1;
  }

  return rows.length > 0 ? rows : [{ text: '', start: 0, end: 0, logicalLine: 0 }];
}

// locate which wrapped row and local column hold the global codepoint cursor
function locateCursorInRows(rows, cursorCpOffset) {
  const lastRow = rows[rows.length - 1];
  const total = lastRow ? lastRow.end : 0;
  const clamped = Math.max(0, Math.min(Number.isFinite(Number(cursorCpOffset)) ? Math.floor(Number(cursorCpOffset)) : total, total));

  // pick first row whose [start, end] span covers clamped cursor offset
  for (let i = 0; i < rows.length; i++) {
    if (clamped <= rows[i].end) {
      return {
        cursorOffset: clamped,
        rowIndex: i,
        colIndex: Math.max(0, clamped - rows[i].start),
      };
    }
  }
  return {
    cursorOffset: clamped,
    rowIndex: Math.max(0, rows.length - 1),
    colIndex: Math.max(0, clamped - (lastRow ? lastRow.start : 0)),
  };
}

// paint one input row toggling ONLY reverse-video (\x1b[7m...\x1b[27m) on cursorCol — zero │ cursor shifting!
function renderPromptRowWithCursor(rowText, cursorCol, textWidth, options = {}) {
  const budget = Math.max(1, Math.floor(Number(textWidth) || 1));
  const blinkOn = options.blinkOn !== false;
  const noColor = Boolean(options.noColor || isNoColor());
  const clean = stripAnsi(String(rowText == null ? '' : rowText));
  const cps = Array.from(clean);

  // non-cursor rows never toggle reverse-video — just clip and pad cleanly
  if (cursorCol < 0 || !Number.isFinite(cursorCol)) {
    return padRight(clip(clean, budget), budget);
  }

  // compute horizontal window in CELL space (cursorCol is a codepoint index — never compare it to cells)
  const widths = cps.map(glyphWidth);
  const totalCols = widths.reduce((a, b) => a + b, 0);
  const cursorCellPos = widths.slice(0, Math.min(cursorCol, cps.length)).reduce((a, b) => a + b, 0);
  let startCp = 0;
  // slide when cursor sits at/past budget (including when totalCols === budget and cursor is at end-of-line)
  if (totalCols >= budget && cursorCellPos + 1 > budget) {
    // slide start forward until the cursor cell fits with one spare cell for the end-of-line block
    let acc = 0;
    while (startCp < cps.length && cursorCellPos - acc + 1 > budget) {
      acc += widths[startCp];
      startCp++;
    }
  }
  const visibleCps = [];
  let usedCols = 0;
  for (let i = startCp; i < cps.length; i++) {
    const w = widths[i];
    if (usedCols + w > budget) break;
    visibleCps.push(cps[i]);
    usedCols += w;
  }

  // map cursorCol into visible slice coordinates
  const localCol = Math.max(0, cursorCol - startCp);
  const atEnd = localCol >= visibleCps.length;

  // when NO_COLOR is set, keep width rock-steady using static space without shifting characters
  if (noColor) {
    if (atEnd) {
      const endCell = blinkOn ? '_' : ' ';
      if (usedCols + 1 <= budget) return padRight(visibleCps.join('') + endCell, budget);
      // drop trailing codepoints until the underscore fits — never slice UTF-16 mid-surrogate
      let trimmed = visibleCps.slice();
      let cols = usedCols;
      while (trimmed.length && cols + 1 > budget) {
        cols -= glyphWidth(trimmed[trimmed.length - 1]);
        trimmed.pop();
      }
      return padRight(trimmed.join('') + endCell, budget);
    }
    return padRight(visibleCps.join(''), budget);
  }

  // render characters before cursor, exact single reverse-video cell at cursor, and trailing text
  if (atEnd) {
    const head = visibleCps.join('');
    const cursorCell = blinkOn ? '\x1b[7m \x1b[27m' : ' ';
    if (usedCols + 1 <= budget) {
      return head + cursorCell + ' '.repeat(Math.max(0, budget - usedCols - 1));
    }
    // if line is completely full, drop trailing codepoints until the inverted space fits exactly
    let trimmed = visibleCps.slice();
    let cols = usedCols;
    while (trimmed.length && cols + 1 > budget) {
      cols -= glyphWidth(trimmed[trimmed.length - 1]);
      trimmed.pop();
    }
    return padRight(trimmed.join('') + cursorCell, budget);
  }

  // cursor sits directly over an existing character — ONLY toggle \x1b[7m on that one cell!
  const head = visibleCps.slice(0, localCol).join('');
  const targetChar = visibleCps[localCol] || ' ';
  const tail = visibleCps.slice(localCol + 1).join('');
  const cursorCell = blinkOn ? `\x1b[7m${targetChar}\x1b[27m` : targetChar;
  const combined = head + cursorCell + tail;
  const padNeeded = Math.max(0, budget - visibleWidth(combined));
  return combined + ' '.repeat(padNeeded);
}

// build top border with optional right-aligned mode badge and optional subtle shimmer
function renderTopBorder(outerWidth, borderSet, borderColor, modeLabel = '', noColor = false) {
  const inner = Math.max(1, outerWidth - 2);
  const colorOn = !noColor && Boolean(borderColor);
  // reset foreground only (\x1b[39m), never \x1b[0m, so parent canvas background never bleeds to terminal grey
  const paint = (s) => (colorOn ? `${borderColor}${s}\x1b[39m` : s);

  // embed mode badge inside top-right if at least 4 dash cells remain (measure cells, not UTF-16 units)
  const labelCols = visibleWidth(modeLabel);
  if (modeLabel && inner >= labelCols + 6) {
    const dashCount = inner - labelCols - 2;
    const dashes = borderSet.h.repeat(dashCount);
    const labelStr = noColor ? ` ${modeLabel} ` : `\x1b[2m ${modeLabel} \x1b[22m`;
    return paint(borderSet.tl + dashes) + labelStr + paint(borderSet.tr);
  }
  return paint(borderSet.tl + borderSet.h.repeat(inner) + borderSet.tr);
}

// build bottom border with optional live token counter badge on bottom-right (`12 tok`)
function renderBottomBorder(outerWidth, borderSet, borderColor, noColor = false, tokenLabel = '') {
  const inner = Math.max(1, outerWidth - 2);
  const colorOn = !noColor && Boolean(borderColor);
  const paint = (s) => (colorOn ? `${borderColor}${s}\x1b[39m` : s);
  const tokenCols = visibleWidth(tokenLabel);
  if (tokenLabel && inner >= tokenCols + 6) {
    const dashLen = inner - tokenCols - 2;
    const badge = noColor ? ` ${tokenLabel} ` : `\x1b[2m ${tokenLabel} \x1b[22m`;
    return paint(borderSet.bl + borderSet.h.repeat(dashLen)) + badge + paint(borderSet.br);
  }
  return paint(borderSet.bl + borderSet.h.repeat(inner) + borderSet.br);
}

// render complete single-border prompt box: ╭─...─╮ / │ > ... │ / ╰─...─╯ with zero inner vertical pipes
function renderPromptBox(options = {}) {
  const outer = Math.max(8, Math.floor(Number(options.width) || 80));
  const style = options.borderStyle === 'sharp' ? 'sharp' : 'rounded';
  const borderSet = pickBorderSet(style);
  const noColor = Boolean(options.noColor || isNoColor());
  const mode = String(options.mode || 'normal');
  const borderColor = noColor ? '' : (MODE_ANSI[mode] || MODE_ANSI.normal);
  const labelMap = isAsciiMode() ? MODE_LABELS_ASCII : MODE_LABELS;
  const modeLabel = options.modeLabel !== undefined ? String(options.modeLabel) : (labelMap[mode] || '');
  const paintBorder = (s) => (!noColor && borderColor ? `${borderColor}${s}\x1b[39m` : s);

  // prompt chevron is '>' (or custom chevron) with 1 trailing space; continuation lines use '  ' (zero inner │!)
  const chevron = String(options.chevron || '>');
  const chevronWidth = visibleWidth(chevron) + 1;
  const innerWidth = outer - 2;
  const textWidth = Math.max(1, innerWidth - 2 - chevronWidth); // 1 leading space + chevron + ' ' + text + 1 trailing space

  const rawValue = String(options.value == null ? '' : options.value);
  const placeholder = String(options.placeholder || '');
  const showPlaceholder = rawValue.length === 0 && placeholder.length > 0;
  const rows = wrapPromptLines(rawValue, textWidth);
  const cursorInfo = locateCursorInRows(rows, options.cursor);

  // compute vertical scroll window bounded by maxRows
  const maxRows = Math.max(1, Math.floor(Number(options.maxRows) || 6));
  let firstRow = 0;
  if (rows.length > maxRows) {
    firstRow = Math.max(0, Math.min(cursorInfo.rowIndex - Math.floor((maxRows - 1) / 2), rows.length - maxRows));
  }
  const lastRow = Math.min(rows.length, firstRow + maxRows) - 1;

  // compose outer lines
  const lines = [];
  lines.push(renderTopBorder(outer, borderSet, borderColor, modeLabel, noColor));

  let cursorScreenRow = 1;
  let cursorScreenCol = 1 + 1 + chevronWidth; // 0-based: border(1) + pad(1) + '> '(2)

  for (let r = firstRow; r <= lastRow; r++) {
    const isFirst = r === firstRow;
    const isCursorRow = r === cursorInfo.rowIndex;
    const prefixRaw = isFirst ? `${chevron} ` : ' '.repeat(chevronWidth);
    const prefixStyled = isFirst && !noColor ? `\x1b[1;36m${chevron}\x1b[22;39m ` : prefixRaw;

    let body;
    if (showPlaceholder && isFirst) {
      // paint placeholder behind blinking cursor cell at col 0 without deleting prompt chevron
      const clippedPh = clip(placeholder, Math.max(1, textWidth - 1));
      const phBody = noColor ? clippedPh : `\x1b[2m${clippedPh}\x1b[22m`;
      const cursorCell = options.blinkOn === false ? ' ' : (noColor ? '_' : '\x1b[7m \x1b[27m');
      const gap = Math.max(0, textWidth - 1 - visibleWidth(clippedPh));
      body = cursorCell + phBody + ' '.repeat(gap);
      cursorScreenRow = lines.length;
      cursorScreenCol = 2 + chevronWidth;
    } else {
      body = renderPromptRowWithCursor(
        rows[r].text,
        isCursorRow ? cursorInfo.colIndex : -1,
        textWidth,
        { blinkOn: options.blinkOn !== false, noColor }
      );
      if (isCursorRow) {
        cursorScreenRow = lines.length;
        // convert codepoint column to CELL column so wide glyphs don't drift the hardware cursor
        const rowCps = Array.from(rows[r].text);
        const cellCol = rowCps.slice(0, Math.min(cursorInfo.colIndex, rowCps.length))
          .reduce((a, ch) => a + visibleWidth(ch), 0);
        cursorScreenCol = 2 + chevronWidth + Math.min(textWidth - 1, cellCol);
      }
    }

    // single outer wall on left and right — zero redundant inner vertical bars!
    const leftWall = paintBorder(borderSet.v);
    const rightWall = paintBorder(borderSet.v);
    lines.push(`${leftWall} ${prefixStyled}${body} ${rightWall}`);
  }

  const tokenCount = rawValue.length > 0 ? Math.max(1, Math.ceil(rawValue.length / 4)) : 0;
  const tokenLabel = options.tokenLabel !== undefined ? String(options.tokenLabel) : `${tokenCount} tok`;
  lines.push(renderBottomBorder(outer, borderSet, borderColor, noColor, tokenLabel));

  // optional dim hints line directly below bottom border
  if (options.hints !== '' && options.hints !== false && !(Array.isArray(options.hints) && options.hints.length === 0)) {
    const hintText = options.hints == null
      ? '? for shortcuts · / for commands'
      : Array.isArray(options.hints)
        ? options.hints.filter(Boolean).join(' · ')
        : String(options.hints);
    const clippedHint = clip(hintText, outer);
    lines.push(noColor ? clippedHint : `\x1b[2m${clippedHint}\x1b[22m`);
  }

  return {
    lines,
    cursorRowOffset: cursorScreenRow,
    cursorColOffset: cursorScreenCol,
    charAtCursor: (() => {
      const rowText = rows[cursorInfo.rowIndex] ? rows[cursorInfo.rowIndex].text : '';
      const cps = Array.from(rowText);
      return cps[cursorInfo.colIndex] || ' ';
    })(),
  };
}

// emit minimal DEC 2026 synchronized sequence that ONLY updates the single reverse-video cursor cell!
// borders (`╭ │ ╰`) and `>` chevron are never erased or rewritten during blink ticks
function renderCursorBlinkDelta({ row1Based, col1Based, charAtCursor = ' ', blinkOn = true, noColor = false }) {
  const r = Math.max(1, Math.floor(Number(row1Based) || 1));
  const c = Math.max(1, Math.floor(Number(col1Based) || 1));
  const ch = Array.from(String(charAtCursor || ' '))[0] || ' ';
  const offColor = Boolean(noColor || isNoColor());
  let cell;
  if (offColor) {
    cell = blinkOn && ch === ' ' ? '_' : ch;
  } else {
    cell = blinkOn ? `\x1b[7m${ch}\x1b[27m` : ch;
  }
  return `\x1b[?2026h\x1b[${r};${c}H${cell}\x1b[?2026l`;
}

// floating 5-row slash-command popup rendered directly above the prompt box when typing '/'
function renderSlashPopup({ width = 80, query = '/', commands = [], selection = 0, maxRows = 5, borderStyle = 'rounded', noColor = false } = {}) {
  const rawQuery = String(query || '');
  if (!rawQuery.startsWith('/')) return [];
  const needle = rawQuery.slice(1).toLowerCase();
  const list = Array.isArray(commands) ? commands : [];
  const matches = list.filter((item) => {
    const cmd = Array.isArray(item) ? String(item[0] || '') : String((item && item.command) || '');
    const desc = Array.isArray(item) ? String(item[1] || '') : String((item && item.description) || '');
    return !needle || cmd.toLowerCase().includes(needle) || desc.toLowerCase().includes(needle);
  });
  if (matches.length === 0) return [];

  const outer = Math.max(24, Math.floor(Number(width) || 80));
  const inner = outer - 4;
  const limit = Math.max(1, Math.min(Math.floor(Number(maxRows) || 5), matches.length));
  const sel = Math.max(0, Math.min(matches.length - 1, Math.floor(Number(selection) || 0)));
  const start = matches.length > limit ? Math.max(0, Math.min(sel - Math.floor(limit / 2), matches.length - limit)) : 0;
  const borderSet = pickBorderSet(borderStyle);
  const offColor = Boolean(noColor || isNoColor());
  const paintBorder = (s) => (offColor ? s : `\x1b[38;5;240m${s}\x1b[39m`);

  const out = [];
  const arrows = isAsciiMode() ? '^/v' : '↑/↓';
  const countTag = matches.length > limit ? ` ${start + 1}-${start + limit}/${matches.length}` : '';
  const hdr = clip(` Commands (${arrows} · Tab · Enter)${countTag} `, Math.max(1, outer - 4));
  const hdrCols = visibleWidth(hdr);
  const dashes = Math.max(0, outer - 3 - hdrCols);
  out.push(paintBorder(`${borderSet.tl}${borderSet.h}`) + (offColor ? hdr : `\x1b[2m${hdr}\x1b[22m`) + paintBorder(`${borderSet.h.repeat(dashes)}${borderSet.tr}`));

  for (let i = 0; i < limit; i++) {
    const idx = start + i;
    const item = matches[idx];
    const cmd = Array.isArray(item) ? String(item[0] || '') : String((item && item.command) || '');
    const desc = Array.isArray(item) ? String(item[1] || '') : String((item && item.description) || '');
    const isSel = idx === sel;
    const cmdCell = clip(cmd, 14);
    const cmdPadded = cmdCell + ' '.repeat(Math.max(0, 14 - visibleWidth(cmdCell)));
    const rowPlain = `${isSel ? '>' : ' '} ${cmdPadded} ${desc}`;
    const fitted = padRight(clip(rowPlain, inner), inner);
    const body = offColor ? fitted : (isSel ? `\x1b[48;5;237;1;38;5;255m${fitted}\x1b[49;22;39m` : `\x1b[2m${fitted}\x1b[22m`);
    out.push(`${paintBorder(borderSet.v)} ${body} ${paintBorder(borderSet.v)}`);
  }

  out.push(paintBorder(`${borderSet.bl}${borderSet.h.repeat(Math.max(1, outer - 2))}${borderSet.br}`));
  return out;
}

module.exports = {
  BORDER_PRESETS,
  MODE_ANSI,
  MODE_LABELS,
  pickBorderSet,
  wrapPromptLines,
  locateCursorInRows,
  renderPromptRowWithCursor,
  renderTopBorder,
  renderBottomBorder,
  renderPromptBox,
  renderCursorBlinkDelta,
  renderSlashPopup,
};
