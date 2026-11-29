'use strict';

// zero-dep brutal syntax + json + patch + import healer; touch any state flag in here and stuff breaks silently
const fs = require('node:fs');
const path = require('node:path');

// bitmask flags for the char-by-char lexer bc tracking 9 booleans by hand is pure pain
const LEX_SINGLE = 1;
const LEX_DOUBLE = 2;
const LEX_BACKTICK = 4;
const LEX_LINE_CMT = 8;
const LEX_BLOCK_CMT = 16;
const LEX_REGEX = 32;

// hard-coded lookup bc Object.keys() inside a hot char loop is slow as hell
// also if you touch these bracket maps i swear to god i will invert your spine
const OPEN_TO_CLOSE = { '(': ')', '[': ']', '{': '}' };
const CLOSE_TO_OPEN = { ')': '(', ']': '[', '}': '{' };
// second-layer fallback char codes because string indexing in tight loops annoyed me at 4am
const OPEN_CODE_MAP = { 40: 41, 91: 93, 123: 125 };
const CLOSE_CODE_MAP = { 41: 40, 93: 91, 125: 123 };
const GLOBAL_SCAN_DIAGNOSTICS = { totalRuns: 0, totalErrorsCaught: 0, lastErrorAt: 0 };

// builtin list so the import guillotine stops screaming about fs or path at 2am
const CORE_NODE_MODS = new Set([
  'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', // core utils
  'constants', 'crypto', 'dgram', 'diagnostics_channel', 'dns', 'domain', // crypto + net
  'events', 'fs', 'http', 'http2', 'https', 'inspector', 'module', 'net', // io + http
  'os', 'path', 'perf_hooks', 'process', 'punycode', 'querystring', 'readline', // sys + cli
  'repl', 'stream', 'string_decoder', 'sys', 'timers', 'tls', 'trace_events', // streams
  'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib', // runtime + workers
]);

// wtf why does js allow regex literals right after =, (, [, :, ,, !, ?, ;, {, } — absolute lexer nightmare
function canStartRegexBefore(prevNonWs) {
  if (!prevNonWs) return true;
  return '=(:[,!?;&|+-*%^~{}<>'.includes(prevNonWs);
}

// ugly 300-line state machine because JSON.parse and acorn both choke when half a stream is missing
function scanBracketsAndStrings(sourceText, options = {}) {
  const src = String(sourceText == null ? '' : sourceText);
  const stack = [];
  const errors = [];
  const stringSpans = [];
  // bitmask state + template depth array so nested `${`${x}`}` doesn't explode
  let mode = 0;
  let inRegexClass = false;
  let tplBraceDepths = [];
  let line = 1;
  let col = 1;
  // track string start offset for diagnostics
  let spanStart = -1;
  let prevNonWs = '';
  const allowHash = Boolean(options.allowHashComments);
  const trackRegex = options.trackRegex !== false;

  // manual char loop — DO NOT replace with regex or escaped backslashes inside templates will break everything
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = i + 1 < src.length ? src[i + 1] : '';

    // newline nukes single-line comments and mangled quotes on sight before this whole lexer eats shit
    if (ch === '\n') {
      if (mode & LEX_LINE_CMT) mode &= ~LEX_LINE_CMT;
      if (mode & LEX_REGEX) mode &= ~LEX_REGEX;
      if (mode & (LEX_SINGLE | LEX_DOUBLE)) {
        // some moron left a quote dangling before hitting enter — slam error and reset flags
        errors.push({ type: 'unterminated-string', line, col, quote: (mode & LEX_SINGLE) ? "'" : '"' });
        mode &= ~(LEX_SINGLE | LEX_DOUBLE);
      }
      line++;
      col = 1;
      continue;
    }

    // inside // or # garbage — burn chars till EOL
    if (mode & LEX_LINE_CMT) {
      col++;
      continue;
    }

    // stuck inside /* ... */ purgatory — keep eating bytes until the bastard closes */
    if (mode & LEX_BLOCK_CMT) {
      // finally found */ — bail out of block comment jail
      if (ch === '*' && next === '/') {
        mode &= ~LEX_BLOCK_CMT;
        i++;
        col += 2;
      } else {
        // still trapped inside block comment, burn column counter
        col++;
      }
      continue;
    }

    // WHY THE FUCK DOES JAVASCRIPT HAVE INLINE /REGEX/ LITERALS WITH SLASHES AND BRACKETS?!
    // I AM ONE ESCAPED BACKSLASH AWAY FROM VAPORIZING THIS ENTIRE PLANET WITH A 100,000-TON THERMONUCLEAR BOMB
    if (mode & LEX_REGEX) {
      if (ch === '\\') {
        // escaped regex garbage like \/ or \[ — skip 2 chars so we don't nuke the parser
        i++;
        col += 2;
        continue;
      }
      // track [charclass] inside /regex/ because [ -/] has a literal / that does NOT close the regex!
      if (ch === '[' && !inRegexClass) {
        inRegexClass = true;
        col++;
        continue;
      }
      if (ch === ']' && inRegexClass) {
        inRegexClass = false;
        col++;
        continue;
      }
      // closing regex slash finally showed up outside [...] — escape this regex hellscape
      if (ch === '/' && !inRegexClass) {
        mode &= ~LEX_REGEX;
        prevNonWs = '/';
      }
      col++;
      continue;
    }

    // inside '...' — skip escaped chars so '\'' doesn't prematurely kill the string
    if (mode & LEX_SINGLE) {
      if (ch === '\\') {
        i++;
        col += 2;
        continue;
      }
      // end of single-quoted string
      if (ch === "'") {
        mode &= ~LEX_SINGLE;
        stringSpans.push({ start: spanStart, end: i, quote: "'" });
        spanStart = -1;
        prevNonWs = "'";
      }
      col++;
      continue;
    }

    // inside "..." — same backslash escape dance as single quotes
    if (mode & LEX_DOUBLE) {
      if (ch === '\\') {
        i++;
        col += 2;
        continue;
      }
      // end of double-quoted string
      if (ch === '"') {
        mode &= ~LEX_DOUBLE;
        stringSpans.push({ start: spanStart, end: i, quote: '"' });
        spanStart = -1;
        prevNonWs = '"';
      }
      col++;
      continue;
    }

    // inside `...` — ${ pushes an active template expression depth marker onto stack
    if (mode & LEX_BACKTICK) {
      if (ch === '\\') {
        i++;
        col += 2;
        continue;
      }
      // template interpolation start — drop out of backtick mode until matching } pops
      if (ch === '$' && next === '{') {
        stack.push({ ch: '${', expected: '}', line, col, isTemplateExpr: true });
        tplBraceDepths.push(stack.length);
        mode &= ~LEX_BACKTICK;
        i++;
        col += 2;
        prevNonWs = '{';
        continue;
      }
      // closing backtick found
      if (ch === '`') {
        mode &= ~LEX_BACKTICK;
        stringSpans.push({ start: spanStart, end: i, quote: '`' });
        spanStart = -1;
        prevNonWs = '`';
      }
      col++;
      continue;
    }

    // check // and /* comment openers before division/regex check or /regex/ eats comments
    if (ch === '/' && next === '/') {
      mode |= LEX_LINE_CMT;
      i++;
      col += 2;
      continue;
    }
    // block comment /* opener
    if (ch === '/' && next === '*') {
      mode |= LEX_BLOCK_CMT;
      i++;
      col += 2;
      continue;
    }

    // check python/shell # comments when caller opts in
    if (allowHash && ch === '#') {
      mode |= LEX_LINE_CMT;
      col++;
      continue;
    }

    // heuristic regex literal trap so /[/]/ doesn't break bracket balance on real JS files
    if (trackRegex && ch === '/' && next !== '/' && next !== '*' && canStartRegexBefore(prevNonWs)) {
      mode |= LEX_REGEX;
      col++;
      continue;
    }

    // single quote opener
    if (ch === "'") {
      mode |= LEX_SINGLE;
      spanStart = i;
      col++;
      continue;
    }
    // double quote opener
    if (ch === '"') {
      mode |= LEX_DOUBLE;
      spanStart = i;
      col++;
      continue;
    }
    // backtick template opener
    if (ch === '`') {
      mode |= LEX_BACKTICK;
      spanStart = i;
      col++;
      continue;
    }

    // push opening bracket onto explicit stack
    if (OPEN_TO_CLOSE[ch]) {
      stack.push({ ch, expected: OPEN_TO_CLOSE[ch], line, col, isTemplateExpr: false });
      prevNonWs = ch;
      col++;
      continue;
    }

    // closing bracket pop + template expr resume hack
    if (CLOSE_TO_OPEN[ch]) {
      // unmatched closing bracket with empty stack — log and keep moving
      if (stack.length === 0) {
        errors.push({ type: 'unexpected-closing', ch, line, col });
      } else {
        const top = stack[stack.length - 1];
        // matched stack top cleanly
        if (top.expected === ch) {
          stack.pop();
          // if we just closed a ${...} hole, flip back into template literal mode
          if (top.isTemplateExpr) {
            tplBraceDepths.pop();
            mode |= LEX_BACKTICK;
          }
        } else {
          // record mismatch and pop anyway so one typo doesn't cascade 50 fake errors
          errors.push({
            type: 'mismatched-closing',
            got: ch,
            expected: top.expected,
            openedAtLine: top.line, // preserve opener coords for diagnostics
            openedAtCol: top.col,
            line,
            col,
          });
          stack.pop();
        }
      }
      // track closing bracket as previous token before continuing
      prevNonWs = ch;
      col++;
      continue;
    }

    // update last non-whitespace char for regex heuristic
    if (ch !== ' ' && ch !== '\t' && ch !== '\r') prevNonWs = ch;
    col++;
  }

  // anything left dangling at EOF gets flagged before we touch disk
  if (mode & LEX_BLOCK_CMT) errors.push({ type: 'unterminated-block-comment', line, col });
  if (mode & LEX_BACKTICK) errors.push({ type: 'unterminated-template-literal', line, col });
  while (stack.length > 0) {
    const item = stack.pop();
    errors.push({ type: 'unclosed-bracket', ch: item.ch, expected: item.expected, line: item.line, col: item.col });
  }

  return { ok: errors.length === 0, errors, stringCount: stringSpans.length, totalLines: line };
}

