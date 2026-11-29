'use strict';
// onboarding.js — first-run welcome, Claude Code-style (GOAT-2 wave, CC21 owns).
//
// A pure render function for the 3-panel first-run welcome, restyled after
// Claude Code's first-run card (rounded panel, warm clay accent, numbered
// options, lowercase imperative microcopy):
//   1. wordmark panel  — waving crab banner (mascot.js, guarded) beside/above
//                        `⏺ hhr` + tagline + inspect → plan → build → verify
//                        → ship pipeline + model tier chips with budgets.
//   2. "Pick your flow" — numbered options like the approval cards:
//                        1. Just start / 2. Read-only plan mode / 3. Full access.
//   3. "Where things live" — ~/.hhr config · sessions · memory, AGENTS.md repo
//                        instructions, tiny crab sign-off beside
//                        `press Enter to start`.
//
// Mascot wiring (MIDNIGHT-2, W2): the banner rides beside the `⏺ hhr`
// wordmark from width 100 and stacks above it below that; the tiny crab sits
// at the bottom of panel 3 next to the start prompt. Both are frame-seeded
// and skipped entirely when mascot.js is missing — the card then renders
// exactly as it did before the crab existed.
//
// Contract (unchanged — index.js poll wiring + settings show-once flag depend
// on it): renderOnboarding(width, frame) -> lines[] where every line is padded
// to exactly `width` cells. Deterministic by `frame` only — no timers, no
// Date, no Math.random (the frame-diff renderer can call this every tick).
// All color goes through theme painters (HHR_NO_COLOR respected), so the
// palette auto-updates when theme.js lands the CC-parity accent (#d97757).
// The module tolerates theme.js before/after that landing and even a missing
// theme module. Zero new dependencies. CommonJS, tui/src style.
//
// Wiring (T2, index.js): guarded-require this file; render once while the
// settings flag `onboarded` (T16, settings.js) is absent and set the flag on
// dismiss. This module deliberately does not touch settings itself.

const CHALK_SPEC = (() => {
  try {
    const mod = require('chalk');
    const Ctor = mod.Chalk || (mod.default && mod.default.constructor) || mod.Instance || mod;
    // Same opt-out chain theme.js uses: real ANSI only on a TTY without
    // HHR_NO_COLOR, so piped/recorded output stays clean.
    const level = process.stdout.isTTY && process.env.HHR_NO_COLOR !== '1' ? 3 : 0;
    return new Ctor({ level });
  } catch (_) {
    return null;
  }
})();

const theme = (() => {
  try {
    return require('./theme');
  } catch (_) {
    return null; // theme.js mid-rewrite or absent: render unstyled.
  }
})();

// The harbor crab mascot (M1, mascot.js) — guarded exactly like theme.js: a
// missing or half-built module leaves every panel rendering as before.
const mascot = (() => {
  try {
    const mod = require('./mascot');
    return mod && typeof mod.renderMascotBanner === 'function'
      && typeof mod.renderMascot === 'function' ? mod : null;
  } catch (_) {
    return null;
  }
})();

// ---------------------------------------------------------------------------
// Frame-animation constants. Cadence matches the shared 80ms scheduler tick
// (anim.js) without subscribing to it: callers hand us the frame index.
// ---------------------------------------------------------------------------

const SWEEP_FRAMES = 24; // border shimmer: full warm -> warm-shimmer -> warm sweep
const SWEEP_STEPS = 16; // quantized gradient stops (painter cache buckets)
const PROMPT_PULSE_FRAMES = 8; // prompt glyph alternates accent <-> accentDeep
const PIPELINE_PULSE_FRAMES = 16; // one pipeline word glows at a time

// Claude-parity fallback hexes: `claude` #D97757 and its shimmer partner
// `claudeShimmer` #EB9F7F. Real values are read from THEME_160/THEME_150
// accent tokens when theme.js provides them (so CC1's recolor flows through).
const FALLBACK_WARM = '#d97757';
const FALLBACK_WARM_SHIMMER = '#eb9f7f';

// ---------------------------------------------------------------------------
// Small text-metric helpers (ANSI-aware). Content is kept to width-1 glyphs,
// but the wide-range guard keeps future edits honest on CJK-width chars.
// ---------------------------------------------------------------------------

const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;

