'use strict';
// mascot.js — the HHR harbor crab ("Clawd"-style) — wave MIDNIGHT, agent M1.
//
// A tiny friendly crab mascot in the spirit of Claude Code's "Clawd" (the
// lobster whose body token is claude #D97757 — docs/research/claude-code-ui.md
// §1.1): recast as a harbor crab to fit HHR's naval vibe, body drawn in the
// ◗●◖ capsule style, claws raised in a wave, painted in the theme accent.
//
// Contract (house widget rules — see anim.js / spinner.js / progress.js):
// - renderMascot(frame, size, opts?) -> ARRAY OF LINES:
//     'tiny'   -> 3 lines (status-line snipe)
//     'normal' -> 5 lines (inline mascot beside copy)
//     'big'    -> 7 lines (welcome / whats-new hero)
//   Claws alternate open <-> closed every 2 frames (period-4 cycle: the wave
//   hello); eyes blink shut for the last 2 frames of every 40-frame cycle.
//   Happy expression always: ◕‿◕ face (tiny blinks its body-eye ● -> ‿).
// - renderMascotBanner(frame?, opts?) -> ARRAY OF 5 LINES: the normal mascot
//   side by side with the pixel "hhr" wordmark (same #/. glyph maps index.js
//   renders as the gradient wordmark) — for onboarding / whats-new panels.
// - Deterministic: output depends only on the frame index handed in (+ theme
//   and HHR_NO_COLOR). Zero timers, zero deps — the single anim.js tick
//   drives repaints; this module only transforms frame -> lines.
// - HHR_NO_COLOR=1 (or a missing theme module) renders plain text: zero ANSI
//   bytes. The theme require is guarded so the module loads standalone in
//   smoke tests and tooling. Never throws: garbage frames/sizes fall back to
//   sane defaults (frame 0, 'normal').

// ---------------------------------------------------------------------------
// Animation cadence (frame-seeded; the shared 80ms tick supplies `frame`).
// Wave: period-4 cycle — frames 0-1 open, 2-3 closed => a relaxed hello wave.
// Blink: period-40 cycle — the final 2 frames of each cycle are eyes-shut.
// ---------------------------------------------------------------------------

const WAVE_PERIOD = 4;
const BLINK_PERIOD = 40;
const BLINK_FRAMES = 2;

const SIZES = ['tiny', 'normal', 'big'];
const LINES_BY_SIZE = { tiny: 3, normal: 5, big: 7 };
const DEFAULT_SIZE = 'normal';

// Claw poses: open = pincers spread (rounded/round glyphs), closed = shut.
// Per size: tiny hugs the body with sideways pincers, normal/big raise
// \o/ fists that shut to \|/ (\ | / at hero scale).

// Pixel wordmark for the banner — same #/. maps index.js uses for the
// gradient "hhr-ai" wordmark (duplicated here so mascot.js stays standalone;
// requiring index.js would drag the whole boot surface into every render).

const WORDMARK_GLYPHS = {
  h: ['#...#', '#...#', '#####', '#...#', '#...#'],
  r: ['####.', '#...#', '####.', '#.#..', '#..#.']
};