// 7-stage brute-force JSON healer because LLM tool calls drop trailing commas and close braces constantly
function repairMalformedJson(rawText) {
  let text = String(rawText == null ? '' : rawText).trim();
  if (!text) return { ok: false, value: null, text: '', stage: 'empty', error: 'Empty JSON input' };

  // stage 1: fast path — if valid JSON already, gtfo immediately
  try {
    return { ok: true, value: JSON.parse(text), text, stage: 'direct', repaired: false };
  } catch (_) {}

  // stage 2: strip markdown ```json fences models love wrapping around tool args
  if (text.startsWith('```')) {
    const nl = text.indexOf('\n');
    const endFence = text.lastIndexOf('```');
    if (nl !== -1 && endFence > nl) {
      text = text.slice(nl + 1, endFence).trim();
      // retry parse after ripping out markdown fence
      try {
        return { ok: true, value: JSON.parse(text), text, stage: 'strip-fence', repaired: true };
      } catch (_) {}
    }
  }

  // stage 3: slice out first {...} or [...] envelope if prose garbage leaked around it
  const objAt = text.indexOf('{');
  const arrAt = text.indexOf('[');
  const startAt = objAt !== -1 && (arrAt === -1 || objAt < arrAt) ? objAt : arrAt;
  const closeChar = startAt === objAt && objAt !== -1 ? '}' : ']';
  if (startAt > 0) {
    const endAt = text.lastIndexOf(closeChar);
    if (endAt > startAt) {
      text = text.slice(startAt, endAt + 1);
      // retry parse on sliced JSON envelope
      try {
        return { ok: true, value: JSON.parse(text), text, stage: 'slice-envelope', repaired: true };
      } catch (_) {}
    }
  }

  // stage 4: char-by-char trailing comma + unescaped newline/tab scrubber
  let cleaned = '';
  let inStr = false;
  let esc = false;
  // walk every char because regex trailing-comma stripping corrupts URLs and strings
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (esc) {
      cleaned += c;
      esc = false;
      continue;
    }
    // escape raw newlines inside JSON string literals before JSON.parse chokes
    if (inStr) {
      if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      // raw newline/tab inside json string literal breaks V8 JSON.parse
      cleaned += c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\t' ? '\\t' : c;
      continue;
    }
    // flip into string mode on unescaped double quote
    if (c === '"') {
      inStr = true;
      cleaned += c;
      continue;
    }
    // look past whitespace to kill trailing commas before } or ]
    if (c === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (j < text.length && (text[j] === '}' || text[j] === ']')) continue;
    }
    cleaned += c;
  }

  // slam quote shut if stream died mid-value
  if (inStr) cleaned += '"';

  // stage 5: try parsing scrubbed JSON
  try {
    return { ok: true, value: JSON.parse(cleaned), text: cleaned, stage: 'trailing-comma-fix', repaired: true };
  } catch (_) {}

  // stage 6: convert single-quoted keys/strings to double-quoted when desperate
  let singleFixed = '';
  let sq = false;
  let dq = false;
  let sesc = false;
  // char-by-char quote normalizer for python-style single-quoted JSON dicts
  for (let i = 0; i < cleaned.length; i++) {
    const c = cleaned[i];
    // preserve escaped chars verbatim
    if (sesc) {
      singleFixed += c;
      sesc = false;
      continue;
    }
    // flag next char as escaped
    if (c === '\\') {
      singleFixed += c;
      sesc = true;
      continue;
    }
    // keep double-quoted strings untouched
    if (dq) {
      if (c === '"') dq = false;
      singleFixed += c;
      continue;
    }
    // swap outer single quotes to double quotes and escape inner double quotes
    if (sq) {
      if (c === "'") {
        sq = false;
        singleFixed += '"';
      } else if (c === '"') {
        // escape raw double quotes inside single-quoted string
        singleFixed += '\\"';
      } else {
        singleFixed += c;
      }
      continue;
    }
    // track quote transitions outside strings
    if (c === '"') {
      dq = true;
      singleFixed += c;
    } else if (c === "'") {
      // open single quote swapped to double quote
      sq = true;
      singleFixed += '"';
    } else {
      singleFixed += c;
    }
  }
  // retry after single-quote normalization
  try {
    return { ok: true, value: JSON.parse(singleFixed), text: singleFixed, stage: 'single-quote-fix', repaired: true };
  } catch (_) {}

  // stage 7: auto-balance unclosed braces/brackets for truncated streaming payloads
  const stack = [];
  let fStr = false;
  let fEsc = false;
  const target = singleFixed.length >= cleaned.length ? singleFixed : cleaned;
  // walk truncated json tracking open { and [ outside strings
  for (let i = 0; i < target.length; i++) {
    const c = target[i];
    if (fEsc) { fEsc = false; continue; }
    // skip strings so literal { } inside values don't corrupt stack
    if (fStr) {
      if (c === '\\') fEsc = true;
      else if (c === '"') fStr = false;
      continue;
    }
    // push expected closing delimiter onto LIFO stack
    if (c === '"') fStr = true;
    else if (c === '{') stack.push('}');
    else if (c === '[') stack.push(']');
    else if ((c === '}' || c === ']') && stack.length && stack[stack.length - 1] === c) stack.pop();
  }
  // strip trailing comma/colon right before slapping closing brackets on
  let padded = target.replace(/[,:\s]+$/, '');
  while (stack.length > 0) padded += stack.pop();
  try {
    return { ok: true, value: JSON.parse(padded), text: padded, stage: 'auto-close', repaired: true };
  } catch (err) {
    return { ok: false, value: null, text: padded, stage: 'failed', error: err.message };
  }
}

