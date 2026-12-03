'use strict';

// rich transcript card renderer — owns collapsible thinking rails, syntax-highlighted code fences,
// and clickable/scrollable red-delete / green-add diff cards with fg-only ANSI resets
const { visibleWidth, stripAnsi, stripTerminalControls, clip, padRight } = require('../ansi');
const { isNoColor, isAsciiMode, clipPreserveSurface, renderMarkdownTable, renderCalloutBox } = require('./rich-widgets');

// keywords for lightweight zero-dep syntax highlighting across JS/TS/Py/Rust/Go/C/Sh
const CODE_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'async', 'await', 'return', 'if', 'else', 'for', 'while',
  'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'new', 'class',
  'extends', 'import', 'from', 'export', 'default', 'require', 'module', 'def', 'fn', 'pub',
  'struct', 'impl', 'enum', 'match', 'type', 'interface', 'true', 'false', 'null', 'undefined',
]);

const HASH_COMMENT_LANGS = new Set([
  'py', 'python', 'sh', 'bash', 'zsh', 'yaml', 'yml', 'toml',
  'rb', 'ruby', 'r', 'perl', 'pl', 'dockerfile', 'makefile', 'conf', 'ini', 'env',
]);
const DASH_COMMENT_LANGS = new Set(['sql', 'lua', 'haskell', 'hs']);

// fg/bg safe wrappers — never emit \x1b[0m so parent canvas background never breaks
function paintCode(open, close, txt) {
  if (isNoColor()) return String(txt == null ? '' : txt);
  return `${open}${String(txt == null ? '' : txt)}${close}`;
}

function sanitizeCodeText(rawLine) {
  return stripTerminalControls(String(rawLine == null ? '' : rawLine)).replace(/\t/g, '  ');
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

// split a character slice [startIdx, endIdx) against intra-line changed spans, keeping syntax fg intact
function paintSyntaxWithWordSpans(text, startIdx, endIdx, fgOpen, fgClose, wordDiffOpts) {
  const spans = wordDiffOpts && Array.isArray(wordDiffOpts.changedSpans) ? wordDiffOpts.changedSpans : null;
  if (!spans || spans.length === 0 || isNoColor()) {
    const seg = text.slice(startIdx, endIdx);
    return fgOpen ? paintCode(fgOpen, fgClose, seg) : seg;
  }
  const { wordBgOpen, rowBgRestore } = wordDiffOpts;
  let out = '';
  let cur = startIdx;
  for (let sIdx = 0; sIdx < spans.length && cur < endIdx; sIdx += 1) {
    const [spStart, spEnd] = spans[sIdx];
    if (spEnd <= cur || spStart >= endIdx) continue;
    if (spStart > cur) {
      const plain = text.slice(cur, spStart);
      out += fgOpen ? paintCode(fgOpen, fgClose, plain) : plain;
      cur = spStart;
    }
    const overlapEnd = Math.min(endIdx, spEnd);
    const changed = text.slice(cur, overlapEnd);
    const inner = fgOpen ? paintCode(fgOpen, fgClose, changed) : changed;
    out += `${wordBgOpen}${inner}${rowBgRestore}`;
    cur = overlapEnd;
  }
  if (cur < endIdx) {
    const tail = text.slice(cur, endIdx);
    out += fgOpen ? paintCode(fgOpen, fgClose, tail) : tail;
  }
  return out;
}

// lightweight token-level syntax highlighter for fenced code blocks (supports optional intra-line diff spans)
function highlightCodeLine(rawLine, lang = '', wordDiffOpts = null) {
  const s = String(rawLine == null ? '' : rawLine);
  if (isNoColor()) return s;
  const trimmed = s.trim();
  const lKey = String(lang || '').toLowerCase();
  // full-line comments in dim slate
  if (
    trimmed.startsWith('//')
    || (HASH_COMMENT_LANGS.has(lKey) && trimmed.startsWith('#'))
    || (DASH_COMMENT_LANGS.has(lKey) && trimmed.startsWith('--'))
  ) {
    return paintSyntaxWithWordSpans(s, 0, s.length, '\x1b[2;38;5;244m', '\x1b[22;39m', wordDiffOpts);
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
      out += paintSyntaxWithWordSpans(s, i, j, '\x1b[38;5;114m', '\x1b[39m', wordDiffOpts);
      i = j;
      continue;
    }
    // inline // comment suffix
    if (ch === '/' && s[i + 1] === '/') {
      out += paintSyntaxWithWordSpans(s, i, s.length, '\x1b[2;38;5;244m', '\x1b[22;39m', wordDiffOpts);
      break;
    }
    // identifier / keyword check
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < s.length && /[A-Za-z0-9_$]/.test(s[j])) j++;
      const word = s.slice(i, j);
      if (CODE_KEYWORDS.has(word)) {
        out += paintSyntaxWithWordSpans(s, i, j, '\x1b[38;5;141m', '\x1b[39m', wordDiffOpts);
      } else {
        out += paintSyntaxWithWordSpans(s, i, j, '', '', wordDiffOpts);
      }
      i = j;
      continue;
    }
    // numeric literal highlight
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(s[i - 1]))) {
      let j = i + 1;
      while (j < s.length && /[0-9.xXa-fA-F_]/.test(s[j])) j++;
      out += paintSyntaxWithWordSpans(s, i, j, '\x1b[38;5;215m', '\x1b[39m', wordDiffOpts);
      i = j;
      continue;
    }
    out += paintSyntaxWithWordSpans(s, i, i + 1, '', '', wordDiffOpts);
    i++;
  }
  return out;
}

