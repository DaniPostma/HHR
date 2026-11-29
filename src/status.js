const { visibleWidth } = require('./ansi');
const { colors, dim, THEME_150, THEME_160 } = require('./theme');

const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;

function safeText(value, limit = 96) {
  return String(value == null ? '' : value)
    .replace(ANSI, '')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

function charWidth(char) {
  const code = char.codePointAt(0);
  if (/^[\p{Mark}\u200d\ufe00-\ufe0f\u{1f3fb}-\u{1f3ff}]$/u.test(char)) return 0;
  return (code >= 0x1100 && (
    code <= 0x115f || code === 0x2329 || code === 0x232a ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe19) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f000 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  )) ? 2 : 1;
}

function truncateAnsi(value, maxWidth) {
  if (maxWidth <= 0) return '';
  let out = '';
  let width = 0;
  let hasStyle = false;
  const input = String(value);
  for (let i = 0; i < input.length && width < maxWidth;) {
    if (input[i] === '\x1b') {
      const match = input.slice(i).match(/^\x1b\[[0-?]*[ -/]*[@-~]/);
      if (match) {
        out += match[0];
        hasStyle = true;
        i += match[0].length;
        continue;
      }
    }
    const code = input.codePointAt(i);
    const char = String.fromCodePoint(code);
    const nextWidth = charWidth(char);
    if (width + nextWidth > maxWidth) break;
    out += char;
    width += nextWidth;
    i += char.length;
  }
  if (hasStyle) out += '\x1b[0m';
  return out;
}

// ---------------------------------------------------------------------------
// 1.5.0 "Silk" status bar: one row of named segments (state, model, workflow,
// tokens, provider/pool, session, permission mode) joined by animated
// separators, with the release/update notice pinned right.
// 1.5.2 "Obsidian": separators sweep the accent→accent2 gradient by frame,
// fixed UI labels render as dim small caps, and state glyphs ride the dark
// ok/warn/bad tokens. Segments, exports and width behavior are unchanged.
// 1.5.3 "Foundry" (A17/A19): two additive trust segments join the row —
// free-tier capacity (`quota N left` from X-Gateway-Remaining via
// setCapacity) and a compact context budget meter (5-cell block bar +
// `ctx NN%` via setContextMeter). Both hide when unset, ride the theme
// painters, and slot into the same width-exact drop system.
//
// 1.6.0 "Goated" (X6): the palette flips WARM (charcoal canvas, terracotta
// accent). The bar rides that flip entirely through theme tokens — shimmer
// ramp resolves the warm accent→accent-2 pair from THEME_160 (nested
// accent.base / top-level accent2), labels stay small-caps on the warm muted
// ink, state glyphs stay on warm ok/warn/bad. Segments, exports, width math
// and the anim.js frame contract are unchanged.
//
// Animation rules (see SPEC-150 prime directive 1):
// - anim.js (K2) is the ONE shared frame scheduler for the whole app. Every
//   animated glyph below (shimmering separators, workflow spinner) is a pure
//   function of the frame counter read from anim.js — this file never starts
//   a timer and never calls setInterval; the shell render loop decides when
//   the row repaints.
// - workflow.js (K14) owns the long-running workflow engine. The bar consumes
//   it through its `active()`/`get()` API (injected via setWorkflowSource by
//   the shell, or discovered on the module when it exports a shared instance)
//   and falls back to the legacy setStage chip while no live workflow exists.
// - renderStatusBar stays deterministic: same state + width + frame in, same
//   line out. No emojis — braille/blocks/box glyphs only.
// - renderStatusDebounced (GOAT-2, R1 finding) is the frame-loop entry point:
//   Claude Code redraws its custom status line at most every 300 ms
//   (docs/research/claude-code-ui.md §2 "300 ms debounce" / §4 anti-flicker).
//   The wrapper caches the last rendered line and only recomputes through
//   renderStatusBar when the state JSON changes or the 300 ms window expires.
//   Date.now() is used only for debounce bookkeeping — zero timers are ever
//   started here, the shell frame loop still drives every call, and the line
//   itself stays a pure function of (state, frame).
// ---------------------------------------------------------------------------

// 1.5.2 "Obsidian": painters resolve through the newest theme first and fall
// back to Silk, then to the legacy colors object, so the bar renders correctly
// before and after the theme flip. HHR_NO_COLOR stays respected because every
// painter comes from theme.js's level-bound chalk (level 0 strips to plain
// text), and the shimmer gradient below mirrors that same level rule.
const OBSIDIAN_PAINT = (THEME_160 && THEME_160.paint) || {};
const SILK_PAINT = (THEME_150 && THEME_150.paint) || {};
function paint(name, fallback) {
  return OBSIDIAN_PAINT[name] || SILK_PAINT[name] || fallback;
}

// Foreground ink: Obsidian/Silk expose the body color under `ink`; legacy
// callers know it as colors.fg. State glyphs map onto the dark palette's
// ok/warn/bad/accent tokens with the legacy names as fallback.
const FG = paint('ink', null) || paint('fg', colors.fg);
const OK = paint('ok', colors.green);
const WARN = paint('warn', colors.yellow);
const BAD = paint('bad', colors.red);
const ACCENT = paint('accent', colors.accent);
const LABEL_INK = paint('muted', colors.dim);

// Small-caps mono labels (design system): fixed UI words render uppercased in
// the muted ink. Uppercasing keeps the exact same character count as the old
// lowercase labels, so every width calculation below is unchanged.
function label(text) {
  return LABEL_INK(String(text).toUpperCase());
}

// Shared scheduler consumers: resolved lazily so the bar also boots cleanly
// in a pre-landing tree (smoke tests, partial waves). A failed require is not
// fatal; the fallbacks below keep the contract intact.
let animModule;
function loadAnim() {
  if (animModule !== undefined) return animModule;
  try {
    animModule = require('./anim'); // shared frame scheduler (anim.js, K2)
  } catch (_) {
    animModule = null;
  }
  return animModule;
}

// workflow.js (K14) exports only createWorkflow(store): the shell owns the
// instance, so the live engine reaches this bar through setWorkflowSource()
// (index.js wiring is K1's). A module-level shared instance is probed as a
// fallback for forward compatibility.
let workflowModule;
function loadWorkflow() {
  if (workflowModule !== undefined) return workflowModule;
  try {
    workflowModule = require('./workflow'); // workflow engine (workflow.js, K14)
  } catch (_) {
    workflowModule = null;
  }
  return workflowModule;
}

// Injected by the shell (index.js) after createWorkflow() builds the live
// instance; accepts the workflow API object or a function returning it.
let workflowSource = null;
function setWorkflowSource(source) {
  workflowSource = typeof source === 'function' || (source && typeof source === 'object') || source === null
    ? source
    : null;
}

function resolveFrame(explicit) {
  if (Number.isFinite(explicit)) return Math.max(0, Math.floor(explicit));
  const anim = loadAnim();
  if (anim && typeof anim.frame === 'function') {
    try {
      const value = anim.frame();
      if (Number.isFinite(value)) return Math.abs(Math.floor(value));
    } catch (_) { /* fall through to clock-derived frame */ }
  }
  // anim.js unavailable: derive the phase from the wall clock so separators
  // still shimmer in pre-landing trees. The shared scheduler path above is
  // the one production takes.
  return Math.abs(Math.floor(Date.now() / 80));
}

const SEPARATOR_GLYPHS = ['│', '┆', '┇', '┊', '┋'];
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

// Gradient shimmer (1.5.2 "Obsidian"): every divider glyph sits on the
// accent→accent2 ramp and the ramp sweeps along the row as frames advance,
// ping-pong style so neither end ever pops. Divider `index` offsets its point
// on the ramp, so a row of separators reads as one moving sheen rather than a
// second spinner. Pure function of the frame counter — no timers here.
const SHIMMER_PERIOD = 60; // frames for one end-to-end sweep
const SHIMMER_LAG = 0.22;  // ramp offset per divider index across the row
const SHIMMER_STEPS = 24;  // quantized ramp == painter cache size

// Raw hex stops for the ramp: read the warm token table defensively — flat
// fields (tokens.*), legacy buckets (colors.*, palette.*) AND the nested
// token groups THEME_160 actually exposes (accent.base, ink.*, status.*).
// Falls back to the 1.6.0 spec warm hexes so the sweep reads terracotta even
// in a pre-flip tree.
function tokenHex(keys, fallback) {
  const tokens = THEME_160 || {};
  const groups = [tokens, tokens.colors, tokens.palette, tokens.accent, tokens.ink, tokens.status]
    .filter((source) => source && typeof source === 'object' && !Array.isArray(source));
  for (const key of keys) {
    for (const group of groups) {
      const value = group[key];
      if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) return value;
    }
  }
  return fallback;
}

