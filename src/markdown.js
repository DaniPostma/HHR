const { visibleWidth } = require('./ansi');
const theme = require('./theme');

const CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const OSC = /\x1b\][^\x07]*(?:\x07|\x1b\\|$)/g;

function stripTerminalControls(value) {
  return String(value == null ? '' : value)
    .replace(CSI, '')
    .replace(OSC, '')
    .replace(/\x1b(?:[@-_]|\[[^\x40-\x7e]*[\x40-\x7e]?)/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
}

const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function graphemes(value) {
  const text = String(value);
  return segmenter
    ? Array.from(segmenter.segment(text), (part) => part.segment)
    : Array.from(text);
}

function graphemeWidth(value) {
  const points = Array.from(value, (char) => char.codePointAt(0));
  if (points.length === 0 || points.every((point) =>
    /\p{Mark}/u.test(String.fromCodePoint(point)) || point === 0x200d || (point >= 0xfe00 && point <= 0xfe0f))) return 0;
  const point = points[0];
  return point >= 0x1100 && (
    point <= 0x115f || point === 0x2329 || point === 0x232a ||
    (point >= 0x2e80 && point <= 0xa4cf) ||
    (point >= 0xac00 && point <= 0xd7a3) ||
    (point >= 0xf900 && point <= 0xfaff) ||
    (point >= 0xfe10 && point <= 0xfe6f) ||
    (point >= 0xff00 && point <= 0xff60) ||
    (point >= 0x1f000 && point <= 0x1faff) ||
    (point >= 0x20000 && point <= 0x3fffd)
  ) ? 2 : 1;
}

// ---------------------------------------------------------------------------
// "Obsidian" token bridge (1.5.2). Painters are resolved at call time so a
// theme swap is picked up without a reload. Every lookup walks a fallback
// chain: Obsidian additive tokens (THEME_160, when T1 lands) -> the current
// legacy names -> the 1.5.0 Silk additive tokens -> an identity painter. With
// HHR_NO_COLOR=1 the theme hands back level-0 painters, so the chain still
// ends up emitting plain text and no-color behavior is untouched.
// ---------------------------------------------------------------------------
function pickPainter(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'function') return candidate;
  }
  return (value) => value;
}

function themePainters() {
  const c = theme.colors || {};
  const additive = (theme.THEME_160 && theme.THEME_160.paint) || null;
  const silk = (theme.THEME_150 && theme.THEME_150.paint) || null;
  return {
    codeBg: pickPainter(c.codeBg, c.code, c.surface, silk && silk.surfaceBg),
    // 1.6.0 "Goated": code text gets its own warm token (#d4d4cf over #1e1e1e)
    // instead of inheriting the terminal default fg.
    codeFg: pickPainter(additive && additive.codeFg, c.codeFg, c.fg),
    // Hairline dividers (heading rules, table separators, ---) use the warm
    // rule token rather than the busier box-border tone.
    rule: pickPainter(additive && additive.rule, c.rule, c.border),
    accentSoft: pickPainter(additive && additive.accentSoft, silk && silk.accentSoft, c.accent),
    accent: pickPainter(c.accent, additive && additive.accent, silk && silk.accent),
    border: pickPainter(c.border, additive && additive.border, silk && silk.border),
    muted: pickPainter(c.muted, additive && additive.muted, silk && silk.muted),
    faint: pickPainter(additive && additive.faint, silk && silk.faint, c.muted),
    surface: pickPainter(c.surface, silk && silk.surfaceBg),
    fg: pickPainter(c.fg, additive && additive.ink, silk && silk.ink),
    dim: pickPainter(theme.dim, c.dim)
  };
}

function paint(value, style) {
  if (style === 'bold') return theme.bold(value);
  if (style === 'code') {
    // Inline code emphasis (1.5.2 "Obsidian"): accent-soft tint on the codeBg
    // panel tone so spans read as quiet callouts inside dense paragraphs.
    // Block code keeps the same background slab (see renderCodeBlock below).
    const p = themePainters();
    return p.codeBg(p.accentSoft(value));
  }
  if (style === 'strike') return theme.colors.muted(theme.dim ? theme.dim(value) : value);
  if (style === 'link') return theme.colors.accent(value);
  return value;
}

