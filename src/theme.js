const chalkModule = require('chalk');
const Chalk = chalkModule.Chalk || (chalkModule.default && chalkModule.default.constructor) || chalkModule.Instance || chalkModule;
// ---------------------------------------------------------------------------
// 1.7.0 "Claude" — HHR recolored to Claude Code's EXACT dark palette. Every
// brand/status/dialog/diff token below is byte-exact from the Claude Code
// 2.1.319 binary (docs/research/claude-code-ui.md §1.1, agent R1). Surfaces
// stay in the warm-charcoal family; the composer/diff/message washes now use
// CC's own grays. The interactive TUI keeps its dark canvas even when the
// parent shell exports NO_COLOR: HHR_NO_COLOR=1 remains the opt-out that
// kills all ANSI. New in 1.7.0 (R1 §7.2): a curated ANSI-256 fallback ladder
// so 256-color terminals keep full-color chrome instead of dropping out —
// truecolor > 256-ladder > basic ANSI > off.
// ---------------------------------------------------------------------------
function _detectColorLevel() {
  if (!process.stdout.isTTY) return 0;
  if (process.env.HHR_NO_COLOR === '1') return 0;
  const term = process.env.TERM || '';
  if (term === 'dumb') return 0;
  const colorterm = process.env.COLORTERM || '';
  if (colorterm === 'truecolor' || colorterm === '24bit') return 3;
  if (colorterm) return 2;                    // COLORTERM promises at least 256
  if (/-256(color)?$/i.test(term)) return 2;  // xterm-256color, screen-256color, …
  return 1;                                   // basic ANSI via chalk's own downgrade
}
const colorLevel = _detectColorLevel();
const chalk = new Chalk({ level: colorLevel });

// ANSI-256 fallback ladder (R1 §7.2). Mandated entries: claude→209, ok→86,
// warn→221, bad→203, accent2→105, permission→147 (plus R1's shimmer→216 and
// promptBorder→244). Surface/bg entries pin the gray ladder; tokens without a
// ladder entry fall through to chalk's nearest-256 quantization at level 2.
const ANSI_256 = {
  accent: 209, claude: 209, accentShimmer: 216, shimmer: 216,
  ok: 86, warn: 221, bad: 203, accent2: 105,
  permission: 147, promptBorder: 244,
  bg: 234, surface: 235, panel: 235, card: 236,
  userMsgBg: 237, userMsgBgHover: 238, composerBg: 235,
  selectionBg: 61, diffAddedBg: 22, diffRemovedBg: 89,
  diffAddedDimmed: 244, diffRemovedDimmed: 244, briefLabelYou: 110,
  codeBg: 234, fg: 231
};

// Painters: level 3 emits the exact hex; level 2 swaps in the curated ladder
// index when one exists (else chalk quantizes to nearest-256); levels 1/0
// degrade through chalk (basic ANSI / no-op).
const _fg = (hex, ansi) => (colorLevel === 2 && ansi != null ? chalk.ansi256(ansi) : chalk.hex(hex));
const _bg = (hex, ansi) => (colorLevel === 2 && ansi != null ? chalk.bgAnsi256(ansi) : chalk.bgHex(hex));

