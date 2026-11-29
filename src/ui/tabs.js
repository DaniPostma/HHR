'use strict';

// standalone top session tab-bar renderer — fixes `×>` collisions, underline bleed,
// and missing dark pill background on active tab while emitting exact SGR click hitRegions
const { visibleWidth, stripAnsi, clip, padRight } = require('../ansi');

// scrub control bytes from session titles so rogue newlines don't wreck row 1
function sanitizeTabTitle(title) {
  return stripAnsi(String(title == null ? '' : title))
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'New session';
}

// measure visible terminal width of plain or styled text
function cellLen(s) {
  return visibleWidth(String(s == null ? '' : s));
}

// build fg/bg/attr safe ANSI stylers — never use \x1b[0m so terminal canvas stays intact
function styleText(open, close, text) {
  if (process.env.NO_COLOR) return String(text == null ? '' : text);
  return `${open}${String(text == null ? '' : text)}${close}`;
}

// render complete 1-row session tab bar with 1-cell padding, pill highlight, and SGR mouse hitRegions
function renderTabBar(width, state = {}) {
  const total = Math.max(4, Math.floor(Number(width) || 80));
  const sessions = Array.isArray(state.sessions) && state.sessions.length
    ? state.sessions
    : [{ id: null, title: 'New session' }];
  const activeId = state.activeId;
  const activeIndex = Math.max(0, sessions.findIndex((s) => s && s.id === activeId));
  const hoverX = state.hoverX;
  const ascii = process.env.HHR_ASCII === '1';
  const hitRegions = [];

  // ultra-narrow degenerate fallback (< 10 cols)
  if (total < 10) {
    const compact = padRight(clip('× +', total), total);
    hitRegions.push({ start: 1, end: 1, action: 'close', id: sessions[activeIndex].id, part: 'close' });
    const plusIdx = compact.indexOf('+');
    if (plusIdx >= 0) hitRegions.push({ start: plusIdx + 1, end: plusIdx + 1, action: 'new', part: 'plus' });
    return { lines: [compact], hitRegions };
  }

  // compact single-tab mode for narrow panes (< 34 cols)
  if (total < 34) {
    const active = sessions[activeIndex];
    const countBadge = sessions.length > 1 ? ` ${sessions.length}` : '';
    const tailText = ` ×${countBadge} + `;
    const titleCap = Math.max(1, total - 4 - cellLen(tailText));
    const title = clip(sanitizeTabTitle(active.title), titleCap);
    const leftPad = ' ';
    const titlePart = styleText('\x1b[1;4;38;5;255m', '\x1b[22;24;39m', title);
    const pill = styleText('\x1b[48;5;237m', '\x1b[49m', `${leftPad}${titlePart} `)
      + styleText('\x1b[38;5;209m', '\x1b[39m', '×')
      + (countBadge ? styleText('\x1b[38;5;110m', '\x1b[39m', countBadge) : '')
      + styleText('\x1b[1;38;5;209m', '\x1b[22;39m', ' + ');

    // register close hit-region first (covering 1 cell left of ×) so close never gets shadowed by switch
    const labelEnd = 1 + cellLen(title);
    hitRegions.push({ start: Math.max(1, labelEnd), end: labelEnd + 2, action: 'close', id: active.id, part: 'close' });
    hitRegions.push({ start: 1, end: Math.max(1, labelEnd - 1), action: 'switch', id: active.id, part: 'tab' });
    const plusStart = total - 2;
    hitRegions.push({ start: plusStart, end: total, action: 'new', part: 'plus' });
    return { lines: [padRight(clip(pill, total), total)], hitRegions };
  }

  // compute natural padded width for each tab: exact ` <title> × ` (4 overhead cells + title)
  const tabSlotWidth = (idx, isActive) => {
    const label = sanitizeTabTitle(sessions[idx].title);
    const minW = isActive ? 14 : 10;
    const maxW = isActive ? 28 : 22;
    return Math.min(maxW, Math.max(minW, cellLen(label) + 4)); // ' ' + title + ' ' + '×' + ' '
  };

  // expand contiguous visible window around activeIndex
  let first = activeIndex;
  let last = activeIndex;
  const plusStr = ' + ';
  const sepPlain = ascii ? '|' : '│';
  let usedCols = tabSlotWidth(activeIndex, true);

  while (true) {
    const candidates = [];
    if (first > 0) candidates.push({ side: 'left', idx: first - 1 });
    if (last < sessions.length - 1) candidates.push({ side: 'right', idx: last + 1 });
    candidates.sort((a, b) => Math.abs(a.idx - activeIndex) - Math.abs(b.idx - activeIndex));
    let grew = false;
    // try adding nearest neighbor tab if budget allows
    for (const cand of candidates) {
      const nf = cand.side === 'left' ? first - 1 : first;
      const nl = cand.side === 'right' ? last + 1 : last;
      const lBadge = nf > 0 ? `‹${nf} ` : '';
      const rBadge = nl < sessions.length - 1 ? ` ${sessions.length - nl - 1}›` : '';
      const nextUsed = usedCols + 1 + tabSlotWidth(cand.idx, false); // +1 for separator
      if (nextUsed + cellLen(lBadge) + cellLen(rBadge) + cellLen(plusStr) <= total) {
        first = nf;
        last = nl;
        usedCols = nextUsed;
        grew = true;
        break;
      }
    }
    if (!grew) break;
  }

  const leftBadgePlain = first > 0 ? `‹${first} ` : '';
  const rightBadgePlain = last < sessions.length - 1 ? ` ${sessions.length - last - 1}›` : '';
  let col = 1; // 1-based terminal column for SGR mouse hit regions
  let output = '';

  // render left overflow indicator when older tabs sit off-screen
  if (leftBadgePlain) {
    const len = cellLen(leftBadgePlain);
    const region = { start: col, end: col + len - 1, action: 'previous', part: 'overflow' };
    hitRegions.push(region);
    const isHov = Number.isFinite(hoverX) && hoverX >= region.start && hoverX <= region.end;
    output += isHov
      ? styleText('\x1b[1;38;5;110m', '\x1b[22;39m', leftBadgePlain)
      : styleText('\x1b[38;5;110m', '\x1b[39m', leftBadgePlain);
    col += len;
  }

  // render visible tabs separated cleanly by `│` with 1-cell horizontal padding on every tab
  for (let i = first; i <= last; i++) {
    const sess = sessions[i];
    const isActive = i === activeIndex;
    const slotW = tabSlotWidth(i, isActive);
    const titleCap = Math.max(1, slotW - 4); // exact 4 overhead cells: ' ' + title + ' × '
    const label = sanitizeTabTitle(sess.title);
    const clippedLabel = clip(label, titleCap);
    const labelPad = ' '.repeat(Math.max(0, titleCap - cellLen(clippedLabel)));

    // register close region FIRST with ±1 cell generosity around × so clicks never miss
    const closeRegion = { start: col + slotW - 3, end: col + slotW - 1, action: 'close', id: sess.id, part: 'close' };
    const tabRegion = { start: col, end: col + slotW - 4, action: 'switch', id: sess.id, part: 'tab' };
    hitRegions.push(closeRegion, tabRegion);

    const hovTab = Number.isFinite(hoverX) && hoverX >= tabRegion.start && hoverX <= tabRegion.end;
    const hovClose = Number.isFinite(hoverX) && hoverX >= closeRegion.start && hoverX <= closeRegion.end;
    const closeGlyph = hovClose
      ? styleText('\x1b[1;38;5;203m', '\x1b[22;39m', '×')
      : isActive
        ? styleText('\x1b[38;5;209m', '\x1b[39m', '×')
        : styleText('\x1b[2;38;5;245m', '\x1b[22;39m', '×');

    if (isActive) {
      // dark pill background (\x1b[48;5;237m) + crisp underline strictly under title text (never padding!)
      const titleStyled = styleText('\x1b[1;4;38;5;255m', '\x1b[22;24;39m', clippedLabel);
      const pillInner = ` ${titleStyled}${labelPad} ${closeGlyph} `;
      output += styleText('\x1b[48;5;237m', '\x1b[49m', pillInner);
    } else if (hovTab) {
      const titleStyled = styleText('\x1b[38;5;110m', '\x1b[39m', clippedLabel);
      output += ` ${titleStyled}${labelPad} ${closeGlyph} `;
    } else {
      const titleStyled = styleText('\x1b[2;38;5;248m', '\x1b[22;39m', clippedLabel);
      output += ` ${titleStyled}${labelPad} ${closeGlyph} `;
    }
    col += slotW;

    // 1-cell crisp vertical separator between tabs so `×` never collides with next tab!
    if (i < last) {
      output += styleText('\x1b[38;5;238m', '\x1b[39m', sepPlain);
      col += 1;
    }
  }

  // render right overflow badge when tabs exist to the right
  if (rightBadgePlain) {
    const len = cellLen(rightBadgePlain);
    const region = { start: col, end: col + len - 1, action: 'next', part: 'overflow' };
    hitRegions.push(region);
    const isHov = Number.isFinite(hoverX) && hoverX >= region.start && hoverX <= region.end;
    output += isHov
      ? styleText('\x1b[1;38;5;110m', '\x1b[22;39m', rightBadgePlain)
      : styleText('\x1b[38;5;110m', '\x1b[39m', rightBadgePlain);
    col += len;
  }

  // render trailing `+` new-session button
  const plusRegion = { start: col, end: col + cellLen(plusStr) - 1, action: 'new', part: 'plus' };
  hitRegions.push(plusRegion);
  const hovPlus = Number.isFinite(hoverX) && hoverX >= plusRegion.start && hoverX <= plusRegion.end;
  output += hovPlus
    ? styleText('\x1b[1;38;5;209m', '\x1b[22;39m', plusStr)
    : styleText('\x1b[38;5;209m', '\x1b[39m', plusStr);

  return {
    lines: [padRight(clip(output, total), total)],
    hitRegions,
  };
}

// match coordinate against tab hitRegions, prioritizing × close regions first
function hitTestTabBar(hitRegions, x) {
  const col = Number(x);
  if (!Number.isFinite(col) || !Array.isArray(hitRegions)) return null;
  return hitRegions.find((r) => r.action === 'close' && r.start <= col && col <= r.end)
    || hitRegions.find((r) => r.start <= col && col <= r.end)
    || null;
}

module.exports = {
  sanitizeTabTitle,
  renderTabBar,
  hitTestTabBar,
};