function inlineTokens(value) {
  const text = stripTerminalControls(value);
  const tokens = [];
  const pattern = /(`[^`]*`|\*\*[^*]+\*\*|__[^_]+__)/g;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > cursor) tokens.push({ value: text.slice(cursor, match.index), style: null });
    const token = match[0];
    if (token[0] === '`') tokens.push({ value: token.slice(1, -1), style: 'code' });
    else tokens.push({ value: token.slice(2, -2), style: 'bold' });
    cursor = match.index + token.length;
  }
  if (cursor < text.length) tokens.push({ value: text.slice(cursor), style: null });
  return tokens.length ? tokens : [{ value: text, style: null }];
}

function appendStyled(target, value, style) {
  if (!value) return;
  const last = target[target.length - 1];
  if (last && last.style === style) last.value += value;
  else target.push({ value, style });
}

function visibleSegments(segments) {
  return segments.map((segment) => paint(segment.value, segment.style)).join('');
}

function wrapInline(value, width) {
  const maxWidth = Math.max(1, Math.floor(width || 1));
  const lines = [];
  let current = [];
  let used = 0;
  const pushLine = () => {
    lines.push(visibleSegments(current));
    current = [];
    used = 0;
  };
  for (const token of inlineTokens(value)) {
    const pieces = token.value.match(/\s+|[^\s]+/gu) || [];
    for (const piece of pieces) {
      const chars = graphemes(piece);
      const pieceWidth = chars.reduce((sum, char) => sum + graphemeWidth(char), 0);
      if (/^\s+$/u.test(piece)) {
        for (const char of chars) {
          const cells = graphemeWidth(char);
          if (used + cells > maxWidth) { pushLine(); continue; }
          appendStyled(current, char, token.style);
          used += cells;
        }
        continue;
      }
      if (used > 0 && used + pieceWidth > maxWidth) pushLine();
      for (const char of chars) {
        const cells = graphemeWidth(char);
        if (used > 0 && used + cells > maxWidth) pushLine();
        appendStyled(current, char, token.style);
        used += cells;
      }
    }
  }
  if (current.length || lines.length === 0) pushLine();
  return lines;
}

function wrapCodeLine(value, width) {
  const maxWidth = Math.max(1, Math.floor(width || 1));
  const lines = [];
  let line = '';
  let used = 0;
  for (const part of graphemes(value)) {
    const cells = graphemeWidth(part);
    if (used + cells > maxWidth && line) {
      lines.push(line);
      line = '';
      used = 0;
    }
    if (cells > maxWidth) continue;
    line += part;
    used += cells;
  }
  if (line || lines.length === 0) lines.push(line);
  return lines;
}

function renderCodeBlock(lines, width, language) {
  const w = Math.max(1, Math.floor(width || 1));
  if (w < 12) return lines.flatMap((line) => wrapCodeLine(line, w));
  const innerWidth = w - 2;
  const showNumbers = w >= 24 && lines.length > 1;
  const digits = showNumbers ? String(lines.length).length : 0;
  const gutterWidth = showNumbers ? digits + 2 : 0;
  const codeWidth = Math.max(1, innerWidth - gutterWidth - 2);
  const p = themePainters();
  const output = [];
  const padRow = p.border('│') + p.codeBg(' '.repeat(innerWidth)) + p.border('│');
  const label = language || 'code';
  const labelRoom = Math.max(0, w - 5);
  const shortLabel = wrapCodeLine(label, labelRoom)[0] || '';
  const titleText = shortLabel ? `─ ${shortLabel} ` : '';
  // Dark terminal look: rounded hairline frame, dim language label, codeBg
  // slab for the body with a blank padding row top and bottom inside the box.
  output.push(p.border('╭') + p.dim(titleText) + p.border(`${'─'.repeat(Math.max(0, w - 2 - visibleWidth(titleText)))}╮`));
  output.push(padRow);
  for (let sourceIndex = 0; sourceIndex < lines.length; sourceIndex += 1) {
    const source = lines[sourceIndex];
    const wrapped = wrapCodeLine(source, codeWidth);
    for (let lineIndex = 0; lineIndex < wrapped.length; lineIndex += 1) {
      const line = wrapped[lineIndex];
      const number = showNumbers && lineIndex === 0
        ? p.faint(String(sourceIndex + 1).padStart(digits) + '  ')
        : (showNumbers ? ' '.repeat(gutterWidth) : '');
      const codeText = p.codeFg(line);
      const body = ` ${number}${codeText}${' '.repeat(Math.max(0, codeWidth - visibleWidth(line)))} `;
      output.push(p.border('│') + p.codeBg(body) + p.border('│'));
    }
  }
  output.push(padRow);
  output.push(p.border(`╰${'─'.repeat(w - 2)}╯`));
  return output;
}

