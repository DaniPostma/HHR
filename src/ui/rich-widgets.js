'use strict';

// wtf is this file even doing anymore, it started as 3 sparkline helpers and now it runs half the tui chrome
// touch any of these ansi escapes without checking NO_COLOR and the whole screen turns into garbage
const { fit, clip, visibleWidth, stripAnsi } = require('../ansi');

// ascii vs unicode block lookup tables bc some terminals still live in 1983
const SPARK_BLOCKS = [' ', '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
const SPARK_ASCII = ['.', '_', '.', '-', ':', '=', '+', '*', '#'];
// braille density ramp for sub-cell micro charts when we want stupidly high resolution
const BRAILLE_RAMP = ['⠀', '⢀', '⢠', '⢰', '⢸', '⡀', '⣀', '⣠', '⣰', '⣸', '⡄', '⣄', '⣤', '⣴', '⣼', '⡆', '⣆', '⣦', '⣶', '⣾', '⡇', '⣇', '⣧', '⣷', '⣿'];
// 256-color thermal palette: cold slate -> cyan -> lime -> amber -> hot red
const THERMAL_COLORS = [238, 240, 244, 31, 37, 43, 78, 114, 185, 214, 208, 202, 196];
// spinner rings for inline progress indicators, ascii fallback included so ssh doesn't choke
const RING_UNICODE = ['○', '◔', '◑', '◕', '●'];
const RING_ASCII = ['.', 'o', 'O', '0', '@'];

// helper that checks NO_COLOR / HHR_NO_COLOR without caching stale env across test toggles
function isNoColor() {
  return Boolean(process.env.NO_COLOR || process.env.HHR_NO_COLOR === '1');
}

// helper that checks HHR_ASCII fallback mode
function isAsciiMode() {
  return process.env.HHR_ASCII === '1';
}

// helper that wraps ansi codes only when NO_COLOR / HHR_NO_COLOR isn't active
function paintAnsi(openSeq, closeSeq, rawText) {
  const safe = rawText == null ? '' : String(rawText);
  // bail out early if user hates colors or stdout is piped into a toaster
  if (isNoColor()) return safe;
  try {
    return `${openSeq}${safe}${closeSeq}`;
  } catch (_) {
    // if string coercion somehow implodes just return empty string and pray
    return '';
  }
}

// clip to terminal cells without letting clip()'s trailing \x1b[0m nuke an outer surface background
function clipPreserveSurface(content, maxWidth, restoreBgSeq = '') {
  const raw = String(content == null ? '' : content);
  const w = Math.max(0, Math.floor(Number(maxWidth) || 0));
  if (visibleWidth(raw) <= w) return raw;
  const clipped = clip(raw, w);
  if (isNoColor()) return stripAnsi(clipped);
  return clipped.replace(/\x1b\[0m/g, `\x1b[22;23;24;39m${restoreBgSeq}`);
}

// restore outer surface background after nested \x1b[39;49m / \x1b[49m / \x1b[0m resets inside a card row
function restoreSurfaceAfterReset(content, surfaceBgSeq) {
  const raw = String(content == null ? '' : content);
  if (isNoColor() || !surfaceBgSeq) return raw;
  return raw
    .replace(/\x1b\[0m/g, `\x1b[22;23;24;39m${surfaceBgSeq}`)
    .replace(/\x1b\[39;49m/g, `\x1b[39m${surfaceBgSeq}`)
    .replace(/\x1b\[49m/g, surfaceBgSeq);
}

// render an exact-width modal top border line even when title gets clipped on narrow terminals
function renderModalTopBorder(boxWidth, borderChars, titleText, borderPaint, titlePaint) {
  const w = Math.max(6, Math.floor(Number(boxWidth) || 6));
  const clippedTitle = clip(stripAnsi(String(titleText == null ? '' : titleText)), Math.max(1, w - 4));
  const topDashes = Math.max(0, w - 3 - visibleWidth(clippedTitle));
  return borderPaint(`${borderChars.tl}${borderChars.h}`)
    + titlePaint(clippedTitle)
    + borderPaint(`${borderChars.h.repeat(topDashes)}${borderChars.tr}`);
}

// tail-scroll an active filter/search/commit input string so the trailing cursor never gets clipped off
function formatScrolledInputValue(query, availCols) {
  const s = stripAnsi(String(query == null ? '' : query));
  const budget = Math.max(1, Math.floor(Number(availCols) || 1));
  if (visibleWidth(s) <= budget) return s;
  if (budget === 1) return '…';
  const cps = Array.from(s);
  const kept = [];
  let used = 1; // reserve 1 cell for leading '…'
  for (let i = cps.length - 1; i >= 0; i -= 1) {
    const cw = visibleWidth(cps[i]);
    if (used + cw > budget) break;
    kept.push(cps[i]);
    used += cw;
  }
  kept.reverse();
  return `…${kept.join('')}`;
}

// shared modal surface wrapper & row formatter — keeps outer borders and trailing padding inside surfaceBg
function createSurfaceRowFormatter({ inner, borderChar, borderPaint, surfaceBg = '\x1b[48;5;235m', noColor = isNoColor(), thumbPaint = null } = {}) {
  const wrapBg = (txt) => (noColor ? txt : `${surfaceBg}${txt}\x1b[49m`);
  const fillRow = (content, rowBg = null, rightBorderOverride = null) => {
    const activeBg = rowBg || surfaceBg;
    const clipped = clipPreserveSurface(content, inner, noColor ? '' : activeBg);
    const body = restoreSurfaceAfterReset(`${clipped}${' '.repeat(Math.max(0, inner - visibleWidth(clipped)))}`, activeBg);
    const leftWall = borderPaint(borderChar);
    const rightWall = rightBorderOverride
      ? (thumbPaint ? thumbPaint(rightBorderOverride) : paintAnsi('\x1b[38;5;209m', '\x1b[39m', rightBorderOverride))
      : leftWall;
    if (rowBg && !noColor) return wrapBg(`${leftWall} ${rowBg}${body}\x1b[39m${surfaceBg} ${rightWall}`);
    return wrapBg(`${leftWall} ${body} ${rightWall}`);
  };
  return { wrapBg, fillRow };
}

// compute proportional viewport scrollbar thumb geometry (inspired by charmbracelet/bubbles viewport)
function computeScrollbarThumb(totalItems, visibleCount, scrollStart = 0, trackHeight = visibleCount) {
  const total = Math.max(0, Math.floor(Number(totalItems) || 0));
  const vis = Math.max(1, Math.floor(Number(visibleCount) || 1));
  const track = Math.max(1, Math.floor(Number(trackHeight) || vis));
  if (total <= vis || track < 2) return { scrollable: false, thumbStart: 0, thumbSize: 0 };
  const maxScroll = Math.max(1, total - vis);
  const clampedStart = Math.max(0, Math.min(maxScroll, Math.floor(Number(scrollStart) || 0)));
  const thumbSize = Math.max(1, Math.min(track - 1, Math.round((vis / total) * track)));
  const thumbStart = Math.round((clampedStart / maxScroll) * Math.max(0, track - thumbSize));
  return { scrollable: true, thumbStart, thumbSize };
}

// fzf-inspired fuzzy match locator: prefers contiguous substring, falls back to codepoint subsequence
function findFuzzyMatchIndices(query, text) {
  const qRaw = String(query || '').trim();
  const s = String(text || '');
  if (!qRaw || !s) return [];
  const qCps = Array.from(qRaw.toLowerCase());
  const sCps = [];
  for (let i = 0; i < s.length;) {
    const cp = s.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    sCps.push({ offset: i, lower: s.slice(i, i + step).toLowerCase() });
    i += step;
  }
  // 1. try contiguous substring match across normalized codepoints
  if (qCps.length <= sCps.length) {
    for (let start = 0; start <= sCps.length - qCps.length; start += 1) {
      let ok = true;
      for (let k = 0; k < qCps.length; k += 1) {
        if (sCps[start + k].lower !== qCps[k]) { ok = false; break; }
      }
      if (ok) {
        const out = [];
        for (let k = 0; k < qCps.length; k += 1) out.push(sCps[start + k].offset);
        return out;
      }
    }
  }
  // 2. greedy subsequence fallback
  const sub = [];
  let qi = 0;
  for (let i = 0; i < sCps.length && qi < qCps.length; i += 1) {
    if (sCps[i].lower === qCps[qi]) {
      sub.push(sCps[i].offset);
      qi += 1;
    }
  }
  return qi === qCps.length ? sub : [];
}

// surrogate-safe match highlighter: coalesces matched vs base codepoint runs cleanly
function highlightQueryMatches(text, queryOrIndices, maxW, options = {}) {
  const raw = String(text == null ? '' : text);
  const clipped = Number.isFinite(Number(maxW)) ? clip(raw, Math.max(1, Math.floor(Number(maxW)))) : raw;
  const baseOpen = options.baseOpen != null ? options.baseOpen : '\x1b[38;5;252m';
  const baseClose = options.baseClose != null ? options.baseClose : '\x1b[39m';
  const matchOpen = options.matchOpen != null ? options.matchOpen : '\x1b[1;38;5;214m';
  const matchClose = options.matchClose != null ? options.matchClose : '\x1b[22;39m';

  if (isNoColor()) return clipped;
  const indices = Array.isArray(queryOrIndices)
    ? queryOrIndices
    : findFuzzyMatchIndices(queryOrIndices, clipped);
  if (!indices || indices.length === 0) return paintAnsi(baseOpen, baseClose, clipped);

  const matchSet = new Set(indices);
  let out = '';
  let run = '';
  let runMatched = null;
  for (let i = 0; i < clipped.length;) {
    const cp = clipped.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    const ch = clipped.slice(i, i + step);
    const isHit = matchSet.has(i);
    if (runMatched !== null && runMatched !== isHit) {
      out += runMatched ? `${matchOpen}${run}${matchClose}` : `${baseOpen}${run}${baseClose}`;
      run = '';
    }
    runMatched = isHit;
    run += ch;
    i += step;
  }
  if (run) out += runMatched ? `${matchOpen}${run}${matchClose}` : `${baseOpen}${run}${baseClose}`;
  return out;
}

// clamps any garbage input into a finite number between lo and hi without throwing NaN everywhere
function clampFinite(val, lo, hi, fallback = 0) {
  const n = Number(val);
  // javascript NaN !== NaN is still the dumbest trap in the language
  if (!Number.isFinite(n)) return fallback;
  if (n < lo) return lo;
  if (n > hi) return hi;
  return n;
}

// computes exact sorted percentiles without mutating caller array (learned that the hard way)
function computeNumericStats(samples) {
  const clean = [];
  // manual loop instead of .filter().map() because allocating 3 temp arrays per frame is trash
  if (Array.isArray(samples)) {
    for (let i = 0; i < samples.length; i += 1) {
      const num = Number(samples[i]);
      if (Number.isFinite(num)) clean.push(num);
    }
  }
  // empty array guard so min/max don't turn into Infinity/-Infinity and nuke the layout
  if (clean.length === 0) {
    return { count: 0, min: 0, max: 0, sum: 0, avg: 0, p50: 0, p90: 0, p95: 0, p99: 0, stddev: 0 };
  }
  clean.sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < clean.length; i += 1) sum += clean[i];
  const avg = sum / clean.length;
  // variance pass for stddev so latency spikes actually show up in telemetry
  let sqDiff = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const d = clean[i] - avg;
    sqDiff += d * d;
  }
  const pickPct = (pct) => {
    const idx = Math.min(clean.length - 1, Math.max(0, Math.floor((clean.length - 1) * pct)));
    return clean[idx];
  };
  return {
    count: clean.length,
    min: clean[0],
    max: clean[clean.length - 1],
    sum,
    avg,
    p50: pickPct(0.5),
    p90: pickPct(0.9),
    p95: pickPct(0.95),
    p99: pickPct(0.99),
    stddev: Math.sqrt(sqDiff / clean.length),
  };
}

// original sparkline renderer — DO NOT BREAK ITS SIGNATURE or half the old tests cry
function renderSparkline(values = [], options = {}) {
  const nums = [];
  // manually sanitize inputs so undefined/null/object entries become 0 instead of crashing
  if (Array.isArray(values)) {
    for (let i = 0; i < values.length; i += 1) {
      const n = Number(values[i]);
      nums.push(Number.isFinite(n) ? n : 0);
    }
  }
  if (nums.length === 0) return '';
  const targetWidth = options && options.width ? Math.max(4, Math.floor(Number(options.width) || 4)) : nums.length;
  // downsample or keep raw depending on terminal width budget
  const sampled = [];
  if (nums.length <= targetWidth) {
    for (let i = 0; i < nums.length; i += 1) sampled.push(nums[i]);
  } else {
    for (let idx = 0; idx < targetWidth; idx += 1) {
      const srcIdx = Math.min(nums.length - 1, Math.floor((idx * nums.length) / targetWidth));
      sampled.push(nums[srcIdx]);
    }
  }
  let min = sampled[0];
  let max = sampled[0];
  // single scan for min/max because Math.min(...hugeArray) blows the call stack
  for (let i = 1; i < sampled.length; i += 1) {
    if (sampled[i] < min) min = sampled[i];
    if (sampled[i] > max) max = sampled[i];
  }
  const span = max - min;
  const palette = isAsciiMode() ? SPARK_ASCII : SPARK_BLOCKS;
  const colorize = Boolean(options && options.colorize && !isNoColor());
  let out = '';
  for (let i = 0; i < sampled.length; i += 1) {
    const norm = span <= 0 ? 0.5 : (sampled[i] - min) / span;
    const idx = Math.max(0, Math.min(palette.length - 1, Math.round(norm * (palette.length - 1))));
    const glyph = palette[idx];
    if (!colorize) {
      out += glyph;
    } else {
      // map normalized value onto thermal 256-color ramp so hot spikes glow orange/red
      const cIdx = Math.max(0, Math.min(THERMAL_COLORS.length - 1, Math.round(norm * (THERMAL_COLORS.length - 1))));
      out += `\x1b[38;5;${THERMAL_COLORS[cIdx]}m${glyph}\x1b[39m`;
    }
  }
  return out;
}

// renders a dual-row sparkline with min/max/avg footer when we have vertical room
function renderSparklineCard(title, values = [], options = {}) {
  const w = clampFinite(options && options.width, 28, 120, 64);
  const inner = w - 4;
  const ascii = process.env.HHR_ASCII === '1';
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };
  const stats = computeNumericStats(values);
  const unit = options && options.unit ? String(options.unit) : '';
  const sparkW = Math.max(8, inner - 2);
  // force colorized thermal sparkline unless NO_COLOR is active
  const spark = renderSparkline(values, { width: sparkW, colorize: true }) || paintAnsi('\x1b[2m', '\x1b[22m', '(no samples)');
  const safeTitle = clip(String(title || 'Telemetry Series'), Math.max(6, inner - 6));
  const topDashes = Math.max(1, w - visibleWidth(safeTitle) - 5);
  const borderCol = (s) => paintAnsi('\x1b[38;5;240m', '\x1b[39m', s);
  const rowWrap = (txt) => {
    const clipped = clipPreserveSurface(txt, inner);
    const pad = ' '.repeat(Math.max(0, inner - visibleWidth(clipped)));
    return `${borderCol(b.v)} ${clipped}${pad} ${borderCol(b.v)}`;
  };
  const fmt = (n) => `${Math.round(n * 10) / 10}${unit}`;
  const statLine = paintAnsi('\x1b[38;5;245m', '\x1b[39m', `n=${stats.count} min=${fmt(stats.min)} p50=${fmt(stats.p50)} p95=${fmt(stats.p95)} max=${fmt(stats.max)}`);
  return [
    borderCol(`${b.tl}${b.h} `) + paintAnsi('\x1b[1;38;5;255m', '\x1b[22;39m', safeTitle) + borderCol(` ${b.h.repeat(topDashes)}${b.tr}`),
    rowWrap(spark),
    rowWrap(statLine),
    borderCol(`${b.bl}${b.h.repeat(Math.max(2, w - 2))}${b.br}`),
  ];
}

// original bar chart renderer — kept compatible while adding color thresholds and overflow guards
function renderBarChart(title, items = [], options = {}) {
  const w = clampFinite(options && options.width, 36, 120, 72);
  const labelW = clampFinite(options && options.labelWidth, 8, Math.floor(w * 0.4), 20);
  const fill = process.env.HHR_ASCII === '1' ? '#' : '█';
  const empty = process.env.HHR_ASCII === '1' ? '-' : '░';
  const list = Array.isArray(items) ? items : [];
  let maxVal = 1;
  // manual max scan so huge arrays don't blow stack on spread operator
  for (let i = 0; i < list.length; i += 1) {
    const v = Number(list[i] && list[i].value);
    if (Number.isFinite(v) && v > maxVal) maxVal = v;
  }
  const barW = Math.max(8, w - labelW - 14);
  const lines = [paintAnsi('\x1b[1;38;5;255m', '\x1b[22;39m', String(title || 'Chart'))];
  if (list.length === 0) {
    lines.push(paintAnsi('\x1b[2m', '\x1b[22m', '  (no data)'));
    return lines;
  }
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i] || {};
    const val = Math.max(0, Number(item.value) || 0);
    const ratio = maxVal > 0 ? val / maxVal : 0;
    const filled = Math.max(0, Math.min(barW, Math.round(ratio * barW)));
    const lbl = fit(clip(String(item.label || ''), labelW), labelW);
    // color bar by intensity: green -> yellow -> orange -> red
    const barColor = ratio > 0.85 ? '\x1b[38;5;196m' : ratio > 0.6 ? '\x1b[38;5;208m' : ratio > 0.35 ? '\x1b[38;5;114m' : '\x1b[38;5;75m';
    const barRaw = `${fill.repeat(filled)}${empty.repeat(Math.max(0, barW - filled))}`;
    const bar = paintAnsi(barColor, '\x1b[39m', barRaw);
    const suffix = item.suffix ? ` ${item.suffix}` : '';
    lines.push(`  ${lbl}  ${bar}  ${val}${suffix}`);
  }
  return lines;
}