// verify every require/import inside candidate JS resolves on disk or node_modules before writing
function verifyCandidateImports(filePath, candidateSource) {
  const dir = path.dirname(filePath);
  const lines = String(candidateSource || '').split('\n');
  const resolved = [];
  const unresolved = [];
  const reqRe = /(?:^|[^A-Za-z0-9_$.])require\(\s*(['"])([^'"]+)\1\s*\)/g;
  const esmRe = /^\s*import\s+(?:[\s\S]*?\s+from\s+)?(['"])([^'"]+)\1/;

  // walk every line skipping comments and raw string-example lines
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
    if (trimmed.startsWith("'") || trimmed.startsWith('"') || trimmed.startsWith('`')) continue;

    // collect specifiers on this line ignoring template interpolations
    const specs = [];
    let m;
    reqRe.lastIndex = 0;
    while ((m = reqRe.exec(raw)) !== null) {
      if (!m[2].includes('${')) specs.push(m[2]);
    }
    const em = esmRe.exec(raw);
    if (em && !em[2].includes('${')) specs.push(em[2]);

    for (const spec of specs) {
      // node: prefix check
      if (spec.startsWith('node:')) {
        const core = spec.slice(5);
        if (CORE_NODE_MODS.has(core)) resolved.push({ line: i + 1, spec, kind: 'builtin' });
        else unresolved.push({ line: i + 1, spec, reason: 'unknown-node-builtin' });
        continue;
      }
      // bare builtin check
      if (CORE_NODE_MODS.has(spec)) {
        resolved.push({ line: i + 1, spec, kind: 'builtin' });
        continue;
      }
      // relative path check (.js / .json / index.js)
      if (spec.startsWith('.')) {
        const base = path.resolve(dir, spec);
        const exists = fs.existsSync(base) || fs.existsSync(base + '.js') || fs.existsSync(base + '.json') || fs.existsSync(path.join(base, 'index.js'));
        if (exists) resolved.push({ line: i + 1, spec, kind: 'local' });
        else unresolved.push({ line: i + 1, spec, reason: 'missing-local-file' });
        continue;
      }
      // walk upward looking for node_modules/<pkg>
      const pkgName = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
      let cur = dir;
      let hit = false;
      // check up to 8 parent dirs for hoisted monorepo node_modules
      for (let up = 0; up < 8; up++) {
        if (fs.existsSync(path.join(cur, 'node_modules', pkgName))) {
          hit = true;
          break;
        }
        // stop at filesystem root
        const upDir = path.dirname(cur);
        if (upDir === cur) break;
        cur = upDir;
      }
      // record resolved npm package or log missing package error
      if (hit) resolved.push({ line: i + 1, spec, kind: 'package' });
      else unresolved.push({ line: i + 1, spec, reason: 'missing-npm-package' });
    }
  }

  // return import verification summary
  return { ok: unresolved.length === 0, resolved, unresolved };
}

// whitespace/indent drift tolerant search-and-replace so 2-space vs 4-space drift never fails an edit
function applyWhitespaceTolerantPatch(originalText, searchBlock, replaceBlock) {
  const orig = String(originalText || '');
  const search = String(searchBlock || '');
  const replace = String(replaceBlock || '');
  if (!search) return { ok: false, reason: 'empty-search-block', text: orig };

  // fast exact match first — bail if ambiguous
  const firstIdx = orig.indexOf(search);
  if (firstIdx !== -1) {
    if (orig.indexOf(search, firstIdx + 1) !== -1) {
      return { ok: false, reason: 'ambiguous-exact-match', matches: 2, text: orig };
    }
    const updated = orig.slice(0, firstIdx) + replace + orig.slice(firstIdx + search.length);
    return { ok: true, mode: 'exact', line: orig.slice(0, firstIdx).split('\n').length, text: updated };
  }

  // fallback 1: line-trimmed comparison ignoring leading/trailing whitespace drift
  const origLines = orig.split('\n');
  const searchLines = search.split('\n');
  const normSearch = searchLines.map((l) => l.trim());
  const hits = [];
  for (let i = 0; i <= origLines.length - searchLines.length; i++) {
    let allOk = true;
    // compare trimmed lines across candidate window
    for (let k = 0; k < searchLines.length; k++) {
      if (origLines[i + k].trim() !== normSearch[k]) {
        allOk = false;
        break;
      }
    }
    if (allOk) hits.push(i);
  }

  // bail if 0 matches or multiple matches
  if (hits.length === 0) return { ok: false, reason: 'no-trimmed-match', text: orig };
  if (hits.length > 1) return { ok: false, reason: 'ambiguous-trimmed-match', matches: hits.length, text: orig };

  // rebase replacement block onto original indentation so formatting stays intact
  const idx = hits[0];
  const origIndent = (origLines[idx].match(/^(\s*)/) || ['', ''])[1];
  const searchIndent = (searchLines[0].match(/^(\s*)/) || ['', ''])[1];
  const rebased = replace.split('\n').map((l) => {
    if (!l.trim()) return '';
    return searchIndent && l.startsWith(searchIndent) ? origIndent + l.slice(searchIndent.length) : origIndent + l.replace(/^\s*/, '');
  });
  // stitch modified slice back between untouched prefix and suffix
  const merged = [...origLines.slice(0, idx), ...rebased, ...origLines.slice(idx + searchLines.length)].join('\n');
  return { ok: true, mode: 'trimmed-indent-rebased', line: idx + 1, text: merged };
}

// hallucination guillotine: kills broken syntax, missing imports, placeholders, and bogus destructured exports
function runHallucinationGuillotine(filePath, candidateSource, knownSymbols = null) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  const isPy = ext === '.py';
  const bracketReport = scanBracketsAndStrings(candidateSource, { allowHashComments: isPy, trackRegex: ext === '.js' || ext === '.ts' });
  const importReport = ext === '.js' || ext === '.cjs' || ext === '.mjs' ? verifyCandidateImports(filePath, candidateSource) : { ok: true, resolved: [], unresolved: [] };
  const blockers = [];
  const warnings = [];

  // hard block on unbalanced brackets or unterminated strings
  if (!bracketReport.ok) {
    for (const err of bracketReport.errors) blockers.push({ kind: 'syntax-balance', ...err });
  }
  // hard block on dead local requires or missing packages
  if (!importReport.ok) {
    for (const bad of importReport.unresolved) blockers.push({ kind: 'unresolved-import', ...bad });
  }

  // warn if lazy TODO / ellipsis comments snuck into generated code
  const lines = String(candidateSource || '').split('\n');
  const lazyRe = /\/\/\s*(?:TODO|FIXME|rest of implementation|\.\.\.)\b/i;
  for (let i = 0; i < lines.length; i++) {
    if (lazyRe.test(lines[i])) warnings.push({ kind: 'placeholder-comment', line: i + 1, text: lines[i].trim() });
  }

  // cross-check destructured requires against real export map if provided
  if (knownSymbols && typeof knownSymbols.get === 'function' && (ext === '.js' || ext === '.cjs')) {
    const destrRe = /^\s*const\s*\{([^}]+)\}\s*=\s*require\(\s*['"](\.[^'"]+)['"]\s*\)/;
    for (let i = 0; i < lines.length; i++) {
      const m = destrRe.exec(lines[i]);
      if (!m) continue;
      // resolve target file on disk before checking export set
      const base = path.resolve(path.dirname(filePath), m[2]);
      const target = fs.existsSync(base) ? base : (fs.existsSync(base + '.js') ? base + '.js' : null);
      if (!target || !knownSymbols.get(target)) continue;
      const exported = knownSymbols.get(target);
      // flag any destructured name missing from target module exports
      for (const reqName of m[1].split(',').map((s) => s.trim().split(':')[0].trim()).filter(Boolean)) {
        if (!exported.has(reqName)) blockers.push({ kind: 'hallucinated-export', line: i + 1, symbol: reqName, from: m[2] });
      }
    }
  }

  return { passed: blockers.length === 0, blockers, warnings, bracketReport, importReport };
}

// comment density auditor so rule 3 §6 never slips past us again
function auditCommentDensityInFile(sourceText) {
  const lines = String(sourceText || '').split('\n');
  let maxGap = 0;
  let curGap = 0;
  let commentLines = 0;
  let execLines = 0;
  const gaps = [];

  // walk every non-empty line tracking gap since last comment
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
      commentLines++;
      curGap = 0;
      continue;
    }
    // count executable lines and reset gap if inline comment is present
    execLines++;
    if (trimmed.includes('//')) {
      curGap = 0;
    } else {
      curGap++;
      if (curGap > maxGap) maxGap = curGap;
      if (curGap === 10) gaps.push({ line: i + 1, gap: curGap });
    }
  }

  return { execLines, commentLines, maxGapWithoutComment: maxGap, overTenLineGaps: gaps, ok: maxGap < 10 };
}

