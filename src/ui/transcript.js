'use strict';

// rich transcript card renderer — owns collapsible thinking rails, syntax-highlighted code fences,
// and clickable/scrollable red-delete / green-add diff cards with fg-only ANSI resets
const { visibleWidth, stripAnsi, clip, padRight } = require('../ansi');

// keywords for lightweight zero-dep syntax highlighting across JS/TS/Py/Rust/Go/C/Sh
const CODE_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'async', 'await', 'return', 'if', 'else', 'for', 'while',
  'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'new', 'class',
  'extends', 'import', 'from', 'export', 'default', 'require', 'module', 'def', 'fn', 'pub',
  'struct', 'impl', 'enum', 'match', 'type', 'interface', 'true', 'false', 'null', 'undefined',
]);

// fg/bg safe wrappers — never emit \x1b[0m so parent canvas background never breaks
function paintCode(open, close, txt) {
  if (process.env.NO_COLOR) return String(txt == null ? '' : txt);
  return `${open}${String(txt == null ? '' : txt)}${close}`;
}

// wrap plain text cleanly to maxCols without splitting words mid-token when avoidable
function wrapLinesByWidth(text, maxCols) {
  const limit = Math.max(1, Math.floor(Number(maxCols) || 1));
  const paragraphs = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  for (const para of paragraphs) {
    const clean = stripAnsi(para).trimEnd();
    if (!clean) {
      out.push('');
      continue;
    }
    const words = clean.split(/(\s+)/);
    let line = '';
    // pack words greedily by terminal cell width
    for (const part of words) {
      if (!part) continue;
      if (visibleWidth(line + part) <= limit) {
        line += part;
      } else {
        if (line.trimEnd()) out.push(line.trimEnd());
        const trimmed = part.trimStart();
        line = visibleWidth(trimmed) <= limit ? trimmed : clip(trimmed, limit);
      }
    }
    if (line.trimEnd()) out.push(line.trimEnd());
  }
  return out.length > 0 ? out : [''];
}

// lightweight token-level syntax highlighter for fenced code blocks
function highlightCodeLine(rawLine, lang = '') {
  const s = String(rawLine == null ? '' : rawLine);
  if (process.env.NO_COLOR) return s;
  const trimmed = s.trim();
  // full-line comments in dim slate
  if (trimmed.startsWith('//') || ((lang === 'py' || lang === 'python' || lang === 'sh' || lang === 'bash') && trimmed.startsWith('#'))) {
    return paintCode('\x1b[2;38;5;244m', '\x1b[22;39m', s);
  }

  // walk string/comment/keyword/number tokens cleanly without corrupting escapes
  let out = '';
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    // inline string literal highlight
    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === '\\') { j += 2; continue; }
        if (s[j] === ch) { j++; break; }
        j++;
      }
      out += paintCode('\x1b[38;5;114m', '\x1b[39m', s.slice(i, j));
      i = j;
      continue;
    }
    // inline // comment suffix
    if (ch === '/' && s[i + 1] === '/') {
      out += paintCode('\x1b[2;38;5;244m', '\x1b[22;39m', s.slice(i));
      break;
    }
    // identifier / keyword check
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < s.length && /[A-Za-z0-9_$]/.test(s[j])) j++;
      const word = s.slice(i, j);
      if (CODE_KEYWORDS.has(word)) out += paintCode('\x1b[38;5;141m', '\x1b[39m', word);
      else out += word;
      i = j;
      continue;
    }
    // numeric literal highlight
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(s[i - 1]))) {
      let j = i + 1;
      while (j < s.length && /[0-9.xXa-fA-F_]/.test(s[j])) j++;
      out += paintCode('\x1b[38;5;215m', '\x1b[39m', s.slice(i, j));
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

// render rounded fenced code block card (`╭─ js ───╮` / `│ ... │` / `╰───╯`)
function renderCodeBlockCard(codeLines = [], lang = '', width = 76) {
  const outer = Math.max(16, Math.floor(Number(width) || 76));
  const inner = outer - 4;
  const ascii = process.env.HHR_ASCII === '1';
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };
  const border = (txt) => paintCode('\x1b[38;5;240m', '\x1b[39m', txt);
  const tag = String(lang || 'code').trim().slice(0, 16);
  const topDashes = Math.max(1, outer - 2 - tag.length - 3);
  const out = [];

  out.push(border(`${b.tl}${b.h} `) + paintCode('\x1b[38;5;75m', '\x1b[39m', tag) + border(` ${b.h.repeat(topDashes)}${b.tr}`));
  for (const rawLine of codeLines) {
    const highlighted = highlightCodeLine(rawLine, tag.toLowerCase());
    const fitted = padRight(clip(highlighted, inner), inner);
    out.push(`${border(b.v)} ${fitted} ${border(b.v)}`);
  }
  out.push(border(`${b.bl}${b.h.repeat(Math.max(1, outer - 2))}${b.br}`));
  return out;
}