// ---------------------------------------------------------------------------
// 1.7.0 "Claude" design tokens. Brand/status/dialog/diff values are CC-exact
// (R1 §1.1); surfaces keep the warm-charcoal stack with the composer gray
// tuned to CC's #262626. Every legacy painter below stays re-bound to these
// values so existing consumers flip without touching their call sites.
// ---------------------------------------------------------------------------
const CLAUDE = {
  // Warm canvas (kept from 1.6.0); panel now CC composerSidebarBackground gray.
  bg: '#1a1a18',
  surface: '#232321',
  panel: '#262626',
  card: '#2e2e2c',
  border: '#3a3a38',
  rule: '#3a3a38',
  // Ink: CC `text` is pure white; grays are CC inactive / kept warm dim / CC subtle.
  fg: '#ffffff',
  muted: '#999999',
  dim: '#6e6b65',
  faint: '#505050',
  inactive: '#999999',
  subtle: '#505050',
  // Brand accent (CC `claude` #D97757) + shimmer partner (claudeShimmer).
  accent: '#d97757',
  accentShimmer: '#eb9f7f',
  accentDeep: '#b85f42',
  // Cool pole kept violet (info/suggestion); CC permission indigo is separate.
  accent2: '#8b7cff',
  // Status: CC success / warning / error, exact.
  ok: '#4eba65',
  warn: '#ffc107',
  bad: '#ff6b80',
  // Dialog & mode chrome: CC permission / planMode / promptBorder / autoAccept / bashBorder.
  permission: '#b1b9f9',
  planMode: '#48968c',
  promptBorder: '#888888',
  autoAccept: '#af87ff',
  bashBorder: '#fd5db1',
  // Diff rendering: CC line tints + word tints + rejected dimmed pair.
  diffAddedBg: '#225c2b',
  diffRemovedBg: '#7a2936',
  diffAddedWord: '#38a660',
  diffRemovedWord: '#b3596b',
  diffAddedDimmed: '#47584a',
  diffRemovedDimmed: '#69484d',
  // Message washes & selection: CC userMessageBackground (+hover), composer
  // sidebar, the CC "You" brief-label blue (the "Claude" label rides accent),
  // selectionBg.
  userMsgBg: '#373737',
  userMsgBgHover: '#464646',
  composerBg: '#262626',
  briefLabelYou: '#7ab4e8',
  selectionBg: '#264f78',
  // Code blocks (kept).
  codeBg: '#1e1e1e',
  codeFg: '#d4d4cf'
};

// Accent tints derived from the CC accent family for focus rails / selection fill.
const CLAUDE_FOCUS = CLAUDE.accentShimmer;   // focus rails ride the shimmer tint (#EB9F7F)
const CLAUDE_SELECTION_BG = CLAUDE.selectionBg; // CC selectionBg #264F78
const CLAUDE_SELECTION_FG = '#ffffff';       // white on #264F78 ≈ 8.5:1
const CLAUDE_ACCENT_SOFT = '#f2bda4';        // lighter step of the accent ramp

const colors = {
  // Warm canvas painted per line; the lifted ink layers keep active regions
  // legible without turning the whole interface into gray panels.
  bg: _bg(CLAUDE.bg, ANSI_256.bg),
  surface: _bg(CLAUDE.surface, ANSI_256.surface),
  panel: _bg(CLAUDE.panel, ANSI_256.panel),
  card: _bg(CLAUDE.card, ANSI_256.card),
  code: _bg(CLAUDE.codeBg, ANSI_256.codeBg).hex(CLAUDE.codeFg),
  fg: _fg(CLAUDE.fg, ANSI_256.fg),
  muted: _fg(CLAUDE.muted),
  accent: _fg(CLAUDE.accent, ANSI_256.claude),
  focus: _fg(CLAUDE_FOCUS, ANSI_256.shimmer),
  selection: _bg(CLAUDE_SELECTION_BG, ANSI_256.selectionBg).hex(CLAUDE_SELECTION_FG),
  // Legacy semantic names flipped to the Claude status roles.
  green: _fg(CLAUDE.ok, ANSI_256.ok),
  purple: _fg(CLAUDE.accent2, ANSI_256.accent2),
  yellow: _fg(CLAUDE.warn, ANSI_256.warn),
  warning: _fg(CLAUDE.warn, ANSI_256.warn),
  red: _fg(CLAUDE.bad, ANSI_256.bad),
  dim: _fg(CLAUDE.dim),
  border: _fg(CLAUDE.border),
  // Additive Goated painters (1.6.0 names kept).
  accentDeep: _fg(CLAUDE.accentDeep),
  accent2: _fg(CLAUDE.accent2, ANSI_256.accent2),
  faint: _fg(CLAUDE.faint),
  ok: _fg(CLAUDE.ok, ANSI_256.ok),
  warn: _fg(CLAUDE.warn, ANSI_256.warn),
  bad: _fg(CLAUDE.bad, ANSI_256.bad),
  rule: _fg(CLAUDE.rule),
  // Additive Claude painters (1.7.0; CC token roles).
  claude: _fg(CLAUDE.accent, ANSI_256.claude),
  shimmer: _fg(CLAUDE.accentShimmer, ANSI_256.shimmer),
  inactive: _fg(CLAUDE.inactive),
  subtle: _fg(CLAUDE.subtle),
  permission: _fg(CLAUDE.permission, ANSI_256.permission),
  planMode: _fg(CLAUDE.planMode),
  autoAccept: _fg(CLAUDE.autoAccept),
  promptBorder: _fg(CLAUDE.promptBorder, ANSI_256.promptBorder),
  bashBorder: _fg(CLAUDE.bashBorder),
  userMsgBg: _bg(CLAUDE.userMsgBg, ANSI_256.userMsgBg),
  composer: _bg(CLAUDE.composerBg, ANSI_256.composerBg),
  diffAddedBg: _bg(CLAUDE.diffAddedBg, ANSI_256.diffAddedBg),
  diffRemovedBg: _bg(CLAUDE.diffRemovedBg, ANSI_256.diffRemovedBg),
  diffAddedWord: _fg(CLAUDE.diffAddedWord),
  diffRemovedWord: _fg(CLAUDE.diffRemovedWord)
};