function cellWidth(char) {
  const point = char.codePointAt(0);
  if (point >= 0x0300 && point <= 0x036f) return 0; // combining marks
  return point >= 0x1100 && (
    point <= 0x115f || point === 0x2329 || point === 0x232a ||
    (point >= 0x2e80 && point <= 0xa4cf) ||
    (point >= 0xac00 && point <= 0xd7a3) ||
    (point >= 0xf900 && point <= 0xfaff) ||
    (point >= 0xfe10 && point <= 0xfe6f) ||
    (point >= 0xff00 && point <= 0xff60) ||
    (point >= 0x1f300 && point <= 0x1faff)
  ) ? 2 : 1;
}

function visibleLength(value) {
  return Array.from(String(value == null ? '' : value).replace(ANSI_PATTERN, ''))
    .reduce((total, char) => total + cellWidth(char), 0);
}

function padTo(text, width) {
  return String(text == null ? '' : text) + ' '.repeat(Math.max(0, width - visibleLength(text)));
}

// ---------------------------------------------------------------------------
// Color plumbing.
// ---------------------------------------------------------------------------

const IDENTITY = (text) => String(text == null ? '' : text);

function pickPainter(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'function') return candidate;
  }
  return IDENTITY;
}

function normalizeHex(value, fallback) {
  const text = String(value == null ? '' : value).trim().replace(/^#/, '');
  return /^[0-9a-fA-F]{6}$/.test(text) ? `#${text.toLowerCase()}` : fallback;
}

// Linear-RGB mix between two hex stops — good enough for a slow shimmer sweep.
function mixHex(a, b, t) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const ar = parseInt(a.slice(1, 3), 16);
  const ag = parseInt(a.slice(3, 5), 16);
  const ab = parseInt(a.slice(5, 7), 16);
  const br = parseInt(b.slice(1, 3), 16);
  const bg = parseInt(b.slice(3, 5), 16);
  const bb = parseInt(b.slice(5, 7), 16);
  return `#${[clamp(ar + (br - ar) * t), clamp(ag + (bg - ag) * t), clamp(ab + (bb - ab) * t)]
    .map((v) => clamp(v).toString(16).padStart(2, '0'))
    .join('')}`;
}

// Painters resolved fresh on every render so a theme.js rewrite that lands in
// the same process (require cache aside) or a later boot both behave.
function resolvePalette() {
  const tokens = (theme && (theme.THEME_160 || theme.THEME_150)) || null;
  const paint = (tokens && tokens.paint) || {};
  const colors = (theme && theme.colors) || {};
  const accentFamily = (tokens && tokens.accent) || {};
  const accent2Family = (tokens && tokens.accent2) || null;
  const warmHex = normalizeHex(accentFamily && accentFamily.base, FALLBACK_WARM);
  return {
    // ONE warm accent: wordmark dot+name, option numbers, prompt glyph.
    accent: pickPainter(paint.accent, colors.accent),
    accentDeep: pickPainter(paint.accentDeep, colors.accentDeep),
    // ONE cool accent: model tier chips and path labels (secondary highlight).
    violet: pickPainter(
      accent2Family && typeof accent2Family === 'object' ? null : accent2Family,
      paint.accent2,
      colors.accent2,
      paint.accentSoft,
      colors.purple
    ),
    fg: pickPainter(paint.ink, colors.fg),
    muted: pickPainter(paint.muted, colors.muted),
    faint: pickPainter(paint.faint, colors.border),
    border: pickPainter(paint.border, colors.border),
    panelBg: pickPainter(paint.panelBg, paint.cardBg),
    bold: pickPainter(theme && theme.bold),
    warmHex,
    // Shimmer partner: prefer an explicit soft/shimmer token from the theme,
    // fall back to the CC claudeShimmer value — keeps the sweep in the warm
    // family instead of crossing over to violet.
    warmShimmerHex: normalizeHex(
      (accentFamily && (accentFamily.soft || accentFamily.shimmer)) || null,
      FALLBACK_WARM_SHIMMER
    )
  };
}

// Quantized shimmer painters, cached by mixed hex so each frame reuses a small
// set of chalk instances instead of allocating one per border cell.
const shimmerCache = new Map();

function shimmerPaint(hex) {
  let paint = shimmerCache.get(hex);
  if (!paint) {
    paint = CHALK_SPEC ? CHALK_SPEC.hex(hex) : IDENTITY;
    shimmerCache.set(hex, paint);
  }
  return paint;
}