// original histogram builder — buckets numeric samples cleanly without crashing on constant values
function renderHistogram(title, samples = [], options = {}) {
  const nums = [];
  if (Array.isArray(samples)) {
    for (let i = 0; i < samples.length; i += 1) {
      const n = Number(samples[i]);
      if (Number.isFinite(n)) nums.push(n);
    }
  }
  if (nums.length === 0) return [String(title || 'Histogram'), '  (no samples)'];
  const bucketCount = clampFinite(options && options.buckets, 2, 12, 5);
  const unit = String((options && options.unit) || '');
  let min = nums[0];
  let max = nums[0];
  for (let i = 1; i < nums.length; i += 1) {
    if (nums[i] < min) min = nums[i];
    if (nums[i] > max) max = nums[i];
  }
  const rawSpan = max - min;
  const span = rawSpan > 0 ? rawSpan : 1;
  const step = span / bucketCount;
  const counts = new Array(bucketCount).fill(0);
  for (let i = 0; i < nums.length; i += 1) {
    const rawIdx = Math.floor((nums[i] - min) / step);
    const idx = Math.max(0, Math.min(bucketCount - 1, rawIdx));
    counts[idx] += 1;
  }
  const fmtEdge = (v) => (rawSpan > 0 && rawSpan < bucketCount ? String(Number(v.toFixed(2))) : String(Math.round(v)));
  const items = [];
  for (let idx = 0; idx < counts.length; idx += 1) {
    const lo = fmtEdge(min + idx * step);
    const hi = fmtEdge(min + (idx + 1) * step);
    items.push({ label: `${lo}..${hi}${unit}`, value: counts[idx] });
  }
  return renderBarChart(title, items, { width: (options && options.width) || 68, labelWidth: 16 });
}