// ---------------------------------------------------------------------------
// Top-level chalk painters bound to the Claude palette (additive in 1.7.0).
// One flat surface for new code; `colors` keeps the legacy names on top of it.
// ---------------------------------------------------------------------------
const paint = {
  bg: _bg(CLAUDE.bg, ANSI_256.bg),
  surfaceBg: _bg(CLAUDE.surface, ANSI_256.surface),
  panelBg: _bg(CLAUDE.panel, ANSI_256.panel),
  cardBg: _bg(CLAUDE.card, ANSI_256.card),
  codeBg: _bg(CLAUDE.codeBg, ANSI_256.codeBg),
  codeFg: _fg(CLAUDE.codeFg),
  ink: _fg(CLAUDE.fg, ANSI_256.fg),
  fg: _fg(CLAUDE.fg, ANSI_256.fg),
  muted: _fg(CLAUDE.muted),
  dim: _fg(CLAUDE.dim),
  faint: _fg(CLAUDE.faint),
  border: _fg(CLAUDE.border),
  rule: _fg(CLAUDE.rule),
  accent: _fg(CLAUDE.accent, ANSI_256.claude),
  accentDeep: _fg(CLAUDE.accentDeep),
  accentSoft: _fg(CLAUDE_ACCENT_SOFT),
  accent2: _fg(CLAUDE.accent2, ANSI_256.accent2),
  focus: _fg(CLAUDE_FOCUS, ANSI_256.shimmer),
  selection: _bg(CLAUDE_SELECTION_BG, ANSI_256.selectionBg).hex(CLAUDE_SELECTION_FG),
  ok: _fg(CLAUDE.ok, ANSI_256.ok),
  warn: _fg(CLAUDE.warn, ANSI_256.warn),
  bad: _fg(CLAUDE.bad, ANSI_256.bad),
  // Additive Claude painters (1.7.0).
  claude: _fg(CLAUDE.accent, ANSI_256.claude),
  shimmer: _fg(CLAUDE.accentShimmer, ANSI_256.shimmer),
  accentShimmer: _fg(CLAUDE.accentShimmer, ANSI_256.shimmer),
  inactive: _fg(CLAUDE.inactive),
  subtle: _fg(CLAUDE.subtle),
  permission: _fg(CLAUDE.permission, ANSI_256.permission),
  planMode: _fg(CLAUDE.planMode),
  autoAccept: _fg(CLAUDE.autoAccept),
  promptBorder: _fg(CLAUDE.promptBorder, ANSI_256.promptBorder),
  bashBorder: _fg(CLAUDE.bashBorder),
  userMsgBg: _bg(CLAUDE.userMsgBg, ANSI_256.userMsgBg),
  userMsgBgHover: _bg(CLAUDE.userMsgBgHover, ANSI_256.userMsgBgHover),
  composerBg: _bg(CLAUDE.composerBg, ANSI_256.composerBg),
  diffAddedBg: _bg(CLAUDE.diffAddedBg, ANSI_256.diffAddedBg),
  diffAddedWord: _fg(CLAUDE.diffAddedWord),
  diffRemovedBg: _bg(CLAUDE.diffRemovedBg, ANSI_256.diffRemovedBg),
  diffRemovedWord: _fg(CLAUDE.diffRemovedWord),
  diffAddedDimmed: _fg(CLAUDE.diffAddedDimmed, ANSI_256.diffAddedDimmed),
  diffRemovedDimmed: _fg(CLAUDE.diffRemovedDimmed, ANSI_256.diffRemovedDimmed),
  briefLabelYou: _fg(CLAUDE.briefLabelYou, ANSI_256.briefLabelYou)
};

