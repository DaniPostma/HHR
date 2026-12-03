'use strict';

// multi-lane animated terminal loader + smoothed ETA/rate estimator + fallback ASCII renderer
// NEVER touch module-level arrays EIGHTHS or BRAILLE or external progress bars snap violently
const { visibleWidth, clip, fit } = require('../ansi');

const EIGHTHS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉', '█'];
const BRAILLE = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const ASCII_SPINNER = ['|', '/', '-', '\\'];

// preset animation frame sequences so different TUI states (thinking, streaming, disk, net) read distinctly
const SPINNER_FAMILIES = {
  braille: BRAILLE,
  ascii: ASCII_SPINNER,
  arc: ['◜', '◠', '◝', '◞', '◡', '◟'],
  dots: ['⣾', '⣽', '⣻', '⢿', '⡿', '⣟', '⣯', '⣷'],
  pulse: ['·', '•', '●', '◉', '●', '•'],
  blocks: ['▖', '▘', '▝', '▗'],
  clock: ['◐', '◓', '◑', '◒'],
  bounce: ['⠁', '⠂', '⠄', '⠂'],
  radar: ['▹', '▸', '▪', '▫'],
  arrow: ['←', '↖', '↑', '↗', '→', '↘', '↓', '↙'],
  line: ['─', '\\', '|', '/'],
  diamond: ['◇', '◈', '◆', '◈'],
};

const SPARK_BLOCKS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
const ASCII_SPARK = ['.', '_', '-', '=', '^', '*', '#', '@'];

function isAscii() {
  return process.env.HHR_ASCII === '1';
}

function noColor() {
  return Boolean(process.env.NO_COLOR || process.env.HHR_NO_COLOR === '1');
}

function colorize(text, code) {
  const raw = String(text == null ? '' : text);
  if (noColor() || !code) return raw;
  return `\x1b[${code}m${raw}\x1b[0m`;
}

// truecolor RGB helper with fallback to 16-color codes when terminal lacks 24-bit color support
function colorizeRgb(text, r, g, b, fallbackCode = '36') {
  const raw = String(text == null ? '' : text);
  if (noColor()) return raw;
  const colorterm = String(process.env.COLORTERM || '').toLowerCase();
  if (colorterm.includes('truecolor') || colorterm.includes('24bit')) {
    const rr = Math.max(0, Math.min(255, Math.floor(Number(r) || 0)));
    const gg = Math.max(0, Math.min(255, Math.floor(Number(g) || 0)));
    const bb = Math.max(0, Math.min(255, Math.floor(Number(b) || 0)));
    return `\x1b[38;2;${rr};${gg};${bb}m${raw}\x1b[0m`;
  }
  return colorize(raw, fallbackCode);
}

// exact legacy contract kept verbatim for tests + status bar
function determinateBar(theme, width, ratio, label = '', detail = '') {
  const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
  const pct = `${Math.round(clamped * 100)}%`;
  const barWidth = Math.max(4, Math.floor((Number(width) || 24) - (label ? label.length + 1 : 0) - pct.length - (detail ? detail.length + 1 : 0) - 1));
  const filledExact = clamped * barWidth;
  const full = Math.floor(filledExact);
  const rem = Math.round((filledExact - full) * 8);

  let bar = '';
  if (isAscii()) {
    bar = '#'.repeat(full) + '-'.repeat(Math.max(0, barWidth - full));
  } else {
    bar = '█'.repeat(full);
    if (full < barWidth) {
      bar += rem > 0 ? EIGHTHS[rem] : ' ';
      bar += ' '.repeat(Math.max(0, barWidth - full - 1));
    }
  }

  const accentCode = clamped >= 0.85 ? '31' : clamped >= 0.6 ? '33' : '36';
  const styledBar = colorize(bar, accentCode);
  return [label, styledBar, pct, detail].filter(Boolean).join(' ');
}

// exact legacy indeterminate sweep bar
function indeterminateSweep(theme, width, frame = 0) {
  const w = Math.max(8, Math.floor(Number(width) || 24));
  const seg = Math.min(4, Math.max(2, Math.floor(w / 5)));
  const pos = Math.abs(Number(frame) || 0) % (w - seg + 1);
  const fillChar = isAscii() ? '=' : '━';
  const trackChar = isAscii() ? '-' : '─';
  const before = trackChar.repeat(pos);
  const active = colorize(fillChar.repeat(seg), '36');
  const after = trackChar.repeat(Math.max(0, w - pos - seg));
  return before + active + after;
}

function brailleSpinner(theme, frame = 0) {
  const idx = Math.abs(Number(frame) || 0);
  const ch = isAscii() ? ASCII_SPINNER[idx % ASCII_SPINNER.length] : BRAILLE[idx % BRAILLE.length];
  return colorize(ch, '36');
}

// ping-pong scanner sweep (KITT / Knight Rider bounce) so stalled turns look clearly alive without jitter
function bounceSweep(width, frame = 0, options = {}) {
  const w = Math.max(8, Math.floor(Number(width) || 24));
  const seg = Math.min(Math.max(2, Math.floor(Number(options.segmentWidth) || 4)), Math.max(2, w - 2));
  const travel = Math.max(1, w - seg);
  const period = travel * 2;
  const tick = Math.abs(Math.floor(Number(frame) || 0)) % period;
  const pos = tick <= travel ? tick : period - tick;
  const trackChar = isAscii() ? '-' : '─';
  const fillChar = isAscii() ? '#' : '━';
  const left = trackChar.repeat(pos);
  const mid = colorize(fillChar.repeat(seg), options.colorCode || '33');
  const right = trackChar.repeat(Math.max(0, w - pos - seg));
  return left + mid + right;
}