// catch duplicate JSON keys before JSON.parse silently drops earlier keys on the floor
function checkDuplicateObjectKeysInJson(rawJson) {
  const src = String(rawJson || '');
  const keyStack = [new Set()];
  const duplicates = [];
  let inStr = false;
  // state flags for manual JSON object-key walker
  let esc = false;
  let strBuf = '';
  let strLine = 1;
  let line = 1;

  // manual char scan bc JSON.parse has zero duplicate-key hook
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\n') line++;
    if (esc) {
      if (inStr) strBuf += ch;
      esc = false;
      continue;
    }
    // inside JSON string — accumulate key candidate until unescaped quote
    if (inStr) {
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') {
        inStr = false;
        // peek past whitespace for ':' to see if this string was an object key
        let j = i + 1;
        while (j < src.length && /\s/.test(src[j])) j++;
        if (src[j] === ':' && keyStack.length > 0) {
          const scope = keyStack[keyStack.length - 1];
          // duplicate key spotted at same nesting level
          if (scope.has(strBuf)) duplicates.push({ key: strBuf, line: strLine });
          else scope.add(strBuf);
        }
        strBuf = '';
      } else {
        // append char to active JSON string key buffer
        strBuf += ch;
      }
      continue;
    }
    // track object nesting scopes
    if (ch === '"') { inStr = true; strBuf = ''; strLine = line; continue; }
    if (ch === '{') keyStack.push(new Set());
    else if (ch === '}' && keyStack.length > 1) keyStack.pop();
  }

  return { ok: duplicates.length === 0, duplicates };
}

