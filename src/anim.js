'use strict';
// anim.js — shared animation frame scheduler (SPEC 1.5.0 "Silk", K2 owns).
//
// One timer for the whole application. Everything animated subscribes here via
// onFrame(cb); never create a setInterval for animation anywhere else in the
// TUI. Callbacks are coalesced onto a single 80ms tick and receive the global
// frame counter, so widgets stay deterministic: render(frame) output depends
// only on widget state + the frame index handed to them.
//
// Zero dependencies (node core only). CommonJS, matching tui/src style.
//
// SPEC 1.5.2 "Obsidian" (T12): additive, timer-free motion math — easing
// intensity ramps, shimmer sweeps, spinner cadence tiers. Pure functions only:
// they never arm timers, mutate state, or touch the frame counter, so the
// single-timer contract below is untouched.

const DEFAULT_INTERVAL_MS = 80;
const REDUCED_MIN_INTERVAL_MS = 160;

let intervalMs = DEFAULT_INTERVAL_MS;
let motion = 'on'; // 'on' | 'reduced' | 'off'
let timer = null;
let frameCounter = 0;
const subscribers = new Set();

function effectiveInterval() {
  return motion === 'reduced' ? Math.max(intervalMs, REDUCED_MIN_INTERVAL_MS) : intervalMs;
}

function ensureTimer() {
  if (timer !== null || subscribers.size === 0 || motion === 'off') return;
  timer = setInterval(tick, effectiveInterval());
  // Never hold the process open just because something subscribed.
  if (timer && typeof timer.unref === 'function') timer.unref();
}

function stopTimer() {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

// Advance the global counter and fan out to every subscriber exactly once.
// Errors in one callback never break the loop or the other subscribers.
function tick() {
  frameCounter += 1;
  const current = frameCounter;
  for (const cb of Array.from(subscribers)) {
    try {
      cb(current);
    } catch (err) {
      // Isolated on purpose: a broken widget must not stall the scheduler.
    }
  }
  return current;
}

// Register a per-tick callback. Returns an unsubscribe function.
function onFrame(cb) {
  if (typeof cb !== 'function') {
    throw new TypeError('anim.onFrame(cb) requires a function');
  }
  subscribers.add(cb);
  ensureTimer();
  let done = false;
  return function unsubscribe() {
    if (done) return;
    done = true;
    offFrame(cb);
  };
}

function offFrame(cb) {
  subscribers.delete(cb);
  if (subscribers.size === 0) stopTimer();
}

// Global frame index. Deterministic: only advances via the scheduler tick.
function frame() {
  return frameCounter;
}

// Adjust the base tick rate (ms). A live timer is restarted with the new rate.
function setFrameInterval(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 16) return intervalMs;
  intervalMs = Math.round(n);
  if (timer !== null) {
    stopTimer();
    ensureTimer();
  }
  return intervalMs;
}

function getFrameInterval() {
  return intervalMs;
}

// 'on' | 'reduced' (slowed to >=160ms) | 'off' (frozen: no ticks, frame held).
function setMotion(mode) {
  if (mode !== 'on' && mode !== 'reduced' && mode !== 'off') return motion;
  motion = mode;
  if (motion === 'off') {
    stopTimer();
  } else {
    stopTimer();
    ensureTimer();
  }
  return motion;
}

function getMotion() {
  return motion;
}

// ---------------------------------------------------------------------------
// Motion math — SPEC 1.5.2 "Obsidian" (T12). Pure and deterministic: feed these
// the frame index your onFrame callback receives and render from the result.
// Nothing here reads or writes scheduler state.
// ---------------------------------------------------------------------------