function namedSpinnerGlyph(familyName = 'braille', frame = 0, colorCode = '36') {
  const seq = isAscii()
    ? SPINNER_FAMILIES.ascii
    : (SPINNER_FAMILIES[String(familyName || 'braille').toLowerCase()] || BRAILLE);
  const idx = Math.abs(Math.floor(Number(frame) || 0)) % seq.length;
  return colorize(seq[idx], colorCode);
}

// strips ANSI/OSC codes safely and measures terminal display cells so padding never drifts on wide Unicode
function visibleCellCount(text) {
  return visibleWidth(String(text == null ? '' : text));
}

function padOrClipLoaderLine(text, targetWidth) {
  const raw = String(text == null ? '' : text);
  const width = Math.max(1, Math.floor(Number(targetWidth) || 20));
  const vis = visibleCellCount(raw);
  if (vis === width) return raw;
  if (vis < width) return raw + ' '.repeat(width - vis);

  // ANSI-preserving codepoint clip at exact terminal column boundary (never splits surrogate pairs)
  let out = '';
  let used = 0;
  let sawAnsi = false;
  const limit = Math.max(0, width - 1);
  for (let i = 0; i < raw.length && used < limit;) {
    if (raw[i] === '\x1b') {
      const m = raw.slice(i).match(/^\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/);
      if (m) {
        sawAnsi = true;
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    const cp = raw.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    const ch = raw.slice(i, i + step);
    const cw = visibleWidth(ch);
    if (used + cw > limit) break;
    out += ch;
    used += cw;
    i += step;
  }
  const padAfter = ' '.repeat(Math.max(0, limit - used));
  return out + '…' + padAfter + (sawAnsi && !noColor() ? '\x1b[39;49m' : '');
}

// smooth EWMA throughput & ETA estimator — prevents crazy ETA jumping from 2s to 99h on bursty network streams
class ThroughputEstimator {
  constructor(options = {}) {
    this.alpha = Number.isFinite(Number(options.alpha)) ? Math.max(0.05, Math.min(0.95, Number(options.alpha))) : 0.3;
    this.stallMs = Math.max(1000, Math.floor(Number(options.stallMs) || 12000));
    this.startedAt = Number(options.startedAt) || Date.now();
    this.lastAt = this.startedAt;
    this.lastUnits = 0;
    this.ewmaRate = 0;
    this.peakRate = 0;
    this.samples = [];
    this.maxSamples = 32;
  }

  record(currentUnits, totalUnits = null, nowMs = Date.now()) {
    const units = Math.max(0, Number(currentUnits) || 0);
    const now = Number(nowMs) || Date.now();
    const dtSec = Math.max(0.001, (now - this.lastAt) / 1000);
    const delta = Math.max(0, units - this.lastUnits);
    if (delta > 0) {
      const instRate = delta / dtSec;
      this.ewmaRate = this.ewmaRate <= 0 ? instRate : (this.alpha * instRate + (1 - this.alpha) * this.ewmaRate);
      if (this.ewmaRate > this.peakRate) this.peakRate = this.ewmaRate;
      this.samples.push(instRate);
      if (this.samples.length > this.maxSamples) this.samples.shift();
      this.lastUnits = units;
      this.lastAt = now;
    }
    const stalled = now - this.lastAt > this.stallMs;
    let etaMs = null;
    if (totalUnits != null && Number(totalUnits) > units && this.ewmaRate > 0) {
      etaMs = Math.min(99 * 3600 * 1000, Math.round(((Number(totalUnits) - units) / this.ewmaRate) * 1000));
    }
    return {
      units,
      ratePerSec: Number(this.ewmaRate.toFixed(2)),
      peakRatePerSec: Number(this.peakRate.toFixed(2)),
      etaMs,
      stalled,
      elapsedMs: Math.max(0, now - this.startedAt),
    };
  }

  sparkline(slots = 12) {
    const width = Math.max(3, Math.floor(Number(slots) || 12));
    if (!this.samples.length) return '';
    const slice = this.samples.slice(-width);
    let maxVal = 0;
    for (let i = 0; i < slice.length; i++) {
      if (slice[i] > maxVal) maxVal = slice[i];
    }
    const scale = maxVal > 0 ? maxVal : 1;
    const ramp = isAscii() ? ASCII_SPARK : SPARK_BLOCKS;
    let out = '';
    for (let i = 0; i < slice.length; i++) {
      const idx = Math.min(ramp.length - 1, Math.max(0, Math.floor((slice[i] / scale) * (ramp.length - 1))));
      out += ramp[idx];
    }
    return out;
  }
}

function formatDurationCompact(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return `${mins}m${String(secs).padStart(2, '0')}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h${String(mins % 60).padStart(2, '0')}m`;
}

function formatHumanBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// multi-lane concurrent progress tracker (downloads, multi-file sync, parallel subagents, swarm workers)
class MultiLaneLoader {
  constructor(options = {}) {
    this.lanes = new Map();
    this.order = [];
    this.title = String(options.title || 'Tasks');
    this.createdAt = Date.now();
  }

  upsertLane(id, state = {}) {
    const key = String(id || '');
    if (!key) return null;
    let lane = this.lanes.get(key);
    if (!lane) {
      lane = {
        id: key,
        label: String(state.label || key),
        status: String(state.status || 'running'),
        current: 0,
        total: state.total != null ? Number(state.total) : null,
        unit: String(state.unit || 'items'),
        family: String(state.family || 'braille'),
        detail: String(state.detail || ''),
        estimator: new ThroughputEstimator({ startedAt: Date.now() }),
        updatedAt: Date.now(),
      };
      this.lanes.set(key, lane);
      this.order.push(key);
    }
    if (state.label !== undefined) lane.label = String(state.label);
    if (state.status !== undefined) lane.status = String(state.status);
    if (state.total !== undefined) lane.total = state.total == null ? null : Math.max(0, Number(state.total) || 0);
    if (state.unit !== undefined) lane.unit = String(state.unit);
    if (state.detail !== undefined) lane.detail = String(state.detail);
    if (state.current !== undefined) {
      lane.current = Math.max(0, Number(state.current) || 0);
      lane.estimator.record(lane.current, lane.total);
    }
    lane.updatedAt = Date.now();
    return lane;
  }

  completeLane(id, detail = '') {
    const lane = this.lanes.get(String(id || ''));
    if (!lane) return false;
    lane.status = 'done';
    if (lane.total != null) lane.current = lane.total;
    if (detail) lane.detail = String(detail);
    lane.updatedAt = Date.now();
    return true;
  }

  failLane(id, reason = 'failed') {
    const lane = this.lanes.get(String(id || ''));
    if (!lane) return false;
    lane.status = 'failed';
    lane.detail = String(reason || 'failed');
    lane.updatedAt = Date.now();
    return true;
  }

  aggregateProgress() {
    let totalLanes = this.order.length;
    let doneLanes = 0;
    let failedLanes = 0;
    let runningLanes = 0;
    let unitDone = 0;
    let unitTotal = 0;
    let bounded = true;
    for (let i = 0; i < this.order.length; i++) {
      const lane = this.lanes.get(this.order[i]);
      if (!lane) continue;
      if (lane.status === 'done') doneLanes += 1;
      else if (lane.status === 'failed') failedLanes += 1;
      else runningLanes += 1;
      if (lane.total != null && lane.total > 0) {
        unitDone += Math.min(lane.total, lane.current);
        unitTotal += lane.total;
      } else {
        bounded = false;
      }
    }
    const ratio = bounded && unitTotal > 0 ? unitDone / unitTotal : (totalLanes > 0 ? (doneLanes + failedLanes) / totalLanes : 0);
    return { totalLanes, doneLanes, failedLanes, runningLanes, ratio: Math.max(0, Math.min(1, ratio)) };
  }

  render(width = 72, frame = 0, options = {}) {
    const w = Math.max(24, Math.floor(Number(width) || 72));
    const maxLanes = Math.max(1, Math.floor(Number(options.maxLanes) || 8));
    const agg = this.aggregateProgress();
    const lines = [];
    const headerBar = determinateBar(null, Math.max(12, w - 18), agg.ratio, this.title, `${agg.doneLanes}/${agg.totalLanes}`);
    lines.push(padOrClipLoaderLine(headerBar, w));

    const visibleIds = this.order.slice(0, maxLanes);
    for (let i = 0; i < visibleIds.length; i++) {
      const lane = this.lanes.get(visibleIds[i]);
      if (!lane) continue;
      let glyph = namedSpinnerGlyph(lane.family, frame + i, '36');
      if (lane.status === 'done') glyph = colorize(isAscii() ? 'OK' : '✓', '32');
      else if (lane.status === 'failed') glyph = colorize(isAscii() ? 'ERR' : '✗', '31');

      const metrics = lane.estimator.record(lane.current, lane.total, Date.now());
      const progressText = lane.total != null && lane.total > 0
        ? determinateBar(null, Math.max(12, Math.floor(w * 0.45)), Math.min(1, lane.current / lane.total), '', '')
        : bounceSweep(Math.max(10, Math.floor(w * 0.3)), frame + i);
      const etaLabel = lane.status === 'running' && metrics.etaMs != null ? ` eta ${formatDurationCompact(metrics.etaMs)}` : '';
      const detail = lane.detail ? ` · ${lane.detail}` : '';
      const labelCol = fit(clip(lane.label, 18), 18);
      const row = `${glyph} ${labelCol} ${progressText}${etaLabel}${detail}`;
      lines.push(padOrClipLoaderLine(row, w));
    }
    if (this.order.length > visibleIds.length) {
      lines.push(padOrClipLoaderLine(colorize(`... +${this.order.length - visibleIds.length} additional lane(s)`, '90'), w));
    }
    return lines;
  }
}

// renders multi-step execution phase progress bar with per-phase timing breakdown
class StepPhaseTimeline {
  constructor(steps = []) {
    this.steps = Array.isArray(steps)
      ? steps.map((s, i) => ({
          id: String((s && s.id) || `step_${i + 1}`),
          label: String((s && (s.label || s.title)) || `Step ${i + 1}`),
          status: String((s && s.status) || 'pending'),
          startedAt: null,
          finishedAt: null,
        }))
      : [];
  }

  markPhase(idOrIndex, status, nowMs = Date.now()) {
    const idx = typeof idOrIndex === 'number'
      ? idOrIndex
      : this.steps.findIndex((s) => s.id === String(idOrIndex));
    const item = this.steps[idx];
    if (!item) return false;
    const prev = item.status;
    item.status = String(status || 'pending');
    if (item.status === 'active' || item.status === 'running') {
      if (!item.startedAt) item.startedAt = nowMs;
    } else if (item.status === 'done' || item.status === 'failed' || item.status === 'skipped') {
      if (!item.startedAt) item.startedAt = nowMs;
      if (prev !== item.status) item.finishedAt = nowMs;
    }
    return true;
  }

  render(width = 68, frame = 0) {
    const w = Math.max(24, Math.floor(Number(width) || 68));
    const lines = [];
    let doneCount = 0;
    for (let i = 0; i < this.steps.length; i++) {
      const s = this.steps[i];
      if (s.status === 'done' || s.status === 'skipped') doneCount += 1;
    }
    const ratio = this.steps.length ? doneCount / this.steps.length : 0;
    lines.push(padOrClipLoaderLine(determinateBar(null, w, ratio, 'Phases', `${doneCount}/${this.steps.length}`), w));

    for (let i = 0; i < this.steps.length; i++) {
      const s = this.steps[i];
      let glyph = colorize(isAscii() ? 'o' : '○', '90');
      if (s.status === 'done') glyph = colorize(isAscii() ? '+' : '✓', '32');
      else if (s.status === 'failed') glyph = colorize(isAscii() ? 'x' : '✗', '31');
      else if (s.status === 'skipped') glyph = colorize('-', '90');
      else if (s.status === 'active' || s.status === 'running') glyph = namedSpinnerGlyph('arc', frame + i, '33');

      const durMs = s.startedAt ? ((s.finishedAt || Date.now()) - s.startedAt) : null;
      const durText = durMs != null ? ` (${formatDurationCompact(durMs)})` : '';
      lines.push(padOrClipLoaderLine(`  ${glyph} ${i + 1}. ${s.label}${durText}`, w));
    }
    return lines;
  }
}

// tracks byte/token burst rates + rolling window averages for smooth live streaming status bars
class BandwidthRateMeter {
  constructor(windowMs = 5000) {
    this.windowMs = Math.max(500, Math.floor(Number(windowMs) || 5000));
    this.events = [];
    this.totalBytes = 0;
    this.totalTokens = 0;
    this.startedAt = Date.now();
  }

  ingest(bytes = 0, tokens = 0, nowMs = Date.now()) {
    const b = Math.max(0, Number(bytes) || 0);
    const t = Math.max(0, Number(tokens) || 0);
    const now = Number(nowMs) || Date.now();
    this.totalBytes += b;
    this.totalTokens += t;
    this.events.push({ ts: now, bytes: b, tokens: t });
    const cutoff = now - this.windowMs;
    while (this.events.length && this.events[0].ts < cutoff) {
      this.events.shift();
    }
  }

  snapshot(nowMs = Date.now()) {
    const now = Number(nowMs) || Date.now();
    const cutoff = now - this.windowMs;
    let winBytes = 0;
    let winTokens = 0;
    let firstTs = now;
    for (let i = 0; i < this.events.length; i++) {
      if (this.events[i].ts < cutoff) continue;
      if (this.events[i].ts < firstTs) firstTs = this.events[i].ts;
      winBytes += this.events[i].bytes;
      winTokens += this.events[i].tokens;
    }
    const spanSec = Math.max(0.25, (now - firstTs) / 1000);
    return {
      totalBytes: this.totalBytes,
      totalTokens: this.totalTokens,
      bytesPerSec: Math.round(winBytes / spanSec),
      tokensPerSec: Number((winTokens / spanSec).toFixed(1)),
      humanTotal: formatHumanBytes(this.totalBytes),
      humanRate: `${formatHumanBytes(winBytes / spanSec)}/s`,
      elapsedMs: Math.max(0, now - this.startedAt),
    };
  }
}

// one-shot compact banner combining spinner family + text + determinate or bounce bar
function renderLoadingBanner(options = {}) {
  const width = Math.max(20, Math.floor(Number(options.width) || 64));
  const frame = Math.abs(Math.floor(Number(options.frame) || 0));
  const family = String(options.family || 'braille');
  const title = String(options.title || 'Working…');
  const ratio = options.ratio == null ? null : Math.max(0, Math.min(1, Number(options.ratio) || 0));
  const detail = String(options.detail || '');
  const glyph = namedSpinnerGlyph(family, frame, options.colorCode || '36');
  const barWidth = Math.max(8, Math.floor(width * 0.32));
  const bar = ratio != null
    ? determinateBar(null, barWidth, ratio, '', '')
    : bounceSweep(barWidth, frame);
  const full = `${glyph} ${title}  ${bar}${detail ? `  ${colorize(detail, '90')}` : ''}`;
  return padOrClipLoaderLine(full, width);
}

// probes current process/env terminal capabilities (unicode, truecolor, 256-color, dumb tty) safely with zero stdout I/O
function probeTerminalCapabilities(env = process.env, stdout = process.stdout) {
  const safeEnv = env && typeof env === 'object' ? env : {};
  const term = String(safeEnv.TERM || '').toLowerCase();
  const colorterm = String(safeEnv.COLORTERM || '').toLowerCase();
  const lang = String(safeEnv.LC_ALL || safeEnv.LC_CTYPE || safeEnv.LANG || '').toLowerCase();
  const asciiForced = safeEnv.HHR_ASCII === '1';
  const colorDisabled = Boolean(safeEnv.NO_COLOR || safeEnv.HHR_NO_COLOR === '1' || term === 'dumb');
  const truecolor = !colorDisabled && (colorterm.includes('truecolor') || colorterm.includes('24bit'));
  const color256 = !colorDisabled && (truecolor || term.includes('256color'));
  const unicode = !asciiForced && term !== 'linux' && (lang.includes('utf') || process.platform === 'darwin' || Boolean(safeEnv.WT_SESSION));
  const columns = Math.max(20, Math.floor(Number((stdout && stdout.columns) || safeEnv.COLUMNS) || 80));
  const rows = Math.max(8, Math.floor(Number((stdout && stdout.rows) || safeEnv.LINES) || 24));
  return { term, colorDisabled, truecolor, color256, unicode, asciiForced, columns, rows };
}

// maps [r, g, b] cleanly to nearest xterm 256-color palette index (16..231 cube or 232..255 gray ramp)
function rgbToAnsi256(r, g, b) {
  const rr = Math.max(0, Math.min(255, Math.round(Number(r) || 0)));
  const gg = Math.max(0, Math.min(255, Math.round(Number(g) || 0)));
  const bb = Math.max(0, Math.min(255, Math.round(Number(b) || 0)));
  if (Math.abs(rr - gg) <= 8 && Math.abs(gg - bb) <= 8) {
    if (rr < 8) return 16;
    if (rr > 248) return 231;
    return Math.round(((rr - 8) / 247) * 24) + 232;
  }
  const rIdx = Math.round((rr / 255) * 5);
  const gIdx = Math.round((gg / 255) * 5);
  const bIdx = Math.round((bb / 255) * 5);
  return 16 + (36 * rIdx) + (6 * gIdx) + bIdx;
}

// paints linear RGB gradient text across cells (falls back to 256-color or plain text on weak terminals)
function renderGradientText(text, startRgb, endRgb, caps = null) {
  const raw = String(text == null ? '' : text);
  if (!raw || noColor()) return raw;
  const info = caps || probeTerminalCapabilities();
  if (info.colorDisabled) return raw;
  const sRgb = Array.isArray(startRgb) && startRgb.length >= 3 ? startRgb : [212, 119, 92];
  const eRgb = Array.isArray(endRgb) && endRgb.length >= 3 ? endRgb : [108, 191, 138];
  const chars = Array.from(raw);
  const denom = Math.max(1, chars.length - 1);
  let out = '';

  for (let i = 0; i < chars.length; i++) {
    const t = i / denom;
    const r = Math.round(sRgb[0] + (eRgb[0] - sRgb[0]) * t);
    const g = Math.round(sRgb[1] + (eRgb[1] - sRgb[1]) * t);
    const b = Math.round(sRgb[2] + (eRgb[2] - sRgb[2]) * t);
    if (info.truecolor) out += `\x1b[38;2;${r};${g};${b}m${chars[i]}`;
    else if (info.color256) out += `\x1b[38;5;${rgbToAnsi256(r, g, b)}m${chars[i]}`;
    else out += chars[i];
  }
  return info.truecolor || info.color256 ? `${out}\x1b[39m` : raw;
}

// renders streaming velocity waveform strip across width using vertical block characters
class StreamActivityWaveform {
  constructor(capacity = 32) {
    this.capacity = Math.max(4, Math.floor(Number(capacity) || 32));
    this.buckets = new Array(this.capacity).fill(0);
    this.peak = 1;
  }

  pushSample(value) {
    const v = Math.max(0, Number(value) || 0);
    this.buckets.shift();
    this.buckets.push(v);
    let maxFound = 1;
    for (let i = 0; i < this.buckets.length; i++) {
      if (this.buckets[i] > maxFound) maxFound = this.buckets[i];
    }
    this.peak = maxFound;
  }

  render(width = 24) {
    const w = Math.max(4, Math.floor(Number(width) || 24));
    const ramp = isAscii() ? ASCII_SPARK : SPARK_BLOCKS;
    const slice = this.buckets.slice(-w);
    const padLeft = Math.max(0, w - slice.length);
    let out = ramp[0].repeat(padLeft);
    for (let i = 0; i < slice.length; i++) {
      const ratio = Math.max(0, Math.min(1, slice[i] / (this.peak || 1)));
      const idx = Math.min(ramp.length - 1, Math.floor(ratio * (ramp.length - 1)));
      out += ramp[idx];
    }
    return colorize(out, '36');
  }
}

// renders a compact multi-column grid of parallel worker/subagent cards for high-density progress dashboards
function renderWorkerMatrix(workers = [], options = {}) {
  const width = Math.max(30, Math.floor(Number(options.width) || 76));
  const frame = Math.abs(Math.floor(Number(options.frame) || 0));
  const list = Array.isArray(workers) ? workers : [];
  if (!list.length) return [padOrClipLoaderLine(colorize('No active workers.', '90'), width)];

  const minCardW = 22;
  const cols = Math.max(1, Math.min(4, Math.floor((width + 2) / (minCardW + 2))));
  const colW = Math.max(minCardW, Math.floor((width - (cols - 1) * 2) / cols));
  const rows = [];

  for (let i = 0; i < list.length; i += cols) {
    const lineParts = [];
    for (let c = 0; c < cols; c++) {
      const wItem = list[i + c];
      if (!wItem) {
        lineParts.push(' '.repeat(colW));
        continue;
      }
      const st = String(wItem.status || 'pending').toLowerCase();
      let glyph = namedSpinnerGlyph('dots', frame + i + c, '36');
      if (st === 'done' || st === 'completed') glyph = colorize(isAscii() ? '+' : '✓', '32');
      else if (st === 'failed' || st === 'error') glyph = colorize(isAscii() ? '!' : '✗', '31');
      else if (st === 'pending' || st === 'waiting') glyph = colorize(isAscii() ? 'o' : '○', '90');
      const pct = wItem.pct != null ? ` ${Math.max(0, Math.min(100, Math.round(Number(wItem.pct) || 0)))}%` : '';
      const name = String(wItem.name || wItem.id || `worker-${i + c + 1}`);
      const card = `${glyph} ${name}${pct}`;
      lineParts.push(padOrClipLoaderLine(card, colW));
    }
    rows.push(padOrClipLoaderLine(lineParts.join('  '), width));
  }
  return rows;
}

// tracks multi-stage retry backoff visually with countdown bar so waits feel responsive instead of frozen
function renderRetryBackoffBar(attempt, maxAttempts, remainingMs, totalMs, width = 56, frame = 0) {
  const w = Math.max(24, Math.floor(Number(width) || 56));
  const total = Math.max(1, Number(totalMs) || 1000);
  const doneRatio = Math.max(0, Math.min(1, 1 - (Math.max(0, Number(remainingMs) || 0) / total)));
  const spin = namedSpinnerGlyph('clock', frame, '33');
  const label = `${spin} Retry ${Math.max(1, Math.floor(Number(attempt) || 1))}/${Math.max(1, Math.floor(Number(maxAttempts) || 3))}`;
  const tail = `${formatDurationCompact(remainingMs)} left`;
  return padOrClipLoaderLine(determinateBar(null, w, doneRatio, label, tail), w);
}

// renders segmented gauge meters (e.g. context memory / quota / cache hit rate) with threshold coloring
function renderSegmentedGauge(options = {}) {
  const label = String(options.label || 'Gauge');
  const ratio = Math.max(0, Math.min(1, Number(options.ratio) || 0));
  const width = Math.max(20, Math.floor(Number(options.width) || 44));
  const unitLabel = String(options.unitLabel || `${Math.round(ratio * 100)}%`);
  const segCount = Math.max(6, width - label.length - unitLabel.length - 6);
  const lit = Math.round(ratio * segCount);
  const fillGlyph = isAscii() ? '|' : '▮';
  const emptyGlyph = isAscii() ? '.' : '▯';

  let fillCode = '32';
  if (ratio >= 0.85) fillCode = '31';
  else if (ratio >= 0.65) fillCode = '33';

  const filledPart = colorize(fillGlyph.repeat(lit), fillCode);
  const emptyPart = colorize(emptyGlyph.repeat(Math.max(0, segCount - lit)), '90');
  const full = `${label} [${filledPart}${emptyPart}] ${unitLabel}`;
  return padOrClipLoaderLine(full, width);
}

// computes smooth sinusoidal pulse intensity (0..1) from frame index for breathing UI borders without floats drifting
function pulseBreathIntensity(frame = 0, periodFrames = 24) {
  const period = Math.max(4, Math.floor(Number(periodFrames) || 24));
  const step = Math.abs(Math.floor(Number(frame) || 0)) % period;
  const phase = (step / period) * Math.PI * 2;
  return Number(((Math.sin(phase) + 1) * 0.5).toFixed(4));
}

// paints border char along frame with animated warm/cyan glint traveling smoothly around active panels
function renderBreathingBorderLine(width = 60, frame = 0, title = '', options = {}) {
  const outer = Math.max(12, Math.floor(Number(width) || 60));
  const ascii = isAscii();
  const h = ascii ? '-' : '─';
  const tl = ascii ? '+' : '╭';
  const tr = ascii ? '+' : '╮';
  const glint = ascii ? '*' : '━';
  const cleanTitle = String(title || '').trim();
  const innerSpan = outer - 2;
  const intensity = pulseBreathIntensity(frame, 20);
  const titleCode = intensity > 0.6 ? '33' : '36';

  if (cleanTitle && innerSpan >= cleanTitle.length + 6) {
    const leftPad = 2;
    const rightSpan = Math.max(1, innerSpan - leftPad - cleanTitle.length - 2);
    const glintPos = Math.abs(Math.floor(Number(frame) || 0)) % Math.max(1, rightSpan);
    let rightBar = '';
    for (let i = 0; i < rightSpan; i++) {
      rightBar += i === glintPos ? colorize(glint, titleCode) : colorize(h, '90');
    }
    return colorize(tl + h.repeat(leftPad), '90') + ' ' + colorize(cleanTitle, titleCode) + ' ' + rightBar + colorize(tr, '90');
  }

  const glintPos = Math.abs(Math.floor(Number(frame) || 0)) % Math.max(1, innerSpan);
  let mid = '';
  for (let i = 0; i < innerSpan; i++) {
    mid += i === glintPos ? colorize(glint, titleCode) : colorize(h, '90');
  }
  return colorize(tl, '90') + mid + colorize(tr, '90');
}

// bounded live scrolling log tail window rendered inside an ANSI-safe frame for command / build / test progress
class StreamingLogTailBox {
  constructor(options = {}) {
    this.title = String(options.title || 'Live Output');
    this.maxLines = Math.max(20, Math.floor(Number(options.maxLines) || 400));
    this.lines = [];
    this.totalReceived = 0;
  }

  append(chunkText) {
    const raw = String(chunkText == null ? '' : chunkText).replace(/\r\n/g, '\n');
    if (!raw) return 0;
    const parts = raw.split('\n');
    let added = 0;
    for (let i = 0; i < parts.length; i++) {
      // skip trailing empty item produced by standard final '\n'
      if (i === parts.length - 1 && parts[i] === '') continue;
      // strip dangerous control chars except SGR styling so terminal state never gets hijacked by subprocess logs
      const clean = parts[i].replace(/[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f]/g, '');
      this.lines.push(clean);
      this.totalReceived += 1;
      added += 1;
    }
    if (this.lines.length > this.maxLines) {
      this.lines.splice(0, this.lines.length - this.maxLines);
    }
    return added;
  }

  clear() {
    this.lines = [];
  }

  render(width = 72, viewRows = 6, frame = 0) {
    const outer = Math.max(24, Math.floor(Number(width) || 72));
    const inner = outer - 4;
    const rowsBudget = Math.max(2, Math.floor(Number(viewRows) || 6));
    const ascii = isAscii();
    const v = ascii ? '|' : '│';
    const bl = ascii ? '+' : '╰';
    const br = ascii ? '+' : '╯';
    const h = ascii ? '-' : '─';

    const out = [renderBreathingBorderLine(outer, frame, `${this.title} (${this.totalReceived})`)];
    const tail = this.lines.slice(-rowsBudget);
    for (let i = 0; i < rowsBudget; i++) {
      const text = i < tail.length ? tail[i] : '';
      out.push(`${colorize(v, '90')} ${padOrClipLoaderLine(text, inner)} ${colorize(v, '90')}`);
    }
    out.push(colorize(`${bl}${h.repeat(Math.max(2, outer - 2))}${br}`, '90'));
    return out;
  }
}

// draws dual-row compact telemetry header combining spinner + phase name + ETA + bandwidth sparkline
function renderDualRowActivityHeader(state = {}, width = 72, frame = 0) {
  const w = Math.max(28, Math.floor(Number(width) || 72));
  const title = String(state.title || 'Running');
  const stage = String(state.stage || 'execute');
  const ratio = state.ratio != null ? Math.max(0, Math.min(1, Number(state.ratio) || 0)) : null;
  const spark = String(state.sparkline || '');
  const rateText = String(state.rateText || '');
  const etaText = state.etaMs != null ? `ETA ${formatDurationCompact(state.etaMs)}` : '';

  const row1 = renderLoadingBanner({ width: w, frame, family: state.family || 'arc', title: `${title} · ${stage}`, ratio, detail: etaText });
  const row2Bits = [];
  if (rateText) row2Bits.push(rateText);
  if (spark) row2Bits.push(colorize(spark, '36'));
  if (state.detail) row2Bits.push(colorize(String(state.detail), '90'));
  const row2 = padOrClipLoaderLine(`  ${row2Bits.join('  ·  ') || 'streaming telemetry'}`, w);
  return [row1, row2];
}

// smoothly interpolates determinate ratios across animation frames using cubic easing so bar jumps look silky
class RatioEasingAnimator {
  constructor(initialRatio = 0, durationMs = 240) {
    this.startVal = Math.max(0, Math.min(1, Number(initialRatio) || 0));
    this.currentVal = this.startVal;
    this.targetVal = this.startVal;
    this.startAt = 0;
    this.durationMs = Math.max(16, Math.floor(Number(durationMs) || 240));
  }

  setTarget(nextRatio, nowMs = Date.now()) {
    const clamped = Math.max(0, Math.min(1, Number(nextRatio) || 0));
    if (Math.abs(clamped - this.targetVal) < 0.0001) return this.currentVal;
    this.startVal = this.sample(nowMs);
    this.targetVal = clamped;
    this.startAt = Number(nowMs) || Date.now();
    return this.startVal;
  }

  sample(nowMs = Date.now()) {
    const now = Number(nowMs) || Date.now();
    if (!this.startAt || now <= this.startAt) {
      this.currentVal = this.startVal;
      return this.currentVal;
    }
    const elapsed = now - this.startAt;
    if (elapsed >= this.durationMs) {
      this.currentVal = this.targetVal;
      return this.currentVal;
    }
    const t = elapsed / this.durationMs;
    const eased = 1 - Math.pow(1 - t, 3);
    this.currentVal = this.startVal + (this.targetVal - this.startVal) * eased;
    return this.currentVal;
  }
}

// builds compact color-coded badge pills ([DONE], [FAIL], [PAUSED], [14ms]) for status lines & cards
function renderStatusPill(kind, text = '') {
  const k = String(kind || 'info').toLowerCase();
  const body = String(text || k.toUpperCase());
  const codeMap = {
    ok: '32',
    done: '32',
    success: '32',
    warn: '33',
    paused: '33',
    warning: '33',
    bad: '31',
    error: '31',
    failed: '31',
    active: '36',
    running: '36',
    info: '36',
    dim: '90',
  };
  const code = codeMap[k] || '90';
  return colorize(`[${body}]`, code);
}

// rolls up arbitrary nested task trees ({ weight, ratio, children[] }) into one overall weighted completion ratio
function aggregateWeightedTreeProgress(node) {
  if (!node || typeof node !== 'object') return { ratio: 0, completedNodes: 0, totalNodes: 0 };
  const children = Array.isArray(node.children) ? node.children : [];
  if (!children.length) {
    const r = Math.max(0, Math.min(1, Number(node.ratio) || (node.done ? 1 : 0)));
    return { ratio: r, completedNodes: r >= 1 ? 1 : 0, totalNodes: 1 };
  }
  let weightSum = 0;
  let weightedDone = 0;
  let completedNodes = 0;
  let totalNodes = 0;

  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const w = Math.max(0.01, Number(child && child.weight) || 1);
    const sub = aggregateWeightedTreeProgress(child);
    weightSum += w;
    weightedDone += w * sub.ratio;
    completedNodes += sub.completedNodes;
    totalNodes += sub.totalNodes;
  }
  return {
    ratio: weightSum > 0 ? Math.max(0, Math.min(1, weightedDone / weightSum)) : 0,
    completedNodes,
    totalNodes,
  };
}

// renders horizontal stacked distribution bar (e.g. done vs active vs failed vs pending proportions)
function renderStackedProportionBar(segments = [], width = 40) {
  const w = Math.max(8, Math.floor(Number(width) || 40));
  const list = Array.isArray(segments) ? segments : [];
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    total += Math.max(0, Number(list[i] && list[i].count) || 0);
  }
  const fillChar = isAscii() ? '#' : '█';
  const emptyChar = isAscii() ? '-' : '░';
  if (total <= 0) return colorize(emptyChar.repeat(w), '90');

  let out = '';
  let cellsUsed = 0;
  for (let i = 0; i < list.length; i++) {
    const seg = list[i];
    const count = Math.max(0, Number(seg && seg.count) || 0);
    if (count <= 0) continue;
    const isLast = i === list.length - 1;
    const rawCells = isLast ? (w - cellsUsed) : Math.round((count / total) * w);
    const cells = Math.max(0, Math.min(w - cellsUsed, rawCells));
    if (cells > 0) {
      out += colorize(fillChar.repeat(cells), seg.colorCode || '36');
      cellsUsed += cells;
    }
  }
  if (cellsUsed < w) {
    out += colorize(emptyChar.repeat(w - cellsUsed), '90');
  }
  return out;
}