// render rounded fenced code block card (`╭─ js ───╮` / `│ ... │` / `╰───╯`)
function renderCodeBlockCard(codeLines = [], lang = '', width = 76) {
  const outer = Math.max(16, Math.floor(Number(width) || 76));
  const inner = outer - 4;
  const ascii = isAsciiMode();
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };
  const border = (txt) => paintCode('\x1b[38;5;240m', '\x1b[39m', txt);
  const tag = clip(String(lang || 'code').trim(), Math.max(1, Math.min(16, outer - 8)));
  const topDashes = Math.max(1, outer - 2 - visibleWidth(tag) - 3);
  const out = [];

  out.push(border(`${b.tl}${b.h} `) + paintCode('\x1b[38;5;75m', '\x1b[39m', tag) + border(` ${b.h.repeat(topDashes)}${b.tr}`));
  for (const rawLine of codeLines) {
    const highlighted = highlightCodeLine(sanitizeCodeText(rawLine), tag.toLowerCase());
    const fitted = padRight(clipPreserveSurface(highlighted, inner), inner);
    out.push(`${border(b.v)} ${fitted} ${border(b.v)}`);
  }
  out.push(border(`${b.bl}${b.h.repeat(Math.max(1, outer - 2))}${b.br}`));
  return out;
}

