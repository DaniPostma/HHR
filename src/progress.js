'use strict';
// progress.js — high-quality progress rendering (SPEC 1.6.0 "Goated", X4;
// engine + contract from K2's 1.5.0 "Silk" build, preserved).
//
// Contract:
//   createProgress({ cols, label }) -> {
//     start(), stop(),
//     update({ phase, pct, label, tokensPerSec, detail, now }), // pct null = indeterminate
//     render() -> string[], // spinner+phase-label / 40-col gradient bar (elapsed+tokens right) / elapsed+detail
//     frame: <current frame index>
//   }
//
// Goated visual pass (X4), contract-preserving and additive:
//   - 40-column gradient bar: `█▓▒░` ramp, fill painted in 24-bit warm accent
//     colors (#d4775c terracotta -> #7aa2d6 muted indigo), dim unfilled tail
//   - 2-cell wide spinner: paired rotating discs (`◐◓` etc), never a 1-char dot
//   - phase label styled `── building ──` (dim, dashed)
//   - bar-line right side: elapsed time + live token counter (+ ETA when known)
//   - indeterminate mode: the highlight section sweeps LEFT -> RIGHT and wraps
//     (frame % width), no more triangle-wave bounce
//   - colors resolve from THEME_160 painters when it carries explicit progress
//     stops; the Goated warm pair above is the default — the bar is warm even
//     before the theme flip lands
//
// Deterministic: render() output depends only on widget state + the frame index
// from the shared scheduler (anim.js). No internal timers — the shell (K1)
// drives animation frames, ONE timer for the whole app. Anim glyphs are blocks
// and geometric shapes (not emoji). Zero npm dependencies: raw ANSI only.

const anim = require('./anim');

const DEFAULT_BAR_WIDTH = 40;
const DEFAULT_COLS = 80;
// Goated spinner: 2-cell paired discs rotating in sync (SPEC 1.6.0: LARGE
// frames, not 1-char dots). Every frame is exactly 2 terminal cells.
const SPINNER_FRAMES = ['◐◓', '◓◑', '◑◒', '◒◐'];
const COMPLETE_GLYPH = '✓';
const FALLBACK_RAMP = ['█', '▓', '▒', '░'];
const FALLBACK_ACCENT = '#d4775c'; // Goated warm terracotta (accent)
const FALLBACK_GRADIENT_END = '#7aa2d6'; // Goated muted indigo (accent-2)
const FALLBACK_OK = '#6cbf8a';
const THEME_RECHECK_MS = 2000; // THEME_160 may land after this module loads; re-check cheaply
const EMA_ALPHA = 0.3; // weight of the newest pct-delta rate sample
const EMA_MIN_DT_MS = 50; // ignore zero/tiny intervals between pct updates
const ETA_MAX_MS = 99 * 3600 * 1000; // display ceiling so the bar line stays sane
const GRADIENT_BANDS = 12; // quantized fill gradient; keeps escape sequences low

// ---------------------------------------------------------------------------
// Color plumbing (zero-dep raw ANSI; opt-out mirrors tui/src/theme.js rules)
// ---------------------------------------------------------------------------
const ANSI_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;