// format compact inline markdown (**bold**, `code`, bullet lists, and fenced code cards)
function renderRichMarkdownLines(markdownText, width = 76) {
  const raw = String(markdownText == null ? '' : markdownText).replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  const out = [];
  let inFence = false;
  let fenceLang = '';
  let fenceBuf = [];

  // style inline **bold** and `code` tokens cleanly without \x1b[0m resets
  const styleInline = (text) => {
    if (process.env.NO_COLOR) return text;
    let s = text.replace(/\*\*([^*]+)\*\*/g, (_, inner) => paintCode('\x1b[1;38;5;255m', '\x1b[22;39m', inner));
    s = s.replace(/`([^`]+)`/g, (_, inner) => paintCode('\x1b[38;5;215m', '\x1b[39m', inner));
    return s;
  };

  for (const line of lines) {
    const fenceMatch = /^\s*```([A-Za-z0-9_+-]*)\s*$/.exec(line);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceLang = fenceMatch[1] || 'code';
        fenceBuf = [];
      } else {
        inFence = false;
        out.push(...renderCodeBlockCard(fenceBuf, fenceLang, width));
        fenceBuf = [];
      }
      continue;
    }
    if (inFence) {
      fenceBuf.push(line);
      continue;
    }
    // headings + bullets + regular wrapped paragraphs
    const hMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (hMatch) {
      out.push(paintCode('\x1b[1;38;5;75m', '\x1b[22;39m', clip(hMatch[2], width)));
      continue;
    }
    const bulletMatch = /^(\s*)[-*]\s+(.+)$/.exec(line);
    if (bulletMatch) {
      const indent = bulletMatch[1];
      const wrapped = wrapLinesByWidth(bulletMatch[2], Math.max(1, width - indent.length - 2));
      for (let i = 0; i < wrapped.length; i++) {
        const prefix = i === 0 ? `${indent}${paintCode('\x1b[38;5;209m', '\x1b[39m', '•')} ` : `${indent}  `;
        out.push(prefix + styleInline(wrapped[i]));
      }
      continue;
    }
    for (const wLine of wrapLinesByWidth(line, width)) {
      out.push(styleInline(wLine));
    }
  }
  // flush dangling code fence while streaming
  if (inFence && fenceBuf.length > 0) {
    out.push(...renderCodeBlockCard(fenceBuf, fenceLang, width));
  }
  return out;
}

// collapsible thinking rail — collapsed badge or expanded muted │ left-rail block
function renderThinkingBlock({ thinking = '', expanded = false, durationMs = 0, width = 76 } = {}) {
  const cleanThinking = stripAnsi(String(thinking || '')).trim();
  if (!cleanThinking) return [];
  const ascii = process.env.HHR_ASCII === '1';
  const rail = ascii ? '|' : '│';
  const chev = expanded ? (ascii ? 'v' : '▾') : (ascii ? '>' : '▸');
  const estTokens = Math.max(1, Math.ceil(cleanThinking.length / 4));
  const durLabel = durationMs > 0 ? `${(durationMs / 1000).toFixed(1)}s` : 'cached';
  const actionLabel = expanded ? '[Ctrl+T] to collapse' : '[Ctrl+T] to expand';
  const headerText = `${chev} Thought (${durLabel}, ~${estTokens} tok) · ${actionLabel}`;

  const railStyled = paintCode('\x1b[38;5;240m', '\x1b[39m', rail);
  const badgeStyled = paintCode('\x1b[2;38;5;246m', '\x1b[22;39m', clip(headerText, Math.max(1, width - 3)));
  const lines = [`${railStyled} ${badgeStyled}`];

  if (expanded) {
    const innerW = Math.max(1, width - 3);
    for (const row of wrapLinesByWidth(cleanThinking, innerW)) {
      lines.push(`${railStyled} ${paintCode('\x1b[2;3;38;5;245m', '\x1b[22;23;39m', row)}`);
    }
  }
  return lines;
}