// renders multi-row elapsed/timeout SLA warning indicator so long tool calls show clear time pressure
function renderTimeoutWatchdogBar(elapsedMs, timeoutMs, label = 'Timeout', width = 48, frame = 0) {
  const w = Math.max(20, Math.floor(Number(width) || 48));
  const limit = Math.max(1, Number(timeoutMs) || 30000);
  const spent = Math.max(0, Number(elapsedMs) || 0);
  const ratio = Math.max(0, Math.min(1, spent / limit));
  const remaining = Math.max(0, limit - spent);
  const spin = namedSpinnerGlyph(ratio >= 0.8 ? 'pulse' : 'braille', frame, ratio >= 0.8 ? '31' : '36');
  const detail = `${formatDurationCompact(remaining)} rem`;
  return padOrClipLoaderLine(determinateBar(null, w, ratio, `${spin} ${label}`, detail), w);
}

// throttled frame gate so rapid render requests never emit more frames than targetFps (default 30fps)
class FrameRenderPacer {
  constructor(targetFps = 30) {
    const fps = Math.max(1, Math.min(120, Math.floor(Number(targetFps) || 30)));
    this.minIntervalMs = Math.floor(1000 / fps);
    this.lastPaintAt = 0;
    this.frameCounter = 0;
    this.droppedFrames = 0;
  }