// ---------------------------------------------------------------------------
// 1.7.0 "Claude" theme tokens. Same token shape as the 1.5.x/1.6.x themes
// (ink / accent / status / ramp / rampHex / paint) so THEME_150 consumers opt
// in with a one-line swap, plus additive Claude-only tokens: accent2, code,
// rule, tokens (raw hex table), ansi256 (ladder) and claude (CC role map).
// ---------------------------------------------------------------------------
const CLAUDE_INK = {
  base: CLAUDE.bg,
  surface: CLAUDE.surface,
  panel: CLAUDE.panel,
  card: CLAUDE.card,
  fg: CLAUDE.fg,
  muted: CLAUDE.muted,
  faint: CLAUDE.faint,
  border: CLAUDE.border
};

const CLAUDE_ACCENT = {
  base: CLAUDE.accent,
  deep: CLAUDE.accentDeep,
  soft: CLAUDE_ACCENT_SOFT,
  focus: CLAUDE_FOCUS,
  shimmer: CLAUDE.accentShimmer
};

const CLAUDE_STATUS = {
  ok: CLAUDE.ok,
  warn: CLAUDE.warn,
  bad: CLAUDE.bad
};

// CC role tokens surfaced as a flat hex map for consumers that read values
// (diff panels, permission cards, user-message washes) instead of painters.
const CLAUDE_ROLES = {
  claude: CLAUDE.accent,
  claudeShimmer: CLAUDE.accentShimmer,
  permission: CLAUDE.permission,
  planMode: CLAUDE.planMode,
  promptBorder: CLAUDE.promptBorder,
  autoAccept: CLAUDE.autoAccept,
  bashBorder: CLAUDE.bashBorder,
  success: CLAUDE.ok,
  warning: CLAUDE.warn,
  error: CLAUDE.bad,
  inactive: CLAUDE.inactive,
  subtle: CLAUDE.subtle,
  text: CLAUDE.fg,
  userMessageBackground: CLAUDE.userMsgBg,
  userMessageBackgroundHover: CLAUDE.userMsgBgHover,
  composerSidebarBackground: CLAUDE.composerBg,
  selectionBg: CLAUDE.selectionBg,
  diffAdded: CLAUDE.diffAddedBg,
  diffRemoved: CLAUDE.diffRemovedBg,
  diffAddedWord: CLAUDE.diffAddedWord,
  diffRemovedWord: CLAUDE.diffRemovedWord,
  diffAddedDimmed: CLAUDE.diffAddedDimmed,
  diffRemovedDimmed: CLAUDE.diffRemovedDimmed
};