// detect whether tool output/request text represents a diff hunk payload
function isDiffPayload(text) {
  const lines = String(text || '').split('\n');
  let plus = 0;
  let minus = 0;
  for (const l of lines) {
    if (l.startsWith('@@ ') || l.startsWith('--- ') || l.startsWith('+++ ')) return true;
    if (l.startsWith('+') && !l.startsWith('+++')) plus++;
    if (l.startsWith('-') && !l.startsWith('---')) minus++;
  }
  return plus > 0 || minus > 0;
}

// count +added / -deleted lines inside diff text for compact badge summaries
function countDiffStats(diffLines = []) {
  let added = 0;
  let removed = 0;
  for (const raw of diffLines) {
    const l = String(raw || '');
    if (l.startsWith('+') && !l.startsWith('+++')) added++;
    else if (l.startsWith('-') && !l.startsWith('---')) removed++;
  }
  return { added, removed };
}

// map file extension to syntax highlighting language key
function langFromTitle(title) {
  const m = /\.([a-z0-9]+)$/i.exec(String(title || '').trim());
  if (!m) return '';
  const ext = m[1].toLowerCase();
  return ({ mjs: 'js', cjs: 'js', jsx: 'js', tsx: 'ts', sh: 'bash', yml: 'yaml' })[ext] || ext;
}

// attach old/new line numbers from @@ headers; never increment on ---/+++/@@ metadata lines
function annotateDiffLines(lines) {
  let oldLn = 1;
  let newLn = 1;
  return lines.map((raw) => {
    const s = stripAnsi(String(raw || ''));
    const hunk = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(s);
    if (hunk) {
      oldLn = Math.max(0, Number(hunk[1]) || 0);
      newLn = Math.max(0, Number(hunk[2]) || 0);
      return { raw: s, kind: 'meta', lineNum: null };
    }
    if (s.startsWith('+++') || s.startsWith('---')) return { raw: s, kind: 'meta', lineNum: null };
    if (s.startsWith('-')) return { raw: s, kind: 'del', lineNum: Math.max(1, oldLn++) };
    if (s.startsWith('+')) return { raw: s, kind: 'add', lineNum: Math.max(1, newLn++) };
    const lineNum = Math.max(1, newLn);
    newLn += 1;
    oldLn += 1;
    return { raw: s, kind: 'ctx', lineNum };
  });
}

// style one diff row: muted +/- line gutter, syntax highlighting, seamless red/green bg bar
function formatDiffRow(entry, inner, lang) {
  if (entry.kind === 'divider') {
    const divText = padRight(clip(entry.text || '', inner), inner);
    return process.env.NO_COLOR ? divText : paintCode('\x1b[2;38;5;245m', '\x1b[22;39m', divText);
  }
  const raw = entry.raw || '';
  const numTag = entry.lineNum != null ? `${String(entry.lineNum).padStart(4)} ` : '     ';
  if (entry.kind === 'meta' || process.env.NO_COLOR) {
    const text = clip(entry.lineNum != null ? `${numTag}${raw}` : raw, inner);
    const padded = padRight(text, inner);
    return process.env.NO_COLOR ? padded : paintCode('\x1b[38;5;75m', '\x1b[39m', padded);
  }
  const codeRaw = raw.slice(1);
  // highlight code tokens with fg-only resets so row bg tint never breaks into patches
  const highlighted = highlightCodeLine(codeRaw, lang);
  if (entry.kind === 'del') {
    const gutter = paintCode('\x1b[38;5;203m', '\x1b[39m', `${numTag}- `);
    const row = padRight(clip(`${gutter}  ${highlighted}`, inner), inner);
    return paintCode('\x1b[48;5;52m', '\x1b[39;49m', row);
  }
  if (entry.kind === 'add') {
    const gutter = paintCode('\x1b[38;5;114m', '\x1b[39m', `${numTag}+ `);
    const row = padRight(clip(`${gutter}  ${highlighted}`, inner), inner);
    return paintCode('\x1b[48;5;22m', '\x1b[39;49m', row);
  }
  const gutter = paintCode('\x1b[38;5;242m', '\x1b[39m', `${numTag}  `);
  const row = padRight(clip(`${gutter}  ${highlighted}`, inner), inner);
  return paintCode('\x1b[38;5;250m', '\x1b[39m', row);
}

