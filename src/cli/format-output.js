'use strict';

const { detectColorDepth, makePalette } = require('./help');

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

function useAnsiColor(stream = process.stdout) {
  return detectColorDepth(stream) > 0;
}

function createSpinner(stream = process.stderr, initialText = 'Working…') {
  if (!stream || !stream.isTTY) {
    return {
      pause() {},
      resume() {},
      update() {},
      stop() {},
    };
  }
  let frame = 0;
  let text = String(initialText || 'Working…');
  let stopped = false;
  let paused = false;
  const depth = detectColorDepth(stream);
  const p = makePalette(depth);
  const draw = () => {
    if (stopped || paused) return;
    const glyph = SPINNER_FRAMES[frame % SPINNER_FRAMES.length];
    frame += 1;
    const line = depth > 0
      ? `\r\x1b[2K  ${p.brandBold(glyph)} ${p.muted(text)}`
      : `\r${glyph} ${text}`;
    try { stream.write(line); } catch (_) {}
  };
  draw();
  const timer = setInterval(draw, 85);
  if (typeof timer.unref === 'function') timer.unref();
  return {
    pause() {
      if (stopped || paused) return;
      paused = true;
      try { stream.write('\r\x1b[2K'); } catch (_) {}
    },
    resume() {
      if (stopped || !paused) return;
      paused = false;
      draw();
    },
    update(nextText) {
      if (stopped) return;
      if (nextText) text = String(nextText).slice(0, 88);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      paused = true;
      clearInterval(timer);
      try { stream.write('\r\x1b[2K'); } catch (_) {}
    },
  };
}

function styleInlineMarkdown(line, p) {
  return String(line)
    .replace(/`([^`\n]+)`/g, (_, code) => p.arg(code))
    .replace(/\*\*([^*\n]+)\*\*/g, (_, bold) => p.white(bold));
}

function formatCliAnswer(answer, stream = process.stdout) {
  const clean = String(answer == null ? '' : answer).trim();
  if (!clean) return '';
  const depth = detectColorDepth(stream);
  if (!depth) return clean;
  const p = makePalette(depth);

  const out = [];
  let inCode = false;
  for (const raw of clean.split(/\r?\n/)) {
    if (/^```/.test(raw.trim())) {
      inCode = !inCode;
      const lang = raw.trim().slice(3).trim();
      out.push(inCode
        ? `  ${p.border('╭─')}${lang ? ` ${p.violet(lang)}` : ''}`
        : `  ${p.border('╰─')}`);
      continue;
    }
    if (inCode) {
      out.push(`  ${p.border('│')} ${p.arg(raw)}`);
      continue;
    }
    const h = /^(#{1,4})\s+(.+)$/.exec(raw);
    if (h) {
      out.push(`  ${p.brandBold(h[2])}`);
      continue;
    }
    const b = /^(\s*)[-*]\s+(.+)$/.exec(raw);
    if (b) {
      out.push(`  ${b[1]}${p.brand('•')} ${styleInlineMarkdown(b[2], p)}`);
      continue;
    }
    const q = /^>\s*(.*)$/.exec(raw);
    if (q) {
      out.push(`  ${p.border('▎')} ${p.muted(styleInlineMarkdown(q[1], p))}`);
      continue;
    }
    out.push(raw ? `  ${styleInlineMarkdown(raw, p)}` : '');
  }
  return `\n${out.join('\n')}\n`;
}

function levenshtein(a, b) {
  const s = String(a || '');
  const t = String(b || '');
  if (!s) return t.length;
  if (!t) return s.length;
  const prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  const curr = new Array(t.length + 1);
  for (let i = 1; i <= s.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= t.length; j += 1) prev[j] = curr[j];
  }
  return prev[t.length];
}

function suggestClosestToken(input, candidates = []) {
  const needle = String(input || '').trim().toLowerCase();
  if (!needle) return '';
  const maxDist = needle.length <= 4 ? 1 : 2;
  let best = '';
  let bestDist = maxDist + 1;
  for (const cand of candidates) {
    const lc = String(cand || '').toLowerCase();
    if (!lc) continue;
    if (lc.startsWith(needle) && Math.abs(lc.length - needle.length) <= 3) return cand;
    const d = levenshtein(needle, lc);
    if (d < bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  return bestDist <= maxDist ? best : '';
}

function formatCliError(headline, opts = {}) {
  const { hints = [], stream = process.stderr } = opts || {};
  const msg = String(headline || 'Command failed').trim();
  const cleanHints = Array.isArray(hints) ? hints.filter(Boolean) : [hints].filter(Boolean);
  const depth = detectColorDepth(stream);
  if (!depth) {
    return [`hhr: ${msg}`, ...cleanHints.map((h) => String(h).replace(/`([^`]+)`/g, '$1'))].join('\n');
  }
  const p = makePalette(depth);
  const bad = depth >= 3
    ? (s) => `\x1b[1;38;2;248;113;113m${s}\x1b[0m`
    : depth === 2
      ? (s) => `\x1b[1;38;5;203m${s}\x1b[0m`
      : (s) => `\x1b[1;31m${s}\x1b[0m`;

  const styledMsg = msg.replace(/"([^"]+)"/g, (_, q) => p.white(`"${q}"`));
  const lines = ['', `  ${bad('✗')}  ${p.text(styledMsg)}`];
  for (const h of cleanHints) {
    const styledHint = String(h).replace(/`([^`]+)`/g, (_, code) => p.arg(code));
    lines.push(`     ${p.muted(styledHint)}`);
  }
  lines.push('');
  return lines.join('\n');
}

module.exports = {
  useAnsiColor,
  createSpinner,
  formatCliAnswer,
  suggestClosestToken,
  formatCliError,
};