// renders a 2D thermal heatmap grid (rows = subsystems/lanes, cols = time buckets)
function renderHeatmapGrid(title, matrix = [], options = {}) {
  const w = clampFinite(options && options.width, 36, 120, 74);
  const labelW = clampFinite(options && options.labelWidth, 6, 22, 14);
  const ascii = process.env.HHR_ASCII === '1';
  const glyphs = ascii ? ['.', ':', '+', '*', '#'] : [' ', '░', '▒', '▓', '█'];
  const rows = Array.isArray(matrix) ? matrix : [];
  let globalMax = Number(options && options.maxValue) || 0;
  // scan whole 2d matrix for max so every row shares the same color scale
  if (globalMax <= 0) {
    for (let r = 0; r < rows.length; r += 1) {
      const cells = Array.isArray(rows[r] && rows[r].values) ? rows[r].values : [];
      for (let c = 0; c < cells.length; c += 1) {
        const v = Number(cells[c]);
        if (Number.isFinite(v) && v > globalMax) globalMax = v;
      }
    }
    if (globalMax <= 0) globalMax = 1;
  }
  const cellBudget = Math.max(6, w - labelW - 8);
  const out = [paintAnsi('\x1b[1;38;5;255m', '\x1b[22;39m', String(title || 'Activity Heatmap'))];
  if (rows.length === 0) {
    out.push(paintAnsi('\x1b[2m', '\x1b[22m', '  (empty heatmap)'));
    return out;
  }
  for (let r = 0; r < rows.length; r += 1) {
    const rowObj = rows[r] || {};
    const lbl = fit(clip(String(rowObj.label || `row-${r}`), labelW), labelW);
    const vals = Array.isArray(rowObj.values) ? rowObj.values : [];
    // downsample row values to fit cellBudget without blowing up terminal width
    let strip = '';
    for (let c = 0; c < cellBudget; c += 1) {
      const srcIdx = vals.length <= cellBudget ? c : Math.floor((c * vals.length) / cellBudget);
      const raw = srcIdx < vals.length ? Number(vals[srcIdx]) || 0 : 0;
      const ratio = Math.max(0, Math.min(1, raw / globalMax));
      const gIdx = Math.max(0, Math.min(glyphs.length - 1, Math.round(ratio * (glyphs.length - 1))));
      const cIdx = Math.max(0, Math.min(THERMAL_COLORS.length - 1, Math.round(ratio * (THERMAL_COLORS.length - 1))));
      strip += paintAnsi(`\x1b[38;5;${THERMAL_COLORS[cIdx]}m`, '\x1b[39m', glyphs[gIdx]);
    }
    let peakVal = 0;
    for (let vIdx = 0; vIdx < vals.length; vIdx += 1) {
      const nv = Number(vals[vIdx]) || 0;
      if (vIdx === 0 || nv > peakVal) peakVal = nv;
    }
    const peak = vals.length ? Math.round(peakVal) : 0;
    const wall = ascii ? '|' : '│';
    out.push(`  ${paintAnsi('\x1b[38;5;250m', '\x1b[39m', lbl)} ${wall}${strip}${wall} ${paintAnsi('\x1b[2m', '\x1b[22m', `pk:${peak}`)}`);
  }
  return out;
}

