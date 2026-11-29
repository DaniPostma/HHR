const { fit } = require('./ansi');
const { bold, dim, colors } = require('./theme');

const MAX_OPEN_SESSIONS = 5;

// Subtle switch transition: number of scheduler frames the active tab keeps
// its settle pulse (prefix glyph easing accent -> focus -> plain). 80ms per
// frame, so ~0.5s. Driven entirely by anim.js frame counters - Tabs never
// owns a timer. Without anim.js every render is static and correct.
const TRANSITION_FRAMES = 6;

let anim = null;
let animResolved = false;
function loadAnim() {
  if (!animResolved) {
    animResolved = true;
    try {
      anim = require('./anim');
    } catch (_) {
      anim = null;
    }
  }
  return anim;
}

function currentFrame() {
  const mod = loadAnim();
  return mod && typeof mod.frame === 'function' ? mod.frame() : 0;
}

function framesAvailable() {
  const mod = loadAnim();
  return !!(mod && typeof mod.frame === 'function');
}

const identity = (text) => text;

// --- Obsidian painter resolution (SPEC 1.5.2) -------------------------------
// Tabs paint only through theme painters. T1's THEME_160 ("obsidian") carries
// the dark palette; until it lands this degrades to the legacy painters,
// whose export names never change, so both states render correctly.
let theme160 = null;
let theme160Resolved = false;
function obsidianTheme() {
  if (!theme160Resolved) {
    theme160Resolved = true;
    try {
      const theme = require('./theme');
      theme160 = theme && theme.THEME_160 ? theme.THEME_160 : null;
    } catch (_) {
      theme160 = null;
    }
  }
  return theme160;
}

function obsidianPaint() {
  const theme = obsidianTheme();
  return theme && theme.paint ? theme.paint : null;
}

function firstPaint(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'function') return candidate;
  }
  return identity;
}

function fgPaint() {
  return colors.fg || identity;
}

function accentPaint() {
  return colors.accent || identity;
}

// Cool secondary accent: overflow badges and hover tones. Prefers the
// Obsidian accent2 painter (#7aa2d6 muted indigo-blue), then the legacy
// violet bindings, so the badge tone always tracks the theme token.
function accent2Paint() {
  const paint = obsidianPaint();
  return firstPaint(paint && paint.accent2, colors.accent2, paint && paint.accentSoft, colors.purple, colors.accent);
}

function accentWrap(text) {
  const paint = accentPaint();
  return paint === identity ? text : paint(text);
}

function accentBoldWrap(text) {
  const paint = accentPaint();
  return paint === identity ? bold(text) : paint(bold(text));
}

function accent2Wrap(text) {
  const paint = accent2Paint();
  return paint === identity ? text : paint(text);
}

function accent2BoldWrap(text) {
  const paint = accent2Paint();
  return paint === identity ? bold(text) : paint(bold(text));
}

function fgWrap(text) {
  const paint = fgPaint();
  return paint === identity ? text : paint(text);
}

// Inactive chrome: the dim modifier over the warm muted token, so closed
// inactive tabs read as quiet warm gray instead of ANSI-degraded base ink.
// Prefers the Obsidian muted painter; without it, falls back to plain dim().
function mutedPaint() {
  const paint = obsidianPaint();
  return firstPaint(paint && paint.muted, colors.muted);
}

function mutedDimWrap(text) {
  const paint = mutedPaint();
  if (paint === identity) return dim(text);
  return dim(paint(text));
}

function painterLevel(paint) {
  if (typeof paint.level === 'number') return paint.level;
  return paint('x') !== 'x' ? 3 : 0;
}

function hexToRgb(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex == null ? '' : hex));
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

// Underline track color for the active tab: the warm terracotta accent while
// the label itself stays fg. Truecolor terminals get a genuine accent rule
// via SGR 58; anything older degrades to an underline in the label color. The
// hex tracks the theme token (SPEC 1.6.0 terracotta #d4775c as last resort)
// and the on/off gate is probed through the theme's chalk binding, so
// HHR_NO_COLOR keeps working.
let accentHexCache = null;
function accentHex() {
  if (accentHexCache === null) {
    const theme = obsidianTheme();
    const base = theme && theme.accent && theme.accent.base;
    accentHexCache = typeof base === 'string' && /^#[0-9a-f]{6}$/i.test(base) ? base : '#d4775c';
  }
  return accentHexCache;
}

// Bright fg label with an accent underline under the title text only.
function accentUnderlineSpan(text) {
  const inner = fgWrap(text);
  const paint = accentPaint();
  const level = paint === identity ? 0 : painterLevel(paint);
  if (level <= 0) return inner;
  if (level >= 3) {
    const rgb = hexToRgb(accentHex());
    if (rgb) {
      return `\x1b[4m\x1b[58;2;${rgb[0]};${rgb[1]};${rgb[2]}m${inner}\x1b[59m\x1b[24m`;
    }
  }
  // No underline-color support here: the rule rides the label color.
  return typeof paint.underline === 'function' ? paint.underline(inner) : inner;
}