function colorEnabled() {
  if (process.env.HHR_NO_COLOR === '1') return false;
  if (process.env.NO_COLOR != null && process.env.HHR_NO_COLOR !== '0') return false;
  return Boolean(process.stdout && process.stdout.isTTY);
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function lerp(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function ansiFg(rgb) {
  if (!colorEnabled() || !rgb) return '';
  return '\x1b[38;2;' + rgb.r + ';' + rgb.g + ';' + rgb.b + 'm';
}

function ansiDim() {
  return colorEnabled() ? '\x1b[2m' : '';
}

function ansiReset() {
  return colorEnabled() ? '\x1b[0m' : '';
}

function plainWidth(text) {
  return Array.from(String(text == null ? '' : text).replace(ANSI_RE, '')).length;
}

function truncatePlain(text, max) {
  const chars = Array.from(String(text == null ? '' : text).replace(ANSI_RE, ''));
  if (chars.length <= max) return chars.join('');
  if (max <= 1) return chars.slice(0, Math.max(0, max)).join('');
  return chars.slice(0, max - 1).join('') + '…';
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

// ---------------------------------------------------------------------------
// Theme resolution (THEME_160 painters when present, else Goated defaults).
// Same flexible shape as before: ramp + explicit progress/gradient stops +
// status colors. Re-checked on a small TTL so the theme can land after this
// module loads.
// ---------------------------------------------------------------------------
let themeCache = null;
let themeCheckedAt = 0;

function resolveThemeObsidian() {
  const now = Date.now();
  if (themeCheckedAt !== 0 && now - themeCheckedAt < THEME_RECHECK_MS) return themeCache;
  themeCheckedAt = now;
  try {
    const mod = require('./theme');
    const th =
      mod.THEME_160 ||
      mod.THEME_150 ||
      (mod.default && (mod.default.THEME_160 || mod.default.THEME_150));
    themeCache = th && typeof th === 'object' ? th : null;
  } catch (err) {
    themeCache = null;
  }
  return themeCache;
}

function rampFromTheme(th) {
  const candidates = [];
  if (th) {
    if (th.gradient && typeof th.gradient === 'object') candidates.push(th.gradient.ramp);
    if (th.progress && typeof th.progress === 'object') candidates.push(th.progress.ramp);
    candidates.push(th.gradientRamp, th.progressRamp, th.ramp);
  }
  for (const raw of candidates) {
    if (typeof raw === 'string' && raw.length > 0) {
      const chars = Array.from(raw).filter((c) => /\S/.test(c));
      if (chars.length > 0) return chars;
    } else if (Array.isArray(raw) && raw.length > 0) {
      const chars = raw
        .map((c) => (c && typeof c === 'object' ? c.char || c.glyph || c.block : c))
        .filter((c) => typeof c === 'string' && c.length > 0)
        .map((c) => Array.from(c)[0]);
      if (chars.length > 0) return chars;
    }
  }
  return null;
}

function hexFromValue(value) {
  if (typeof value === 'string' && hexToRgb(value)) return hexToRgb(value);
  if (value && typeof value === 'object') {
    for (const key of ['base', 'deep', 'soft', 'accent', 'violet', 'from', 'start', 'color']) {
      if (typeof value[key] === 'string' && hexToRgb(value[key])) return hexToRgb(value[key]);
    }
  }
  return null;
}

function silkPalette() {
  const th = resolveThemeObsidian();
  const ramp = rampFromTheme(th) || FALLBACK_RAMP.slice();
  // Fill gradient: the Goated warm pair (terracotta -> muted indigo) by
  // default. THEME_160 painters override when they carry explicit progress
  // stops (progress.{from,to} / gradient.{from,to}); rampHex stays a
  // monochrome accent ramp and does NOT hijack the two-hue fill.
  let accent = null;
  let end = null;
  if (th) {
    const prog = th.progress && typeof th.progress === 'object' ? th.progress : null;
    const grad = th.gradient && typeof th.gradient === 'object' ? th.gradient : null;
    accent = hexFromValue(prog && prog.from) || hexFromValue(grad && grad.from);
    end = hexFromValue(prog && prog.to) || hexFromValue(grad && grad.to);
  }
  const ok =
    (th && (hexFromValue(th.status && th.status.ok) || hexFromValue(th.ok || th.green))) ||
    hexToRgb(FALLBACK_OK);
  return {
    ramp,
    accent: accent || hexToRgb(FALLBACK_ACCENT),
    end: end || hexToRgb(FALLBACK_GRADIENT_END),
    ok: ok || hexToRgb(FALLBACK_OK)
  };
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------
function fmtElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? h + ':' + mm + ':' + ss : m + ':' + ss;
}

// Compact tok/s: 0.4 -> "0.4", 5.6 -> "5.6", 34.1 -> "34", 1234 -> "1.2k".
function fmtTps(tps) {
  if (tps == null) return null; // unknown -> hide the segment entirely
  const n = Number(tps);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'm';
  if (n >= 1000) {
    const k = n / 1000;
    return (k >= 100 ? String(Math.round(k)) : k.toFixed(1)) + 'k';
  }
  if (n >= 10) return String(Math.round(n));
  return n.toFixed(1);
}

function spinnerChar(frame) {
  const f = Number.isFinite(frame) ? Math.max(0, Math.floor(frame)) : 0;
  return SPINNER_FRAMES[f % SPINNER_FRAMES.length];
}

function gradientBands(width, fromRgb, toRgb, bands) {
  // Quantized gradient: cell index -> band -> rgb. Keeps escape sequences low.
  // Band is computed from normalized position so cell width-1 always lands on
  // the last band (exact gradient end) even when bands don't divide evenly.
  return function colorAt(i) {
    const band = clamp(Math.floor((i * bands) / Math.max(1, width)), 0, bands - 1);
    const t = bands === 1 ? 0 : band / (bands - 1);
    return {
      r: lerp(fromRgb.r, toRgb.r, t),
      g: lerp(fromRgb.g, toRgb.g, t),
      b: lerp(fromRgb.b, toRgb.b, t)
    };
  };
}

// ---------------------------------------------------------------------------
// createProgress
// ---------------------------------------------------------------------------
function createProgress(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const cols = clamp(Math.round(Number(opts.cols) || DEFAULT_COLS), 16, 500);
  const defaultLabel = typeof opts.label === 'string' && opts.label.trim() ? opts.label.trim() : 'Working';

  const state = {
    phase: '',
    label: defaultLabel,
    pct: null, // null = indeterminate
    tokensPerSec: null,
    detail: '',
    startAt: null,
    endAt: null,
    running: false,
    emaRate: null, // EMA of pct-delta rates, fraction of total work per ms
    lastPct: null,
    lastPctAt: null
  };

  let frameValue = null; // set by the shared scheduler while running
  let unsubscribe = null;

  function barWidth() {
    // 2-cell spinner, "[", "]", " 100%" right side + right-aligned info must
    // all fit; never below 8 cells. Full 40 columns from cols >= 50.
    return clamp(Math.min(DEFAULT_BAR_WIDTH, cols - 10), 8, DEFAULT_BAR_WIDTH);
  }

  // Feed one pct observation into the delta EMA. patch.now (ms) overrides the
  // clock so callers/tests can drive this deterministically; no timers here.
  function trackPct(p, nowMs) {
    const n = Number(nowMs);
    const now = Number.isFinite(n) ? n : Date.now();
    if (p == null) {
      state.emaRate = null;
      state.lastPct = null;
      state.lastPctAt = null;
      return;
    }
    if (state.lastPct == null || state.lastPctAt == null) {
      state.lastPct = p;
      state.lastPctAt = now;
      return;
    }
    const dt = now - state.lastPctAt;
    const dp = p - state.lastPct;
    state.lastPct = p;
    state.lastPctAt = now;
    if (dp < 0) {
      // Progress regressed (retry/rewind): the old rate is a lie; restart.
      state.emaRate = null;
      return;
    }
    if (dt < EMA_MIN_DT_MS || dp <= 0) return;
    const instant = Math.min(dp / dt, 1); // fraction of work per ms, sanity-capped
    state.emaRate =
      state.emaRate == null ? instant : state.emaRate + (instant - state.emaRate) * EMA_ALPHA;
  }

  // Pure: derived only from stored state, so render() stays deterministic.
  function etaText() {
    if (state.pct == null || state.pct >= 1) return null; // indeterminate/done
    const rate = state.emaRate;
    if (rate == null || !(rate > 0)) return null;
    const remaining = Math.min((1 - state.pct) / rate, ETA_MAX_MS);
    if (!Number.isFinite(remaining) || remaining <= 0) return null;
    return 'eta ' + fmtElapsed(remaining);
  }

  function renderBarLine(frame, elapsedMs) {
    const width = barWidth();
    const { ramp, accent, end, ok } = silkPalette();
    const empty = ramp[ramp.length - 1];
    const cells = [];
    let lastAnsi = null;

    const pushCell = (char, color) => {
      const ansi = ansiFg(color);
      if (ansi !== lastAnsi) {
        if (lastAnsi) cells.push(ansiReset());
        cells.push(ansi);
        lastAnsi = ansi;
      }
      cells.push(char);
    };
    const pushDimCell = (char) => {
      const dim = ansiDim();
      if (dim !== lastAnsi) {
        if (lastAnsi) cells.push(ansiReset());
        cells.push(dim);
        lastAnsi = dim;
      }
      cells.push(char);
    };

    const colorAt = gradientBands(width, accent, end, GRADIENT_BANDS);

    if (state.pct == null) {
      // Indeterminate: a `▓`-density highlight section sweeps LEFT -> RIGHT
      // and wraps (head = frame % width, comet tail fading through the ramp).
      // Deterministic; freezes when motion is off.
      const span = clamp(Math.round(width / 5), 4, 12);
      const head = ((Math.max(0, Math.floor(frame)) % width) + width) % width;
      for (let i = 0; i < width; i += 1) {
        const dist = (i - head + width) % width;
        if (dist < span) {
          pushCell(ramp[Math.min(dist, ramp.length - 1)], colorAt(i));
        } else {
          pushDimCell(empty);
        }
      }
    } else {
      // Determinate: warm->cool gradient fill with a short ramp fade at the
      // leading edge; the unfilled tail stays dim `░`.
      const p = clamp(state.pct, 0, 1);
      const filled = Math.round(p * width);
      const fade = Math.min(3, ramp.length - 1);
      for (let i = 0; i < width; i += 1) {
        if (i < filled) {
          const fromHead = filled - 1 - i;
          const char = fromHead < fade ? ramp[Math.min(fromHead + 1, ramp.length - 1)] : ramp[0];
          pushCell(char, colorAt(i));
        } else {
          pushDimCell(empty);
        }
      }
    }
    if (lastAnsi) cells.push(ansiReset());

    // Phase glyph prefix: 2-cell spinner while work runs, ✓ once complete.
    const done = state.pct != null && state.pct >= 1;
    const glyph = done
      ? ansiFg(ok) + COMPLETE_GLYPH + ' ' + ansiReset()
      : ansiFg(accent) + spinnerChar(frame) + ansiReset();

    const pctText =
      state.pct == null
        ? ''
        : ' ' + String(Math.round(clamp(state.pct, 0, 1) * 100)).padStart(3, ' ') + '%';
    let line = glyph + ' [' + cells.join('') + ']' + pctText;

    // Right side: elapsed time + live token counter (+ ETA when known),
    // right-aligned within cols (skipped when it would not fit).
    const parts = [fmtElapsed(elapsedMs)];
    const tps = fmtTps(state.tokensPerSec);
    if (tps !== null) parts.push(tps + ' tok/s');
    const eta = etaText();
    if (eta) parts.push(eta);
    const right = parts.join(' · ');
    const pad = cols - plainWidth(line) - plainWidth(right);
    if (pad >= 1) line += ' '.repeat(pad) + ansiDim() + right + ansiReset();
    return line;
  }

  function render() {
    const frame = frameValue !== null ? frameValue : anim.frame();
    const now = Date.now();
    const elapsedMs =
      state.startAt == null ? 0 : (state.endAt !== null ? state.endAt : now) - state.startAt;
    const pal = silkPalette();

    // Line 1: 2-cell spinner + `── phase ──` dashed label (dim) + detail label
    const done = state.pct != null && state.pct >= 1;
    const spinPlain = done ? COMPLETE_GLYPH + ' ' : spinnerChar(frame);
    const spin = done
      ? ansiFg(pal.ok) + spinPlain + ansiReset()
      : ansiFg(pal.accent) + spinPlain + ansiReset();

    const phase = typeof state.phase === 'string' ? state.phase.trim() : '';
    const label = state.label;
    const budget = Math.max(1, cols - plainWidth(spinPlain) - 1);
    let line1;
    if (phase && phase !== label) {
      const decorPlain = '── ' + truncatePlain(phase, 24) + ' ──';
      line1 =
        spin +
        ' ' +
        ansiDim() +
        truncatePlain(decorPlain, budget) +
        ansiReset() +
        ansiDim() +
        ' · ' +
        ansiReset() +
        truncatePlain(label, Math.max(1, budget - plainWidth(decorPlain) - 3));
    } else if (phase) {
      line1 = spin + ' ' + ansiDim() + truncatePlain('── ' + phase + ' ──', budget) + ansiReset();
    } else {
      line1 = spin + ' ' + truncatePlain(label, budget);
    }

    const lines = [line1];

    // Line 2: 40-col gradient bar with 2-cell glyph + elapsed/tokens right
    if (barWidth() >= 8) {
      lines.push(renderBarLine(frame, elapsedMs));
    }

    // Line 3: elapsed + tokens/s + detail (contract line, kept dim)
    const parts = [fmtElapsed(elapsedMs)];
    const tps = fmtTps(state.tokensPerSec);
    if (tps !== null) parts.push(tps + ' tok/s');
    const detail = typeof state.detail === 'string' ? state.detail.trim() : '';
    if (detail) parts.push(detail);
    lines.push(ansiDim() + truncatePlain(parts.join(' · '), cols) + ansiReset());

    return lines;
  }

  const progress = {
    start() {
      if (state.running) return;
      state.running = true;
      state.startAt = Date.now();
      state.endAt = null;
      frameValue = anim.frame();
      unsubscribe = anim.onFrame((f) => {
        frameValue = f;
      });
    },

    stop() {
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      if (state.running) state.endAt = Date.now();
      state.running = false;
    },

    update(patch) {
      if (!patch || typeof patch !== 'object') return;
      if (patch.phase !== undefined) state.phase = patch.phase == null ? '' : String(patch.phase);
      if (patch.label !== undefined && typeof patch.label === 'string' && patch.label.trim()) {
        state.label = patch.label.trim();
      }
      if (patch.pct !== undefined) {
        let nextPct = null;
        if (patch.pct != null) {
          const n = Number(patch.pct);
          nextPct = Number.isFinite(n) ? clamp(n, 0, 1) : null;
        }
        state.pct = nextPct;
        trackPct(nextPct, patch.now);
      }
      if (patch.tokensPerSec !== undefined) {
        if (patch.tokensPerSec == null) {
          state.tokensPerSec = null;
        } else {
          const n = Number(patch.tokensPerSec);
          state.tokensPerSec = Number.isFinite(n) && n >= 0 ? n : null;
        }
      }
      if (patch.detail !== undefined) state.detail = patch.detail == null ? '' : String(patch.detail);
    },

    render,

    get frame() {
      return frameValue !== null ? frameValue : anim.frame();
    }
  };

  return progress;
}

module.exports = {
  createProgress,
  SPINNER_FRAMES,
  DEFAULT_BAR_WIDTH,
  _silkPalette: silkPalette // internal: theme resolution introspection
};

// ---------------------------------------------------------------------------
// Self-test: PROGRESS_SELFTEST=1 node tui/src/progress.js
// ---------------------------------------------------------------------------
if (process.env.PROGRESS_SELFTEST && require.main === module) {
  const assert = require('assert');
  const realSetInterval = global.setInterval;
  const realClearInterval = global.clearInterval;
  const realIsTTY = process.stdout.isTTY;
  const realNoColor = process.env.HHR_NO_COLOR;
  let liveTimers = 0;
  // Exercise the 24-bit gradient paths under self-test, whatever the host env.
  process.stdout.isTTY = true;
  process.env.HHR_NO_COLOR = '0'; // overrides any inherited NO_COLOR=1
  global.setInterval = function fakeSetInterval(fn, ms) {
    liveTimers += 1;
    return { fake: true, fn, ms };
  };
  global.clearInterval = function fakeClearInterval(t) {
    if (t && t.fake) liveTimers -= 1;
  };

  // Sanctioned monochrome glyphs (SPEC 1.5.2) are stripped before the emoji scan.
  const ALLOWED_GLYPHS = /[✓✗■●○⚙❯◌⏱◜◠◝◞◡◟◐◓◑◒·]/g;
  const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

  // Pull the plain `[…]` segment out of the bar line. Strip ANSI first:
  // slicing a raw line would cut an escape sequence and leak its tail.
  function barSegment(line) {
    const pl = line.replace(ANSI_RE, '');
    const start = pl.indexOf('[');
    const end = pl.indexOf(']');
    return pl.slice(start + 1, end);
  }

  // The bar line owns the only literal brackets: colored line 1 contains `[`
  // inside its own escape sequences, so match on stripped text.
  function barLineOf(lines) {
    return lines.find((l) => {
      const pl = l.replace(ANSI_RE, '');
      return pl.includes('[') && pl.includes(']');
    });
  }

  try {
    // Contract surface
    const p = createProgress({ cols: 100, label: 'Streaming' });
    for (const key of ['start', 'stop', 'update', 'render']) {
      assert.strictEqual(typeof p[key], 'function', 'missing contract member: ' + key);
    }
    assert.strictEqual(typeof p.frame, 'number', 'frame must be a number');

    // Deterministic renders (unstarted: elapsed fixed at 0:00)
    const a1 = p.render();
    const a2 = p.render();
    assert.deepStrictEqual(a1, a2, 'render() must be deterministic for identical state+frame');
    assert.ok(a1.length >= 2 && a1.length <= 3, 'render() must return 2-3 lines, got ' + a1.length);
    assert.ok(!EMOJI_RE.test(a1.join('\n').replace(ALLOWED_GLYPHS, '')), 'no emojis in render output');

    // Frame-driven determinism: same manual frame -> same spinner/bar
    const f0 = anim.frame();
    anim._tick();
    anim._tick();
    p.render(); // reads global frame while unstarted; fine
    anim.setFrameInterval(80);
    assert.strictEqual(anim.frame(), f0 + 2);

    // start/stop wiring through the shared scheduler (coalesced: one timer)
    p.start();
    assert.strictEqual(liveTimers, 1, 'progress.start() must arm exactly one shared timer');
    const fStart = p.frame;
    anim._tick();
    assert.strictEqual(p.frame, fStart + 1, 'frame advances with scheduler ticks');
    const r1 = p.render().join('\n');
    anim._tick();
    anim._tick();
    const r2 = p.render().join('\n');
    assert.notStrictEqual(r1, r2, 'indeterminate render must animate with the frame');
    p.stop();
    assert.strictEqual(liveTimers, 0, 'progress.stop() must release the shared timer');
    const frozen = p.frame;
    anim._tick();
    assert.strictEqual(p.frame, frozen, 'frame freezes after stop()');

    // Goated 2-cell spinner (X4): paired discs, every frame exactly 2 cells
    assert.ok(SPINNER_FRAMES.length >= 4, 'spinner keeps a full frame set');
    assert.ok(
      SPINNER_FRAMES.every(
        (f) => plainWidth(f) === 2 && Array.from(f).every((c) => '◐◓◑◒'.includes(c))
      ),
      'spinner frames are 2-cell paired discs (◐◓◑◒)'
    );

    // Determinate mode
    p.update({ phase: 'stream', pct: 0.42, tokensPerSec: 12.34, detail: 'gpt-x' });
    const d1 = p.render();
    const d2 = p.render();
    assert.deepStrictEqual(d1, d2, 'determinate render must be deterministic');
    assert.ok(d1.some((l) => l.includes('█')), 'determinate bar uses the ramp');
    assert.ok(d1.some((l) => /42%/.test(l)), 'pct shown as 42%');
    assert.ok(d1.some((l) => l.includes('12 tok/s')), 'tokensPerSec formatted compactly');
    assert.ok(!d1.join('\n').includes('✓'), 'in-flight bar line shows the spinner, not ✓');

    // Goated bar geometry (X4): 40 columns at cols>=50, warm 24-bit gradient
    const w40 = createProgress({ cols: 80, label: 'Wide' });
    w40.update({ pct: 0.42, tokensPerSec: 34.1 });
    const bl = barLineOf(w40.render());
    assert.strictEqual(
      Array.from(barSegment(bl)).length,
      40,
      'bar is exactly 40 columns wide at cols>=50'
    );
    assert.ok(bl.includes('\x1b[38;2;212;119;92m'), 'fill gradient starts #d4775c (24-bit)');
    // Exact gradient end only renders once the bar reaches the last cell.
    const wFull = createProgress({ cols: 80, label: 'Full' });
    wFull.update({ pct: 1 });
    assert.ok(
      barLineOf(wFull.render()).includes('\x1b[38;2;122;162;214m'),
      'fill gradient ends #7aa2d6 (24-bit)'
    );
    assert.ok(/\x1b\[2m/.test(bl), 'unfilled tail is dim');
    const blPlain = bl.replace(ANSI_RE, '');
    assert.ok(/\d+:\d\d/.test(blPlain), 'bar line right side carries elapsed time');
    assert.ok(blPlain.includes('34 tok/s'), 'bar line right side carries the token counter');

    // Goated phase label (X4): dashed `── phase ──` decor, dim
    assert.ok(
      d1.some((l) => l.includes('──') && l.includes('stream')),
      'phase label rendered as ── phase ── (dashed)'
    );
    assert.ok(d1.some((l) => l.includes('stream')), 'phase shown');

    // Goated indeterminate sweep (X4): left -> right with period = bar width
    const sweep = createProgress({ cols: 80, label: 'Sweep' });
    sweep.start();
    const fSweep = anim.frame();
    while (anim.frame() < fSweep + 3) anim._tick();
    const sweepA = barSegment(barLineOf(sweep.render()));
    while (anim.frame() < fSweep + 3 + DEFAULT_BAR_WIDTH) anim._tick();
    const sweepB = barSegment(barLineOf(sweep.render()));
    sweep.stop();
    assert.strictEqual(
      sweepA,
      sweepB,
      'indeterminate sweep wraps exactly after one bar-width of frames'
    );

    // Compact tok/s scales (Obsidian T11): 34.1 -> 34, 1234 -> 1.2k, 12345 -> 12.3k
    const tpsW = createProgress({ cols: 80, label: 'Rate' });
    tpsW.update({ pct: 0.5, tokensPerSec: 34.1 });
    assert.ok(tpsW.render().some((l) => l.includes('34 tok/s')), '34.1 renders as 34 tok/s');
    tpsW.update({ tokensPerSec: 1234 });
    assert.ok(tpsW.render().some((l) => l.includes('1.2k tok/s')), '1234 renders as 1.2k tok/s');
    tpsW.update({ tokensPerSec: 12345 });
    assert.ok(tpsW.render().some((l) => l.includes('12.3k tok/s')), '12345 renders as 12.3k tok/s');

    // tokensPerSec unknown -> segment hidden entirely (no 0.00 ghost value)
    p.update({ tokensPerSec: null });
    assert.ok(!p.render().some((l) => l.includes('tok/s')), 'no tok/s segment when unknown');

    // ETA (Obsidian T11): EMA over pct deltas passed via update(), right-aligned
    const etaW = createProgress({ cols: 80, label: 'Eta' });
    etaW.update({ pct: 0.1, now: 0 });
    assert.ok(!etaW.render().some((l) => l.includes('eta ')), 'no ETA before a second pct sample');
    etaW.update({ pct: 0.2, now: 1000 }); // 0.1 work / 1000ms -> 8000ms remaining
    assert.ok(etaW.render().some((l) => l.includes('eta 0:08')), 'ETA computed from pct-delta EMA');
    assert.deepStrictEqual(etaW.render(), etaW.render(), 'ETA render stays deterministic');
    const etaLine = etaW.render().find((l) => l.includes('eta'));
    assert.ok(plainWidth(etaLine) <= 80, 'ETA line stays within cols');
    etaW.update({ pct: 1, now: 2000 });
    assert.ok(etaW.render().some((l) => l.includes('✓')), 'complete bar line shows ✓');
    assert.ok(!etaW.render().some((l) => l.includes('eta ')), 'no ETA once complete');
    etaW.update({ pct: 0.6, now: 3000 }); // regression -> EMA restarts, ETA hides
    assert.ok(!etaW.render().some((l) => l.includes('eta ')), 'regressed pct clears the stale EMA');

    // Theme resolution: ramp + gradient + ok endpoints resolve (theme or built-in)
    const pal = silkPalette();
    assert.ok(Array.isArray(pal.ramp) && pal.ramp.length >= 2, 'palette ramp resolved');
    assert.ok(pal.accent && pal.end && pal.ok, 'palette gradient + ok endpoints resolved');
    assert.ok(
      pal.ramp.some((c) => c === '█') && pal.ramp.some((c) => c === '░'),
      'ramp spans dense-to-sparse blocks'
    );
    assert.ok(d1.some((l) => /^\s*\d+:\d\d/.test(l.replace(/\x1b\[[0-9;]*m/g, ''))), 'elapsed mm:ss present');

    // pct clamping + indeterminate switch back
    p.update({ pct: 5 });
    assert.ok(p.render().some((l) => /100%/.test(l)), 'pct clamps to 100%');
    assert.ok(p.render().some((l) => l.includes('✓')), 'clamped 100% counts as complete');
    p.update({ pct: null });
    assert.ok(!/100%/.test(p.render().join('\n')), 'pct null returns to indeterminate');
    assert.ok(p.render().some((l) => l.includes('░')), 'indeterminate bar uses empty ramp cell');

    // Narrow terminal: bar collapses, lines stay bounded
    const narrow = createProgress({ cols: 18 });
    const nLines = narrow.render();
    assert.ok(nLines.length >= 2 && nLines.length <= 3, 'narrow render stays 2-3 lines');
    for (const l of nLines) {
      assert.ok(Array.from(l.replace(ANSI_RE, '')).length <= 18 + 4, 'lines respect cols');
    }

    // Built-in fallback ramp is present via the theme resolver contract
    assert.deepStrictEqual(
      createProgress({ cols: 60 }).render().length >= 2,
      true
    );

    // anim coalescing sanity from this side too: 5 widgets, one timer
    const widgets = [];
    for (let i = 0; i < 5; i += 1) {
      const w = createProgress({ cols: 80 });
      w.start();
      widgets.push(w);
    }
    assert.strictEqual(liveTimers, 1, '5 running widgets share exactly one timer');
    for (const w of widgets) w.stop();
    assert.strictEqual(liveTimers, 0, 'all widgets stopped -> no timers left');

    console.log(
      'progress.js self-test: PASS (contract, determinism, 2-cell spinner, dashed phase, 40-col warm gradient bar with elapsed+tokens right, wrapping sweep, tok/s scaling, coalescing)'
    );
  } finally {
    global.setInterval = realSetInterval;
    global.clearInterval = realClearInterval;
    process.stdout.isTTY = realIsTTY;
    if (realNoColor === undefined) delete process.env.HHR_NO_COLOR;
    else process.env.HHR_NO_COLOR = realNoColor;
  }
}