// Shimmer endpoints = the design system's accent pair. Start keys probe the
// accent group first ('base' resolves nested accent.base once the warm table
// lands); end keys keep 'accent2' so the sweep tracks whichever accent-2 the
// live theme declares.
const SHIMMER_STOPS = [
  tokenHex(['accent', 'base', 'accentBase', 'accentDeep', 'accentWarm'], '#d4775c'),
  tokenHex(['accent2', 'accentCool', 'accentSoft'], '#7aa2d6'),
];

// Gradient painters need arbitrary interpolated hexes, which no single theme
// painter covers; build them on a chalk instance bound to the same level rule
// as theme.js so HHR_NO_COLOR / non-TTY output strips to plain glyphs.
let shimmerChalk = null;
try {
  const chalkModule = require('chalk');
  const Chalk = chalkModule.Chalk || (chalkModule.default && chalkModule.default.constructor) || chalkModule.Instance || chalkModule;
  shimmerChalk = new Chalk({ level: process.stdout.isTTY && process.env.HHR_NO_COLOR !== '1' ? 3 : 0 });
} catch (_) {
  shimmerChalk = null; // no chalk: separators render as bare glyphs
}

const shimmerPainters = new Map();
function gradientPaint(step) {
  if (!shimmerChalk) return (text) => text;
  let painter = shimmerPainters.get(step);
  if (painter === undefined) {
    const t = SHIMMER_STEPS <= 1 ? 0 : step / (SHIMMER_STEPS - 1);
    const rgb = [0, 1, 2].map((channel) => {
      const lo = parseInt(SHIMMER_STOPS[0].slice(1 + channel * 2, 3 + channel * 2), 16);
      const hi = parseInt(SHIMMER_STOPS[1].slice(1 + channel * 2, 3 + channel * 2), 16);
      return Math.round(lo + (hi - lo) * t);
    });
    painter = shimmerChalk.rgb(rgb[0], rgb[1], rgb[2]);
    shimmerPainters.set(step, painter);
  }
  return painter;
}