function clamp01(t) {
  const n = Number(t);
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

// Easing curves: normalized progress 0..1 in, eased intensity 0..1 out.
// Out-of-range input clamps, so raw progress math passes through untouched —
// pulses ramp smoothly ("breathe") instead of blinking on/off.
function easeOutQuad(t) {
  const x = clamp01(t);
  return 1 - (1 - x) * (1 - x);
}

function easeInOutCubic(t) {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

// Wrap any frame index into phase [0, 1) across `period` frames.
function phaseOf(frameIndex, period, fallbackPeriod) {
  const p = Number(period);
  const span = Number.isFinite(p) && p >= 1 ? Math.floor(p) : fallbackPeriod;
  const f = Number(frameIndex);
  const safe = Number.isFinite(f) ? f : 0;
  return (((safe % span) + span) % span) / span;
}

// Pulse breathe ramp: folds the phase 0 -> 1 -> 0 across one period and eases
// the fold, giving an intensity ramp that swells and recedes each cycle.
function pulse(frameIndex, period, ease) {
  const phase = phaseOf(frameIndex, period, 12);
  const fold = phase < 0.5 ? phase * 2 : 2 - phase * 2;
  return (typeof ease === 'function' ? ease : easeInOutCubic)(fold);
}

// Shimmer sweep position: (frame % period) / period, eased to 0..1. Map the
// result onto your sweep origin, e.g. column = Math.round(pos * (width - 1)).
function shimmer(frameIndex, period, ease) {
  const phase = phaseOf(frameIndex, period, 16);
  return (typeof ease === 'function' ? ease : easeOutQuad)(phase);
}

// Spinner cadence tiers: multipliers over a base cadence (interval ms or
// frame count). fast spins tighter, normal is stock, slow is contemplative.
const CADENCE = { fast: 0.5, normal: 1, slow: 2 };

// Tiered interval in ms. baseMs defaults to the current scheduler interval;
// result floors at 16ms so a timer is never asked to spin faster than sane.
function cadenceInterval(tier, baseMs) {
  const mult = CADENCE[tier] || CADENCE.normal;
  const base = Number(baseMs);
  const ms = Number.isFinite(base) && base >= 16 ? Math.round(base) : intervalMs;
  return Math.max(16, Math.round(ms * mult));
}

// Tiered glyph-advance cadence in frames. baseFrames defaults to 1; floors at 1.
function cadenceFrames(tier, baseFrames) {
  const mult = CADENCE[tier] || CADENCE.normal;
  const base = Number(baseFrames);
  const frames = Number.isFinite(base) && base >= 1 ? base : 1;
  return Math.max(1, Math.round(frames * mult));
}

// Internal: manual frame step (tests, deterministic drives). Not for UI code.
function _tick() {
  return tick();
}

// Internal: scheduler introspection for self-tests / audits.
function _debug() {
  return {
    subscribers: subscribers.size,
    timerActive: timer !== null,
    intervalMs: effectiveInterval(),
    motion,
    frame: frameCounter
  };
}

module.exports = {
  onFrame,
  offFrame,
  frame,
  setFrameInterval,
  getFrameInterval,
  setMotion,
  getMotion,
  easeOutQuad,
  easeInOutCubic,
  pulse,
  shimmer,
  CADENCE,
  cadenceInterval,
  cadenceFrames,
  _tick,
  _debug
};

// ---------------------------------------------------------------------------
// Self-test: PROGRESS_SELFTEST=1 node tui/src/anim.js
// ---------------------------------------------------------------------------
if (process.env.PROGRESS_SELFTEST && require.main === module) {
  const assert = require('assert');
  const anim = module.exports;
  const realSetInterval = global.setInterval;
  const realClearInterval = global.clearInterval;
  let liveTimers = 0;
  let created = 0;
  global.setInterval = function fakeSetInterval(fn, ms) {
    created += 1;
    liveTimers += 1;
    return { fake: true, fn, ms };
  };
  global.clearInterval = function fakeClearInterval(t) {
    if (t && t.fake) liveTimers -= 1;
  };

  try {
    // Contract surface
    assert.strictEqual(typeof anim.onFrame, 'function');
    assert.strictEqual(typeof anim.frame, 'function');

    // Coalescing: N subscribers, ONE timer.
    let hits = 0;
    const offs = [];
    for (let i = 0; i < 8; i += 1) {
      offs.push(anim.onFrame(() => { hits += 1; }));
    }
    assert.strictEqual(liveTimers, 1, 'expected exactly 1 timer for 8 subscribers, got ' + liveTimers);
    assert.strictEqual(created, 1, 'setInterval must be created once');

    const before = anim.frame();
    anim._tick();
    assert.strictEqual(anim.frame(), before + 1, 'frame counter must advance by 1 per tick');
    assert.strictEqual(hits, 8, 'every subscriber gets exactly one call per tick');

    // Deterministic counter, per-frame callback value
    let seen = -1;
    const off2 = anim.onFrame((f) => { seen = f; });
    anim._tick();
    assert.strictEqual(seen, anim.frame(), 'callback receives the current frame index');
    off2();

    // Unsubscribe tears down the shared timer when the last one leaves.
    for (const off of offs) off();
    assert.strictEqual(liveTimers, 0, 'timer must stop when no subscribers remain');

    // Motion modes
    anim.setMotion('off');
    const off3 = anim.onFrame(() => {});
    assert.strictEqual(liveTimers, 0, 'motion off must not arm a timer');
    const frozen = anim.frame();
    anim._tick();
    assert.strictEqual(anim.frame(), frozen + 1, 'manual tick still advances counter');
    off3();
    anim.setMotion('reduced');
    const off4 = anim.onFrame(() => {});
    assert.strictEqual(liveTimers, 1, 'motion reduced re-arms the single timer');
    assert.strictEqual(anim._debug().intervalMs, 160, 'reduced motion floors the interval at 160ms');
    off4();
    anim.setMotion('on');
    assert.strictEqual(anim._debug().intervalMs, 80, 'default interval is 80ms');

    // Obsidian motion math (T12): pure easing ramps.
    assert.strictEqual(anim.easeOutQuad(0), 0);
    assert.strictEqual(anim.easeOutQuad(1), 1);
    assert.strictEqual(anim.easeOutQuad(0.5), 0.75);
    assert.strictEqual(anim.easeOutQuad(5), 1, 'ease clamps above 1');
    assert.strictEqual(anim.easeOutQuad(-2), 0, 'ease clamps below 0');
    assert.strictEqual(anim.easeOutQuad(NaN), 0, 'NaN input clamps to 0');
    assert.strictEqual(anim.easeInOutCubic(0), 0);
    assert.strictEqual(anim.easeInOutCubic(0.5), 0.5);
    assert.strictEqual(anim.easeInOutCubic(1), 1);
    assert.ok(
      anim.easeInOutCubic(0.25) < 0.25 && anim.easeInOutCubic(0.75) > 0.75,
      'cubic is slow-fast-slow'
    );

    // Pulse breathes: periodic, full intensity mid-cycle, never a blink step.
    let peak = 0;
    let prev = -1;
    let jumps = 0;
    for (let f = 0; f < 12; f += 1) {
      const v = anim.pulse(f, 12);
      peak = Math.max(peak, v);
      if (prev >= 0 && Math.abs(v - prev) > 0.5) jumps += 1;
      prev = v;
    }
    assert.strictEqual(anim.pulse(0, 12), 0, 'pulse starts at rest');
    assert.strictEqual(peak, 1, 'pulse reaches full intensity mid-cycle');
    assert.strictEqual(jumps, 0, 'breathe never blinks (eased steps stay small)');
    assert.strictEqual(anim.pulse(12, 12), anim.pulse(0, 12), 'pulse is periodic');

    // Shimmer sweeps once per period, eased, wrapping cleanly to 0.
    const sweep = 16;
    assert.strictEqual(anim.shimmer(0, sweep), 0);
    const tail = anim.shimmer(sweep - 1, sweep);
    assert.ok(tail > 0.9 && tail < 1, 'sweep approaches 1 without hard-clipping early');
    assert.strictEqual(anim.shimmer(sweep, sweep), 0, 'shimmer wraps with the period');
    assert.ok(
      anim.shimmer(4, sweep, anim.easeInOutCubic) > anim.shimmer(0, sweep),
      'custom ease argument is honored'
    );

    // Spinner cadence tiers.
    assert.strictEqual(anim.CADENCE.fast, 0.5);
    assert.strictEqual(anim.CADENCE.normal, 1);
    assert.strictEqual(anim.CADENCE.slow, 2);
    assert.strictEqual(anim.cadenceInterval('fast', 80), 40);
    assert.strictEqual(anim.cadenceInterval('slow', 80), 160);
    assert.strictEqual(anim.cadenceInterval('nope', 80), 80, 'unknown tier falls back to normal');
    assert.strictEqual(anim.cadenceInterval('fast', 20), 16, 'interval floors at 16ms');
    assert.strictEqual(anim.cadenceFrames('slow', 3), 6);
    assert.strictEqual(anim.cadenceFrames('fast', 1), 1, 'frame cadence floors at 1');

    console.log('anim.js self-test: PASS (coalesced 8 callbacks onto 1 timer; easing/shimmer/cadence smoke ok)');
  } finally {
    global.setInterval = realSetInterval;
    global.clearInterval = realClearInterval;
    stopTimer();
    subscribers.clear();
    anim.setMotion('on');
  }
}