// ---------------------------------------------------------------------------
// Segment / token layout. Styled text is laid out BEFORE painting so wrapping
// never has to measure ANSI escapes mid-string.
// part:  { text, paint }
// token: { parts, width, atomic }
// ---------------------------------------------------------------------------

function tokenWidth(token) {
  return token.parts.reduce((total, part) => total + visibleLength(part.text), 0);
}

function makeToken(parts, atomic) {
  const token = { parts, atomic: Boolean(atomic) };
  token.width = tokenWidth(token);
  return token;
}

function wordTokens(text, paint) {
  return String(text == null ? '' : text)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => makeToken([{ text: word, paint }], false));
}

function seg(text, paint) {
  return { text, paint };
}

// Greedy wrap into lines of tokens. Gap between tokens on one line: 1 space.
// Tokens wider than the budget are hard-split character-wise (paint follows).
function wrapTokens(tokens, maxWidth) {
  const limit = Math.max(1, maxWidth | 0);
  const lines = [];
  let line = [];
  let used = 0;

  const splitToken = (token, budget) => {
    const head = [];
    let taken = 0;
    let rest = token.parts.map((part) => ({ text: part.text, paint: part.paint }));
    while (rest.length && taken < budget) {
      const part = rest[0];
      const chars = Array.from(part.text);
      const room = budget - taken;
      if (chars.length <= room) {
        head.push({ text: part.text, paint: part.paint });
        taken += chars.length;
        rest.shift();
      } else {
        head.push({ text: chars.slice(0, room).join(''), paint: part.paint });
        rest[0] = { text: chars.slice(room).join(''), paint: part.paint };
        taken += room;
      }
    }
    return [makeToken(head, false), rest.length ? makeToken(rest, false) : null];
  };

  for (const token of tokens) {
    if (!token.parts.length || token.width === 0) continue;
    let current = token;
    while (current) {
      const gap = line.length ? 1 : 0;
      if (used + gap + current.width <= limit) {
        line.push(current);
        used += gap + current.width;
        current = null;
      } else if (line.length) {
        // Does not fit beside existing tokens: wrap and re-evaluate on a
        // fresh line (also guards the used === limit full-line case).
        lines.push(line);
        line = [];
        used = 0;
      } else if (current.width > limit) {
        // Solitary oversized token: hard-split one full line worth.
        const [head, tail] = splitToken(current, limit);
        line.push(head);
        used = head.width;
        lines.push(line);
        line = [];
        used = 0;
        current = tail;
      } else {
        // Fresh line and the token fits after all.
        line.push(current);
        used += current.width;
        current = null;
      }
    }
  }
  if (line.length) lines.push(line);
  return lines;
}

function paintTokens(lineTokens) {
  return lineTokens.map((token, index) => {
    const painted = token.parts.map((part) => part.paint(part.text)).join('');
    return index ? ` ${painted}` : painted;
  }).join('');
}

// ---------------------------------------------------------------------------
// Content. Built per render (palette + frame dependent), independent of width.
// ---------------------------------------------------------------------------