function renderHeading(level, text, w) {
  const p = themePainters();
  const wrapped = wrapInline(text, Math.max(1, w));
  if (level <= 2) {
    // h1/h2: bold foreground with a warm dim hairline rule underneath.
    const output = wrapped.map((line) => p.fg(theme.bold(line)));
    output.push(p.rule('─'.repeat(Math.max(1, w))));
    return output;
  }
  if (level === 3) {
    // h3: the warm accent marks the top of the detail hierarchy.
    return wrapped.map((line) => p.accent(theme.bold(line)));
  }
  // h4-h6: quiet muted rungs so deep nesting never shouts.
  return wrapped.map((line) => p.muted(theme.bold(line)));
}

// ---------------------------------------------------------------------------
// GFM pipe tables (1.5.2 "Obsidian"). The delimiter row validates the block;
// anything ambiguous falls back to plain paragraph rendering.
// ---------------------------------------------------------------------------
function splitTableRow(line) {
  const trimmed = String(line).trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let cell = '';
  let escaped = false;
  for (const char of trimmed) {
    if (escaped) { cell += char; escaped = false; }
    else if (char === '\\') escaped = true;
    else if (char === '|') { cells.push(cell.trim()); cell = ''; }
    else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

function parseAligns(cells) {
  return cells.map((cell) => {
    const token = cell.replace(/\s+/g, '');
    const left = token.startsWith(':');
    const right = token.endsWith(':');
    return left && right ? 'center' : (right ? 'right' : 'left');
  });
}

function isDelimiterRow(line) {
  if (!/\|/.test(line) || !/-/.test(line)) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.replace(/\s+/g, '')));
}

function collectTable(sourceLines, start) {
  const header = splitTableRow(sourceLines[start] || '');
  if (header.length < 2 || header.every((cell) => !cell)) return null;
  if (!isDelimiterRow(sourceLines[start + 1] || '')) return null;
  const aligns = parseAligns(splitTableRow(sourceLines[start + 1]));
  while (aligns.length < header.length) aligns.push('left');
  const rows = [];
  let end = start + 2;
  while (end < sourceLines.length) {
    const line = sourceLines[end];
    if (!line.trim() || !line.includes('|')) break;
    const cells = splitTableRow(line);
    while (cells.length < header.length) cells.push('');
    rows.push(cells.slice(0, header.length));
    end += 1;
  }
  return { header, aligns, rows, end };
}

