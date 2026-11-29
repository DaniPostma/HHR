'use strict';

// wordiff — 1.6.0 "Goated" — word-level diff highlighting (Claude Code inline
// diff look, docs/research/claude-code-ui.md §1). Zero deps, CommonJS.
//
// wordDiff(oldLine, newLine)       -> [{ text, type: 'same'|'added'|'removed' }]
//   LCS over whitespace-split chunks (words + space runs). When either side
//   exceeds 500 chunks the pair falls back to two whole-line tokens.
// renderDiffLine(tokens, side)     -> one ANSI line. side 'old'/'removed'/'-'
//   renders '-' + same+removed tokens; 'new'/'added'/'+' renders '+' + same +
//   added tokens. Changed words sit on the diff tints (bg diffAddedBg /
//   diffRemovedBg with word fg diffAddedWord / diffRemovedWord); unchanged
//   words are plain dim.
// renderHunkPair(oldLine, newLine) -> ['- …', '+ …'] — the pair with word-level
//   tints inside, matching Claude Code's inline diff look.
// markRejected(lines)              -> the same lines re-rendered dimmed for
//   after-reject display: the line tint is dropped and the word text (and the
//   +/- markers) swap to the dimmed fg pair diffAddedDimmed #47584A /
//   diffRemovedDimmed #69484D.
//
// House style: theme required guarded (diffview.js semantics). The
// paint.diffAddedBg / paint.diffAddedWord / paint.diffAddedDimmed /
// paint.diffRemovedDimmed painters are used when the theme ships them, with
// the exact CC dark hex values as fallback. HHR_NO_COLOR / non-TTY / an
// unloadable theme resolve to plain '+'/'-' markers only — never ANSI. Like
// diffview.js, no public function ever throws on malformed input.

function loadTheme() {
  try {
    return require('./theme');
  } catch (_) {
    return null;
  }
}

const theme = loadTheme();
const paint = (theme && theme.paint) || {};

// Exact Claude Code dark diff tokens (research doc §1.1); used when the theme
// has not shipped matching painters yet, so the look lands either way.
const CC = {
  addedBg: '#225c2b',
  addedWord: '#38a660',
  removedBg: '#7a2936',
  removedWord: '#b3596b',
  addedDimmed: '#47584a',
  removedDimmed: '#69484d',
  same: '#6e6b65' // theme dim fallback
};

// Cap before the LCS table gets expensive; larger pairs render whole-line.
const WORD_CAP = 500;

// ---------------------------------------------------------------------------
// Color plumbing — probe once, lift exact sequences from live painters.
// ---------------------------------------------------------------------------

let colorProbe = null;
function colorsOn() {
  if (colorProbe === null) {
    try {
      // Mirror diffview.js: probe a live theme painter once. When HHR_NO_COLOR
      // or a non-TTY puts the theme in level-0 mode the painter emits a plain
      // string and every span below resolves to ''.
      const probe =
        typeof paint.ok === 'function' ? paint.ok : theme && theme.colors && theme.colors.fg;
      colorProbe = Boolean(theme) && typeof probe === 'function' && /\x1b/.test(probe('\u0000'));
    } catch (_) {
      colorProbe = false;
    }
  }
  return colorProbe;
}

function hexToRgb(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex == null ? '' : hex));
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rawSpan(hex, kind) {
  const rgb = hexToRgb(hex);
  if (!rgb) return { open: '', close: '' };
  return kind === 'bg'
    ? { open: `\x1b[48;2;${rgb[0]};${rgb[1]};${rgb[2]}m`, close: '\x1b[49m' }
    : { open: `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m`, close: '\x1b[39m' };
}

// Lift the exact open/close sequences a painter emits by probing it with NUL,
// so raw escapes only ever come from this module when the theme lacks the
// token entirely.
function painterSpan(painter, fallbackHex, kind) {
  if (typeof painter === 'function') {
    try {
      const probe = painter('\u0000');
      const at = probe.indexOf('\u0000');
      if (at !== -1) return { open: probe.slice(0, at), close: probe.slice(at + 1) };
      if (!/\x1b/.test(probe)) return { open: '', close: '' }; // colors off
    } catch (_) {
      /* fall through to the raw hex span */
    }
  }
  return colorsOn() ? rawSpan(fallbackHex, kind) : { open: '', close: '' };
}

let SPANS = null;
if (colorsOn()) {
  try {
    SPANS = {
      addedBg: painterSpan(paint.diffAddedBg, CC.addedBg, 'bg'),
      addedWord: painterSpan(paint.diffAddedWord, CC.addedWord, 'fg'),
      removedBg: painterSpan(paint.diffRemovedBg, CC.removedBg, 'bg'),
      removedWord: painterSpan(paint.diffRemovedWord, CC.removedWord, 'fg'),
      // Dimmed pair for markRejected — fg painters (the theme ships them as
      // word-fg tokens); the rejected line loses its tint and keeps dim text.
      addedDim: painterSpan(paint.diffAddedDimmed, CC.addedDimmed, 'fg'),
      removedDim: painterSpan(paint.diffRemovedDimmed, CC.removedDimmed, 'fg'),
      same: painterSpan(paint.dim, CC.same, 'fg')
    };
  } catch (_) {
    SPANS = null; // degrade to plain rather than half-styled output
  }
}

// ---------------------------------------------------------------------------
// wordDiff — LCS on whitespace-split chunks
// ---------------------------------------------------------------------------

// Split into word and whitespace-run chunks; join('') always round-trips the
// original line byte-for-byte.
function chunkTokens(line) {
  return String(line == null ? '' : line)
    .split(/(\s+)/)
    .filter((chunk) => chunk !== '');
}