// renders a single horizontal flame-bar row for latency/memory breakdown (name + segmented bar + pct)
function renderLatencyFlameRow(label, valueMs, totalMs, options = {}) {
  const w = clampFinite(options && options.width, 32, 120, 70);
  const labelW = clampFinite(options && options.labelWidth, 8, 28, 18);
  const safeVal = Math.max(0, Number(valueMs) || 0);
  const safeTot = Math.max(1, Number(totalMs) || 1);
  const pct = Math.max(0, Math.min(100, (safeVal / safeTot) * 100));
  const barW = Math.max(8, w - labelW - 18);
  const filled = Math.max(0, Math.min(barW, Math.round((pct / 100) * barW)));
  const ascii = process.env.HHR_ASCII === '1';
  const fillChar = ascii ? '=' : '▰';
  const emptyChar = ascii ? '-' : '▱';
  // pick flame color based on share of total budget
  const color = pct >= 50 ? '\x1b[38;5;196m' : pct >= 25 ? '\x1b[38;5;208m' : pct >= 10 ? '\x1b[38;5;220m' : '\x1b[38;5;78m';
  const bar = paintAnsi(color, '\x1b[39m', fillChar.repeat(filled)) + paintAnsi('\x1b[38;5;238m', '\x1b[39m', emptyChar.repeat(Math.max(0, barW - filled)));
  const lbl = fit(clip(String(label || ''), labelW), labelW);
  const statsTxt = `${Math.round(safeVal)}ms (${pct.toFixed(1)}%)`;
  return `${lbl} ${bar} ${fit(statsTxt, 15)}`;
}