function renderTable(table, w) {
  const width = Math.max(1, Math.floor(w || 1));
  const { header, aligns, rows } = table;
  const columns = header.length;
  const gutter = '  ';
  const frameWidth = columns * 3 + gutter.length * (columns - 1);
  if (frameWidth > width) return null;

  const p = themePainters();
  const widths = new Array(columns).fill(1);
  const measureRow = (cells) => {
    for (let i = 0; i < columns; i += 1) {
      const line = wrapInline(cells[i] || '', 1000000)[0] || '';
      widths[i] = Math.max(widths[i], visibleWidth(line));
    }
  };
  measureRow(header);
  for (const row of rows) measureRow(row);

  const available = width - gutter.length * (columns - 1);
  const MIN_COL = 3;
  const totalWidth = () => widths.reduce((sum, value) => sum + value, 0);
  while (totalWidth() > available) {
    let widest = -1;
    let max = MIN_COL;
    for (let i = 0; i < columns; i += 1) {
      if (widths[i] > max) { max = widths[i]; widest = i; }
    }
    if (widest === -1) break;
    widths[widest] = Math.max(MIN_COL, max - (totalWidth() - available));
  }
  const tableWidth = totalWidth() + gutter.length * (columns - 1);

  const renderCell = (value, colWidth, align) => wrapInline(value, colWidth).map((line) => {
    const pad = Math.max(0, colWidth - visibleWidth(line));
    if (align === 'right') return ' '.repeat(pad) + line;
    if (align === 'center') {
      const left = Math.floor(pad / 2);
      return ' '.repeat(left) + line + ' '.repeat(pad - left);
    }
    return line + ' '.repeat(pad);
  });

  const renderRow = (cells) => {
    const cellLines = [];
    let height = 1;
    for (let i = 0; i < columns; i += 1) {
      const lines = renderCell(cells[i] || '', widths[i], aligns[i]);
      cellLines.push(lines);
      height = Math.max(height, lines.length);
    }
    const output = [];
    for (let h = 0; h < height; h += 1) {
      let line = '';
      for (let i = 0; i < columns; i += 1) {
        if (i > 0) line += gutter;
        const parts = cellLines[i];
        line += h < parts.length ? parts[h] : ' '.repeat(widths[i]);
      }
      output.push(line);
    }
    return output;
  };

  // Warm hairline separators between header band and body rows.
  const hairline = p.rule('─'.repeat(tableWidth));
  const output = [];
  for (const line of renderRow(header)) {
    // Header band sits on the surface tone, padded to the full table width.
    const padded = line + ' '.repeat(Math.max(0, tableWidth - visibleWidth(line)));
    output.push(p.surface(theme.bold(padded)));
  }
  output.push(hairline);
  rows.forEach((row, rowIndex) => {
    if (rowIndex > 0) output.push(hairline);
    output.push(...renderRow(row));
  });
  return output;
}

// ---------------------------------------------------------------------------
// Render cache (1.5.0 "Silk"). Keyed by normalized content + width, LRU-bounded
// to RENDER_CACHE_LIMIT entries with recency refreshed on every hit. A cached
// hit must be indistinguishable from a fresh render, so hits hand out a fresh
// copy of the cached lines (callers may mutate what they receive). Cache keys
// are content + width only, so entries automatically carry whatever styling the
// current renderer produces — including the 1.5.2 Obsidian treatment.
// ---------------------------------------------------------------------------
const RENDER_CACHE_LIMIT = 200;
// Extremely large documents are rendered but not retained; the cache stays
// transparent either way, it only bounds how much memory one entry can pin.
const RENDER_CACHE_MAX_CHARS = 262144;
const renderCache = new Map();
const renderCacheStats = {
  hits: 0,
  misses: 0,
  evictions: 0,
  get size() { return renderCache.size; }
};

function renderCacheKey(width, text) {
  return `${width}\u0000${text}`;
}

function renderCacheGet(key) {
  const hit = renderCache.get(key);
  if (hit === undefined) {
    renderCacheStats.misses += 1;
    return null;
  }
  renderCacheStats.hits += 1;
  renderCache.delete(key);
  renderCache.set(key, hit);
  return hit;
}

function renderCachePut(key, lines) {
  if (renderCache.has(key)) renderCache.delete(key);
  renderCache.set(key, lines);
  while (renderCache.size > RENDER_CACHE_LIMIT) {
    renderCache.delete(renderCache.keys().next().value);
    renderCacheStats.evictions += 1;
  }
}