const THEME_160 = {
  name: 'claude',
  version: '1.7.0',
  ink: CLAUDE_INK,
  accent: CLAUDE_ACCENT,
  status: CLAUDE_STATUS,
  ramp: ['█', '▓', '▒', '░'],
  rampHex: [
    CLAUDE_ACCENT.deep,
    '#c9694d',
    CLAUDE_ACCENT.base,
    CLAUDE_ACCENT.shimmer,
    CLAUDE_ACCENT.soft
  ],
  // Additive tokens (not present in THEME_150; harmless there).
  accent2: CLAUDE.accent2,
  code: { bg: CLAUDE.codeBg, fg: CLAUDE.codeFg },
  rule: CLAUDE.rule,
  claude: CLAUDE_ROLES,
  tokens: CLAUDE,
  ansi256: ANSI_256,
  paint: {
    ink: _fg(CLAUDE.fg, ANSI_256.fg),
    muted: _fg(CLAUDE.muted),
    faint: _fg(CLAUDE.faint),
    border: _fg(CLAUDE.border),
    surfaceBg: _bg(CLAUDE.surface, ANSI_256.surface),
    panelBg: _bg(CLAUDE.panel, ANSI_256.panel),
    cardBg: _bg(CLAUDE.card, ANSI_256.card),
    accent: _fg(CLAUDE.accent, ANSI_256.claude),
    accentDeep: _fg(CLAUDE.accentDeep),
    accentSoft: _fg(CLAUDE_ACCENT_SOFT),
    ok: _fg(CLAUDE.ok, ANSI_256.ok),
    warn: _fg(CLAUDE.warn, ANSI_256.warn),
    bad: _fg(CLAUDE.bad, ANSI_256.bad),
    // Additive painters beyond the THEME_150 paint shape.
    accent2: _fg(CLAUDE.accent2, ANSI_256.accent2),
    codeBg: _bg(CLAUDE.codeBg, ANSI_256.codeBg),
    codeFg: _fg(CLAUDE.codeFg),
    rule: _fg(CLAUDE.rule),
    // 1.7.0 Claude painters.
    claude: _fg(CLAUDE.accent, ANSI_256.claude),
    shimmer: _fg(CLAUDE.accentShimmer, ANSI_256.shimmer),
    permission: _fg(CLAUDE.permission, ANSI_256.permission),
    planMode: _fg(CLAUDE.planMode),
    autoAccept: _fg(CLAUDE.autoAccept),
    promptBorder: _fg(CLAUDE.promptBorder, ANSI_256.promptBorder),
    bashBorder: _fg(CLAUDE.bashBorder),
    userMsgBg: _bg(CLAUDE.userMsgBg, ANSI_256.userMsgBg),
    selection: _bg(CLAUDE_SELECTION_BG, ANSI_256.selectionBg).hex(CLAUDE_SELECTION_FG),
    diffAddedBg: _bg(CLAUDE.diffAddedBg, ANSI_256.diffAddedBg),
    diffAddedWord: _fg(CLAUDE.diffAddedWord),
    diffRemovedBg: _bg(CLAUDE.diffRemovedBg, ANSI_256.diffRemovedBg),
    diffRemovedWord: _fg(CLAUDE.diffRemovedWord),
    diffAddedDimmed: _fg(CLAUDE.diffAddedDimmed, ANSI_256.diffAddedDimmed),
    diffRemovedDimmed: _fg(CLAUDE.diffRemovedDimmed, ANSI_256.diffRemovedDimmed),
    briefLabelYou: _fg(CLAUDE.briefLabelYou, ANSI_256.briefLabelYou)
  }
};

// Legacy alias: 1.5.x consumers pinned to THEME_150 (status.js destructures it;
// view-* and diffview fall back to plain `theme.THEME_150`) now resolve to the
// same Claude tokens instead of a second snapshot. One theme everywhere;
// THEME_160 keeps its canonical slot and THEME_CLAUDE is the 1.7.0 name.
const THEME_150 = THEME_160;

// Additive aliases for the "Goated" (1.6.0) and "Claude" (1.7.0) palettes.
const THEME_GOATED = THEME_160;
const THEME_CLAUDE = THEME_160;
const THEME_170 = THEME_160;

function bold(text) {
  return chalk.bold(text);
}

function dim(text) {
  return chalk.dim(text);
}

function focus(text) {
  return colors.focus(text);
}

function selected(text) {
  return colors.selection(text);
}

function warning(text) {
  return colors.warning(text);
}

// Style for model reasoning ("thinking") output: intentionally quiet so the
// main answer stays visually dominant while the reasoning stream stays legible.
function thinking(text) {
  return chalk.dim.italic(text == null ? '' : String(text));
}

// Status glyphs for tool/turn outcomes. Take the display text so callers keep
// control of the label; the glyph carries the ok/fail semantics.
function ok(text) {
  return `${colors.green('●')}${text == null || text === '' ? '' : ` ${text}`}`;
}

function fail(text) {
  return `${colors.red('✗')}${text == null || text === '' ? '' : ` ${text}`}`;
}

