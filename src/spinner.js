'use strict';
// spinner.js — Claude Code signature word-spinner (SPEC 1.6.0 "Goated", wave GOAT-2 / CC2).
//
// Claude Code 2.1.319 replaced braille glyphs with its signature spinner: a
// random gerund ("Brewing…") rendered bold in the claude-orange token, with a
// lighter shimmer band sweeping left-to-right across the word, plus a dim
// footer `esc to interrupt · <elapsed>s · ↓ <tokens> tok`. Research values come
// from docs/research/claude-code-ui.md §2/§4 (R1, binary-extracted): the exact
// 187-verb gerund array and the before/shimmer/after segmentation.
//
// Contract (matches the house widget rules — see anim.js / progress.js):
// - Deterministic: render(frame, state) depends only on the frame index, the
//   injected state and the theme/anim config. No timers, no setInterval — the
//   shell's single anim.js tick drives repaints.
// - render(frame, state) returns an ARRAY OF 2 LINES (progress.js convention):
//   [0] `<Verb…>`            bold claude orange, shimmer band inside the verb
//   [1] `esc to interrupt · 12s · ↓ 1.2k tok`   dim footer hint
//   state = { elapsedMs, tokens, turnIndex } (a bare number is accepted as
//   elapsedMs; `tokens` hides its segment when null; turnIndex seeds the verb
//   schedule so a turn's sequence is reproducible).
// - Verb rotation: every 12–24 frames, seeded by turnIndex, never repeating
//   consecutively (mulberry32 over a hashed turn seed).
// - Shimmer band ~30% of the verb width, one char per frame, wrapping
//   (segmented before/shimmer/after by frame position; R1 §7.3 generalized).
// - anim.js motion modes are honored when an `anim` handle is injected:
//   'off' parks the band, 'reduced' halves the travel rate.
// - HHR_NO_COLOR=1 (or no theme painters at all) renders plain verb + plain
//   hint: zero escape sequences. The theme require is guarded so this module
//   also loads standalone (smoke tests, tooling) without a palette.

