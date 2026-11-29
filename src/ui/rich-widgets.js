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

// helper that wraps ansi codes only when NO_COLOR isn't screaming at us
function paintAnsi(openSeq, closeSeq, rawText) {
  const safe = rawText == null ? '' : String(rawText);
  // bail out early if user hates colors or stdout is piped into a toaster
  if (process.env.NO_COLOR) return safe;
  try {
    return `${openSeq}${safe}${closeSeq}`;
  } catch (_) {
    // if string coercion somehow implodes just return empty string and pray
    return '';
  }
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
  const palette = process.env.HHR_ASCII === '1' ? SPARK_ASCII : SPARK_BLOCKS;
  const colorize = Boolean(options && options.colorize && !process.env.NO_COLOR);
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
    const clipped = visibleWidth(txt) > inner ? clip(txt, inner) : txt;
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
  const span = Math.max(1, max - min);
  const step = span / bucketCount;
  const counts = new Array(bucketCount).fill(0);
  for (let i = 0; i < nums.length; i += 1) {
    const rawIdx = Math.floor((nums[i] - min) / step);
    const idx = Math.max(0, Math.min(bucketCount - 1, rawIdx));
    counts[idx] += 1;
  }
  const items = [];
  for (let idx = 0; idx < counts.length; idx += 1) {
    const lo = Math.round(min + idx * step);
    const hi = Math.round(min + (idx + 1) * step);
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
    const peak = vals.length ? Math.round(Math.max(...vals.map((x) => Number(x) || 0))) : 0;
    out.push(`  ${paintAnsi('\x1b[38;5;250m', '\x1b[39m', lbl)} │${strip}│ ${paintAnsi('\x1b[2m', '\x1b[22m', `pk:${peak}`)}`);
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
  const colW = Math.max(12, Math.floor((inner - (cols - 1) * 2) / cols));
  const safeTitle = clip(String(title || 'Metrics'), Math.max(6, inner - 4));
  const topFill = Math.max(1, w - visibleWidth(safeTitle) - 5);
  const lines = [borderCol(`${b.tl}${b.h} `) + paintAnsi('\x1b[1;38;5;141m', '\x1b[22;39m', safeTitle) + borderCol(` ${b.h.repeat(topFill)}${b.tr}`)];
  if (list.length === 0) {
    lines.push(`${borderCol(b.v)} ${fit(paintAnsi('\x1b[2m', '\x1b[22m', '(no entries)'), inner)} ${borderCol(b.v)}`);
  } else {
    for (let i = 0; i < list.length; i += cols) {
      const cells = [];
      for (let c = 0; c < cols; c += 1) {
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
      const rowBody = fit(cells.join('  '), inner);
      lines.push(`${borderCol(b.v)} ${rowBody} ${borderCol(b.v)}`);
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
    const pill = process.env.NO_COLOR ? `[${label}]` : `${bg} ${label} \x1b[0m`;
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
  const lBadge = lActive ? paintAnsi('\x1b[1;38;5;209m', '\x1b[22;39m', '● ') : paintAnsi('\x1b[2m', '\x1b[22m', '○ ');
  const rBadge = rActive ? paintAnsi('\x1b[1;38;5;209m', '\x1b[22;39m', '● ') : paintAnsi('\x1b[2m', '\x1b[22m', '○ ');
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
    const st = node.status === 'ok' ? paintAnsi('\x1b[38;5;114m', '\x1b[39m', '✓')
      : node.status === 'err' ? paintAnsi('\x1b[38;5;196m', '\x1b[39m', '✗')
        : node.status === 'run' ? paintAnsi('\x1b[38;5;214m', '\x1b[39m', '◉')
          : paintAnsi('\x1b[2m', '\x1b[22m', '·');
    const line = `${paintAnsi('\x1b[38;5;240m', '\x1b[39m', cur.prefix + conn)}${st} ${String(node.label || id)}`;
    out.push(clip(line, w));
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
};