// parse GFM pipe-table row cells (honoring escaped \|)
function splitPipeTableCells(line) {
  let s = String(line || '').trim();
  if (!s.includes('|')) return null;
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (s[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += s[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

// validate GFM table delimiter row (`| :--- | :---: | ---: |`) and extract alignments
function parsePipeTableAlignments(line) {
  const s = String(line || '').trim();
  if (!s.includes('|')) return null;
  const cells = splitPipeTableCells(s);
  if (!cells || cells.length === 0) return null;
  const alignments = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return null;
    if (cell.startsWith(':') && cell.endsWith(':')) alignments.push('center');
    else if (cell.endsWith(':')) alignments.push('right');
    else alignments.push('left');
  }
  return alignments;
}

// format rich markdown (tables, callouts, blockquotes, checkboxes, rules, headings, lists, and fenced code cards)
function renderRichMarkdownLines(markdownText, width = 76) {
  const raw = String(markdownText == null ? '' : markdownText).replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  const ascii = isAsciiMode();
  const bulletGlyph = ascii ? '-' : '•';
  const out = [];
  let inFence = false;
  let fenceLang = '';
  let fenceBuf = [];

  // single-pass inline token styler: `code`, [label](url), **bold**, ~~strike~~, and *italic*
  const styleInline = (text) => {
    if (isNoColor()) return text;
    const tokenRe = /(`[^`]+`|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\s][^*]*\*)/g;
    const str = String(text);
    let rendered = '';
    let last = 0;
    let m;
    while ((m = tokenRe.exec(str))) {
      if (m.index > last) rendered += str.slice(last, m.index);
      const tok = m[0];
      if (tok.startsWith('`') && tok.endsWith('`')) {
        rendered += paintCode('\x1b[38;5;215m', '\x1b[39m', tok.slice(1, -1));
      } else if (tok.startsWith('[')) {
        const lm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
        if (lm) {
          rendered += paintCode('\x1b[4;38;5;75m', '\x1b[24;39m', lm[1]);
          if (lm[2] && lm[2] !== lm[1]) rendered += paintCode('\x1b[2m', '\x1b[22m', ` (${lm[2]})`);
        } else {
          rendered += tok;
        }
      } else if (tok.startsWith('**') && tok.endsWith('**')) {
        rendered += paintCode('\x1b[1;38;5;255m', '\x1b[22;39m', tok.slice(2, -2));
      } else if (tok.startsWith('~~') && tok.endsWith('~~')) {
        rendered += paintCode('\x1b[9;2m', '\x1b[29;22m', tok.slice(2, -2));
      } else if (tok.startsWith('*') && tok.endsWith('*')) {
        rendered += paintCode('\x1b[3m', '\x1b[23m', tok.slice(1, -1));
      } else {
        rendered += tok;
      }
      last = m.index + tok.length;
    }
    if (last < str.length) rendered += str.slice(last);
    return rendered;
  };

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (!inFence) {
      const openFence = /^\s*```([A-Za-z0-9_+.-]*)(?:\s+.*)?$/.exec(line);
      if (openFence) {
        inFence = true;
        fenceLang = openFence[1] || 'code';
        fenceBuf = [];
        continue;
      }
    } else if (/^\s*```\s*$/.test(line)) {
      inFence = false;
      out.push(...renderCodeBlockCard(fenceBuf, fenceLang, width));
      fenceBuf = [];
      continue;
    }
    if (inFence) {
      fenceBuf.push(line);
      continue;
    }
    // GFM pipe table block
    if (idx + 1 < lines.length) {
      const aligns = parsePipeTableAlignments(lines[idx + 1]);
      const hdrCells = aligns ? splitPipeTableCells(line) : null;
      if (aligns && hdrCells && hdrCells.length === aligns.length) {
        const bodyRows = [];
        let j = idx + 2;
        while (j < lines.length && lines[j].trim() && lines[j].includes('|')) {
          const rowCells = splitPipeTableCells(lines[j]);
          if (!rowCells) break;
          bodyRows.push(rowCells);
          j += 1;
        }
        out.push(...renderMarkdownTable(hdrCells, bodyRows, { width, alignments: aligns, formatCell: styleInline }));
        idx = j - 1;
        continue;
      }
    }
    // GitHub callout (> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]) or blockquote (> ...)
    const quoteMatch = /^\s*>\s?(.*)$/.exec(line);
    if (quoteMatch) {
      const qLines = [quoteMatch[1]];
      let j = idx + 1;
      while (j < lines.length) {
        const nextQ = /^\s*>\s?(.*)$/.exec(lines[j]);
        if (!nextQ) break;
        qLines.push(nextQ[1]);
        j += 1;
      }
      const alertHead = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(qLines[0].trim());
      if (alertHead) {
        const kind = alertHead[1].toLowerCase();
        const body = [alertHead[2], ...qLines.slice(1)].filter((l, bIdx) => bIdx > 0 || Boolean(l)).join('\n');
        out.push(...renderCalloutBox(kind, body || kind.toUpperCase(), { width, formatLine: styleInline }));
      } else {
        const rail = paintCode('\x1b[38;5;240m', '\x1b[39m', ascii ? '| ' : '▎ ');
        for (const wq of wrapLinesByWidth(qLines.join('\n'), Math.max(1, width - 2))) {
          out.push(`${rail}${paintCode('\x1b[2;3m', '\x1b[22;23m', styleInline(wq))}`);
        }
      }
      idx = j - 1;
      continue;
    }
    // horizontal rule (--- / *** / ___)
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      const ruleChar = ascii ? '-' : '─';
      out.push(paintCode('\x1b[38;5;239m', '\x1b[39m', ruleChar.repeat(Math.min(Math.max(12, width), 64))));
      continue;
    }
    // headings
    const hMatch = /^(#{1,6})\s+(.+)$/.exec(line);
    if (hMatch) {
      for (const hLine of wrapLinesByWidth(hMatch[2], width)) {
        out.push(paintCode('\x1b[1;38;5;75m', '\x1b[22;39m', styleInline(hLine)));
      }
      continue;
    }
    // task checkboxes (- [x] / - [ ])
    const taskMatch = /^(\s*)[-*]\s+\[([ xX])\]\s+(.+)$/.exec(line);
    if (taskMatch) {
      const indent = taskMatch[1];
      const done = taskMatch[2].toLowerCase() === 'x';
      const box = done
        ? paintCode('\x1b[38;5;114m', '\x1b[39m', ascii ? '[x]' : '✓')
        : paintCode('\x1b[2m', '\x1b[22m', ascii ? '[ ]' : '○');
      const boxCols = visibleWidth(box) + 1;
      const wrapped = wrapLinesByWidth(taskMatch[3], Math.max(1, width - indent.length - boxCols));
      for (let i = 0; i < wrapped.length; i++) {
        const prefix = i === 0 ? `${indent}${box} ` : `${indent}${' '.repeat(boxCols)}`;
        out.push(prefix + styleInline(wrapped[i]));
      }
      continue;
    }
    // unordered bullets
    const bulletMatch = /^(\s*)[-*]\s+(.+)$/.exec(line);
    if (bulletMatch) {
      const indent = bulletMatch[1];
      const wrapped = wrapLinesByWidth(bulletMatch[2], Math.max(1, width - indent.length - 2));
      for (let i = 0; i < wrapped.length; i++) {
        const prefix = i === 0 ? `${indent}${paintCode('\x1b[38;5;209m', '\x1b[39m', bulletGlyph)} ` : `${indent}  `;
        out.push(prefix + styleInline(wrapped[i]));
      }
      continue;
    }
    // ordered lists
    const orderedMatch = /^(\s*)(\d+[.)])\s+(.+)$/.exec(line);
    if (orderedMatch) {
      const indent = orderedMatch[1];
      const marker = orderedMatch[2];
      const markerPad = ' '.repeat(marker.length + 1);
      const wrapped = wrapLinesByWidth(orderedMatch[3], Math.max(1, width - indent.length - marker.length - 1));
      for (let i = 0; i < wrapped.length; i++) {
        const prefix = i === 0 ? `${indent}${paintCode('\x1b[38;5;209m', '\x1b[39m', marker)} ` : `${indent}${markerPad}`;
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
  const ascii = isAsciiMode();
  const rail = ascii ? '|' : '│';
  const chev = expanded ? (ascii ? 'v' : '▾') : (ascii ? '>' : '▸');
  const estTokens = Math.max(1, Math.ceil(cleanThinking.length / 4));
  const durLabel = durationMs > 0 ? `${(durationMs / 1000).toFixed(1)}s` : 'cached';
  const actionLabel = expanded ? '[Ctrl+T] to collapse' : '[Ctrl+T] to expand';
  const headerText = `${chev} Thought (${durLabel}, ~${estTokens} tok) ${ascii ? '-' : '·'} ${actionLabel}`;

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

// tokenize line into word/whitespace/punctuation chunks with offsets for delta-style intra-line diffing
function tokenizeDiffWords(str) {
  const tokens = [];
  const re = /[A-Za-z0-9_$]+|\s+|[^\sA-Za-z0-9_$]/g;
  let m;
  while ((m = re.exec(str))) {
    tokens.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  }
  return tokens;
}

// merge contiguous changed tokens into [start, end] char ranges via bounded token LCS
function computeIntraLineChangedSpans(oldStr, newStr) {
  if (!oldStr || !newStr || oldStr === newStr) return { oldSpans: [], newSpans: [] };
  const a = tokenizeDiffWords(oldStr);
  const b = tokenizeDiffWords(newStr);
  if (a.length === 0 || b.length === 0 || a.length > 160 || b.length > 160) {
    return { oldSpans: [], newSpans: [] };
  }
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i].text === b[j].text
        ? dp[i + 1][j + 1] + 1
        : (dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]);
    }
  }
  const sameA = new Uint8Array(m);
  const sameB = new Uint8Array(n);
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i].text === b[j].text) {
      sameA[i] = 1;
      sameB[j] = 1;
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  const collectSpans = (tokens, sameFlags) => {
    const spans = [];
    for (let k = 0; k < tokens.length; k += 1) {
      if (sameFlags[k]) continue;
      const t = tokens[k];
      if (spans.length && spans[spans.length - 1][1] === t.start) {
        spans[spans.length - 1][1] = t.end;
      } else {
        spans.push([t.start, t.end]);
      }
    }
    return spans;
  };
  return { oldSpans: collectSpans(a, sameA), newSpans: collectSpans(b, sameB) };
}

// attach old/new line numbers from @@ headers and compute intra-line word-diff spans for paired +/- runs
function annotateDiffLines(lines) {
  let oldLn = 1;
  let newLn = 1;
  const entries = lines.map((raw) => {
    const s = sanitizeCodeText(stripAnsi(String(raw || '')));
    const hunk = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(s);
    if (hunk) {
      oldLn = Math.max(0, Number(hunk[1]) || 0);
      newLn = Math.max(0, Number(hunk[2]) || 0);
      return { raw: s, kind: 'meta', lineNum: null };
    }
    if (s.startsWith('+++') || s.startsWith('---')) return { raw: s, kind: 'meta', lineNum: null };
    if (s.startsWith('-')) return { raw: s, kind: 'del', lineNum: Math.max(1, oldLn++), changedSpans: null };
    if (s.startsWith('+')) return { raw: s, kind: 'add', lineNum: Math.max(1, newLn++), changedSpans: null };
    const lineNum = Math.max(1, newLn);
    newLn += 1;
    oldLn += 1;
    return { raw: s, kind: 'ctx', lineNum };
  });

  // pair adjacent del -> add hunks for delta-style intra-line highlighting (capped for huge diffs)
  let idx = 0;
  while (idx < entries.length) {
    if (entries[idx].kind !== 'del') { idx += 1; continue; }
    let delEnd = idx;
    while (delEnd < entries.length && entries[delEnd].kind === 'del') delEnd += 1;
    let addEnd = delEnd;
    while (addEnd < entries.length && entries[addEnd].kind === 'add') addEnd += 1;
    const pairCount = Math.min(delEnd - idx, addEnd - delEnd, 64);
    for (let k = 0; k < pairCount; k += 1) {
      const delEntry = entries[idx + k];
      const addEntry = entries[delEnd + k];
      const { oldSpans, newSpans } = computeIntraLineChangedSpans(delEntry.raw.slice(1), addEntry.raw.slice(1));
      if (oldSpans.length && newSpans.length) {
        delEntry.changedSpans = oldSpans;
        addEntry.changedSpans = newSpans;
      }
    }
    idx = Math.max(idx + 1, addEnd);
  }
  return entries;
}

// style one diff row: muted +/- line gutter, syntax highlighting, intra-line word tints, seamless red/green bg bar
function formatDiffRow(entry, inner, lang) {
  const noColor = isNoColor();
  if (entry.kind === 'divider') {
    const divText = padRight(clip(entry.text || '', inner), inner);
    return noColor ? divText : paintCode('\x1b[2;38;5;245m', '\x1b[22;39m', divText);
  }
  const raw = sanitizeCodeText(entry.raw || '');
  const numTag = entry.lineNum != null ? `${String(entry.lineNum).padStart(4)} ` : '     ';
  if (entry.kind === 'meta' || noColor) {
    const text = clip(entry.lineNum != null ? `${numTag}${raw}` : raw, inner);
    const padded = padRight(text, inner);
    return noColor ? padded : paintCode('\x1b[38;5;75m', '\x1b[39m', padded);
  }
  const codeRaw = raw.slice(1);
  if (entry.kind === 'del') {
    const wordOpts = entry.changedSpans
      ? { changedSpans: entry.changedSpans, wordBgOpen: '\x1b[48;5;88m', rowBgRestore: '\x1b[48;5;52m' }
      : null;
    const highlighted = highlightCodeLine(codeRaw, lang, wordOpts);
    const gutter = paintCode('\x1b[38;5;203m', '\x1b[39m', `${numTag}- `);
    const row = padRight(clipPreserveSurface(`${gutter}  ${highlighted}`, inner, '\x1b[48;5;52m'), inner);
    return paintCode('\x1b[48;5;52m', '\x1b[39;49m', row);
  }
  if (entry.kind === 'add') {
    const wordOpts = entry.changedSpans
      ? { changedSpans: entry.changedSpans, wordBgOpen: '\x1b[48;5;28m', rowBgRestore: '\x1b[48;5;22m' }
      : null;
    const highlighted = highlightCodeLine(codeRaw, lang, wordOpts);
    const gutter = paintCode('\x1b[38;5;114m', '\x1b[39m', `${numTag}+ `);
    const row = padRight(clipPreserveSurface(`${gutter}  ${highlighted}`, inner, '\x1b[48;5;22m'), inner);
    return paintCode('\x1b[48;5;22m', '\x1b[39;49m', row);
  }
  const highlighted = highlightCodeLine(codeRaw, lang);
  const gutter = paintCode('\x1b[38;5;242m', '\x1b[39m', `${numTag}  `);
  const row = padRight(clipPreserveSurface(`${gutter}  ${highlighted}`, inner), inner);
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
  const ascii = isAsciiMode();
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