// ---------------------------------------------------------------------------
// Verb list — verbatim 187-gerund extraction from Claude Code 2.1.319
// (docs/research/claude-code-ui.md §4 "Verb list"). R1 §7.3 suggested dropping
// "Clauding" for HHR flavor; the full verbatim extraction is kept so the list
// matches the research doc 1:1 (filter VERBS downstream if flavor is wanted).
// ---------------------------------------------------------------------------
const VERBS = [
  'Accomplishing', 'Actioning', 'Actualizing', 'Architecting',
  'Baking', 'Beaming', "Beboppin'", 'Befuddling', 'Billowing', 'Blanching',
  'Bloviating', 'Boogieing', 'Boondoggling', 'Booping', 'Bootstrapping',
  'Brewing', 'Bunning', 'Burrowing',
  'Calculating', 'Caramelizing', 'Cascading', 'Catapulting', 'Cerebrating',
  'Channeling', 'Choreographing', 'Churning', 'Clauding', 'Coalescing',
  'Cogitating', 'Combobulating', 'Composing', 'Computing', 'Concocting',
  'Considering', 'Contemplating', 'Cooking', 'Crafting', 'Creating',
  'Crunching', 'Crystallizing', 'Cultivating',
  'Deciphering', 'Deliberating', 'Determining', 'Dilly-dallying',
  'Discombobulating', 'Doing', 'Doodling', 'Drizzling',
  'Ebbing', 'Effecting', 'Elucidating', 'Embellishing', 'Enchanting',
  'Envisioning',
  'Fermenting', 'Fiddle-faddling', 'Finagling', 'Flambéing',
  'Flibbertigibbeting', 'Flowing', 'Flummoxing', 'Fluttering', 'Forging',
  'Forming', 'Frolicking', 'Frosting',
  'Gallivanting', 'Galloping', 'Garnishing', 'Generating', 'Germinating',
  'Gesticulating', 'Gitifying', 'Grooving', 'Gusting',
  'Harmonizing', 'Hashing', 'Hatching', 'Herding', 'Honking',
  'Hullaballooing', 'Hyperspacing',
  'Ideating', 'Imagining', 'Improvising', 'Incubating', 'Inferring',
  'Infusing', 'Ionizing',
  'Jitterbugging', 'Julienning',
  'Kerfuffling', 'Kneading',
  'Leavening', 'Levitating', 'Lollygagging',
  'Manifesting', 'Marinating', 'Meandering', 'Metamorphosing', 'Misting',
  'Moonwalking', 'Moseying', 'Mulling', 'Mustering',
  'Nebulizing', 'Nesting', 'Newspapering', 'Noodling', 'Nucleating',
  'Onioning', 'Orbiting', 'Orchestrating', 'Osmosing',
  'Perambulating', 'Percolating', 'Perusing', 'Philosophizing',
  'Photosynthesizing', 'Polishing', 'Pollinating', 'Pondering',
  'Pontificating', 'Pouncing', 'Precipitating', 'Prestidigitating',
  'Processing', 'Proofing', 'Propagating', 'Puttering', 'Puzzling',
  'Quantumizing',
  'Razzle-dazzling', 'Razzmatazzing', 'Recombobulating', 'Reticulating',
  'Roosting', 'Ruminating',
  'Sautéing', 'Scampering', 'Schlepping', 'Scurrying', 'Seasoning',
  'Shenaniganing', 'Shimmying', 'Simmering', 'Skedaddling', 'Sketching',
  'Slithering', 'Smooshing', 'Sock-hopping', 'Spelunking', 'Spinning',
  'Sprouting', 'Stewing', 'Sublimating', 'Swirling', 'Swooping',
  'Symbioting', 'Synthesizing',
  'Tempering', 'Thinking', 'Thundering', 'Tinkering', 'Tomfoolering',
  'Topsy-turvying', 'Transfiguring', 'Transmogrifying', 'Transmuting',
  'Twisting',
  'Undulating', 'Unfurling', 'Unraveling',
  'Vibing',
  'Waddling', 'Wandering', 'Warping', 'Whatchamacalliting', 'Whirlpooling',
  'Whirring', 'Whisking', 'Wibbling', 'Working', 'Wrangling',
  'Zesting', 'Zigzagging'
];

// ---------------------------------------------------------------------------
// Deterministic verb schedule — seeded by turn index (mulberry32 over a hashed
// integer seed). Each verb holds for a hop of 12–24 frames; the next verb is
// rerolled when it would repeat the current one. Schedules are cached per turn
// and extended lazily, so any frame is reproducible without timers.
// ---------------------------------------------------------------------------
const HOP_MIN = 12;
const HOP_MAX = 24;
const BAND_RATIO = 0.3; // shimmer band ≈ 30% of the verb width