function buildTokens(P, frame) {
  // Panel 1 — wordmark: `⏺ hhr` with the dot in the warm accent, matching the
  // assistant-marker glyph the rest of the TUI paints.
  const wordmark = [
    makeToken([{ text: '⏺', paint: P.accent }], true),
    makeToken([{ text: 'hhr', paint: (t) => P.bold(P.accent(t)) }], true)
  ];

  const tagline = wordTokens('Your terminal. Your models. Your code. Your control.', P.fg);

  // Pipeline row: inspect → plan → build → verify → ship. One word glows in
  // the accent at a time (frame-quantized); arrows stay faint.
  const steps = ['inspect', 'plan', 'build', 'verify', 'ship'];
  const active = Math.floor(frame / PIPELINE_PULSE_FRAMES) % steps.length;
  const pipeline = [];
  steps.forEach((stepName, index) => {
    if (index) pipeline.push(makeToken([{ text: '→', paint: P.faint }], true));
    pipeline.push(makeToken([{ text: stepName, paint: index === active ? P.accent : P.fg }], true));
  });

  // Model tier chips (existing content, restyled) + the honest budget note
  // (base rides the free route; output budgets to 8k tokens).
  const chip = (name) => makeToken([
    seg('[', P.faint),
    seg(name, P.violet),
    seg(']', P.faint)
  ], true);
  const chips = ['DXN1-base', 'DXN1-pro', 'DXN1-ultra', 'DXN1-MAX'].map(chip);
  const budgets = wordTokens('base rides the free route · output budgets to 8k tokens', P.muted);

  // Panel 2 — numbered flow options, shaped like the approval cards
  // (number in accent, sentence-case label, muted description).
  const flowOption = (number, label, description, recommended) => {
    const tokens = [
      makeToken([seg(`${number}.`, P.accent)], true),
      makeToken([seg(label, P.fg)], true)
    ];
    if (recommended) tokens.push(makeToken([seg('(recommended)', P.violet)], true));
    tokens.push(...wordTokens(description, P.muted));
    return tokens;
  };
  const flow1 = flowOption(1, 'Just start', 'auto edits, asks first', true);
  const flow2 = flowOption(2, 'Read-only plan mode', 'read-only · you approve every change', false);
  const flow3 = flowOption(3, 'Full access', 'no approval prompts this run', false);
  const flowHint = wordTokens('change modes anytime · /permissions', P.faint);

  // Panel 3 — where things live on disk.
  const where = (pathLabel, description) => [
    makeToken([seg(pathLabel, P.violet)], true),
    ...wordTokens(description, P.muted)
  ];
  const hhrDir = where('~/.hhr', 'config · sessions · project memory');
  const agentsMd = where('AGENTS.md', 'repo instructions, read before work');

  // Start prompt: glyph and paint pulse together so frames stay visibly alive
  // even when color is off (piped output), like the old kicker spinner.
  const promptPhase = Math.floor(frame / PROMPT_PULSE_FRAMES) % 2 === 0;
  const start = [
    makeToken([{ text: promptPhase ? '❯' : '›', paint: promptPhase ? P.accent : P.accentDeep }], true),
    ...wordTokens('press Enter to start', P.fg)
  ];

  return { wordmark, tagline, pipeline, chips, budgets, flow1, flow2, flow3, flowHint, hhrDir, agentsMd, start };
}

// Panels reference named token groups; the panel renderer wraps per width.
// Kept to ~20 rows total so a 24-row terminal shows every panel unclipped.
function buildPanels() {
  return [
    [
      { kind: 'tokens', key: 'wordmark' },
      { kind: 'tokens', key: 'tagline' },
      { kind: 'tokens', key: 'pipeline' },
      { kind: 'tokens', key: 'chips' },
      { kind: 'tokens', key: 'budgets' }
    ],
    [
      { kind: 'rule', label: 'Pick your flow' },
      { kind: 'tokens', key: 'flow1' },
      { kind: 'tokens', key: 'flow2' },
      { kind: 'tokens', key: 'flow3' },
      { kind: 'tokens', key: 'flowHint' }
    ],
    [
      { kind: 'rule', label: 'Where things live' },
      { kind: 'tokens', key: 'hhrDir' },
      { kind: 'tokens', key: 'agentsMd' },
      { kind: 'tokens', key: 'start' }
    ]
  ];
}

// ---------------------------------------------------------------------------
// Renderers.
// ---------------------------------------------------------------------------

// Border row with the warm -> warm-shimmer sweep. Position along the border
// plus the frame index select a quantized gradient stop; no timers.
function shimmerBorder(P, width, frame, left, right) {
  const span = Math.max(1, width);
  const chars = [];
  for (let i = 0; i < span; i += 1) {
    const phase = ((i / (span + 1)) + (frame % SWEEP_FRAMES) / SWEEP_FRAMES) % 1;
    const triangle = phase < 0.5 ? phase * 2 : 2 - phase * 2;
    const stop = Math.round(triangle * (SWEEP_STEPS - 1)) / (SWEEP_STEPS - 1);
    chars.push({ hex: mixHex(P.warmHex, P.warmShimmerHex, stop) });
  }
  // Run-length merge adjacent same-hex cells to keep escape sequences sparse.
  const pieces = [];
  let run = null;
  for (const cell of chars) {
    if (run && run.hex === cell.hex) run.count += 1;
    else {
      run = { hex: cell.hex, count: 1 };
      pieces.push(run);
    }
  }
  const body = pieces
    .map((piece) => shimmerPaint(piece.hex)('─'.repeat(piece.count)))
    .join('');
  const leftPaint = shimmerPaint(chars[0].hex);
  const rightPaint = shimmerPaint(chars[chars.length - 1].hex);
  return leftPaint(left) + body + rightPaint(right);
}