// renders a multi-column key-value grid box with auto-wrapping and truncation protection
function renderKvGridBox(title, pairs = [], options = {}) {
  const w = clampFinite(options && options.width, 36, 120, 76);
  const cols = clampFinite(options && options.columns, 1, 4, 2);
  const inner = w - 4;
  const ascii = process.env.HHR_ASCII === '1';
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };
  const borderCol = (s) => paintAnsi('\x1b[38;5;240m', '\x1b[39m', s);
  const list = Array.isArray(pairs) ? pairs : [];
  const maxColsFit = Math.max(1, Math.floor((inner + 2) / 14));
  const effCols = Math.min(cols, maxColsFit);
  const colW = Math.max(12, Math.floor((inner - (effCols - 1) * 2) / effCols));
  const safeTitle = clip(String(title || 'Metrics'), Math.max(6, inner - 4));
  const topFill = Math.max(1, w - visibleWidth(safeTitle) - 5);
  const lines = [borderCol(`${b.tl}${b.h} `) + paintAnsi('\x1b[1;38;5;141m', '\x1b[22;39m', safeTitle) + borderCol(` ${b.h.repeat(topFill)}${b.tr}`)];
  if (list.length === 0) {
    lines.push(`${borderCol(b.v)} ${fit(paintAnsi('\x1b[2m', '\x1b[22m', '(no entries)'), inner)} ${borderCol(b.v)}`);
  } else {
    for (let i = 0; i < list.length; i += effCols) {
      const cells = [];
      for (let c = 0; c < effCols; c += 1) {
        const entry = list[i + c];
        if (!entry) {
          cells.push(' '.repeat(colW));
          continue;
        }
        const k = String(entry.key || entry.k || '');
        const v = String(entry.value ?? entry.v ?? '');
        const tone = entry.tone === 'ok' ? '\x1b[38;5;114m' : entry.tone === 'warn' ? '\x1b[38;5;214m' : entry.tone === 'err' ? '\x1b[38;5;196m' : '\x1b[38;5;255m';
        const kW = Math.min(Math.floor(colW * 0.48), Math.max(4, visibleWidth(k) + 1));
        const vW = Math.max(4, colW - kW - 1);
        const kPart = paintAnsi('\x1b[38;5;245m', '\x1b[39m', fit(clip(k, kW), kW));
        const vPart = paintAnsi(tone, '\x1b[39m', fit(clip(v, vW), vW));
        cells.push(`${kPart} ${vPart}`);
      }
      const rowBody = clipPreserveSurface(cells.join('  '), inner);
      const rowPad = ' '.repeat(Math.max(0, inner - visibleWidth(rowBody)));
      lines.push(`${borderCol(b.v)} ${rowBody}${rowPad} ${borderCol(b.v)}`);
    }
  }
  lines.push(borderCol(`${b.bl}${b.h.repeat(Math.max(2, w - 2))}${b.br}`));
  return lines;
}

// renders horizontal pill badges that wrap cleanly across available terminal width
function renderStatusBadgeStrip(badges = [], maxWidth = 76) {
  const w = clampFinite(maxWidth, 24, 140, 76);
  const list = Array.isArray(badges) ? badges : [];
  if (list.length === 0) return [''];
  const rows = [];
  let cur = '';
  for (let i = 0; i < list.length; i += 1) {
    const b = list[i] || {};
    const label = String(b.label || b.text || '').trim();
    if (!label) continue;
    // map semantic status tones to dark-mode pill backgrounds
    const bg = b.tone === 'ok'
      ? '\x1b[48;5;22;38;5;120m'
      : b.tone === 'warn'
        ? '\x1b[48;5;58;38;5;221m'
        : b.tone === 'err'
          ? '\x1b[48;5;52;38;5;210m'
          : b.tone === 'accent'
            ? '\x1b[48;5;54;38;5;183m'
            : '\x1b[48;5;237;38;5;252m';
    const safeLabel = clip(label, Math.max(1, w - 2));
    // use fg/bg-scoped reset \x1b[39;49m instead of \x1b[0m so enclosing modal/panel surfaces stay intact
    const pill = isNoColor() ? `[${safeLabel}]` : `${bg} ${safeLabel} \x1b[39;49m`;
    const next = cur ? `${cur} ${pill}` : pill;
    if (visibleWidth(next) > w && cur) {
      rows.push(cur);
      cur = pill;
    } else {
      cur = next;
    }
  }
  if (cur) rows.push(cur);
  return rows.length ? rows : [''];
}

// compact progress ring + percentage label for inline status bars
function renderProgressRingAscii(ratio, label = '') {
  const r = clampFinite(ratio, 0, 1, 0);
  const glyphs = process.env.HHR_ASCII === '1' ? RING_ASCII : RING_UNICODE;
  const idx = Math.max(0, Math.min(glyphs.length - 1, Math.round(r * (glyphs.length - 1))));
  const color = r >= 0.9 ? '\x1b[38;5;114m' : r >= 0.5 ? '\x1b[38;5;75m' : '\x1b[38;5;214m';
  const ring = paintAnsi(color, '\x1b[39m', glyphs[idx]);
  const pct = `${Math.round(r * 100)}%`;
  return label ? `${ring} ${pct} ${label}` : `${ring} ${pct}`;
}

// renders a compact +add/-del diff pill with proportional +/- blocks
function renderDiffStatPill(added, deleted, barSlots = 5) {
  const addN = Math.max(0, Math.floor(Number(added) || 0));
  const delN = Math.max(0, Math.floor(Number(deleted) || 0));
  const total = addN + delN;
  const slots = clampFinite(barSlots, 3, 12, 5);
  const block = process.env.HHR_ASCII === '1' ? '#' : '▪';
  let addBlocks = 0;
  let delBlocks = 0;
  if (total > 0) {
    addBlocks = addN > 0 ? Math.max(1, Math.round((addN / total) * slots)) : 0;
    delBlocks = delN > 0 ? Math.max(1, slots - addBlocks) : 0;
    // clamp total blocks so we never overflow slots by 1 due to rounding
    if (addBlocks + delBlocks > slots) {
      if (addBlocks > delBlocks) addBlocks -= 1;
      else delBlocks -= 1;
    }
  }
  const emptyBlocks = Math.max(0, slots - addBlocks - delBlocks);
  const addTxt = paintAnsi('\x1b[38;5;114m', '\x1b[39m', `+${addN}`);
  const delTxt = paintAnsi('\x1b[38;5;203m', '\x1b[39m', `-${delN}`);
  const blocks = paintAnsi('\x1b[38;5;114m', '\x1b[39m', block.repeat(addBlocks))
    + paintAnsi('\x1b[38;5;203m', '\x1b[39m', block.repeat(delBlocks))
    + paintAnsi('\x1b[38;5;239m', '\x1b[39m', block.repeat(emptyBlocks));
  return `${addTxt} ${delTxt} ${blocks}`;
}