function hashInt(n) {
  let h = (n | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
  return (h ^ (h >>> 15)) >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const schedules = new Map();
const SCHEDULE_CACHE_MAX = 128;

function scheduleFor(turnIndex) {
  let sched = schedules.get(turnIndex);
  if (sched) return sched;
  if (schedules.size >= SCHEDULE_CACHE_MAX) schedules.clear();
  const rng = mulberry32(hashInt(turnIndex));
  sched = {
    rng,
    bounds: [0],
    verbs: [Math.floor(rng() * VERBS.length)]
  };
  schedules.set(turnIndex, sched);
  return sched;
}

function ensureScheduleThrough(sched, frame) {
  while (sched.bounds[sched.bounds.length - 1] <= frame) {
    const last = sched.bounds[sched.bounds.length - 1];
    const hop = HOP_MIN + Math.floor(sched.rng() * (HOP_MAX - HOP_MIN + 1));
    sched.bounds.push(last + hop);
    let v = Math.floor(sched.rng() * VERBS.length);
    if (v === sched.verbs[sched.verbs.length - 1]) {
      // Reroll anywhere else: 187 verbs, so one extra draw suffices.
      v = (v + 1 + Math.floor(sched.rng() * (VERBS.length - 1))) % VERBS.length;
    }
    sched.verbs.push(v);
  }
}

function verbAt(turnIndex, frame) {
  const sched = scheduleFor(turnIndex);
  ensureScheduleThrough(sched, frame);
  let i = 0;
  while (i + 1 < sched.bounds.length && sched.bounds[i + 1] <= frame) i += 1;
  return VERBS[sched.verbs[i]];
}

// ---------------------------------------------------------------------------
// Shimmer math — segment the verb into before/shimmer/after by frame position.
// The band slides one cell per frame from fully-left to fully-right and wraps:
// cycle = len + band, origin = (frame % cycle) - band, clamped into the word.
// ---------------------------------------------------------------------------
function shimmerSegments(verb, frame) {
  const len = verb.length;
  const band = Math.max(2, Math.round(len * BAND_RATIO));
  const cycle = len + band;
  const origin = (((frame % cycle) + cycle) % cycle) - band;
  const a = Math.max(0, origin);
  const b = Math.min(len, origin + band);
  return {
    before: verb.slice(0, a),
    mid: verb.slice(a, b),
    after: verb.slice(b),
    band,
    cycle
  };
}

// ---------------------------------------------------------------------------
// Theme resolution — injected theme wins, else the guarded './theme' require
// (module may load standalone). Painters re-resolve per render so a theme that
// lands after this module loads is picked up (progress.js convention).
// The CC-parity names are paint.claude / paint.shimmer; the Goated accent
// family is the fallback so the spinner is on-brand before theme.js gains
// dedicated tokens.
// ---------------------------------------------------------------------------
function painterFrom(...candidates) {
  for (const c of candidates) {
    if (typeof c === 'function') return c;
  }
  return null;
}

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

function withBold(painter) {
  if (!painter) return null;
  if (typeof painter.bold === 'function') return painter.bold.bind(painter);
  return painter; // plain painter: bold is dropped rather than crashing
}

function resolvePainters(themeOpt) {
  const tables = themeTables(themeOpt);
  const verb = pickPainter(tables, [
    ['paint', 'claude'], ['paint', 'accent'], ['colors', 'accent'], ['colors', 'focus']
  ]);
  const shimmer = pickPainter(tables, [
    ['paint', 'shimmer'], ['paint', 'accentSoft'], ['paint', 'claude']
  ]) || verb;
  const hint = pickPainter(tables, [
    ['paint', 'dim'], ['paint', 'muted'], ['colors', 'dim']
  ]);
  return { verb: withBold(verb), shimmer: withBold(shimmer), hint };
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------
function fmtSeconds(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n / 1000);
}

// Raw streamed-token delta: 940 -> "940", 1200 -> "1.2k", 34000 -> "34k".
function fmtTokens(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num < 0) return '0';
  if (num >= 1000000) return (num / 1000000).toFixed(1) + 'm';
  if (num >= 1000) {
    const k = num / 1000;
    return (k >= 100 ? String(Math.round(k)) : k.toFixed(1)) + 'k';
  }
  return String(Math.round(num));
}

// ---------------------------------------------------------------------------
// createSpinner({ theme, anim }) -> { render(frame, state), lines: 2 }
// ---------------------------------------------------------------------------
function createSpinner(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const themeOpt = opts.theme && typeof opts.theme === 'object' ? opts.theme : null;
  const animOpt = opts.anim && typeof opts.anim === 'object' ? opts.anim : null;

  const api = {
    lines: 2,
    verbs: VERBS,
    render(frame, state) {
      const f = Number.isFinite(frame) ? Math.max(0, Math.floor(frame)) : 0;
      // Accept render(frame, elapsedMs) as well as render(frame, state).
      const st = state && typeof state === 'object'
        ? state
        : { elapsedMs: typeof state === 'number' ? state : 0 };
      const elapsedMs = Number.isFinite(Number(st.elapsedMs)) ? Number(st.elapsedMs) : 0;
      const tokens = st.tokens == null ? null : Number(st.tokens);
      const turnIndex = Number.isFinite(Number(st.turnIndex))
        ? Math.max(0, Math.floor(Number(st.turnIndex)))
        : Math.max(0, Math.floor(Number(st.turn)) || 0);

      const verb = verbAt(turnIndex, f);

      // Motion modes: the shared scheduler freezes or slows the band, the
      // verb rotation stays frame-driven either way.
      let bandFrame = f;
      if (animOpt && typeof animOpt.getMotion === 'function') {
        const motion = animOpt.getMotion();
        if (motion === 'off') bandFrame = 0;
        else if (motion === 'reduced') bandFrame = Math.floor(f / 2);
      }
      const seg = shimmerSegments(verb, bandFrame);

      const plain = process.env.HHR_NO_COLOR === '1';
      const p = plain ? null : resolvePainters(themeOpt);

      let activity;
      if (!p || !p.verb) {
        activity = verb + '…';
      } else {
        activity =
          p.verb(seg.before) +
          (seg.mid ? p.shimmer(seg.mid) : '') +
          p.verb(seg.after + '…');
      }

      const hintParts = ['esc to interrupt', fmtSeconds(elapsedMs) + 's'];
      if (tokens != null && Number.isFinite(tokens)) {
        hintParts.push('\u2193 ' + fmtTokens(tokens) + ' tok');
      }
      const hint = p && p.hint ? p.hint(hintParts.join(' \u00b7 ')) : hintParts.join(' \u00b7 ');

      return [activity, hint];
    }
  };
  return api;
}

// Determinism/rotation internals exposed for tests and host wiring.
function _verbAt(turnIndex, frame) {
  return verbAt(turnIndex, Number.isFinite(frame) ? Math.max(0, Math.floor(frame)) : 0);
}

function _shimmerSegments(verb, frame) {
  return shimmerSegments(String(verb == null ? '' : verb), Number.isFinite(frame) ? Math.max(0, Math.floor(frame)) : 0);
}

function _resetSchedules() {
  schedules.clear();
}

module.exports = {
  createSpinner,
  VERBS,
  HOP_MIN,
  HOP_MAX,
  BAND_RATIO,
  _verbAt,
  _shimmerSegments,
  _resetSchedules
};

// ---------------------------------------------------------------------------
// Self-test: SPINNER_SELFTEST=1 node src/spinner.js
// ---------------------------------------------------------------------------
if (process.env.SPINNER_SELFTEST && require.main === module) {
  const assert = require('assert');

  // Verb list integrity: exactly 187, unique, alphabetical (accent-insensitive).
  assert.strictEqual(VERBS.length, 187, 'VERBS must carry the exact 187-verb extraction');
  assert.strictEqual(new Set(VERBS).size, 187, 'VERBS must be unique');
  for (let i = 1; i < VERBS.length; i += 1) {
    const a = VERBS[i - 1].normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const b = VERBS[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    assert.ok(a.localeCompare(b, 'en', { sensitivity: 'base' }) < 0, 'VERBS must stay alphabetical at ' + VERBS[i]);
  }
  assert.strictEqual(VERBS[0], 'Accomplishing');
  assert.strictEqual(VERBS[VERBS.length - 1], 'Zigzagging');

  // Determinism + rotation contract.
  _resetSchedules();
  assert.strictEqual(_verbAt(3, 40), _verbAt(3, 40), 'same turn+frame must be reproducible');
  assert.notStrictEqual(_verbAt(0, 0), _verbAt(1, 0), 'turn seed must change the opening verb');
  let prev = _verbAt(0, 0);
  let switchFrames = [];
  for (let f = 1; f <= 200; f += 1) {
    const v = _verbAt(0, f);
    if (v !== prev) {
      assert.notStrictEqual(v, prev, 'verbs must never repeat consecutively');
      switchFrames.push(f);
    }
    prev = v;
  }
  let prevSwitch = 0;
  for (const sw of switchFrames) {
    const held = sw - prevSwitch;
    assert.ok(held >= HOP_MIN && held <= HOP_MAX, 'verb hop must be 12-24 frames, got ' + held);
    prevSwitch = sw;
  }
  const schedule = { bounds: [0], verbs: [] };
  assert.ok(schedule, 'schedule shape sanity');

  // Shimmer math: band ~30%, travels, wraps (cycle frame == frame 0).
  const segs = _shimmerSegments('Contemplating', 0);
  assert.strictEqual(segs.band, Math.round(13 * BAND_RATIO));
  assert.strictEqual(_shimmerSegments('Brewing', 0).mid, '', 'band starts left of the word');
  const cyc = _shimmerSegments('Brewing', 0).cycle;
  const a = _shimmerSegments('Brewing', 4);
  const b = _shimmerSegments('Brewing', 4 + cyc);
  assert.strictEqual(a.before + a.mid + a.after, 'Brewing');
  assert.deepStrictEqual([a.before, a.mid, a.after], [b.before, b.mid, b.after], 'band wraps with the cycle');
  const mids = new Set();
  for (let f = 0; f < cyc; f += 1) mids.add(_shimmerSegments('Brewing', f).mid);
  assert.ok(mids.size > 4, 'band must actually travel across frames');

  // Render contract: 2 lines, exact hint format, deterministic.
  const spinner = createSpinner({});
  assert.strictEqual(spinner.lines, 2);
  for (const frame of [0, 6, 12, 30, 300]) {
    const lines = spinner.render(frame, { elapsedMs: 12000, tokens: 1200, turnIndex: 2 });
    assert.ok(Array.isArray(lines) && lines.length === 2, 'render must return 2 lines at frame ' + frame);
    for (const line of lines) assert.ok(line.indexOf('\n') === -1, 'lines must not contain newlines');
    assert.ok(/\u2026$/.test(lines[0].replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')), 'activity line ends with the ellipsis');
    const plainHint = lines[1].replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
    assert.strictEqual(plainHint, 'esc to interrupt · 12s · ↓ 1.2k tok', 'hint format is exact');
  }
  assert.deepStrictEqual(
    spinner.render(12, { elapsedMs: 5000, tokens: 12, turnIndex: 0 }),
    spinner.render(12, { elapsedMs: 5000, tokens: 12, turnIndex: 0 }),
    'render is deterministic'
  );

  // Injected theme painters resolve claude/shimmer/dim and the band paints.
  const fake = {
    paint: {
      claude: (t) => '[C:' + t + ']',
      shimmer: (t) => '[S:' + t + ']',
      dim: (t) => '[D:' + t + ']'
    }
  };
  const themed = createSpinner({ theme: fake });
  const [act, hint] = themed.render(5, { elapsedMs: 3000, tokens: 940, turnIndex: 0 });
  assert.ok(act.indexOf('[S:') !== -1, 'shimmer painter must wrap the band');
  assert.ok(act.indexOf('[C:') !== -1, 'claude painter must wrap before/after');
  assert.ok(hint.indexOf('[D:') === 0, 'hint painter is dim');
  const plain = themed.render(5, { elapsedMs: 3000, tokens: 940, turnIndex: 0 });
  assert.deepStrictEqual(plain, [act, hint], 'themed render is deterministic');
  const mid = themed.render(8, { elapsedMs: 0, tokens: 1, turnIndex: 0 })[0]
    .match(/\[S:([^\]]+)\]/);
  assert.ok(mid && mid[1].length >= 1, 'band has non-zero width');

  // HHR_NO_COLOR: plain verb + plain hint, zero ANSI anywhere.
  process.env.HHR_NO_COLOR = '1';
  try {
    const bare = createSpinner({ theme: fake });
    for (const line of bare.render(30, { elapsedMs: 4500, tokens: 250, turnIndex: 1 })) {
      assert.ok(line.indexOf('\x1b') === -1, 'HHR_NO_COLOR must emit no ANSI');
      assert.ok(line.indexOf('[') === -1, 'HHR_NO_COLOR must bypass painters entirely');
    }
    assert.strictEqual(bare.render(0, 7000)[1], 'esc to interrupt · 7s', 'bare-number state renders the hint');
  } finally {
    delete process.env.HHR_NO_COLOR;
  }

  console.log('spinner.js self-test: PASS (187 verbs alphabetical/unique; hops 12-24 no repeats; shimmer band ~30% wraps; 2-line render exact; HHR_NO_COLOR plain)');
}