// Segment separators: the glyph still steps slowly (every 6 frames, as in
// 1.5.0) while the ink sweeps the accent→accent2 gradient by frame; dividers
// further right in the row ride an offset point on the same ramp.
function separator(frame, index = 0) {
  const glyph = SEPARATOR_GLYPHS[Math.floor(frame / 6) % SEPARATOR_GLYPHS.length];
  const phase = ((frame / SHIMMER_PERIOD) + index * SHIMMER_LAG) % 2;
  const t = phase <= 1 ? phase : 2 - phase;
  return gradientPaint(Math.round(t * (SHIMMER_STEPS - 1)))(glyph);
}

function spinnerGlyph(frame) {
  return SPINNER_FRAMES[Math.floor(frame / 2) % SPINNER_FRAMES.length];
}

function formatCount(value) {
  if (!Number.isSafeInteger(value) || value < 0) return '';
  if (value >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}

function formatElapsed(ms) {
  if (!Number.isFinite(ms) || ms < 1000) return '';
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${String(seconds % 60).padStart(2, '0')}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h${String(minutes % 60).padStart(2, '0')}m`;
}

// Workflow stage chip state (see agent.js `{ phase: 'workflow', stage }`).
const WORKFLOW_STAGES = ['investigate', 'mutate', 'verify', 'summarize'];
let workflowStage = null;

/**
 * Show/update/clear the workflow stage chip in the status bar.
 * Pass one of 'investigate' | 'mutate' | 'verify' | 'summarize', or null to
 * clear. Unknown values clear the chip so a stale stage never lingers.
 */
function setStage(stage) {
  workflowStage = WORKFLOW_STAGES.includes(stage) ? stage : null;
  return workflowStage;
}

function getStage() {
  return workflowStage;
}

// Pushed token totals for the active session (mirrors session_store usage
// fields). The shell may pass the same shape per call instead.
let tokenTotals = null;
function setTokens(totals) {
  tokenTotals = totals && typeof totals === 'object' ? totals : null;
  return tokenTotals;
}

// Pushed session label (tab title) for the session segment.
let sessionLabel = null;
function setSession(session) {
  const text = safeText(session, 48);
  sessionLabel = text || null;
  return sessionLabel;
}

// Pushed provider pool state: number, { size, active, mode } or text.
let poolState = null;
function setPool(pool) {
  poolState = pool == null ? null : pool;
  return poolState;
}

// Free-tier capacity (A17/A19): remaining request capacity surfaced from the
// gateway's X-Gateway-Remaining header (router.report() -> gateway -> shell).
// null clears/hides the segment; 0 still renders — honest free-tier display
// means an exhausted quota stays visible instead of silently disappearing.
// Non-finite or negative input is rejected so a bad header can never paint.
let capacityRemaining = null;
function setCapacity(remaining) {
  if (remaining == null) {
    capacityRemaining = null;
    return null;
  }
  const value = Number(remaining);
  capacityRemaining = Number.isFinite(value) && value >= 0
    ? Math.min(Math.floor(value), Number.MAX_SAFE_INTEGER)
    : null;
  return capacityRemaining;
}

function getCapacity() {
  return capacityRemaining;
}

// Context budget meter (A17/A19): { used, budget } token counts pushed from
// context.js stats via the shell. Unset/null hides the segment; a budget of
// zero or non-finite input is rejected so the meter never divides by zero.
let contextMeter = null;
function setContextMeter(meter) {
  if (!meter || typeof meter !== 'object') {
    contextMeter = null;
    return null;
  }
  const used = Number.isFinite(meter.used) && meter.used >= 0 ? meter.used : null;
  const budget = Number.isFinite(meter.budget) && meter.budget > 0 ? meter.budget : null;
  contextMeter = used != null && budget != null ? { used, budget } : null;
  return contextMeter;
}

function getContextMeter() {
  return contextMeter;
}

function workflowApi() {
  if (workflowSource) {
    const api = typeof workflowSource === 'function' ? workflowSource() : workflowSource;
    if (api && typeof api.active === 'function') return api;
  }
  const mod = loadWorkflow();
  const shared = mod && [mod, mod.default, mod.instance, mod.shared, mod.workflow]
    .find((candidate) => candidate && typeof candidate.active === 'function');
  return shared || null;
}

// Snapshot for the workflow segment, aligned with workflow.js snapshots:
// { id, title, status, steps: [{ id, title, status, ... }], progress:
// { total, done, failed, active, current, pct, complete } }. Only active
// workflows surface here (workflow.js active() filters); everything is
// defensive so any shape change degrades to "no segment", never a crash.
function workflowSnapshot() {
  const api = workflowApi();
  if (!api) return null;
  try {
    const active = api.active();
    if (!active || typeof active !== 'object') return null;
    const steps = Array.isArray(active.steps) ? active.steps : [];
    const progress = active.progress && typeof active.progress === 'object' ? active.progress : {};
    const total = Number.isSafeInteger(progress.total) ? progress.total : steps.length;
    const done = Number.isSafeInteger(progress.done) ? progress.done
      : steps.filter((step) => step && step.status === 'done').length;
    return {
      title: safeText(active.title || active.id || '', 24),
      done,
      total,
      failed: (Number.isSafeInteger(progress.failed) && progress.failed > 0) || active.status === 'failed',
    };
  } catch (_) {
    return null;
  }
}

// Workflow segment: live engine snapshot when the shell injected or exported
// one, otherwise the legacy stage chip. Empty when idle so the row stays calm.
function workflowSegment(frame, style) {
  const snap = workflowSnapshot();
  const stage = getStage();
  if (snap && snap.total > 0) {
    const glyph = (snap.failed ? BAD : ACCENT)(spinnerGlyph(frame));
    const count = FG(`${snap.done}/${snap.total}`);
    if (style === 'compact' || !snap.title) return `${glyph} ${label('wf')} ${count}`;
    const title = dim(snap.title);
    return `${glyph} ${title} · ${count}`;
  }
  if (stage) {
    if (style === 'compact') return `${ACCENT('»')} ${FG(stage)}`;
    return `${ACCENT(spinnerGlyph(frame))} ${FG(stage)}`;
  }
  return '';
}

function tokensSegment(style) {
  const usage = tokenTotals && typeof tokenTotals === 'object' ? tokenTotals : null;
  if (!usage) return '';
  const input = Number.isSafeInteger(usage.inputTokens) ? usage.inputTokens : null;
  const output = Number.isSafeInteger(usage.outputTokens) ? usage.outputTokens : null;
  if (input == null && output == null) return '';
  if (style === 'verbose' && input != null && output != null) {
    return `${label('in')} ${FG(formatCount(input))} ${dim('·')} ${label('out')} ${FG(formatCount(output))}`;
  }
  const total = (input || 0) + (output || 0);
  return `${label('tok')} ${FG(formatCount(total))}`;
}

// Free-tier capacity segment: `quota 12 left` rendered dim (muted ink via the
// theme painters, small-caps labels like the rest of the row). Hidden while
// no capacity value is pushed; width is 11 + digits, always exact.
function capacitySegment() {
  if (capacityRemaining == null) return '';
  return `${label('quota')} ${LABEL_INK(String(capacityRemaining))} ${label('left')}`;
}

// Context budget meter segment: compact 5-cell block bar + `ctx 41%`. Fill
// pressure rides the theme's state tokens (accent -> warn -> bad) so an
// approaching budget reads at a glance; the block glyphs are single-width in
// charWidth(), so the width-exact segment math is untouched.
const CTX_BAR_CELLS = 5;
function contextSegment() {
  const meter = contextMeter;
  if (!meter) return '';
  const ratio = Math.max(0, Math.min(1, meter.used / meter.budget));
  const pct = Math.round(ratio * 100);
  const pressure = pct >= 90 ? BAD : pct >= 70 ? WARN : ACCENT;
  const filled = Math.max(0, Math.min(CTX_BAR_CELLS, Math.round(ratio * CTX_BAR_CELLS)));
  const bar = pressure('█'.repeat(filled)) + LABEL_INK('░'.repeat(CTX_BAR_CELLS - filled));
  return `${label('ctx')} ${bar} ${FG(`${pct}%`)}`;
}

function providerSegment(opts, style) {
  const gatewayCount = Array.isArray(opts.gateways)
    ? opts.gateways.length
    : (typeof opts.gateways === 'number' && Number.isFinite(opts.gateways) ? Math.max(0, Math.floor(opts.gateways)) : 0);
  const pool = opts.pool != null ? opts.pool : poolState;
  let size = gatewayCount;
  let activeCount = gatewayCount;
  let mode = '';
  if (typeof pool === 'number' && Number.isFinite(pool)) {
    size = Math.max(0, Math.floor(pool));
    activeCount = size;
  } else if (pool && typeof pool === 'object') {
    const poolSize = Number.isSafeInteger(pool.size) ? pool.size : null;
    const poolActive = Number.isSafeInteger(pool.active) ? pool.active : null;
    if (poolSize != null) size = poolSize;
    if (poolActive != null) activeCount = poolActive;
    mode = safeText(pool.mode || pool.state || '', 16);
  }
  const provider = safeText(opts.provider, 20);
  const route = safeText(opts.lastRoute === 'kilocode' ? 'Kilo Code' : opts.lastRoute, 20);
  if (!provider && !size && !route) return '';
  const poolLabel = size ? `${label('pool')} ${activeCount}/${size}` : '';
  const viaLabel = !opts.busy && route && (!provider || route.toLowerCase() !== provider.toLowerCase())
    ? `${label('via')} ${route}`
    : '';
  const verbose = [provider, [poolLabel, mode].filter(Boolean).join(' ') || '', viaLabel].filter(Boolean);
  if (style === 'verbose') {
    return verbose.map((part, index) => (index === 0 ? FG(part) : dim(part))).join(dim(' · '));
  }
  const compact = [provider, poolLabel].filter(Boolean);
  if (!compact.length) return '';
  return FG(compact.join(' '));
}

function sessionSegment(style) {
  const session = safeText(sessionLabel, 28);
  if (!session) return '';
  if (style === 'verbose') return `${label('session')} ${FG(session)}`;
  return FG(session);
}

function modeSegment(opts) {
  const rawMode = opts.permissionMode || opts.permission;
  const promptModeLabel = rawMode === 'confirm-before-send' ? 'confirm' : rawMode === 'auto' ? 'auto' : safeText(rawMode, 16);
  // No mode info at all (empty settings field, direct renderer callers): show
  // the honest minimal label instead of leaking "undefined · tools ask".
  const modeLabel = opts.toolMode === 'allow-for-run' ? 'full access' : [promptModeLabel, 'tools ask'].filter(Boolean).join(' · ');
  const mode = safeText(modeLabel, 28);
  return mode ? label(mode) : '';
}

function modelSegment(opts) {
  const model = safeText(opts.model, 40);
  return model ? FG(model) : '';
}

function renderStatusBar(width, { gateways, lastRoute, version, update, provider, model, permission, permissionMode, toolMode, busy = false, activity = '', elapsedMs, session, tokens, usage, pool, capacity, contextMeter, frame } = {}) {
  const w = Math.max(0, Math.floor(Number(width) || 0));
  if (w === 0) return '';

  if (tokens !== undefined) setTokens(tokens);
  if (usage !== undefined) setTokens(usage);
  if (session !== undefined) setSession(session);
  if (pool !== undefined) setPool(pool);
  if (capacity !== undefined) setCapacity(capacity);
  if (contextMeter !== undefined) setContextMeter(contextMeter);
  const frameValue = resolveFrame(frame);

  // Anchor segment: readiness + live progress, kept from the 1.4.3 contract.
  // Narrow rows spend segment data first (drop ladder below); only after
  // every segment-drop trial fails does the anchor degrade in steps
  // (full -> no elapsed -> no activity -> bare glyph). State glyphs
  // ride the dark palette's ok/warn tokens (legacy green/yellow fallback).
  const dot = busy ? WARN('◌') : OK('●');
  const stateLabel = busy ? 'working' : 'ready';
  const activityLabel = busy ? safeText(activity, 42) : '';
  const elapsed = busy ? formatElapsed(elapsedMs) : '';
  const anchorFull = busy
    ? `${dot} ${FG(stateLabel)}${dim(` · ${[activityLabel, elapsed].filter(Boolean).join(' · ') || 'starting'}`)}`
    : `${dot} ${FG(stateLabel)}`;
  const anchorNoElapsed = busy && activityLabel
    ? `${dot} ${FG(stateLabel)}${dim(` · ${activityLabel}`)}`
    : anchorFull;
  const anchorLabelOnly = `${dot} ${FG(stateLabel)}`;
  const anchorCandidates = [anchorFull, anchorNoElapsed, anchorLabelOnly, dot]
    .filter((value, index, list) => list.indexOf(value) === index);

  // Named segments, display order. dropRank: higher drops first when the
  // row runs out of width; the anchor only degrades after every segment is
  // spent, and the bare glyph is the last resort before the tiny path.
  const segments = [
    { id: 'anchor', dropRank: 0, render: (style) => style(anchorCandidates[0]) },
    { id: 'model', dropRank: 0, render: (style) => modelSegment({ model }) },
    { id: 'workflow', dropRank: 10, render: (style) => workflowSegment(frameValue, style) },
    { id: 'ctxmeter', dropRank: 12, render: () => contextSegment() },
    { id: 'tokens', dropRank: 20, render: (style) => tokensSegment(style) },
    { id: 'provider', dropRank: 30, render: (style) => providerSegment({ gateways, lastRoute, provider, busy, pool }, style) },
    // Trust segments (A17/A19): capacity + ctx meter drop only after the
    // legacy consumption segments — free-tier honesty outranks convenience.
    { id: 'capacity', dropRank: 18, render: () => capacitySegment() },
    { id: 'session', dropRank: 40, render: (style) => sessionSegment(style) },
    { id: 'mode', dropRank: 50, render: () => modeSegment({ permission, permissionMode, toolMode }) },
  ];
  const dropOrder = [...segments].sort((a, b) => b.dropRank - a.dropRank);
  const trials = [];
  for (const style of ['verbose', 'compact']) {
    // drop can reach segments.length: the anchor-only trial is the last
    // resort before the tiny-width path (mirrors the 1.4.3 `dot` fallback).
    for (let drop = 0; drop <= segments.length; drop += 1) {
      const skipped = new Set(dropOrder.slice(0, drop).map((segment) => segment.id));
      trials.push({ style, skipped });
    }
  }

  const ver = safeText(version || '0.0.0', 24);
  const rightParts = [label(`hhr v${ver}`)];
  const availableVersion = safeText(update && update.version, 24);
  if (update && update.available) {
    const updateLabel = availableVersion ? `update v${availableVersion} available` : 'update available';
    rightParts.push(WARN(updateLabel));
  }
  const compactRight = update && update.available
    ? `${label(`v${ver}`)} ${WARN(availableVersion ? `↑${availableVersion}` : '↑ update')}`
    : null;
  const tinyUpdate = update && update.available ? `${label(`v${ver}`)}${WARN('↑')}` : null;
  const rightCandidates = [rightParts.join(' '), compactRight, tinyUpdate, label(`hhr v${ver}`), label(`v${ver}`)].filter(Boolean);

  const renderLeft = (anchor, trial) => {
    const parts = [anchor];
    for (const segment of segments) {
      if (trial.skipped.has(segment.id)) continue;
      let text = '';
      try {
        text = segment.render(trial.style);
      } catch (_) {
        text = '';
      }
      if (text) parts.push(text);
    }
    // Interleave separators with their row index so each divider rides an
    // offset point on the shimmer ramp (see separator()); every divider is
    // still exactly one glyph wide, so the width math is untouched.
    let body = '';
    parts.forEach((part, index) => {
      if (index > 0) body += ` ${separator(frameValue, index - 1)} `;
      body += part;
    });
    return { text: body, width: visibleWidth(body) };
  };

  // Fit ladder, outermost to innermost: anchor -> right -> segment drops.
  // The anchor degrades one step only after every segment-drop trial has
  // failed for EVERY right form, and the right side compacts (full notice ->
  // compact -> version tail) before the anchor loses its state label. This
  // keeps both ladders monotone as width shrinks — under the previous
  // right-outer order a wide-enough right tail could strip the anchor to the
  // bare glyph and the label then popped back at the next narrower width.
  for (const anchor of anchorCandidates) {
    for (const right of rightCandidates) {
      const rightWidth = visibleWidth(right);
      for (const trial of trials) {
        const left = renderLeft(anchor, trial);
        const gap = w - left.width - rightWidth;
        if (gap >= 1) return left.text + ' '.repeat(gap) + right;
      }
    }
  }

  // At very narrow widths, preserve the version tail (the useful identifier)
  // and spend any remaining cells on the ready indicator.
  const tinyVersion = truncateAnsi(label(`v${ver}`), Math.max(0, w - (update && update.available && w > 1 ? 1 : 0)));
  const versionWidth = visibleWidth(tinyVersion);
  if (update && update.available && versionWidth < w) {
    return tinyVersion + WARN('↑') + ' '.repeat(w - versionWidth - 1);
  }
  if (versionWidth < w) {
    const marker = truncateAnsi(dot, w - versionWidth);
    const markerWidth = visibleWidth(marker);
    return marker + ' '.repeat(w - markerWidth - versionWidth) + tinyVersion;
  }
  return tinyVersion;
}

// ---------------------------------------------------------------------------
// 300 ms statusline debounce (GOAT-2, R1 finding: Claude Code debounces its
// custom status line at 300 ms). renderStatusDebounced(state) is the frame
// loop's cheap entry point: it returns the cached line unchanged while the
// state is stable and the window is open, and falls through to the immediate
// path (renderStatusBar) on a state change or window expiry — a throttle, not
// a trailing debounce, so the row is never staler than one window.
//
// Contract rules:
// - Deterministic + zero timers: Date.now() only books the last recompute;
//   nothing is scheduled, and the shell frame loop keeps driving every call.
// - The animation frame is deliberately NOT part of the change key. Shimmer
//   separators and spinner glyphs advance through the 300 ms expiry instead,
//   so the bar repaints at most ~3.3×/s no matter how fast frames arrive.
// - Module-level segment sources (setStage/setTokens/setSession/setPool/
//   setCapacity/setContextMeter + the live workflow snapshot) shape the row
//   from outside `state`, so a cheap snapshot of them joins the key.
// - elapsedMs is quantized to whole seconds for keying: formatElapsed() only
//   ever displays second granularity, so two states in the same second render
//   byte-identical lines and a per-frame elapsed tick must not force a
//   recompute.
// - If the state cannot be stringified (cyclic/exotic input) the key is null
//   and every call recomputes — we never return a stale line blindly.
// ---------------------------------------------------------------------------
const STATUS_DEBOUNCE_MS = 300;
let statusDebounceCache = null; // { key, line, at }

function statusDebounceKey(state) {
  const {
    frame, tokens, usage, session, pool, capacity, contextMeter, elapsedMs,
    ...restState
  } = (state && typeof state === 'object') ? state : {};
  const snapshot = {
    ...restState,
    elapsedSec: Number.isFinite(elapsedMs) && elapsedMs >= 0
      ? Math.floor(elapsedMs / 1000)
      : null,
    stage: getStage(),
    tokens: tokenTotals,
    session: sessionLabel,
    pool: poolState,
    capacity: capacityRemaining,
    meter: contextMeter,
    workflow: workflowSnapshot(),
  };
  try {
    return JSON.stringify(snapshot);
  } catch (_) {
    return null;
  }
}

/**
 * Debounced status render for the shell frame loop. Pass the same state
 * object renderStatusBar takes, with `width` included:
 *   renderStatusDebounced({ width, busy, model, ... })
 * The legacy (width, opts) call shape is tolerated too. Returns the rendered
 * row; within the 300 ms window with an unchanged state it returns the cached
 * line (same string) without touching renderStatusBar.
 */
function renderStatusDebounced(state, legacyOpts) {
  let renderState = state;
  if (typeof state === 'number') {
    renderState = legacyOpts && typeof legacyOpts === 'object'
      ? { ...legacyOpts, width: state }
      : { width: state };
  } else if (!state || typeof state !== 'object') {
    renderState = {};
  }
  const key = statusDebounceKey(renderState);
  const cached = statusDebounceCache;
  if (cached && key !== null && cached.key === key
      && Date.now() - cached.at < STATUS_DEBOUNCE_MS) {
    return cached.line;
  }
  const line = renderStatusBar(renderState.width, renderState);
  statusDebounceCache = { key, line, at: Date.now() };
  return line;
}

module.exports = { renderStatusBar, renderStatusDebounced, STATUS_DEBOUNCE_MS, setStage, getStage, setWorkflowSource, setTokens, setSession, setPool, setCapacity, getCapacity, setContextMeter, getContextMeter, WORKFLOW_STAGES };