// pick 5-line inline preview keeping both deletions and additions visible on large edits
function selectBalancedPreview(source, ascii) {
  const firstChange = source.findIndex((e) => e.kind === 'add' || e.kind === 'del');
  const startIdx = firstChange > 1 ? firstChange - 1 : 0;
  const seq = source.slice(startIdx, startIdx + 5);
  const delRows = source.filter((e) => e.kind === 'del');
  const addRows = source.filter((e) => e.kind === 'add');
  if (delRows.length > 0 && addRows.length > 0 && (!seq.some((e) => e.kind === 'add') || !seq.some((e) => e.kind === 'del'))) {
    const headDel = delRows.slice(0, 2);
    const hiddenDel = delRows.length - headDel.length;
    const headAdd = addRows.slice(0, hiddenDel > 0 ? 2 : 3);
    const rows = [...headDel];
    if (hiddenDel > 0) {
      rows.push({ kind: 'divider', text: `  ${ascii ? '...' : '…'} -${hiddenDel} more removed line${hiddenDel === 1 ? '' : 's'}` });
    }
    rows.push(...headAdd);
    return { rows, remaining: Math.max(0, source.length - headDel.length - headAdd.length) };
  }
  return { rows: seq, remaining: Math.max(0, source.length - (startIdx + seq.length)) };
}

// frameless full-width tinted diff renderer: balanced 5-line inline preview (or 5-line tail) or scrollable hunks
function renderDiffCard({ title = 'Diff', diffLines = [], width = 76, collapsed = false, scrollOffset = 0, maxVisibleRows = 12, tailPreview = false, streamingWrite = false } = {}) {
  const outer = Math.max(20, Math.floor(Number(width) || 76));
  const lines = Array.isArray(diffLines) ? diffLines : String(diffLines || '').split('\n');
  const lang = langFromTitle(title);
  const annotated = annotateDiffLines(lines);
  const pool = annotated.filter((e) => e.kind !== 'meta');
  const source = pool.length ? pool : annotated;
  const stats = countDiffStats(lines);
  const ascii = process.env.HHR_ASCII === '1';
  const maxRows = Math.max(3, Math.floor(Number(maxVisibleRows) || 12));

  if (collapsed) {
    if (tailPreview && source.length > 5) {
      const earlier = source.length - 5;
      const tailRows = source.slice(-5);
      const hintText = `${ascii ? '...' : '…'} +${earlier} earlier line${earlier === 1 ? '' : 's'} (click to expand & scroll)`;
      const out = [
        paintCode('\x1b[2;38;5;245m', '\x1b[22;39m', clip(hintText, outer)),
        ...tailRows.map((row) => formatDiffRow(row, outer, lang)),
      ];
      return { lines: out, maxScroll: Math.max(0, source.length - maxRows), stats };
    }
    const { rows: shown, remaining } = selectBalancedPreview(source, ascii);
    const out = shown.map((row) => formatDiffRow(row, outer, lang));
    if (remaining > 0) {
      const hintText = `${ascii ? '...' : '…'} +${remaining} more line${remaining === 1 ? '' : 's'} (click to expand & scroll)`;
      out.push(paintCode('\x1b[2;38;5;245m', '\x1b[22;39m', clip(hintText, outer)));
    }
    return { lines: out, maxScroll: Math.max(0, source.length - maxRows), stats };
  }

  const maxScroll = Math.max(0, source.length - maxRows);
  const offset = streamingWrite ? maxScroll : Math.max(0, Math.min(maxScroll, Math.floor(Number(scrollOffset) || 0)));
  const visibleCount = Math.min(maxRows, Math.max(1, source.length));
  const out = [];
  for (let i = 0; i < visibleCount; i++) {
    out.push(formatDiffRow(source[offset + i] || { raw: '', kind: 'ctx', lineNum: null }, outer, lang));
  }
  const foot = streamingWrite
    ? `writing live… (${source.length} lines)`
    : maxScroll > 0
      ? `${offset + 1}-${offset + visibleCount}/${source.length} · click to collapse · wheel to scroll`
      : 'click to collapse';
  out.push(paintCode(streamingWrite ? '\x1b[38;5;114m' : '\x1b[2;38;5;245m', streamingWrite ? '\x1b[39m' : '\x1b[22;39m', clip(foot, outer)));
  return { lines: out, maxScroll, scrollOffset: offset, stats };
}

module.exports = {
  CODE_KEYWORDS,
  wrapLinesByWidth,
  highlightCodeLine,
  renderCodeBlockCard,
  renderRichMarkdownLines,
  renderThinkingBlock,
  isDiffPayload,
  countDiffStats,
  langFromTitle,
  annotateDiffLines,
  formatDiffRow,
  renderDiffCard,
};