  shouldPaint(nowMs = Date.now(), force = false) {
    const now = Number(nowMs) || Date.now();
    if (force || this.lastPaintAt === 0 || (now - this.lastPaintAt) >= this.minIntervalMs) {
      this.lastPaintAt = now;
      this.frameCounter += 1;
      return true;
    }
    this.droppedFrames += 1;
    return false;
  }

  stats() {
    return {
      frameCounter: this.frameCounter,
      droppedFrames: this.droppedFrames,
      minIntervalMs: this.minIntervalMs,
    };
  }
}

function runLoaderSelfCheck() {
  const bar = determinateBar(null, 30, 0.5, 'Sync', '5/10');
  const sweep = indeterminateSweep(null, 20, 3);
  const bounce = bounceSweep(20, 5);
  const loader = new MultiLaneLoader({ title: 'Test Sync' });
  loader.upsertLane('a', { label: 'manifest', current: 3, total: 6 });
  loader.completeLane('b', 'done');
  loader.upsertLane('c', { label: 'lint', current: 2, total: 4 });
  const lines = loader.render(60, 2);
  const tl = new StepPhaseTimeline([{ id: 'p1', label: 'Scan' }, { id: 'p2', label: 'Build' }]);
  tl.markPhase('p1', 'done', 100);
  tl.markPhase('p2', 'active', 120);
  const tlLines = tl.render(60, 1);
  const meter = new BandwidthRateMeter(5000);
  meter.ingest(4096, 120, 1000);
  meter.ingest(4096, 140, 2000);
  const snap = meter.snapshot(2000);
  const wave = new StreamActivityWaveform(12);
  wave.pushSample(5);
  wave.pushSample(15);
  const matrix = renderWorkerMatrix([{ name: 'worker-1', status: 'done', pct: 100 }, { name: 'worker-2', status: 'running', pct: 40 }], { width: 60 });
  const retryBar = renderRetryBackoffBar(1, 3, 1500, 3000, 52, 2);
  const grad = renderGradientText('HHR', [212, 119, 92], [108, 191, 138]);
  const gauge = renderSegmentedGauge({ label: 'Ctx', ratio: 0.72, width: 40 });
  const logBox = new StreamingLogTailBox({ title: 'Build' });
  logBox.append('step 1 ok\nstep 2 running\n');
  const logLines = logBox.render(50, 3, 4);
  const dual = renderDualRowActivityHeader({ title: 'Sync', stage: 'verify', ratio: 0.5, rateText: '120 t/s', sparkline: '▂▅█' }, 64, 2);
  const anim = new RatioEasingAnimator(0, 200);
  anim.setTarget(1, 1000);
  const midRatio = anim.sample(1100);
  const treeAgg = aggregateWeightedTreeProgress({ children: [{ weight: 1, ratio: 1 }, { weight: 1, ratio: 0.5 }] });
  const stacked = renderStackedProportionBar([{ count: 2, colorCode: '32' }, { count: 1, colorCode: '31' }], 12);
  const pill = renderStatusPill('ok', 'READY');
  const wd = renderTimeoutWatchdogBar(5000, 10000, 'Cmd', 44, 1);
  const pacer = new FrameRenderPacer(30);
  const p1 = pacer.shouldPaint(1000);
  const p2 = pacer.shouldPaint(1005);
  return {
    ok: bar.includes('50%')
      && sweep.length > 0
      && bounce.length > 0
      && lines.length >= 3
      && tlLines.length === 3
      && snap.totalTokens === 260
      && wave.render(8).length >= 8
      && matrix.length === 1
      && retryBar.includes('Retry 1/3')
      && visibleCellCount(grad) === 3
      && gauge.includes('72%')
      && logLines.length === 5
      && dual.length === 2
      && midRatio > 0 && midRatio < 1
      && Math.abs(treeAgg.ratio - 0.75) < 0.001
      && visibleCellCount(stacked) === 12
      && pill.includes('[READY]')
      && wd.includes('50%')
      && p1 && !p2,
    linesRendered: lines.length,
    humanTotal: snap.humanTotal,
  };
}

module.exports = {
  determinateBar,
  indeterminateSweep,
  brailleSpinner,
  bounceSweep,
  namedSpinnerGlyph,
  renderLoadingBanner,
  renderGradientText,
  renderWorkerMatrix,
  renderRetryBackoffBar,
  renderTimeoutWatchdogBar,
  renderSegmentedGauge,
  renderStatusPill,
  renderStackedProportionBar,
  aggregateWeightedTreeProgress,
  pulseBreathIntensity,
  renderBreathingBorderLine,
  renderDualRowActivityHeader,
  probeTerminalCapabilities,
  rgbToAnsi256,
  visibleCellCount,
  padOrClipLoaderLine,
  formatDurationCompact,
  formatHumanBytes,
  RatioEasingAnimator,
  FrameRenderPacer,
  ThroughputEstimator,
  MultiLaneLoader,
  StepPhaseTimeline,
  BandwidthRateMeter,
  StreamActivityWaveform,
  StreamingLogTailBox,
  colorize,
  colorizeRgb,
  EIGHTHS,
  BRAILLE,
  ASCII_SPINNER,
  SPINNER_FAMILIES,
  runLoaderSelfCheck,
};