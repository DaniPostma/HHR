'use strict';

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

function useAnsiColor(stream = process.stdout) {
  return Boolean(stream && stream.isTTY && !process.env.NO_COLOR);
}

function createSpinner(stream = process.stderr, initialText = 'Working…') {
  if (!stream || !stream.isTTY) {
    return {
      update() {},
      stop() {},
    };
  }
  let frame = 0;
  let text = String(initialText || 'Working…');
  let stopped = false;
  const color = useAnsiColor(stream);
  const draw = () => {
    if (stopped) return;
    const glyph = SPINNER_FRAMES[frame % SPINNER_FRAMES.length];
    frame += 1;
    const line = color
      ? `\r\x1b[2K\x1b[36m${glyph}\x1b[0m \x1b[2m${text}\x1b[0m`
      : `\r${glyph} ${text}`;
    try { stream.write(line); } catch (_) {}
  };
  draw();
  const timer = setInterval(draw, 85);
  if (typeof timer.unref === 'function') timer.unref();
  return {
    update(nextText) {
      if (stopped) return;
      if (nextText) text = String(nextText).slice(0, 88);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      try { stream.write('\r\x1b[2K'); } catch (_) {}
    },
  };
}

function styleInlineMarkdown(line) {
  return line
    .replace(/`([^`\n]+)`/g, '\x1b[36m$1\x1b[0m')
    .replace(/\*\*([^*\n]+)\*\*/g, '\x1b[1m$1\x1b[0m');
}

function formatCliAnswer(answer, stream = process.stdout) {
  const clean = String(answer == null ? '' : answer).trim();
  if (!clean) return '';
  if (!useAnsiColor(stream)) return clean;

  const out = [];
  let inCode = false;
  for (const raw of clean.split(/\r?\n/)) {
    if (/^```/.test(raw.trim())) {
      inCode = !inCode;
      const lang = raw.trim().slice(3).trim();
      out.push(inCode
        ? `\x1b[2m┌─${lang ? ` ${lang}` : ''}\x1b[0m`
        : '\x1b[2m└─\x1b[0m');
      continue;
    }
    if (inCode) {
      out.push(`\x1b[2m│\x1b[0m \x1b[36m${raw}\x1b[0m`);
      continue;
    }
    const h = /^(#{1,4})\s+(.+)$/.exec(raw);
    if (h) {
      out.push(`\x1b[1;97m${styleInlineMarkdown(h[2])}\x1b[0m`);
      continue;
    }
    const b = /^(\s*)[-*]\s+(.+)$/.exec(raw);
    if (b) {
      out.push(`${b[1]}\x1b[36m•\x1b[0m ${styleInlineMarkdown(b[2])}`);
      continue;
    }
    out.push(styleInlineMarkdown(raw));
  }
  return `\n${out.join('\n')}\n`;
}

module.exports = {
  useAnsiColor,
  createSpinner,
  formatCliAnswer,
};