// ---------------------------------------------------------------------------
// Self-test: THEME_SELFTEST=1 node src/theme.js
// Prints a WCAG contrast table for the Claude palette and audits the export
// surface. Hard requirements (SPEC-GOATED): fg/bg >= 7:1, muted/bg >= 4.5:1,
// every text-role pair >= 4.5:1. Exit code 1 when a hard requirement fails.
// ---------------------------------------------------------------------------
function _lum(hex) {
  const value = hex.replace('#', '');
  const channel = (index) => {
    const c = parseInt(value.slice(index, index + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

function _ratio(fgHex, bgHex) {
  const l1 = _lum(fgHex);
  const l2 = _lum(bgHex);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

// Expected palette: CC-exact tokens from R1 §1.1 + kept warm surfaces.
const SPEC_CLAUDE = {
  bg: '#1a1a18', surface: '#232321', panel: '#262626', card: '#2e2e2c',
  border: '#3a3a38', rule: '#3a3a38', fg: '#ffffff', muted: '#999999',
  dim: '#6e6b65', faint: '#505050', inactive: '#999999', subtle: '#505050',
  accent: '#d97757', accentShimmer: '#eb9f7f', accentDeep: '#b85f42',
  accent2: '#8b7cff', ok: '#4eba65', warn: '#ffc107', bad: '#ff6b80',
  permission: '#b1b9f9', planMode: '#48968c', promptBorder: '#888888',
  autoAccept: '#af87ff', bashBorder: '#fd5db1',
  diffAddedBg: '#225c2b', diffRemovedBg: '#7a2936',
  diffAddedWord: '#38a660', diffRemovedWord: '#b3596b',
  diffAddedDimmed: '#47584a', diffRemovedDimmed: '#69484d',
  userMsgBg: '#373737', userMsgBgHover: '#464646', composerBg: '#262626',
  briefLabelYou: '#7ab4e8',
  selectionBg: '#264f78', codeBg: '#1e1e1e', codeFg: '#d4d4cf'
};

// Mandated ANSI-256 ladder entries (R1 §7.2) plus the briefLabelYou /
// dimmed-diff pins that ride the same ladder.
const SPEC_LADDER = { claude: 209, ok: 86, warn: 221, bad: 203, accent2: 105, permission: 147, briefLabelYou: 110, diffAddedDimmed: 244, diffRemovedDimmed: 244 };

function _selfTest() {
  const rows = [
    // [label, fg token, bg token, minimum ratio, hard requirement?]
    ['fg / bg', CLAUDE.fg, CLAUDE.bg, 7, true],
    ['fg / surface', CLAUDE.fg, CLAUDE.surface, 7, true],
    ['fg / panel', CLAUDE.fg, CLAUDE.panel, 7, true],
    ['fg / card', CLAUDE.fg, CLAUDE.card, 7, true],
    ['fg / userMsgBg', CLAUDE.fg, CLAUDE.userMsgBg, 4.5, true],
    ['muted / bg', CLAUDE.muted, CLAUDE.bg, 4.5, true],
    ['muted / surface', CLAUDE.muted, CLAUDE.surface, 4.5, true],
    ['muted / panel', CLAUDE.muted, CLAUDE.panel, 4.5, true],
    ['muted / card', CLAUDE.muted, CLAUDE.card, 4.5, true],
    ['muted / userMsgBg (no muted text there)', CLAUDE.muted, CLAUDE.userMsgBg, 4.5, false],
    ['accent / bg', CLAUDE.accent, CLAUDE.bg, 4.5, true],
    ['accentDeep / bg', CLAUDE.accentDeep, CLAUDE.bg, 4.5, false],
    ['accentSoft / bg', CLAUDE_ACCENT_SOFT, CLAUDE.bg, 3, false],
    ['accent2 / bg', CLAUDE.accent2, CLAUDE.bg, 4.5, true],
    ['ok / bg', CLAUDE.ok, CLAUDE.bg, 4.5, true],
    ['warn / bg', CLAUDE.warn, CLAUDE.bg, 4.5, true],
    ['bad / bg', CLAUDE.bad, CLAUDE.bg, 4.5, true],
    ['permission / bg', CLAUDE.permission, CLAUDE.bg, 4.5, true],
    ['briefLabelYou / bg (You label)', CLAUDE.briefLabelYou, CLAUDE.bg, 4.5, true],
    ['planMode / bg', CLAUDE.planMode, CLAUDE.bg, 4.5, true],
    ['autoAccept / bg', CLAUDE.autoAccept, CLAUDE.bg, 4.5, true],
    ['promptBorder / bg', CLAUDE.promptBorder, CLAUDE.bg, 4.5, false],
    ['codeFg / codeBg', CLAUDE.codeFg, CLAUDE.codeBg, 7, true],
    ['selection fg / selection bg', CLAUDE_SELECTION_FG, CLAUDE_SELECTION_BG, 4.5, true],
    ['diffAddedWord / diffAddedBg (CC pair)', CLAUDE.diffAddedWord, CLAUDE.diffAddedBg, 2, false],
    ['diffRemovedWord / diffRemovedBg (CC pair)', CLAUDE.diffRemovedWord, CLAUDE.diffRemovedBg, 2, false],
    ['dim / bg (intentionally quiet)', CLAUDE.dim, CLAUDE.bg, 3, false],
    ['faint / bg (intentionally quiet)', CLAUDE.faint, CLAUDE.bg, 0, false]
  ];

  console.log('THEME 1.7.0 "claude" contrast self-test');
  console.log(`color level: ${colorLevel} (isTTY=${!!process.stdout.isTTY}, HHR_NO_COLOR='${process.env.HHR_NO_COLOR || ''}')`);
  console.log(`ANSI-256 ladder: claude→${ANSI_256.claude} ok→${ANSI_256.ok} warn→${ANSI_256.warn} bad→${ANSI_256.bad} accent2→${ANSI_256.accent2} permission→${ANSI_256.permission} briefLabelYou→${ANSI_256.briefLabelYou} dimmedDiffs→${ANSI_256.diffAddedDimmed}/${ANSI_256.diffRemovedDimmed} (active at level 2)`);
  console.log('');
  console.log('  pair                              fg       bg       ratio    min    verdict');
  console.log('  ' + '-'.repeat(80));
  let hardFail = 0;
  for (const [label, fgHex, bgHex, min, hard] of rows) {
    const ratio = _ratio(fgHex, bgHex);
    const pass = ratio >= min;
    if (hard && !pass) hardFail += 1;
    const verdict = pass ? 'PASS' : hard ? 'FAIL' : 'note';
    console.log(
      `  ${label.padEnd(33)} ${fgHex} ${bgHex}  ${ratio.toFixed(2).padStart(6)}  ${String(min).padStart(4)}  ${verdict}`
    );
  }
  console.log('');

  // Palette fidelity: every token must match the R1 §1.1 hex values exactly.
  const specMismatch = Object.keys(SPEC_CLAUDE).filter((key) => CLAUDE[key] !== SPEC_CLAUDE[key]);
  console.log('palette fidelity (R1 §1.1 CC-exact)');
  console.log(`  R1 Claude tokens:              ${specMismatch.length === 0 ? `PASS (all ${Object.keys(SPEC_CLAUDE).length} match)` : 'FAIL mismatched: ' + specMismatch.map((k) => `${k}=${CLAUDE[k]}!=${SPEC_CLAUDE[k]}`).join(', ')}`);

  // ANSI-256 ladder fidelity (R1 §7.2 mandated entries).
  const ladderMismatch = Object.keys(SPEC_LADDER).filter((key) => ANSI_256[key] !== SPEC_LADDER[key]);
  console.log(`  ANSI-256 ladder entries:       ${ladderMismatch.length === 0 ? `PASS (all ${Object.keys(SPEC_LADDER).length} match R1 §7.2)` : 'FAIL mismatched: ' + ladderMismatch.map((k) => `${k}=${ANSI_256[k]}!=${SPEC_LADDER[k]}`).join(', ')}`);

  // Export audit: every legacy name must survive the flip.
  const mod = module.exports;
  const legacyExports = ['colors', 'bold', 'dim', 'focus', 'selected', 'warning', 'thinking', 'ok', 'fail', 'THEME_150', 'THEME_160', 'THEME_GOATED', 'paint', 'THEME_CLAUDE', 'THEME_170', 'ANSI_256'];
  const legacyColors = ['bg', 'surface', 'panel', 'card', 'code', 'border', 'fg', 'muted', 'accent', 'focus', 'selection', 'green', 'red', 'yellow', 'purple', 'warning', 'dim'];
  const missing = [];
  for (const key of legacyExports) if (typeof mod[key] === 'undefined') missing.push(`exports.${key}`);
  for (const key of legacyColors) if (typeof mod.colors[key] !== 'function') missing.push(`colors.${key}`);
  const basePaintKeys = ['ink', 'muted', 'faint', 'border', 'surfaceBg', 'panelBg', 'cardBg', 'accent', 'accentDeep', 'accentSoft', 'ok', 'warn', 'bad'];
  const claudePaintKeys = ['claude', 'shimmer', 'diffAddedBg', 'diffAddedWord', 'diffRemovedBg', 'diffRemovedWord', 'diffAddedDimmed', 'diffRemovedDimmed', 'briefLabelYou', 'userMsgBg', 'permission', 'planMode', 'autoAccept', 'promptBorder'];
  const paintMissing = basePaintKeys.filter((key) => typeof THEME_160.paint[key] !== 'function');
  const claudePaintMissing = claudePaintKeys.filter((key) => typeof mod.paint[key] !== 'function');
  const shapeBase = ['accent', 'ink', 'paint', 'ramp', 'rampHex', 'status'].sort().join(',');
  const shape160Has = ['accent', 'ink', 'paint', 'ramp', 'rampHex', 'status'].every((key) => key in THEME_160);

  console.log('export audit');
  console.log(`  legacy exports present:        ${missing.length === 0 ? `PASS (all ${legacyExports.length + legacyColors.length} names)` : 'FAIL missing: ' + missing.join(', ')}`);
  console.log(`  THEME_160:                     name=${THEME_160.name} version=${THEME_160.version} shape=${shape160Has ? 'PASS' : 'FAIL'} keys=[${Object.keys(THEME_160).join(', ')}]`);
  console.log(`  THEME_160 paint shape:         ${paintMissing.length === 0 ? `PASS (base 13 + ${Object.keys(THEME_160.paint).length - 13} additive)` : 'FAIL missing: ' + paintMissing.join(', ')}`);
  console.log(`  THEME_150 legacy alias:        ${mod.THEME_150 === THEME_160 ? 'PASS (aliased to Claude THEME_160)' : 'FAIL (detached from Claude tokens)'}`);
  console.log(`  THEME_GOATED alias:            ${mod.THEME_GOATED === THEME_160 ? 'PASS (=== THEME_160)' : 'FAIL'}`);
  console.log(`  THEME_CLAUDE alias:            ${mod.THEME_CLAUDE === THEME_160 ? 'PASS (=== THEME_160)' : 'FAIL'}`);
  console.log(`  paint.claude/shimmer/etc:      ${claudePaintMissing.length === 0 ? `PASS (${Object.keys(mod.paint).length} painters incl. CC roles)` : 'FAIL missing: ' + claudePaintMissing.join(', ')}`);
  console.log(`  top-level paint:               ${typeof mod.paint === 'object' && Object.keys(mod.paint).every((key) => typeof mod.paint[key] === 'function') ? `PASS (${Object.keys(mod.paint).length} painters)` : 'FAIL'}`);

  if (colorLevel === 0) {
    const sample = mod.colors.fg('x') + mod.colors.bg('y') + mod.bold('z') + mod.paint.accent('w');
    console.log(`  HHR_NO_COLOR handling:         ${sample.indexOf('\x1b') === -1 ? 'PASS (painters emit no ANSI)' : 'FAIL (ANSI leaked with colors off)'}`);
  } else {
    console.log('  HHR_NO_COLOR handling:         wired (set HHR_NO_COLOR=1 to assert painter no-ops)');
  }
  console.log('');
  if (hardFail > 0 || missing.length > 0 || specMismatch.length > 0 || ladderMismatch.length > 0 || !shape160Has || paintMissing.length > 0 || claudePaintMissing.length > 0 || mod.THEME_GOATED !== THEME_160 || mod.THEME_CLAUDE !== THEME_160) {
    console.log(`SELFTEST RESULT: FAIL (${hardFail} hard contrast failure(s), ${specMismatch.length} palette mismatch(es), ${ladderMismatch.length} ladder mismatch(es))`);
    process.exitCode = 1;
  } else {
    console.log('SELFTEST RESULT: PASS — Claude palette matches R1 §1.1 (CC-exact), text pairs >= 4.5:1 (fg/bg >= 7:1) on all ink layers, ANSI-256 ladder + aliases intact');
  }
}

module.exports = {
  colors,
  paint,
  bold,
  dim,
  focus,
  selected,
  warning,
  thinking,
  ok,
  fail,
  THEME_150,
  THEME_160,
  THEME_GOATED,
  THEME_CLAUDE,
  THEME_170,
  ANSI_256
};

if (process.env.THEME_SELFTEST) {
  _selfTest();
}