function renderMarkdownLines(text, w) {
  const sourceLines = text.split('\n');
  const output = [];
  let inCode = false;
  let codeLines = [];
  let language = '';

  // Generous spacing: open one blank line before display blocks unless the
  // stream is already separated. Never two blanks in a row.
  const pushBlankBeforeBlock = () => {
    if (output.length && output[output.length - 1] !== '') output.push('');
  };

  let index = 0;
  while (index < sourceLines.length) {
    const source = sourceLines[index];
    index += 1;

    const fence = source.match(/^\s*```([^`]*)\s*$/);
    if (fence) {
      if (!inCode) {
        inCode = true;
        language = fence[1].trim().slice(0, 24);
        codeLines = [];
      } else {
        pushBlankBeforeBlock();
        output.push(...renderCodeBlock(codeLines, w, language));
        inCode = false;
        language = '';
      }
      continue;
    }
    if (inCode) {
      codeLines.push(source);
      continue;
    }

    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(source)) {
      output.push(themePainters().rule('─'.repeat(w)));
      continue;
    }

    if (source.includes('|')) {
      const table = collectTable(sourceLines, index - 1);
      if (table) {
        const rendered = renderTable(table, w);
        if (rendered) {
          pushBlankBeforeBlock();
          output.push(...rendered);
          index = table.end;
          continue;
        }
      }
    }

    if (!source.trim()) {
      output.push('');
      continue;
    }

    const heading = source.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      pushBlankBeforeBlock();
      output.push(...renderHeading(heading[1].length, heading[2], w));
      continue;
    }

    const bullet = source.match(/^(\s*)([-+*])\s+(.+)$/);
    if (bullet) {
      const indent = ' '.repeat(Math.min(6, bullet[1].length));
      const prefix = `${indent}• `;
      if (visibleWidth(prefix) >= w) {
        output.push(...wrapInline(bullet[3], w));
        continue;
      }
      const wrapped = wrapInline(bullet[3], Math.max(1, w - visibleWidth(prefix)));
      wrapped.forEach((line, lineIndex) => output.push(
        (lineIndex === 0 ? indent + theme.dim('•') + ' ' : `${indent}  `) + line
      ));
      continue;
    }

    const numbered = source.match(/^(\s*)(\d{1,3})[.)]\s+(.+)$/);
    if (numbered) {
      const indent = ' '.repeat(Math.min(6, numbered[1].length));
      const prefix = `${indent}${numbered[2]}. `;
      if (visibleWidth(prefix) >= w) {
        output.push(...wrapInline(numbered[3], w));
        continue;
      }
      const wrapped = wrapInline(numbered[3], Math.max(1, w - visibleWidth(prefix)));
      wrapped.forEach((line, lineIndex) => output.push(
        (lineIndex === 0 ? indent + theme.dim(`${numbered[2]}.`) + ' ' : `${indent}${' '.repeat(numbered[2].length + 2)}`) + line
      ));
      continue;
    }

    const quote = source.match(/^\s*((?:>\s?)+)(.*)$/);
    if (quote) {
      if (w <= 2) {
        output.push(...wrapInline(quote[2], w));
        continue;
      }
      const depth = (quote[1].match(/>/g) || ['>']).length;
      const indent = ' '.repeat(Math.max(0, (depth - 1) * 2));
      const wrapped = wrapInline(quote[2], Math.max(1, w - 2 - indent.length));
      // Blockquote: dim left rule keeps the voice quiet next to body text.
      wrapped.forEach((line) => output.push(theme.dim('│ ') + indent + line));
      continue;
    }

    output.push(...wrapInline(source, w));
  }

  if (inCode) {
    pushBlankBeforeBlock();
    output.push(...renderCodeBlock(codeLines, w, language));
  }
  return output;
}

function renderMarkdown(value, width, opts) {
  const w = Math.max(1, Math.floor(width || 80));
  const text = stripTerminalControls(value).replace(/\r\n?/g, '\n');
  // 1.6.1: opts.noCache skips the render-cache put AND get. Used for the LIVE
  // streaming assistant message: every chunk produced a new key, so the LRU
  // pinned every intermediate snapshot of the growing answer (measured up to
  // ~128MB retained post-GC in a long-answer loop — R5 performance finding).
  // Historical messages still cache normally.
  if (opts && opts.noCache) {
    return renderMarkdownLines(text, w);
  }
  const key = renderCacheKey(w, text);
  const cached = renderCacheGet(key);
  if (cached) return cached.slice();
  const output = renderMarkdownLines(text, w);
  if (text.length <= RENDER_CACHE_MAX_CHARS) renderCachePut(key, output);
  return output.slice();
}

// Introspection for smoke tests and callers that want to observe cache usage.
// Additive only: the module's named exports are unchanged.
renderMarkdown.cacheStats = renderCacheStats;
renderMarkdown.clearRenderCache = function clearRenderCache() {
  renderCache.clear();
};

module.exports = { renderMarkdown, stripTerminalControls, visibleWidth };