function ruleRow(P, label, inner) {
  const budget = Math.max(0, inner);
  // Clip the label itself when the panel is narrower than the heading, then
  // fill whatever room is left with the hairline — never exceed `inner`.
  const keep = Array.from(`── ${label} `).slice(0, budget).join('');
  const fill = Math.max(0, budget - visibleLength(keep));
  return P.faint(keep) + P.border('─'.repeat(fill));
}

// One rounded panel. panelWidth = min(width, 64), centered; every row is
// painted with the panel background when the theme provides it.
function renderPanel(P, groups, sections, width, frame) {
  const panelWidth = Math.min(width, 64);
  const inner = Math.max(1, panelWidth - 4);
  const padLeft = ' '.repeat(Math.max(0, Math.floor((width - panelWidth) / 2)));
  const lines = [];

  const bodyRow = (content) => {
    const padded = padTo(` ${content} `, inner + 2);
    const painted = P.panelBg ? P.panelBg(padded) : padded;
    return padLeft + P.border('│') + painted + P.border('│');
  };

  lines.push(padLeft + shimmerBorder(P, panelWidth - 2, frame, '╭', '╮'));
  for (const section of sections) {
    if (section.kind === 'gap') {
      lines.push(bodyRow(''));
    } else if (section.kind === 'rule') {
      lines.push(bodyRow(ruleRow(P, section.label, inner)));
    } else if (section.kind === 'raw') {
      // Pre-painted mascot rows (banner / tiny crab). Already painted by
      // mascot.js's own painters, so only the card background wraps them.
      for (const row of section.lines || []) {
        lines.push(bodyRow(String(row == null ? '' : row)));
      }
    } else {
      const wrapped = wrapTokens(groups[section.key] || [], inner);
      for (const lineTokens of wrapped.length ? wrapped : [[]]) {
        lines.push(bodyRow(paintTokens(lineTokens)));
      }
    }
  }
  lines.push(padLeft + shimmerBorder(P, panelWidth - 2, frame, '╰', '╯'));

  // Pad every line out to the full terminal width for the frame-diff renderer.
  return lines.map((line) => padTo(line, width));
}

// Degrade gracefully below ~12 columns: same content, no box chrome.
function renderPlain(P, panels, groups, width) {
  const lines = [];
  for (const sections of panels) {
    for (const section of sections) {
      if (section.kind === 'gap') {
        lines.push('');
      } else if (section.kind === 'rule') {
        lines.push(padTo(ruleRow(P, section.label, Math.max(1, width)), width));
      } else if (section.kind === 'raw') {
        // Mascot art is a wide-panel decoration; below 12 columns the plain
        // fallback renders exactly as it did before the crab existed.
      } else {
        for (const lineTokens of wrapTokens(groups[section.key] || [], Math.max(1, width))) {
          lines.push(padTo(paintTokens(lineTokens), width));
        }
      }
    }
  }
  return lines.length ? lines.map((line) => padTo(line, width)) : [''];
}

// ---------------------------------------------------------------------------
// Mascot wiring (MIDNIGHT-2, W2). Panel 1 greets with the waving banner —
// beside the `⏺ hhr` wordmark from width 100, stacked above it below that —
// and panel 3 signs off with the tiny crab beside `❯ press Enter to start`
// (below it when the row is tight). Everything is frame-seeded, fit-checked
// against the panel inner width, and skipped when mascot.js is missing, so
// the card then renders exactly as before. Same frame in, same rows out.
// ---------------------------------------------------------------------------

const BESIDE_WIDTH = 100; // banner slides beside the wordmark from this width
const SEAM = '  ';        // two-space seam between mascot cell and copy

// Frame-seeded banner lines (5) or null when the mascot is absent/odd.
function mascotBannerLines(frame) {
  try {
    const lines = mascot ? mascot.renderMascotBanner(frame) : null;
    return Array.isArray(lines) && lines.length
      ? lines.map((line) => String(line == null ? '' : line))
      : null;
  } catch (_) {
    return null;
  }
}