// renders a braille sub-cell dual-series waveform (series A vs series B)
function renderBrailleWaveform(seriesA = [], seriesB = [], width = 40) {
  const w = clampFinite(width, 8, 120, 40);
  const a = Array.isArray(seriesA) ? seriesA : [];
  const b = Array.isArray(seriesB) ? seriesB : [];
  let maxV = 1;
  // scan both series so they share a normalized Y axis
  for (let i = 0; i < a.length; i += 1) {
    const v = Number(a[i]);
    if (Number.isFinite(v) && v > maxV) maxV = v;
  }
  for (let i = 0; i < b.length; i += 1) {
    const v = Number(b[i]);
    if (Number.isFinite(v) && v > maxV) maxV = v;
  }
  const ascii = process.env.HHR_ASCII === '1';
  let out = '';
  for (let col = 0; col < w; col += 1) {
    const idxA = a.length ? Math.min(a.length - 1, Math.floor((col * a.length) / w)) : 0;
    const idxB = b.length ? Math.min(b.length - 1, Math.floor((col * b.length) / w)) : 0;
    const normA = a.length ? clampFinite((Number(a[idxA]) || 0) / maxV, 0, 1, 0) : 0;
    const normB = b.length ? clampFinite((Number(b[idxB]) || 0) / maxV, 0, 1, 0) : 0;
    if (ascii) {
      const lvl = Math.round(((normA + normB) * 0.5) * (SPARK_ASCII.length - 1));
      out += SPARK_ASCII[lvl];
    } else {
      const qA = Math.min(4, Math.round(normA * 4));
      const qB = Math.min(4, Math.round(normB * 4));
      const bIdx = Math.min(BRAILLE_RAMP.length - 1, qA * 5 + qB);
      out += paintAnsi('\x1b[38;5;141m', '\x1b[39m', BRAILLE_RAMP[bIdx]);
    }
  }
  return out;
}

// renders a multi-line split-pane comparison header with active focus highlight
function renderSplitPaneHeader(leftTitle, rightTitle, totalWidth, activeSide = 'left') {
  const w = clampFinite(totalWidth, 32, 160, 80);
  const half = Math.max(12, Math.floor((w - 3) / 2));
  const ascii = process.env.HHR_ASCII === '1';
  const sep = ascii ? '|' : '│';
  const lActive = activeSide === 'left';
  const rActive = activeSide === 'right';
  const activeGlyph = ascii ? '* ' : '● ';
  const idleGlyph = ascii ? 'o ' : '○ ';
  const lBadge = lActive ? paintAnsi('\x1b[1;38;5;209m', '\x1b[22;39m', activeGlyph) : paintAnsi('\x1b[2m', '\x1b[22m', idleGlyph);
  const rBadge = rActive ? paintAnsi('\x1b[1;38;5;209m', '\x1b[22;39m', activeGlyph) : paintAnsi('\x1b[2m', '\x1b[22m', idleGlyph);
  const lText = lBadge + fit(clip(String(leftTitle || 'Left'), half - 3), half - 3);
  const rText = rBadge + fit(clip(String(rightTitle || 'Right'), half - 3), half - 3);
  const ruleChar = ascii ? '-' : '─';
  const lRule = paintAnsi(lActive ? '\x1b[38;5;209m' : '\x1b[38;5;239m', '\x1b[39m', ruleChar.repeat(half));
  const rRule = paintAnsi(rActive ? '\x1b[38;5;209m' : '\x1b[38;5;239m', '\x1b[39m', ruleChar.repeat(Math.max(8, w - half - 3)));
  return [
    `${lText} ${paintAnsi('\x1b[38;5;240m', '\x1b[39m', sep)} ${rText}`,
    `${lRule} ${paintAnsi('\x1b[38;5;240m', '\x1b[39m', ascii ? '+' : '┼')} ${rRule}`,
  ];
}

// builds a visual tree diagram from flat { id, parentId, label, status } nodes
function renderDependencyTree(nodes = [], options = {}) {
  const list = Array.isArray(nodes) ? nodes : [];
  const w = clampFinite(options && options.width, 32, 120, 72);
  if (list.length === 0) return [paintAnsi('\x1b[2m', '\x1b[22m', '(no tree nodes)')];
  const byParent = new Map();
  // group children by parentId so we can walk depth-first without O(n^2) scans
  for (let i = 0; i < list.length; i += 1) {
    const n = list[i] || {};
    const pid = n.parentId == null ? '__ROOT__' : String(n.parentId);
    if (!byParent.has(pid)) byParent.set(pid, []);
    byParent.get(pid).push(n);
  }
  const ascii = process.env.HHR_ASCII === '1';
  const branchMid = ascii ? '|- ' : '├─ ';
  const branchEnd = ascii ? '`- ' : '└─ ';
  const trunk = ascii ? '|  ' : '│  ';
  const out = [];
  const visited = new Set();
  // iterative DFS stack to avoid blowing recursion limit on stupidly deep graphs
  const stack = [];
  const roots = byParent.get('__ROOT__') || [];
  for (let i = roots.length - 1; i >= 0; i -= 1) {
    stack.push({ node: roots[i], prefix: '', isLast: i === roots.length - 1, depth: 0 });
  }
  while (stack.length > 0) {
    const cur = stack.pop();
    const node = cur.node || {};
    const id = String(node.id || cur.depth);
    if (visited.has(id)) continue;
    visited.add(id);
    const conn = cur.depth === 0 ? '' : (cur.isLast ? branchEnd : branchMid);
    const st = node.status === 'ok' ? paintAnsi('\x1b[38;5;114m', '\x1b[39m', ascii ? '+' : '✓')
      : node.status === 'err' ? paintAnsi('\x1b[38;5;196m', '\x1b[39m', ascii ? 'x' : '✗')
        : node.status === 'run' ? paintAnsi('\x1b[38;5;214m', '\x1b[39m', ascii ? '*' : '◉')
          : paintAnsi('\x1b[2m', '\x1b[22m', ascii ? '-' : '·');
    const line = `${paintAnsi('\x1b[38;5;240m', '\x1b[39m', cur.prefix + conn)}${st} ${String(node.label || id)}`;
    out.push(clipPreserveSurface(line, w));
    const kids = byParent.get(id) || [];
    const nextPrefix = cur.depth === 0 ? '' : cur.prefix + (cur.isLast ? '   ' : trunk);
    for (let k = kids.length - 1; k >= 0; k -= 1) {
      stack.push({ node: kids[k], prefix: nextPrefix, isLast: k === kids.length - 1, depth: cur.depth + 1 });
    }
  }
  return out;
}