const WORDMARK_ROWS = [0, 1, 2, 3, 4].map((row) =>
  ['h', 'h', 'r'].map((ch) => WORDMARK_GLYPHS[ch][row].replace(/#/g, '\u2588').replace(/\./g, ' ')).join(' ')
);
const WORDMARK_WIDTH = WORDMARK_ROWS[0].length; // every row: 5 + 1 + 5 + 1 + 5 = 17

// ---------------------------------------------------------------------------
// Frame math — pure, total, deterministic.
// ---------------------------------------------------------------------------

function normalizeFrame(frame) {
  const n = Number(frame);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function normalizeSize(size) {
  const key = String(size == null ? DEFAULT_SIZE : size).trim().toLowerCase();
  return SIZES.indexOf(key) === -1 ? DEFAULT_SIZE : key;
}

// 'open' | 'closed' — claws wave hello on a period-4 cycle.
function clawPose(frame) {
  return normalizeFrame(frame) % WAVE_PERIOD < WAVE_PERIOD / 2 ? 'open' : 'closed';
}

// true on the blink window (last BLINK_FRAMES of every BLINK_PERIOD cycle).
function isBlinking(frame) {
  return normalizeFrame(frame) % BLINK_PERIOD >= BLINK_PERIOD - BLINK_FRAMES;
}

// ---------------------------------------------------------------------------
// Art rows. Each row is a list of [text, role] segments so painters stay
// per-part: shell (accent), eye (ok), mouth (accent-deep), ground (faint).
// ---------------------------------------------------------------------------

function tinyRows(pose, blink) {
  const clawL = pose === 'closed' ? '|' : '(';
  const clawR = pose === 'closed' ? '|' : ')';
  const core = blink ? '\u203F' : '\u25CF'; // ● awake -> ‿ content squint
  return [
    [[' ', 'shell'], [clawL + '\u25D7' + core + '\u25D6' + clawR, 'shell']],
    [['/| | |\\', 'shell']],
    [['  ', 'shell'], ['\u203F\u203F\u203F', 'ground']]
  ];
}

function normalRows(pose, blink) {
  const claw = pose === 'closed' ? '\\|/' : '\\o/';
  const eye = blink ? '-' : '\u25D5';
  return [
    [[claw, 'shell'], ['   ', 'shell'], [claw, 'shell']],
    [['   ', 'shell'], [eye, 'eye'], ['\u203F', 'mouth'], [eye, 'eye']],
    [['   ', 'shell'], ['\u25D7\u25CF\u25D6', 'shell']],
    [[' ', 'shell'], ['/| | |\\', 'shell']],
    [['   ', 'shell'], ['\u203F\u203F\u203F', 'ground']]
  ];
}

function bigRows(pose, blink) {
  const knuckle = pose === 'closed' ? '|' : 'o';
  const claw = '\\ ' + knuckle + ' /';
  const eye = blink ? '-' : '\u25D5';
  return [
    [[claw, 'shell'], ['  ', 'shell'], [claw, 'shell']],
    [['  \\', 'shell'], ['      ', 'shell'], ['/', 'shell']],
    [['    ', 'shell'], [eye, 'eye'], ['\u203F', 'mouth'], [eye, 'eye']],
    [['    ', 'shell'], ['\u25D7\u25CF\u25D6', 'shell']],
    [['  ', 'shell'], ['/| | |\\', 'shell']],
    [['    ', 'shell'], ['\u203F\u203F\u203F', 'ground']],
    [['   ', 'shell'], ['\u2581\u2581\u2581\u2581\u2581', 'ground']]
  ];
}

const ROW_BUILDERS = { tiny: tinyRows, normal: normalRows, big: bigRows };

// ---------------------------------------------------------------------------
// Theme plumbing (spinner.js pattern): guarded lazy require, painter picked
// from a candidate ladder, identity when absent or HHR_NO_COLOR is set.
// ---------------------------------------------------------------------------

function themeTables(themeOpt) {
  if (themeOpt && typeof themeOpt === 'object') return [themeOpt];
  try {
    const mod = require('./theme');
    return [mod, mod.THEME_160, mod.THEME_150].filter((t) => t && typeof t === 'object');
  } catch (err) {
    return [];
  }
}

function pickPainter(tables, paths) {
  for (const table of tables) {
    for (const path of paths) {
      const [bag, name] = path;
      const source = bag === 'paint' ? table.paint : table.colors;
      const painter = source && source[name];
      if (typeof painter === 'function') return painter;
    }
  }
  return null;
}

// Chained bold on a chalk builder when available; plain painter otherwise.
function withBold(painter) {
  if (!painter) return null;
  if (typeof painter.bold === 'function') return painter.bold.bind(painter);
  return painter;
}

function resolvePainters(themeOpt) {
  if (process.env.HHR_NO_COLOR === '1') return null; // plain: zero ANSI bytes
  const tables = themeTables(themeOpt);
  const shell = pickPainter(tables, [
    ['paint', 'claude'], ['paint', 'accent'], ['colors', 'accent'], ['colors', 'focus']
  ]);
  const eye = pickPainter(tables, [
    ['paint', 'ok'], ['colors', 'ok'], ['colors', 'green']
  ]);
  const mouth = pickPainter(tables, [
    ['paint', 'accentDeep'], ['colors', 'accentDeep'], ['paint', 'shimmer']
  ]) || shell;
  const ground = pickPainter(tables, [
    ['paint', 'faint'], ['colors', 'faint'], ['paint', 'dim'], ['colors', 'dim']
  ]);
  return { shell, eye, mouth, ground };
}

function paintRow(segments, painters) {
  return segments
    .map(([text, role]) => {
      if (!text) return '';
      const painter = painters && painters[role];
      return typeof painter === 'function' ? painter(text) : text;
    })
    .join('');
}

// ---------------------------------------------------------------------------
// Public renders. Never throw: normalize inputs, paint, trim trailing spaces.
// ---------------------------------------------------------------------------

function renderMascot(frame, size, opts) {
  try {
    const f = normalizeFrame(frame);
    const s = normalizeSize(size);
    const themeOpt = opts && typeof opts === 'object' ? opts.theme : null;
    const rows = ROW_BUILDERS[s](clawPose(f), isBlinking(f));
    const painters = resolvePainters(themeOpt);
    return rows.map((segments) => paintRow(segments, painters).replace(/\s+$/, ''));
  } catch (err) {
    return ['', '', '']; // degenerate 3-line placeholder: still never throws
  }
}

// 5-line banner: waving normal mascot + pixel "hhr" wordmark, side by side.
function renderMascotBanner(frame, opts) {
  try {
    const f = normalizeFrame(frame);
    const themeOpt = opts && typeof opts === 'object' ? opts.theme : null;
    const painters = resolvePainters(themeOpt);
    const mascotRows = normalRows(clawPose(f), isBlinking(f))
      .map((segments) => paintRow(segments, painters))
      .map((row) => row.replace(/\s+$/, ''));
    const wordmarkBold = withBold(painters && painters.shell);
    const gap = '   ';
    return WORDMARK_ROWS.map((wordRow, index) => {
      const mascotCell = (mascotRows[index] || '').padEnd(9, ' ');
      const wordCell = wordmarkBold ? wordmarkBold(wordRow) : wordRow;
      return (mascotCell + gap + wordCell).replace(/\s+$/, '');
    });
  } catch (err) {
    return ['', '', '', '', '']; // degenerate 5-line placeholder
  }
}

module.exports = {
  renderMascot,
  renderMascotBanner,
  clawPose,
  isBlinking,
  SIZES,
  LINES_BY_SIZE
};

// ---------------------------------------------------------------------------
// Self-test: MASCOT_SELFTEST=1 node src/mascot.js
// Renders every size/pose/blink combo, asserts line counts + determinism +
// HHR_NO_COLOR cleanliness, prints the big hero for eyeball QA.
// ---------------------------------------------------------------------------

function _selfTest() {
  const failures = [];
  const assert = (label, ok) => {
    if (!ok) failures.push(label);
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
  };

  for (const size of SIZES) {
    const lines = renderMascot(0, size);
    assert(`${size}: ${LINES_BY_SIZE[size]} lines`, lines.length === LINES_BY_SIZE[size]);
  }

  const open = renderMascot(0, 'normal').join('\n');
  const closed = renderMascot(2, 'normal').join('\n');
  assert('claws alternate open/closed across the wave cycle', open !== closed);
  assert('clawPose(0)=open, clawPose(2)=closed, clawPose(4)=open',
    clawPose(0) === 'open' && clawPose(2) === 'closed' && clawPose(4) === 'open');

  const awake = renderMascot(36, 'normal').join('\n');
  const blink = renderMascot(38, 'normal').join('\n');
  assert('eyes blink every ~40 frames (36 awake vs 38 shut)', awake !== blink);
  assert('isBlinking window', !isBlinking(36) && isBlinking(38) && isBlinking(39) && !isBlinking(40));

  const again = renderMascot(38, 'big').join('\n');
  assert('deterministic (same frame -> same bytes)', again === renderMascot(38, 'big').join('\n'));

  const garbage = renderMascot(Number.NaN, 'nope');
  assert('garbage frame/size falls back to normal 5 lines', garbage.length === 5);

  const banner = renderMascotBanner(0);
  assert('banner is 5 lines', banner.length === 5);
  assert('banner carries the wordmark', banner.every((line) => line.indexOf('\u2588') !== -1));

  if (process.env.HHR_NO_COLOR === '1') {
    const all = renderMascot(0, 'big').join('') + renderMascotBanner(0).join('');
    assert('HHR_NO_COLOR=1 strips every ANSI byte', all.indexOf('\x1b') === -1);
  } else {
    console.log('  (set HHR_NO_COLOR=1 to assert painter no-op)');
  }

  console.log('');
  console.log('mascot hero (big, eyes open, claws open):');
  for (const line of renderMascot(0, 'big')) console.log('  |' + line);
  console.log('');
  console.log('mascot hero (big, claws closed):');
  for (const line of renderMascot(2, 'big')) console.log('  |' + line);
  console.log('');
  console.log('banner (frame 0):');
  for (const line of renderMascotBanner(0)) console.log('  |' + line);

  console.log('');
  if (failures.length > 0) {
    console.log(`MASCOT SELFTEST RESULT: FAIL (${failures.length})`);
    process.exitCode = 1;
  } else {
    console.log('MASCOT SELFTEST RESULT: PASS — sizes, wave cycle, blink window, determinism, banner OK');
  }
}

if (process.env.MASCOT_SELFTEST) {
  _selfTest();
}