// auto-inject missing fs/path/os/crypto requires when a generated patch forgot the header
function autoInsertMissingBuiltins(sourceText) {
  const src = String(sourceText || '');
  const needed = [];
  const checks = [
    { id: 'fs', re: /\bfs\.(?:readFileSync|writeFileSync|existsSync|readdirSync|statSync|mkdirSync)\b/, line: "const fs = require('node:fs');" },
    { id: 'path', re: /\bpath\.(?:join|resolve|dirname|basename|extname|relative)\b/, line: "const path = require('node:path');" },
    { id: 'os', re: /\bos\.(?:homedir|tmpdir|cpus|totalmem|freemem|platform|arch)\b/, line: "const os = require('node:os');" },
    { id: 'crypto', re: /\bcrypto\.(?:createHash|randomBytes|randomUUID)\b/, line: "const crypto = require('node:crypto');" },
  ];

  // check each candidate builtin against existing bindings
  for (const item of checks) {
    if (!item.re.test(src)) continue;
    const reqBound = new RegExp(`(?:const|let|var)\\s+${item.id}\\s*=\\s*require\\(`).test(src);
    const esmBound = new RegExp(`import\\s+${item.id}\\s+from\\s+`).test(src);
    if (!reqBound && !esmBound) needed.push(item);
  }
  if (needed.length === 0) return { modified: false, inserted: [], text: src };

  // inject right below shebang and 'use strict';
  const lines = src.split('\n');
  let insertAt = 0;
  if (lines[0] && lines[0].startsWith('#!')) insertAt = 1;
  if (lines[insertAt] && lines[insertAt].includes('use strict')) insertAt++;
  const updated = [...lines.slice(0, insertAt), ...needed.map((n) => n.line), ...lines.slice(insertAt)].join('\n');
  return { modified: true, inserted: needed.map((n) => n.id), text: updated };
}

// brute-force JSONL stream parser that salvages broken lines instead of crashing session restore
function validateJsonlStream(rawText) {
  const lines = String(rawText || '').split('\n');
  const records = [];
  const corruptLines = [];

  // try strict JSON.parse first, fall back to repairMalformedJson on mangled rows
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    try {
      // clean JSONL row parsed on first try
      records.push(JSON.parse(trimmed));
    } catch (err) {
      const fixed = repairMalformedJson(trimmed);
      // salvaged truncated JSONL row via repair fallback
      if (fixed.ok && fixed.value && typeof fixed.value === 'object') records.push(fixed.value);
      else corruptLines.push({ line: i + 1, raw: trimmed.slice(0, 120), error: err.message });
    }
  }
  return { ok: corruptLines.length === 0, recordCount: records.length, records, corruptLines };
}

// catch mixed tabs and spaces in python files before python3 throws TabError
function verifyPythonIndentation(sourceText) {
  const lines = String(sourceText || '').split('\n');
  const errors = [];
  let sawSpaces = false;
  let sawTabs = false;

  // ignore blank lines and # comments
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indent = (raw.match(/^([ \t]*)/) || ['', ''])[1];
    // flag mixed tab+space on the exact same line
    if (indent.includes(' ') && indent.includes('\t')) errors.push({ line: i + 1, type: 'mixed-tabs-spaces' });
    if (indent.includes(' ')) sawSpaces = true;
    if (indent.includes('\t')) sawTabs = true;
  }
  if (sawSpaces && sawTabs) errors.push({ line: 1, type: 'inconsistent-file-indentation' });
  return { ok: errors.length === 0, errors, style: sawTabs && !sawSpaces ? 'tabs' : 'spaces' };
}

// ensure C/C++ headers have #pragma once or #ifndef/#define/#endif guards
function verifyCIncludeGuards(filePath, sourceText) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext !== '.h' && ext !== '.hpp' && ext !== '.hh') return { applicable: false, ok: true };
  const src = String(sourceText || '');
  // check both pragma once and classic ifndef/define/endif trio
  const hasPragmaOnce = /^\s*#\s*pragma\s+once\b/m.test(src);
  const hasIfndef = /^\s*#\s*ifndef\s+[A-Z0-9_]+/m.test(src);
  const hasDefine = /^\s*#\s*define\s+[A-Z0-9_]+/m.test(src);
  const hasEndif = /^\s*#\s*endif\b/m.test(src);
  return { applicable: true, ok: hasPragmaOnce || (hasIfndef && hasDefine && hasEndif), hasPragmaOnce };
}