// strips ansi safely and wraps a long log line to fixed width without breaking words mid-token if avoidable
function wrapAnsiParagraph(text, maxWidth = 72) {
  const w = clampFinite(maxWidth, 16, 160, 72);
  const rawLines = String(text == null ? '' : text).split(/\r?\n/);
  const out = [];
  for (let r = 0; r < rawLines.length; r += 1) {
    const plain = stripAnsi(rawLines[r]);
    if (plain.length <= w) {
      out.push(rawLines[r]);
      continue;
    }
    let cursor = 0;
    while (cursor < plain.length) {
      let end = Math.min(plain.length, cursor + w);
      if (end < plain.length) {
        const spaceIdx = plain.lastIndexOf(' ', end);
        if (spaceIdx > cursor + Math.floor(w * 0.4)) end = spaceIdx;
      }
      out.push(plain.slice(cursor, end).trimEnd());
      cursor = end;
      while (cursor < plain.length && plain[cursor] === ' ') cursor += 1;
    }
  }
  return out;
}

// wrap plain words strictly within maxCols using terminal cell width
function wrapTextCells(text, maxCols) {
  const limit = Math.max(4, Math.floor(Number(maxCols) || 40));
  const paras = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  for (const para of paras) {
    const clean = stripAnsi(para).trimEnd();
    if (!clean) {
      out.push('');
      continue;
    }
    const parts = clean.split(/(\s+)/);
    let line = '';
    for (const part of parts) {
      if (!part) continue;
      if (visibleWidth(line + part) <= limit) {
        line += part;
      } else {
        if (line.trimEnd()) out.push(line.trimEnd());
        const trimmed = part.trimStart();
        line = visibleWidth(trimmed) <= limit ? trimmed : clip(trimmed, limit);
      }
    }
    if (line.trimEnd()) out.push(line.trimEnd());
  }
  return out.length ? out : [''];
}

// glamour/lipgloss-inspired markdown pipe table renderer with column alignment and proportional budgeting
function renderMarkdownTable(headers = [], rows = [], options = {}) {
  const w = clampFinite(options && options.width, 20, 160, 76);
  const ascii = isAsciiMode();
  const b = ascii
    ? { tl: '+', tm: '+', tr: '+', ml: '+', mm: '+', mr: '+', bl: '+', bm: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tm: '┬', tr: '╮', ml: '├', mm: '┼', mr: '┤', bl: '╰', bm: '┴', br: '╯', h: '─', v: '│' };
  const safeHeaders = Array.isArray(headers) && headers.length ? headers.map((h) => String(h == null ? '' : h).trim()) : ['Col'];
  const colCount = safeHeaders.length;
  const safeRows = (Array.isArray(rows) ? rows : []).map((r) => (Array.isArray(r) ? r : []));
  const alignments = Array.isArray(options && options.alignments) ? options.alignments : [];
  const fmtCell = typeof (options && options.formatCell) === 'function' ? options.formatCell : (t) => t;

  // measure natural widths per column
  const natural = safeHeaders.map((h) => Math.max(3, visibleWidth(fmtCell(h))));
  for (const row of safeRows) {
    for (let c = 0; c < colCount; c += 1) {
      const txt = fmtCell(String(row[c] == null ? '' : row[c]).trim());
      natural[c] = Math.max(natural[c], visibleWidth(txt));
    }
  }
  // total box overhead = 1 + colCount * 3 (space + content + space + v)
  const overhead = 1 + colCount * 3;
  const contentBudget = Math.max(colCount, w - overhead);
  const totalNat = natural.reduce((a, bVal) => a + bVal, 0);
  const colWidths = natural.slice();
  if (totalNat > contentBudget) {
    const minCol = contentBudget >= colCount * 3 ? 3 : 1;
    let remaining = contentBudget;
    for (let c = 0; c < colCount; c += 1) {
      const share = Math.max(minCol, Math.floor((natural[c] / totalNat) * contentBudget));
      colWidths[c] = share;
      remaining -= share;
    }
    let idx = 0;
    while (remaining > 0) {
      colWidths[idx % colCount] += 1;
      remaining -= 1;
      idx += 1;
    }
    while (remaining < 0) {
      let shrunk = false;
      for (let c = 0; c < colCount && remaining < 0; c += 1) {
        if (colWidths[c] > minCol) { colWidths[c] -= 1; remaining += 1; shrunk = true; }
      }
      if (!shrunk) break;
    }
  }

  const borderPaint = (s) => paintAnsi('\x1b[38;5;240m', '\x1b[39m', s);
  const makeRule = (l, m, r) => borderPaint(l + colWidths.map((cw) => b.h.repeat(cw + 2)).join(m) + r);
  const alignCell = (styled, cw, align) => {
    const clipped = clipPreserveSurface(styled, cw);
    const vis = visibleWidth(clipped);
    const pad = Math.max(0, cw - vis);
    if (align === 'right') return `${' '.repeat(pad)}${clipped}`;
    if (align === 'center') {
      const leftPad = Math.floor(pad / 2);
      return `${' '.repeat(leftPad)}${clipped}${' '.repeat(pad - leftPad)}`;
    }
    return `${clipped}${' '.repeat(pad)}`;
  };
  const makeRow = (cells, isHeader = false) => {
    const parts = [];
    for (let c = 0; c < colCount; c += 1) {
      const rawCell = String(cells[c] == null ? '' : cells[c]).trim();
      const styled = isHeader
        ? paintAnsi('\x1b[1;38;5;75m', '\x1b[22;39m', rawCell)
        : fmtCell(rawCell);
      parts.push(` ${alignCell(styled, colWidths[c], alignments[c] || 'left')} `);
    }
    return borderPaint(b.v) + parts.join(borderPaint(b.v)) + borderPaint(b.v);
  };

  const out = [makeRule(b.tl, b.tm, b.tr), makeRow(safeHeaders, true), makeRule(b.ml, b.mm, b.mr)];
  if (safeRows.length === 0) {
    const emptyInner = colWidths.reduce((a, bVal) => a + bVal + 3, -1);
    out.push(`${borderPaint(b.v)}${fit(paintAnsi('\x1b[2m', '\x1b[22m', ' (empty)'), emptyInner)}${borderPaint(b.v)}`);
  } else {
    for (const row of safeRows) out.push(makeRow(row, false));
  }
  out.push(makeRule(b.bl, b.bm, b.br));
  return out;
}