// Frame-seeded tiny crab lines (3) or null when the mascot is absent/odd.
function tinyCrabLines(frame) {
  try {
    const lines = mascot ? mascot.renderMascot(frame, 'tiny') : null;
    return Array.isArray(lines) && lines.length
      ? lines.map((line) => String(line == null ? '' : line))
      : null;
  } catch (_) {
    return null;
  }
}

// Inject the mascot sections into the panel list in place. No-op without a
// mascot, without the expected anchor sections, or whenever the art would
// overflow the panel's inner width (narrow terminals keep the plain card).
function wireMascot(P, groups, panels, width, frame) {
  if (!mascot || !Array.isArray(panels) || panels.length < 3) return;
  const inner = Math.max(1, Math.min(width, 64) - 4);

  // Panel 1 — banner above (or beside) the `⏺ hhr` wordmark.
  const banner = mascotBannerLines(frame);
  const head = panels[0];
  if (banner && Array.isArray(head)) {
    const mark = head.findIndex((s) => s && s.kind === 'tokens' && s.key === 'wordmark');
    if (mark !== -1) {
      if (width >= BESIDE_WIDTH) {
        const painted = paintTokens(groups.wordmark || []);
        const mid = Math.min(banner.length - 1, Math.floor(banner.length / 2));
        const rows = banner.map((row, i) => (i === mid ? row + SEAM + painted : row));
        if (rows.every((row) => visibleLength(row) <= inner)) {
          panels[0] = head.slice(0, mark)
            .concat([{ kind: 'raw', lines: rows }], head.slice(mark + 1));
        }
      } else if (banner.every((row) => visibleLength(row) <= inner)) {
        panels[0] = head.slice(0, mark)
          .concat([{ kind: 'raw', lines: banner }, { kind: 'gap' }], head.slice(mark));
      }
    }
  }

  // Panel 3 — tiny crab signs off beside `❯ press Enter to start`.
  const crab = tinyCrabLines(frame);
  const tail = panels[panels.length - 1];
  if (crab && Array.isArray(tail)) {
    const mark = tail.findIndex((s) => s && s.kind === 'tokens' && s.key === 'start');
    if (mark !== -1) {
      const painted = paintTokens(groups.start || []);
      const textWidth = visibleLength(painted);
      const crabWidth = Math.max.apply(null, crab.map(visibleLength));
      const mid = Math.floor(crab.length / 2);
      const rows = [];
      if (textWidth + SEAM.length + crabWidth <= inner) {
        // Prompt rides the crab's middle row; face above it, feet below.
        const seam = ' '.repeat(textWidth + SEAM.length);
        crab.forEach((line, i) => {
          rows.push(i === mid ? painted + SEAM + line : seam + line);
        });
      } else if (SEAM.length + crabWidth <= inner) {
        // Too tight to share a row: crab tucks under the prompt instead.
        rows.push(painted);
        crab.forEach((line) => rows.push(SEAM + line));
      }
      if (rows.length) {
        panels[panels.length - 1] = tail.slice(0, mark)
          .concat([{ kind: 'raw', lines: rows }], tail.slice(mark + 1));
      }
    }
  }
}

// Public contract: renderOnboarding(width, frame, opts) -> lines[], every line
// padded to `width`, deterministic in (width, frame, opts), never throws.
// opts.maxLines (1.7.1): when the terminal is too short for the full card
// (~29-31 rows at 80 cols), compact mode drops the mascot banner so all three
// panels still fit a 24-row terminal (S19 finding: panel 3 was fully clipped).
function renderOnboarding(width, frame, opts) {
  const maxLines = opts && Number.isFinite(Number(opts.maxLines)) ? Math.max(6, Math.floor(Number(opts.maxLines))) : Infinity;
  const w = Math.max(1, Math.min(500, Math.floor(Number(width) || 0) || 1));
  const f = Math.max(0, Math.floor(Number(frame) || 0));
  try {
    const P = resolvePalette();
    const groups = buildTokens(P, f);
    const panels = buildPanels();
    if (maxLines < 30) {
      // Compact (S19: panel 3 was fully clipped on 24-row terminals): skip the
      // mascot banner (saves ~6 rows) and the budgets line (saves 1). wireMascot
      // is the only banner injector — skipping it leaves the clean card.
      for (const section of panels[0]) {
        if (section && section.kind === 'tokens' && section.key === 'budgets') section.key = 'pipeline';
      }
      panels[0] = panels[0].filter((sec) => !(sec && sec.kind === 'tokens' && sec.key === 'budgets'));
    } else {
      wireMascot(P, groups, panels, w, f);
    }
    if (w < 12) return renderPlain(P, panels, groups, w);
    const lines = [];
    for (const sections of panels) lines.push(...renderPanel(P, groups, sections, w, f));
    return lines.map((line) => padTo(line, w));
  } catch (_) {
    // Last-resort plain output: onboarding must never break the TUI boot.
    const bare = [
      '⏺ hhr',
      'Your terminal. Your models. Your code. Your control.',
      'inspect → plan → build → verify → ship',
      'Press Enter to start.'
    ];
    return bare.map((line) => padTo(line.slice(0, w), w));
  }
}