function wordDiff(oldLine, newLine) {
  try {
    const a = chunkTokens(oldLine);
    const b = chunkTokens(newLine);

    if (a.length > WORD_CAP || b.length > WORD_CAP) {
      // Whole-line fallback: too large to LCS cheaply — tint entire lines.
      const tokens = [];
      const oldText = String(oldLine == null ? '' : oldLine);
      const newText = String(newLine == null ? '' : newLine);
      if (oldText !== '') tokens.push({ text: oldText, type: 'removed' });
      if (newText !== '') tokens.push({ text: newText, type: 'added' });
      return tokens;
    }

    const n = a.length;
    const m = b.length;
    const w = m + 1;
    const dp = new Int32Array((n + 1) * w); // LCS length table
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] =
          a[i] === b[j]
            ? dp[(i + 1) * w + j + 1] + 1
            : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }

    const tokens = [];
    const push = (text, type) => {
      const last = tokens[tokens.length - 1];
      if (last && last.type === type) last.text += text;
      else tokens.push({ text, type });
    };

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        push(a[i], 'same');
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
        push(a[i], 'removed');
        i += 1;
      } else {
        push(b[j], 'added');
        j += 1;
      }
    }
    while (i < n) {
      push(a[i], 'removed');
      i += 1;
    }
    while (j < m) {
      push(b[j], 'added');
      j += 1;
    }
    return tokens;
  } catch (_) {
    // Never throw — degrade to whole-line removal/addition.
    return [
      { text: String(oldLine == null ? '' : oldLine), type: 'removed' },
      { text: String(newLine == null ? '' : newLine), type: 'added' }
    ];
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const OLD_SIDES = new Set(['old', 'oldline', 'removed', 'del', '-']);

function isOldSide(side) {
  return OLD_SIDES.has(String(side == null ? '' : side).toLowerCase());
}

// Keep one token per side, merging consecutive runs so each visual span is a
// single escape pair. Unrecognized sides default to new ('+').
function renderDiffLine(tokens, side) {
  const old = isOldSide(side);
  try {
    const arr = Array.isArray(tokens) ? tokens : [];
    const kept = [];
    for (const token of arr) {
      if (!token) continue;
      if (typeof token.text !== 'string' && typeof token.text !== 'number') continue;
      const type = token.type === 'added' || token.type === 'removed' ? token.type : 'same';
      if (old && type === 'added') continue;
      if (!old && type === 'removed') continue;
      const last = kept[kept.length - 1];
      if (last && last.type === type) last.text += token.text;
      else kept.push({ text: String(token.text), type });
    }

    const marker = old ? '-' : '+';
    if (!SPANS) {
      return `${marker} ${kept.map((span) => span.text).join('')}`;
    }

    const wordFg = old ? SPANS.removedWord : SPANS.addedWord;
    let out = `${wordFg.open}${marker}${wordFg.close} `;
    for (const span of kept) {
      if (span.type === 'same') {
        out += `${SPANS.same.open}${span.text}${SPANS.same.close}`;
      } else {
        const bg = old ? SPANS.removedBg : SPANS.addedBg;
        out += `${bg.open}${wordFg.open}${span.text}${wordFg.close}${bg.close}`;
      }
    }
    return out;
  } catch (_) {
    return `${old ? '-' : '+'} `; // absolute last resort — never throw
  }
}

// The shell wiring (index.js colorizeDiffWithWordiff) feeds raw git-diff lines
// that still carry their '-'/ '+' markers; strip exactly one so each rendered
// side ends up with a single marker. Git content has no space after the marker
// (`-const timeout = 1000;`) while the CC-style rows do (`- const x`), so the
// marker goes and one separator space goes with it when present; the
// describeToolCall '−' (U+2212) counts as the minus marker too; '---'/'+++'
// file headers stay untouched (callers never pair them).
function stripMarker(line) {
  const s = String(line == null ? '' : line);
  if (/^(?:---|\+\+\+)/.test(s)) return s;
  if (!/^[-+\u2212]/.test(s)) return s;
  return s[1] === ' ' ? s.slice(2) : s.slice(1);
}

function renderHunkPair(oldLine, newLine) {
  let tokens = [];
  try {
    tokens = wordDiff(stripMarker(oldLine), stripMarker(newLine));
  } catch (_) {
    tokens = [];
  }
  return [renderDiffLine(tokens, 'old'), renderDiffLine(tokens, 'new')];
}

// ---------------------------------------------------------------------------
// markRejected — after-reject display: drop the line tints and swap the word
// text (and +/- markers) to the dimmed fg pair. Pure string surgery on the
// exact sequences this module emitted; untouched lines pass through unchanged.
// ---------------------------------------------------------------------------

function markRejected(lines) {
  try {
    const single = typeof lines === 'string';
    const input = single ? [lines] : Array.isArray(lines) ? lines : [];
    let out = input.map((line) => String(line == null ? '' : line));
    if (SPANS) {
      const swaps = [
        [SPANS.addedBg.open, ''],
        [SPANS.addedBg.close, ''],
        [SPANS.removedBg.open, ''],
        [SPANS.removedBg.close, ''],
        [SPANS.addedWord.open, SPANS.addedDim.open],
        [SPANS.removedWord.open, SPANS.removedDim.open]
      ].filter(([from]) => from);
      out = out.map((line) => {
        let s = line;
        for (const [from, to] of swaps) {
          if (from) s = s.split(from).join(to);
        }
        return s;
      });
    }
    return single ? out[0] : out;
  } catch (_) {
    return lines; // never throw
  }
}

module.exports = { wordDiff, renderDiffLine, renderHunkPair, markRejected, WORD_CAP };