// GitHub/glamour-style left-rail callout box ([!NOTE], [!TIP], [!IMPORTANT], [!WARNING], [!CAUTION])
function renderCalloutBox(kind = 'note', bodyLines = [], options = {}) {
  const w = clampFinite(options && options.width, 20, 140, 76);
  const ascii = isAsciiMode();
  const rail = ascii ? '|' : '▎';
  const k = String(kind || 'note').toLowerCase();
  const palette = {
    note: { color: '\x1b[38;5;75m', glyph: ascii ? '[i]' : 'ℹ', label: 'NOTE' },
    tip: { color: '\x1b[38;5;114m', glyph: ascii ? '[*]' : '✦', label: 'TIP' },
    important: { color: '\x1b[38;5;141m', glyph: ascii ? '[!]' : '◆', label: 'IMPORTANT' },
    warning: { color: '\x1b[38;5;214m', glyph: ascii ? '/!\\' : '▲', label: 'WARNING' },
    caution: { color: '\x1b[38;5;203m', glyph: ascii ? '[X]' : '✖', label: 'CAUTION' },
  };
  const spec = palette[k] || palette.note;
  const railStyled = paintAnsi(spec.color, '\x1b[39m', rail);
  const titleText = String((options && options.title) || `${spec.glyph} ${spec.label}`);
  const out = [`${railStyled} ${paintAnsi(`\x1b[1m${spec.color}`, '\x1b[22;39m', clip(titleText, Math.max(4, w - 3)))}`];
  const rawBody = Array.isArray(bodyLines) ? bodyLines.join('\n') : String(bodyLines || '');
  const fmt = typeof (options && options.formatLine) === 'function' ? options.formatLine : (t) => t;
  const innerW = Math.max(8, w - 3);
  for (const wrapped of wrapTextCells(rawBody, innerW)) {
    out.push(`${railStyled} ${fmt(wrapped)}`);
  }
  return out;
}

// opencode/lipgloss-inspired compact notification toast banner
function renderToastBanner(message, options = {}) {
  const w = clampFinite(options && options.width, 24, 120, 56);
  const inner = w - 4;
  const ascii = isAsciiMode();
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };
  const tone = String((options && options.tone) || 'info').toLowerCase();
  const toneMap = {
    ok: { fg: '\x1b[38;5;114m', glyph: ascii ? '+' : '✓', title: 'OK' },
    warn: { fg: '\x1b[38;5;214m', glyph: ascii ? '!' : '▲', title: 'WARN' },
    err: { fg: '\x1b[38;5;203m', glyph: ascii ? 'x' : '✗', title: 'ERROR' },
    info: { fg: '\x1b[38;5;75m', glyph: ascii ? 'i' : 'ℹ', title: 'INFO' },
  };
  const spec = toneMap[tone] || toneMap.info;
  const titleLabel = ` ${spec.glyph} ${String((options && options.title) || spec.title)} `;
  const noColor = isNoColor();
  const surfaceBg = '\x1b[48;5;235m';
  const borderPaint = (s) => paintAnsi(spec.fg, '\x1b[39m', s);
  const { wrapBg, fillRow } = createSurfaceRowFormatter({ inner, borderChar: b.v, borderPaint, surfaceBg, noColor });
  const lines = [
    wrapBg(renderModalTopBorder(w, b, titleLabel, borderPaint, (t) => paintAnsi(`\x1b[1m${spec.fg}`, '\x1b[22;39m', t))),
  ];
  for (const row of wrapTextCells(String(message || ''), inner).slice(0, 4)) {
    lines.push(fillRow(paintAnsi('\x1b[38;5;254m', '\x1b[39m', row)));
  }
  if (options && options.dismissHint) {
    lines.push(fillRow(paintAnsi('\x1b[2m', '\x1b[22m', clip(String(options.dismissHint), inner))));
  }
  lines.push(wrapBg(borderPaint(`${b.bl}${b.h.repeat(Math.max(2, w - 2))}${b.br}`)));
  return lines;
}

// bubbles/help-inspired compact keybinding hint strip bounded cleanly to maxWidth
function renderKeyHintBar(bindings = [], maxWidth = 76, options = {}) {
  const w = clampFinite(maxWidth, 12, 160, 76);
  const ascii = isAsciiMode();
  const sep = ` ${ascii ? '|' : '·'} `;
  const list = Array.isArray(bindings) ? bindings : [];
  const parts = [];
  let used = 0;
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item) continue;
    const keyTxt = String(item.key || '');
    const lblTxt = String(item.label || '');
    const plain = lblTxt ? `${keyTxt} ${lblTxt}` : keyTxt;
    if (!plain) continue;
    const addW = visibleWidth(plain) + (parts.length ? visibleWidth(sep) : 0);
    if (parts.length && used + addW > w) break;
    const styled = lblTxt
      ? `${paintAnsi('\x1b[1;38;5;209m', '\x1b[22;39m', keyTxt)} ${paintAnsi('\x1b[2m', '\x1b[22m', lblTxt)}`
      : paintAnsi('\x1b[2m', '\x1b[22m', keyTxt);
    parts.push(styled);
    used += addW;
  }
  const joined = parts.join(paintAnsi('\x1b[2m', '\x1b[22m', sep));
  if (options && options.pad) {
    const gap = Math.max(0, w - visibleWidth(joined));
    return `${joined}${' '.repeat(gap)}`;
  }
  return clipPreserveSurface(joined, w);
}

module.exports = {
  renderSparkline,
  renderSparklineCard,
  renderBarChart,
  renderHistogram,
  renderHeatmapGrid,
  renderLatencyFlameRow,
  renderKvGridBox,
  renderStatusBadgeStrip,
  renderProgressRingAscii,
  renderDiffStatPill,
  renderBrailleWaveform,
  renderSplitPaneHeader,
  renderDependencyTree,
  wrapAnsiParagraph,
  computeNumericStats,
  clampFinite,
  paintAnsi,
  isNoColor,
  isAsciiMode,
  clipPreserveSurface,
  restoreSurfaceAfterReset,
  renderModalTopBorder,
  formatScrolledInputValue,
  createSurfaceRowFormatter,
  computeScrollbarThumb,
  findFuzzyMatchIndices,
  highlightQueryMatches,
  renderMarkdownTable,
  renderCalloutBox,
  renderToastBanner,
  renderKeyHintBar,
};