function cellWidth(value) {
  let width = 0;
  for (const char of String(value)) {
    const point = char.codePointAt(0);
    if (/^[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f\u200d\u{1f3fb}-\u{1f3ff}]$/u.test(char)) continue;
    width += point >= 0x1100 && (
      point <= 0x115f || point === 0x2329 || point === 0x232a ||
      (point >= 0x2e80 && point <= 0xa4cf) ||
      (point >= 0xac00 && point <= 0xd7a3) ||
      (point >= 0xf900 && point <= 0xfaff) ||
      (point >= 0xfe10 && point <= 0xfe6f) ||
      (point >= 0xff00 && point <= 0xff60) ||
      (point >= 0x1f300 && point <= 0x1faff)
    ) ? 2 : 1;
  }
  return width;
}

function safeTitle(value) {
  return String(value == null ? '' : value)
    .replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g, '')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Split fit()'s padded output into visible text plus its space padding so the
// active-tab underline can sit under the title only, never the padding.
function splitPadding(fitted) {
  const title = String(fitted).replace(/ +$/, '');
  const pad = ' '.repeat(Math.max(0, cellWidth(fitted) - cellWidth(title)));
  return { title, pad };
}

class Tabs {
  constructor() {
    this.sessions = [];
    this.activeId = null;
    this._next = 1;
    this.hoverX = null;
    this.hitRegions = [];
    this._transition = null;
    // Hook for the render shell: when wired (tabs.onInvalidate = fn) the
    // shared scheduler pings it while a switch transition is still decaying,
    // so the tab row can be re-rendered per frame without a private timer.
    // Unwired it is a no-op; the settled state is always correct on its own.
    this.onInvalidate = null;
    this._unsubFrames = null;
  }

  // Subscribe to the shared scheduler only while a settle transition is
  // decaying, and drop the subscription once it settles, so an idle tab strip
  // costs the scheduler nothing. Guarded so a missing or partially-landed
  // anim.js degrades to zero subscriptions and a fully static render.
  subscribeFramePump() {
    if (this._unsubFrames) return;
    const mod = loadAnim();
    if (!mod || typeof mod.onFrame !== 'function') return;
    try {
      this._unsubFrames = mod.onFrame(() => {
        if (this.transitionFramesLeft() > 0) {
          if (typeof this.onInvalidate === 'function') this.onInvalidate();
        } else if (this._unsubFrames) {
          const off = this._unsubFrames;
          this._unsubFrames = null;
          off();
        }
      });
    } catch (_) {
      this._unsubFrames = null;
      /* scheduler refused the subscription; static render still works */
    }
  }

  transitionFramesLeft() {
    if (!this._transition || !framesAvailable()) return 0;
    const left = TRANSITION_FRAMES - (currentFrame() - this._transition.frame);
    return left > 0 ? left : 0;
  }

  // True while the settle pulse is animating; lets the shell diff loop know
  // this row needs per-frame re-renders until the transition decays.
  needsFrame() {
    return this.transitionFramesLeft() > 0;
  }

  _settle(toId) {
    if (!framesAvailable()) return;
    this._transition = { frame: currentFrame(), to: toId };
    this.subscribeFramePump();
  }

  regionAt(x) {
    const column = Number(x);
    if (!Number.isFinite(column)) return null;
    const regions = Array.isArray(this.hitRegions) ? this.hitRegions : [];
    return regions.find((r) => r.action === 'close' && r.start <= column && column <= r.end)
      || regions.find((region) => region.start <= column && column <= region.end)
      || null;
  }

  setHover(x) {
    const next = x != null && Number.isFinite(Number(x)) ? Number(x) : null;
    const previousRegion = this.regionAt(this.hoverX);
    this.hoverX = next;
    const nextRegion = this.regionAt(this.hoverX);
    return previousRegion !== nextRegion;
  }

  canCreateSession() {
    return this.sessions.length < MAX_OPEN_SESSIONS;
  }

  newSession(title) {
    if (!this.canCreateSession()) return null;
    const id = 's' + this._next;
    this._next += 1;
    this.sessions.push({ id, title: safeTitle(title) || 'Untitled' });
    this.activeId = id;
    this._settle(id);
    return id;
  }

  switch(id) {
    const exists = this.sessions.some((session) => session.id === id);
    if (exists && this.activeId !== id) {
      this.activeId = id;
      this._settle(id);
    } else if (exists) {
      this.activeId = id;
    }
    return exists;
  }

  closeSession(id) {
    const targetId = id == null ? this.activeId : id;
    const index = this.sessions.findIndex((session) => session.id === targetId);
    if (index < 0) return false;
    const wasActive = this.sessions[index].id === this.activeId;
    this.sessions.splice(index, 1);
    if (wasActive) {
      const next = this.sessions[Math.min(index, this.sessions.length - 1)];
      this.activeId = next ? next.id : null;
      if (next) this._settle(next.id);
    }
    return true;
  }

  renameSession(id, title) {
    const session = this.sessions.find((item) => item.id === id);
    const nextTitle = safeTitle(title);
    if (!session || !nextTitle) return false;
    session.title = nextTitle;
    return true;
  }

  render(width) {
    const { renderTabBar } = require('./ui/tabs');
    const rendered = renderTabBar(width, {
      sessions: this.sessions,
      activeId: this.activeId,
      hoverX: this.hoverX,
    });
    this.hitRegions = rendered.hitRegions;
    return rendered.lines;
  }
}

module.exports = { Tabs, MAX_OPEN_SESSIONS };