module.exports = { renderOnboarding };

// ---------------------------------------------------------------------------
// Self-test: ONBOARDING_SELFTEST=1 node tui/src/onboarding.js
// ---------------------------------------------------------------------------
if (process.env.ONBOARDING_SELFTEST && require.main === module) {
  const assert = require('assert');

  const strip = (text) => String(text).replace(/\x1b\[[0-9;]*m/g, '');
  const render = (w, f) => renderOnboarding(w, f);

  // Every line padded to width, at several widths.
  for (const w of [12, 40, 80, 120]) {
    const lines = render(w, 0);
    assert(lines.length > 4, `expected a full frame at width ${w}`);
    for (const line of lines) {
      assert.strictEqual(visibleLength(line), w, `line not padded to ${w}: "${strip(line)}"`);
    }
  }

  // Three rounded panels at readable width.
  const frame0 = render(80, 0);
  const stripped = strip(frame0.join('\n'));
  assert.strictEqual(stripped.split('╭').length - 1, 3, 'expected three panel tops');
  assert.strictEqual(stripped.split('╰').length - 1, 3, 'expected three panel bottoms');

  // Claude Code-style content: wordmark, tagline, pipeline, numbered flows.
  assert.ok(stripped.includes('⏺ hhr'), 'wordmark `⏺ hhr` must render');
  assert.ok(stripped.includes('Your terminal. Your models. Your code. Your control.'), 'tagline must render');
  for (const stepName of ['inspect', 'plan', 'build', 'verify', 'ship']) {
    assert.ok(stripped.includes(stepName), `pipeline step "${stepName}" must render`);
  }
  assert.ok(/\b1\. Just start\b/.test(stripped), 'flow option 1 must be numbered');
  assert.ok(/\b2\. Read-only plan mode\b/.test(stripped), 'flow option 2 must be numbered');
  assert.ok(/\b3\. Full access\b/.test(stripped), 'flow option 3 must be numbered');
  assert.ok(stripped.includes('(recommended)'), 'flow option 1 must be marked recommended');
  assert.ok(stripped.includes('~/.hhr') && stripped.includes('AGENTS.md'), 'where-things-live paths must render');
  assert.ok(stripped.includes('press Enter to start'), 'start prompt must render');
  for (const tier of ['DXN1-base', 'DXN1-pro', 'DXN1-ultra', 'DXN1-MAX']) {
    assert.ok(stripped.includes(tier), `tier chip ${tier} must render`);
  }
  assert.ok(stripped.includes('8k tokens'), 'budget note must render');

  // Frames 0/8/16 differ visibly (start-glyph pulse + pipeline glow), same
  // frame is stable — this holds with ANSI on OR off (plain piped output).
  const f0 = render(80, 0).join('\n');
  const f8 = render(80, 8).join('\n');
  const f16 = render(80, 16).join('\n');
  const f0again = render(80, 0).join('\n');
  assert.notStrictEqual(f0, f8, 'frame 8 must differ from frame 0');
  assert.notStrictEqual(f8, f16, 'frame 16 must differ from frame 8');
  assert.strictEqual(f0, f0again, 'render must be deterministic per frame');

  // HHR_NO_COLOR produces zero escape sequences.
  process.env.HHR_NO_COLOR = '1';
  delete require.cache[require.resolve('./theme')];
  delete require.cache[require.resolve('./onboarding')];
  // eslint-disable-next-line global-require
  const plain = require('./onboarding').renderOnboarding(80, 2).join('\n');
  assert.ok(!/\x1b\[/.test(plain), 'no-color mode must emit no ANSI codes');
  process.env.HHR_NO_COLOR = '';
  delete require.cache[require.resolve('./theme')];
  delete require.cache[require.resolve('./onboarding')];

  // Defensive THEME_160 simulation: obsidian tokens must be consumed cleanly.
  // eslint-disable-next-line global-require
  const themed = require('./theme');
  themed.THEME_160 = {
    name: 'obsidian',
    version: '1.5.2',
    accent: { base: '#d97757', deep: '#b85f42', soft: '#eb9f7f' },
    accent2: { base: '#8b7cff' },
    paint: {
      accent: (t) => `<a>${t}</a>`,
      accentDeep: (t) => `<ad>${t}</ad>`,
      accent2: (t) => `<v>${t}</v>`,
      ink: (t) => `<fg>${t}</fg>`,
      muted: (t) => `<m>${t}</m>`,
      faint: (t) => `<f>${t}</f>`,
      border: (t) => `<b>${t}</b>`,
      panelBg: (t) => `<bg>${t}</bg>`
    }
  };
  // eslint-disable-next-line global-require
  delete require.cache[require.resolve('./onboarding')];
  // eslint-disable-next-line global-require
  const fresh = require('./onboarding');
  const obsidian = strip(fresh.renderOnboarding(80, 4).join('\n'));
  assert.ok(obsidian.includes('<v>DXN1-pro</v>'), 'THEME_160 accent2 must paint tier chips');
  assert.ok(obsidian.includes('<a>⏺</a>') && obsidian.includes('<a>hhr</a>'), 'THEME_160 accent must paint the wordmark');
  assert.ok(obsidian.includes('<v>(recommended)</v>'), 'THEME_160 accent2 must paint the recommended tag');
  assert.ok(obsidian.includes('<bg>'), 'THEME_160 panelBg must paint card rows');
  delete themed.THEME_160;

  // Mascot wiring (W2): the waving banner greets panel 1 (beside the wordmark
  // from width 100, stacked above it below that) and the tiny crab signs off
  // panel 3 beside `press Enter to start`.
  const wideRow = render(100, 0).map(strip).find((line) => line.includes('█') && line.includes('⏺ hhr'));
  assert.ok(strip(render(70, 0).join('\n')).includes('█'), 'panel 1 banner renders stacked below 100');
  assert.ok(wideRow, 'panel 1 banner shares a row with the wordmark at width 100');
  const tailRows = render(80, 0).slice(-6).map(strip);
  assert.ok(tailRows.some((line) => line.includes('◗●◖')), 'tiny crab face signs off panel 3');
  assert.ok(tailRows.some((line) => line.includes('press Enter to start') && line.includes('/| | |\\')),
    'start prompt sits beside the crab');
  assert.notStrictEqual(render(80, 0).join('\n'), render(80, 2).join('\n'),
    'mascot claws wave across frames');
  // Mascot absent (guarded require) -> card renders exactly as before.
  const mascotId = require.resolve('./mascot');
  const mascotModule = require.cache[mascotId];
  assert.ok(mascotModule, 'mascot module is in the require cache');
  const savedMascotExports = mascotModule.exports;
  mascotModule.exports = {}; // simulate a missing/empty mascot build
  delete require.cache[require.resolve('./onboarding')];
  // eslint-disable-next-line global-require
  const bare = require('./onboarding').renderOnboarding(80, 0).map(strip).join('\n');
  assert.ok(bare.includes('⏺ hhr') && bare.includes('press Enter to start'), 'card still renders without the mascot');
  assert.ok(!bare.includes('◗●◖') && !bare.includes('█'), 'no crab art without the mascot module');
  mascotModule.exports = savedMascotExports;
  delete require.cache[require.resolve('./onboarding')];

  // No emojis anywhere in the frame.
  const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu;
  assert.ok(!emoji.test(f0.replace(/[╭╮╰╯│─·❯⏺→]/g, '')), 'no emojis allowed');

  console.log('onboarding.js self-test: PASS (3 panels, numbered flows, padding, frame determinism, no-color, THEME_160 fallback, mascot banner + tiny sign-off + no-mascot fallback)');
}