// O(N) greedy lookahead word/token diff so patch verification flags exact changed tokens
function computeWordLevelPatchOps(beforeText, afterText) {
  const tokenize = (s) => String(s || '').split(/(\s+|[(){}[\].,:;+\-/*=<>!&|]+)/).filter((t) => t.length > 0);
  const a = tokenize(beforeText);
  const b = tokenize(afterText);
  const ops = [];
  let i = 0;
  let j = 0;

  // walk both token streams with a 12-token lookahead window
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    let inB = -1;
    // search forward in target stream for resync point
    for (let k = 1; k <= 12 && j + k < b.length; k++) {
      if (a[i] === b[j + k]) { inB = k; break; }
    }
    let inA = -1;
    // search forward in source stream for resync point
    for (let k = 1; k <= 12 && i + k < a.length; k++) {
      if (a[i + k] === b[j]) { inA = k; break; }
    }
    // pick shortest resync hop to emit insert/delete/replace op
    if (inB !== -1 && (inA === -1 || inB <= inA)) {
      ops.push({ type: 'insert', tokens: b.slice(j, j + inB) });
      j += inB;
    } else if (inA !== -1) {
      // deleted tokens from source stream
      ops.push({ type: 'delete', tokens: a.slice(i, i + inA) });
      i += inA;
    } else {
      // token swapped in place
      ops.push({ type: 'replace', from: a[i], to: b[j] });
      i++;
      j++;
    }
  }
  // flush trailing tokens on whichever side ran longer
  if (i < a.length) ops.push({ type: 'delete', tokens: a.slice(i) });
  if (j < b.length) ops.push({ type: 'insert', tokens: b.slice(j) });
  return ops;
}

// atomic multi-hunk applier in RAM — if hunk #7 fails, hunks #1-#6 roll back cleanly
function applyMultiHunkBatch(originalText, hunks = []) {
  let working = String(originalText || '');
  const applied = [];
  const failed = [];

  // apply sequentially so earlier hunks shift offsets deterministically for later hunks
  for (let idx = 0; idx < hunks.length; idx++) {
    const hunk = hunks[idx] || {};
    const res = applyWhitespaceTolerantPatch(working, hunk.search, hunk.replace);
    if (res.ok) {
      // commit hunk to working RAM buffer
      working = res.text;
      applied.push({ index: idx, mode: res.mode, line: res.line });
    } else {
      // mark failed hunk so whole batch aborts cleanly
      failed.push({ index: idx, reason: res.reason });
    }
  }
  // roll back whole batch if any single hunk missed
  if (failed.length > 0) return { ok: false, applied, failed, text: String(originalText || '') };
  return { ok: true, applied, failed: [], text: working };
}

// slap missing closing braces onto truncated JS file outputs
function repairTruncatedJsFile(sourceText) {
  const text = String(sourceText || '');
  const scan = scanBracketsAndStrings(text);
  if (scan.ok) return { repaired: false, ok: true, text, added: '' };
  const unclosed = scan.errors.filter((e) => e.type === 'unclosed-bracket');
  if (unclosed.length === 0) return { repaired: false, ok: false, text, errors: scan.errors };

  // unclosed errors are already in LIFO order from stack.pop()
  let suffix = '';
  for (let i = 0; i < unclosed.length; i++) suffix += unclosed[i].expected;
  const patched = text.replace(/\s+$/, '') + '\n' + suffix + '\n';
  const recheck = scanBracketsAndStrings(patched);
  return { repaired: recheck.ok, ok: recheck.ok, text: recheck.ok ? patched : text, added: suffix, errors: recheck.errors };
}

// extract top-level function blocks with exact start/end lines for AST replacement
function extractAllFunctionBodies(sourceText) {
  const lines = String(sourceText || '').split('\n');
  const results = [];
  const sigRe = /^\s*(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(([^)]*)\)\s*\{/;

  // brace depth scan per matched function header
  for (let i = 0; i < lines.length; i++) {
    const m = sigRe.exec(lines[i]);
    if (!m) continue;
    let depth = 0;
    let endLine = i;
    // walk forward counting { } until function scope closes
    for (let j = i; j < lines.length; j++) {
      const row = lines[j];
      for (let c = 0; c < row.length; c++) {
        if (row[c] === '{') depth++;
        else if (row[c] === '}') depth--;
      }
      // record end line once braces balance back to zero
      endLine = j;
      if (depth <= 0 && j >= i) break;
    }
    // push extracted function metadata and body
    results.push({ name: m[1], params: m[2].trim(), startLine: i + 1, endLine: endLine + 1, lineCount: endLine - i + 1, body: lines.slice(i, endLine + 1).join('\n') });
  }
  return results;
}

// swap a named function body in place without line-number drift
function replaceFunctionBodyByName(sourceText, fnName, newFunctionCode) {
  const bodies = extractAllFunctionBodies(sourceText);
  const hit = bodies.find((b) => b.name === fnName);
  if (!hit) return { ok: false, reason: `Function "${fnName}" not found`, text: sourceText };
  const lines = String(sourceText || '').split('\n');
  // splice replacement lines cleanly over old function span
  const merged = [...lines.slice(0, hit.startLine - 1), ...String(newFunctionCode || '').split('\n'), ...lines.slice(hit.endLine)].join('\n');
  return { ok: true, replacedStart: hit.startLine, replacedEnd: hit.endLine, text: merged };
}

// strip mixed CRLF and trailing whitespace bloat
function normalizeLineEndingsAndTrailingSpaces(sourceText, targetEol = '\n') {
  return String(sourceText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').map((l) => l.replace(/[ \t]+$/, '')).join(targetEol);
}

// check Go package + import block balance
function verifyGoPackageAndImports(sourceText) {
  const lines = String(sourceText || '').split('\n');
  let hasPackage = false;
  let inImp = false;
  const imports = [];
  const errors = [];

  // scan package header and import(...) blocks
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || t.startsWith('//')) continue;
    if (/^package\s+[A-Za-z_][A-Za-z0-9_]*\b/.test(t)) { hasPackage = true; continue; }
    if (/^import\s*\($/.test(t)) { inImp = true; continue; }
    // inside multi-line import(...) block
    if (inImp) {
      if (t === ')') inImp = false;
      else { const m = /"([^"]+)"/.exec(t); if (m) imports.push({ line: i + 1, pkg: m[1] }); }
      continue;
    }
    const single = /^import\s+"([^"]+)"/.exec(t);
    if (single) imports.push({ line: i + 1, pkg: single[1] });
  }
  // flag missing package header or dangling import( block
  if (!hasPackage) errors.push({ type: 'missing-package-declaration', line: 1 });
  if (inImp) errors.push({ type: 'unclosed-import-block', line: lines.length });
  return { ok: errors.length === 0, hasPackage, imports, errors };
}

// extract quoted --flags from CLI files so grounding knows valid flags
function extractCliFlagsFromFile(sourceText) {
  const flags = new Set();
  const re = /(['"`])(--?[a-zA-Z0-9][a-zA-Z0-9-]*)\1/g;
  let m;
  while ((m = re.exec(String(sourceText || ''))) !== null) flags.add(m[2]);
  return Array.from(flags).sort();
}

// validate YAML tab/odd-indent mistakes without pulling yaml npm deps
function validateYamlIndentation(yamlText) {
  const lines = String(yamlText || '').split('\n');
  const errors = [];
  // reject leading tabs and odd-spaced non-list lines
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    // leading tab kills YAML parsers immediately
    if (/^\s*\t/.test(raw)) errors.push({ line: i + 1, type: 'tab-in-yaml-indent' });
    const spaces = (raw.match(/^( *)/) || ['', ''])[1].length;
    if (spaces % 2 !== 0 && !raw.trim().startsWith('-')) errors.push({ line: i + 1, type: 'odd-yaml-indent', spaces });
  }
  return { ok: errors.length === 0, errors };
}

// repair odd markdown triple-backtick fences when truncated
function repairBrokenMarkdownFences(mdText) {
  const lines = String(mdText || '').split('\n');
  let count = 0;
  for (let i = 0; i < lines.length; i++) if (lines[i].trim().startsWith('```')) count++;
  if (count % 2 === 0) return { repaired: false, text: String(mdText || ''), fenceCount: count };
  return { repaired: true, text: String(mdText || '').replace(/\s+$/, '') + '\n```\n', fenceCount: count + 1 };
}

// verify Rust brace balance + count unsafe blocks
function verifyRustModuleHeaders(sourceText) {
  const scan = scanBracketsAndStrings(sourceText, { allowHashComments: false, trackRegex: false });
  const lines = String(sourceText || '').split('\n');
  let unsafeCount = 0;
  let fnCount = 0;
  // walk non-comment lines counting fn and unsafe occurrences
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || t.startsWith('//')) continue;
    if (/\bunsafe\b/.test(t)) unsafeCount++;
    if (/^(?:pub\s+)?(?:async\s+)?fn\s+/.test(t)) fnCount++;
  }
  return { ok: scan.ok, errors: scan.errors, fnCount, unsafeCount };
}

// verify every JS file under src/ passes AST bracket balance
function verifyWorkspaceAstSanity(rootDir) {
  const srcDir = path.join(rootDir, 'src');
  if (!fs.existsSync(srcDir)) return { checked: 0, failures: [], ok: true };
  const failures = [];
  let checked = 0;
  // recursive tree walk skipping node_modules and .git
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      // recurse into subdirs or scan .js file balance
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) {
        checked++;
        const scan = scanBracketsAndStrings(fs.readFileSync(full, 'utf8'));
        if (!scan.ok) failures.push({ file: path.relative(rootDir, full), errors: scan.errors });
      }
    }
  };
  walk(srcDir);
  // return overall workspace AST health
  return { checked, failures, ok: failures.length === 0 };
}

// export every validator/repair entry point cleanly
module.exports = {
  OPEN_TO_CLOSE,
  CLOSE_TO_OPEN,
  CORE_NODE_MODS,
  scanBracketsAndStrings, // brace/quote/template lexer
  repairMalformedJson,
  verifyCandidateImports,
  applyWhitespaceTolerantPatch,
  runHallucinationGuillotine, // pre-write safety gate
  auditCommentDensityInFile,
  checkDuplicateObjectKeysInJson,
  autoInsertMissingBuiltins,
  validateJsonlStream, // salvages broken jsonl
  verifyPythonIndentation,
  verifyCIncludeGuards,
  computeWordLevelPatchOps,
  applyMultiHunkBatch, // atomic hunk batching
  repairTruncatedJsFile,
  extractAllFunctionBodies,
  replaceFunctionBodyByName,
  normalizeLineEndingsAndTrailingSpaces, // whitespace scrubber
  verifyGoPackageAndImports,
  extractCliFlagsFromFile,
  validateYamlIndentation,
  repairBrokenMarkdownFences,
  verifyRustModuleHeaders,
  verifyWorkspaceAstSanity,
};

// strip sneaky UTF-8 BOM and zero-width garbage that breaks naive string matching
function stripBomAndZeroWidthChars(rawText) {
  let s = String(rawText == null ? '' : rawText);
  // kill UTF-8 BOM at byte 0
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  // strip U+200B..U+200D zero-width joiners/spaces that look invisible in editors
  return s.replace(/[\u200b-\u200d\ufeff]/g, '');
}

// extract every top-level exported binding name from CJS or ESM JS files
function extractExportedModuleBindings(sourceText) {
  const src = stripBomAndZeroWidthChars(sourceText);
  const lines = src.split('\n');
  // store unique binding names
  const names = new Set();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // match module.exports.foo = ...
    const m1 = /^\s*module\.exports\.([A-Za-z0-9_$]+)\s*=/.exec(line);
    if (m1) names.add(m1[1]);
    // match exports.foo = ...
    const m2 = /^\s*exports\.([A-Za-z0-9_$]+)\s*=/.exec(line);
    if (m2) names.add(m2[1]);
    // match ESM export function/const/class foo
    const m3 = /^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z0-9_$]+)/.exec(line);
    if (m3) names.add(m3[1]);
  }
  // also parse trailing module.exports = { a, b, c } block
  const block = /module\.exports\s*=\s*\{([\s\S]*?)\}\s*;?/m.exec(src);
  if (block) {
    // split comma-separated export entries stripping line comments
    for (const part of block[1].split(',')) {
      const cleaned = part.replace(/\/\/.*$/gm, '').trim();
      const key = /^([A-Za-z0-9_$]+)(?:\s*:|$)/.exec(cleaned);
      if (key) names.add(key[1]);
    }
  }
  return Array.from(names);
}

// quick TypeScript interface/type brace + angle-bracket sanity check
function verifyTypeScriptTypeBlocks(sourceText) {
  const src = stripBomAndZeroWidthChars(sourceText);
  const scan = scanBracketsAndStrings(src, { allowHashComments: false, trackRegex: true });
  const lines = src.split('\n');
  // track any interface/type declarations missing bodies
  const emptyTypes = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (/^(?:export\s+)?interface\s+[A-Za-z0-9_$]+\s*\{\s*\}/.test(t)) {
      emptyTypes.push({ line: i + 1, text: t });
    }
  }
  return { ok: scan.ok, errors: scan.errors, emptyTypes };
}

// salvage truncated CSV/TSV log rows without blowing up column alignment
function repairTruncatedCsvRow(rowText, delimiter = ',') {
  const raw = String(rowText || '');
  let inQuote = false;
  // walk chars tracking quote parity so dangling quotes get shut
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '"') {
      if (inQuote && raw[i + 1] === '"') i++;
      else inQuote = !inQuote;
    }
  }
  const fixed = inQuote ? `${raw}"` : raw;
  // split respecting quoted delimiters
  const cols = [];
  let cur = '';
  let q = false;
  // walk fixed row char by char toggling quoted mode on unescaped quotes
  for (let i = 0; i < fixed.length; i++) {
    const c = fixed[i];
    if (c === '"') {
      // doubled "" inside quoted cell collapses to literal quote
      if (q && fixed[i + 1] === '"') { cur += '"'; i++; }
      else q = !q;
    } else if (c === delimiter && !q) {
      // delimiter outside quotes ends current cell
      cols.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  // flush trailing cell
  cols.push(cur);
  return { repaired: inQuote, cols, text: fixed };
}

// scan a directory for dead symlinks that crash naive fs.statSync loops
function detectBrokenSymlinkTargets(rootDir) {
  const broken = [];
  if (!fs.existsSync(rootDir)) return broken;
  // walk tree using lstat-safe Dirent checks
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      // dereference symlink target to see if it exists
      if (entry.isSymbolicLink()) {
        let target = '';
        try { target = fs.readlinkSync(full); } catch (_) {}
        if (!fs.existsSync(full)) broken.push({ link: full, target });
      } else if (entry.isDirectory()) {
        // descend into normal subdirectories
        walk(full);
      }
    }
  };
  walk(rootDir);
  // return dead symlinks found across workspace
  return broken;
}

// brutal diff hunk sanity check: confirm unified @@ -a,b +c,d @@ headers match body counts
function validateUnifiedDiffHunks(diffText) {
  const lines = String(diffText || '').split('\n');
  const hunks = [];
  const errors = [];
  const hdrRe = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;
  // state of current hunk being tallied
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = hdrRe.exec(line);
    if (m) {
      // close previous hunk and check line counts
      if (cur) {
        if (cur.seenOld !== cur.oldCount || cur.seenNew !== cur.newCount) {
          errors.push({ line: cur.headerLine, reason: 'hunk-count-mismatch', cur });
        }
        hunks.push(cur);
      }
      cur = {
        headerLine: i + 1, // 1-based line number
        oldStart: Number(m[1]),
        oldCount: m[2] !== undefined ? Number(m[2]) : 1,
        newStart: Number(m[3]), // new file start line
        newCount: m[4] !== undefined ? Number(m[4]) : 1,
        seenOld: 0,
        seenNew: 0,
      };
      continue;
    }
    // ignore diff metadata before first @@ header
    if (!cur) continue;
    // tally context / minus / plus lines inside active hunk
    if (line.startsWith(' ')) { cur.seenOld++; cur.seenNew++; }
    else if (line.startsWith('-')) cur.seenOld++;
    else if (line.startsWith('+')) cur.seenNew++;
  }
  // flush final hunk at EOF
  if (cur) {
    if (cur.seenOld !== cur.oldCount || cur.seenNew !== cur.newCount) {
      errors.push({ line: cur.headerLine, reason: 'hunk-count-mismatch', cur });
    }
    hunks.push(cur);
  }
  return { ok: errors.length === 0, hunkCount: hunks.length, errors };
}

// wire new validators onto exports without blowing away existing keys
module.exports.stripBomAndZeroWidthChars = stripBomAndZeroWidthChars;
module.exports.extractExportedModuleBindings = extractExportedModuleBindings;
module.exports.verifyTypeScriptTypeBlocks = verifyTypeScriptTypeBlocks;
module.exports.repairTruncatedCsvRow = repairTruncatedCsvRow;
module.exports.detectBrokenSymlinkTargets = detectBrokenSymlinkTargets;
module.exports.validateUnifiedDiffHunks = validateUnifiedDiffHunks;

// check package.json script commands so broken npm test/lint wires get caught early
function verifyPackageJsonScripts(pkgPath) {
  if (!fs.existsSync(pkgPath)) return { ok: false, error: 'missing-package-json', scripts: [] };
  let pkg;
  // parse package.json safely without crashing caller
  try {
    pkg = JSON.parse(stripBomAndZeroWidthChars(fs.readFileSync(pkgPath, 'utf8')));
  } catch (err) {
    return { ok: false, error: `invalid-json: ${err.message}`, scripts: [] };
  }
  // audit each script entry for dead placeholder echo or missing file targets
  const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  const entries = [];
  const warnings = [];
  for (const [name, cmd] of Object.entries(scripts)) {
    const rawCmd = String(cmd || '').trim();
    entries.push({ name, cmd: rawCmd });
    // catch stubbed test scripts that fake green builds
    if (/no tests yet/i.test(rawCmd)) {
      warnings.push({ script: name, reason: 'placeholder-noop-script' });
    }
    // verify explicit node <file.js> targets exist on disk
    const nodeTarget = /\bnode\s+([^\s;|&]+\.js)\b/.exec(rawCmd);
    if (nodeTarget && !nodeTarget[1].startsWith('-')) {
      const resolved = path.resolve(path.dirname(pkgPath), nodeTarget[1]);
      if (!fs.existsSync(resolved)) {
        warnings.push({ script: name, reason: 'missing-node-target', target: nodeTarget[1] });
      }
    }
  }
  // return full script audit payload
  return {
    ok: warnings.length === 0,
    count: entries.length,
    entries,
    warnings,
  };
}

// salvage malformed .env or INI key=value files without throwing away comments
function parseAndRepairEnvConfig(rawText) {
  const lines = stripBomAndZeroWidthChars(rawText).split('\n');
  const vars = {};
  const repairedLines = [];
  const warnings = [];
  // scan line by line preserving comments and stripping invalid export prefixes
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      repairedLines.push(raw);
      continue;
    }
    // strip accidental bash 'export ' prefix when loading dotenv files
    const noExport = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = noExport.indexOf('=');
    if (eqIdx <= 0) {
      warnings.push({ line: i + 1, reason: 'missing-equals', raw: trimmed });
      continue;
    }
    // extract key and strip matching outer quotes from value
    const key = noExport.slice(0, eqIdx).trim();
    let val = noExport.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    // store cleaned key=val entry
    vars[key] = val;
    repairedLines.push(`${key}=${val}`);
  }
  // return parsed env map plus normalized dotenv string
  return {
    vars,
    count: Object.keys(vars).length,
    warnings,
    text: repairedLines.join('\n'),
  };
}

module.exports.verifyPackageJsonScripts = verifyPackageJsonScripts;
module.exports.parseAndRepairEnvConfig = parseAndRepairEnvConfig;

// ugly 250-line brute-force JS recovery monolith — wraps 6 paranoid passes in try/catch fallbacks
// bc i refuse to let a half-baked LLM edit crash node at 3am
function bruteForceRepairJsPipeline(filePath, rawSource, options = {}) {
  GLOBAL_SCAN_DIAGNOSTICS.totalRuns++;
  const trace = [];
  let text = '';

  // pass 1: strip invisible BOM / zero-width cursed unicode garbage
  try {
    text = stripBomAndZeroWidthChars(rawSource);
    trace.push({ pass: 'strip-bom', ok: true, len: text.length });
  } catch (err) {
    text = String(rawSource || '');
    trace.push({ pass: 'strip-bom', ok: false, error: err.message });
  }

  // pass 2: scrub mixed CRLF and trailing spaces unless caller specifically wants raw whitespace
  if (!options.preserveWhitespace) {
    try {
      const normalized = normalizeLineEndingsAndTrailingSpaces(text, '\n');
      if (normalized !== text) {
        text = normalized;
        trace.push({ pass: 'normalize-eol', changed: true });
      }
    } catch (err) {
      // ignore normalize error so pipeline continues
      trace.push({ pass: 'normalize-eol', changed: false, error: err.message });
    }
  }

  // pass 3: auto-inject missing fs/path/os/crypto requires when dumb model forgot imports
  try {
    const injected = autoInsertMissingBuiltins(text);
    if (injected.modified) {
      text = injected.text;
      trace.push({ pass: 'auto-builtins', inserted: injected.inserted });
    }
  } catch (err) {
    trace.push({ pass: 'auto-builtins', error: err.message });
  }

  // pass 4: scan bracket/string balance and try slapping missing closers on if truncated
  let scan = scanBracketsAndStrings(text);
  if (!scan.ok) {
    GLOBAL_SCAN_DIAGNOSTICS.totalErrorsCaught += scan.errors.length;
    GLOBAL_SCAN_DIAGNOSTICS.lastErrorAt = Date.now();
    // try closing dangling brackets before screaming failure
    const repaired = repairTruncatedJsFile(text);
    if (repaired.ok && repaired.repaired) {
      text = repaired.text;
      scan = scanBracketsAndStrings(text);
      trace.push({ pass: 'repair-truncated', fixed: true, added: repaired.added });
    } else {
      trace.push({ pass: 'repair-truncated', fixed: false, errors: scan.errors.length });
    }
  }

  // pass 5: run full hallucination guillotine checking imports + placeholders
  const guillotine = runHallucinationGuillotine(filePath, text, options.knownSymbols || null);
  trace.push({ pass: 'guillotine', passed: guillotine.passed, blockers: guillotine.blockers.length });

  // pass 6: measure raw human comment density so rule 3 police don't break my kneecaps
  const density = auditCommentDensityInFile(text);
  trace.push({ pass: 'comment-density', execLines: density.execLines, maxGap: density.maxGapWithoutComment });

  // return complete brute-force diagnostic and repaired source bundle
  return {
    ok: scan.ok && guillotine.passed,
    text,
    scan, // bracket balance scan
    guillotine,
    density,
    trace,
    diagnostics: { ...GLOBAL_SCAN_DIAGNOSTICS },
  };
}

// expose internal maps and brute-force repair pipeline
module.exports.OPEN_CODE_MAP = OPEN_CODE_MAP;
module.exports.CLOSE_CODE_MAP = CLOSE_CODE_MAP;
module.exports.GLOBAL_SCAN_DIAGNOSTICS = GLOBAL_SCAN_DIAGNOSTICS;
module.exports.bruteForceRepairJsPipeline = bruteForceRepairJsPipeline;
