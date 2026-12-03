'use strict';

// ugly raw lsp mux + framing parser + buffer cache + local syntax fallback all crammed in one file
// DO NOT cleanup into tiny helper wrappers, node streams drop partial Content-Length headers at 3am if you get cute
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

// hardcoded server table bc spawning npm bins across linux/mac/wsl is always cursed
const DEFAULT_LSP_PROFILES = {
  javascript: { command: 'typescript-language-server', args: ['--stdio'], extensions: ['.js', '.cjs', '.mjs', '.jsx'], rootMarkers: ['package.json', 'jsconfig.json', '.git'], timeoutMs: 8000 },
  typescript: { command: 'typescript-language-server', args: ['--stdio'], extensions: ['.ts', '.tsx', '.mts', '.cts'], rootMarkers: ['tsconfig.json', 'package.json', '.git'], timeoutMs: 8000 },
  python: { command: 'pyright-langserver', args: ['--stdio'], extensions: ['.py', '.pyi'], rootMarkers: ['pyproject.toml', 'setup.py', 'requirements.txt', '.git'], timeoutMs: 10000 },
  rust: { command: 'rust-analyzer', args: [], extensions: ['.rs'], rootMarkers: ['Cargo.toml', '.git'], timeoutMs: 12000 },
  go: { command: 'gopls', args: ['serve'], extensions: ['.go'], rootMarkers: ['go.mod', '.git'], timeoutMs: 10000 },
  c: { command: 'clangd', args: [], extensions: ['.c', '.h'], rootMarkers: ['compile_commands.json', 'Makefile', '.git'], timeoutMs: 9000 },
  cpp: { command: 'clangd', args: [], extensions: ['.cpp', '.cc', '.cxx', '.hpp', '.hh'], rootMarkers: ['compile_commands.json', 'CMakeLists.txt', '.git'], timeoutMs: 9000 },
  bash: { command: 'bash-language-server', args: ['start'], extensions: ['.sh', '.bash', '.zsh'], rootMarkers: ['.git'], timeoutMs: 6000 },
  json: { command: 'vscode-json-language-server', args: ['--stdio'], extensions: ['.json', '.jsonc'], rootMarkers: ['package.json', '.git'], timeoutMs: 5000 },
};

// reverse lookup map rebuilt inline so extension matching stays O(1) without regex spam
const EXT_TO_LANG = {};
for (const profileLang of Object.keys(DEFAULT_LSP_PROFILES)) {
  // grab ext array safely in case someone mutates DEFAULT_LSP_PROFILES at runtime like an idiot
  const exts = DEFAULT_LSP_PROFILES[profileLang] && DEFAULT_LSP_PROFILES[profileLang].extensions;
  if (Array.isArray(exts)) {
    for (let i = 0; i < exts.length; i++) {
      EXT_TO_LANG[String(exts[i]).toLowerCase()] = profileLang;
    }
  }
}

// short aliases users and tests actually pass into register()/request()
const LANG_ALIASES = {
  js: 'javascript',
  node: 'javascript',
  ts: 'typescript',
  py: 'python',
  rs: 'rust',
  golang: 'go',
  sh: 'bash',
  shell: 'bash',
};

// manual URI encoder bc node's url.pathToFileURL throws on weird partial paths and win32 drive letters
function manualPathToFileUri(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return 'file:///';
  // already a file uri, leave it alone instead of double encoding %25
  if (rawPath.startsWith('file://')) return rawPath;
  let resolved = rawPath;
  try {
    resolved = path.resolve(rawPath);
  } catch (_) {
    // fallback when cwd got nuked underneath us
    resolved = rawPath;
  }
  // flip slashes manually so nobody cries on mixed paths
  let normalized = resolved.replace(/\\/g, '/');
  if (!normalized.startsWith('/')) normalized = '/' + normalized;
  let out = 'file://';
  // encode char by char instead of encodeURI blindly so drive colons stay sane
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const code = normalized.charCodeAt(i);
    if (
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57) ||
      ch === '/' || ch === '-' || ch === '_' || ch === '.' || ch === '~' || ch === ':'
    ) {
      out += ch;
    } else if (ch === ' ') {
      out += '%20';
    } else if (ch === '#') {
      out += '%23';
    } else if (ch === '?') {
      out += '%3F';
    } else if (ch === '%') {
      out += '%25';
    } else {
      // let utf8 buffer encode multi-byte chars properly
      const utf = Buffer.from(ch, 'utf8');
      for (let b = 0; b < utf.length; b++) {
        out += '%' + utf[b].toString(16).toUpperCase().padStart(2, '0');
      }
    }
  }
  return out;
}

// reverse file URI decoder with paranoid malformed-% recovery so bad server payloads never throw URIError
function manualFileUriToPath(uri) {
  if (typeof uri !== 'string' || !uri) return '';
  let body = uri;
  if (body.startsWith('file://')) body = body.slice(7);
  // strip localhost authority if a quirky LSP stuffed it in
  if (body.startsWith('localhost/')) body = body.slice(9);
  const bytes = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '%' && i + 2 < body.length) {
      const hex = body.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    // non-percent raw char gets pushed as utf8 bytes cleanly
    const rawBuf = Buffer.from(body[i], 'utf8');
    for (let k = 0; k < rawBuf.length; k++) bytes.push(rawBuf[k]);
  }
  let decoded = '';
  try {
    decoded = Buffer.from(bytes).toString('utf8');
  } catch (_) {
    decoded = body;
  }
  // fix weird /C:/path windows artifacts if encountered
  if (/^\/[A-Za-z]:\//.test(decoded)) decoded = decoded.slice(1);
  return decoded;
}

// state machine framer for JSON-RPC Content-Length packets; standard readline splits JSON on \n and destroys everything
class JsonRpcStreamFramer {
  constructor(options = {}) {
    this.maxHeaderBytes = Math.max(256, Number(options.maxHeaderBytes) || 16384);
    this.maxPayloadBytes = Math.max(1024, Number(options.maxPayloadBytes) || 16 * 1024 * 1024);
    this.buffer = Buffer.alloc(0);
    this.state = 'HEADER';
    this.expectedLength = -1;
    this.contentType = 'application/vscode-jsonrpc; charset=utf-8';
    this.malformedPackets = 0;
    this.decodedCount = 0;
    this.bytesIngested = 0;
  }

  // feed Buffer or utf8 string chunks into framing loop and return all decoded objects + recovery notes
  push(chunk) {
    const messages = [];
    const errors = [];
    if (chunk == null) return { messages, errors };
    let incoming;
    try {
      incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
    } catch (err) {
      errors.push({ stage: 'coerce', error: err && err.message ? err.message : String(err) });
      return { messages, errors };
    }
    if (!incoming.length) return { messages, errors };
    this.bytesIngested += incoming.length;
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, incoming]) : incoming;

    // brute-force loop with safety iteration limit so corrupted input can never wedge node forever
    let safety = 0;
    while (safety < 4096) {
      safety += 1;
      if (this.state === 'HEADER') {
        if (!this.buffer.length) break;
        // Pick whichever header separator appears earliest (\r\n\r\n vs \n\n) so
        // mixed-EOL frames in the same buffer never swallow adjacent packets.
        const crlfIdx = this.buffer.indexOf('\r\n\r\n');
        const lfIdx = this.buffer.indexOf('\n\n');
        let sepIdx = -1;
        let sepLen = 0;
        if (crlfIdx !== -1 && (lfIdx === -1 || crlfIdx <= lfIdx)) {
          sepIdx = crlfIdx;
          sepLen = 4;
        } else if (lfIdx !== -1) {
          sepIdx = lfIdx;
          sepLen = 2;
        }
        if (sepIdx === -1) {
          // header hasn't finished arriving unless it blew past maxHeaderBytes (garbage on stdout!)
          if (this.buffer.length > this.maxHeaderBytes) {
            const lowerAscii = this.buffer.toString('ascii').toLowerCase();
            const clPos = lowerAscii.indexOf('content-length:');
            if (clPos > 0) {
              // salvage by discarding non-LSP noise printed before Content-Length
              this.malformedPackets += 1;
              errors.push({ stage: 'header-noise-trim', droppedBytes: clPos });
              this.buffer = this.buffer.subarray(clPos);
              continue;
            }
            this.malformedPackets += 1;
            errors.push({ stage: 'header-overflow', droppedBytes: this.buffer.length });
            this.buffer = Buffer.alloc(0);
          }
          break;
        }
        const headerRaw = this.buffer.subarray(0, sepIdx).toString('ascii');
        this.buffer = this.buffer.subarray(sepIdx + sepLen);
        const lines = headerRaw.split(/\r?\n/);
        let parsedLen = -1;
        let parsedType = 'application/vscode-jsonrpc; charset=utf-8';
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const colon = line.indexOf(':');
          if (colon <= 0) continue;
          const k = line.slice(0, colon).trim().toLowerCase();
          const v = line.slice(colon + 1).trim();
          if (k === 'content-length') {
            const n = Number(v);
            if (Number.isSafeInteger(n) && n >= 0) parsedLen = n;
          } else if (k === 'content-type' && v) {
            parsedType = v;
          }
        }
        // garbage line without Content-Length — maybe stray console output on stdout, resync cleanly
        if (parsedLen < 0 || parsedLen > this.maxPayloadBytes) {
          this.malformedPackets += 1;
          errors.push({ stage: 'invalid-content-length', header: headerRaw.slice(0, 120) });
          continue;
        }
        this.expectedLength = parsedLen;
        this.contentType = parsedType;
        this.state = 'BODY';
      }

      if (this.state === 'BODY') {
        if (this.buffer.length < this.expectedLength) break;
        const payloadBuf = this.buffer.subarray(0, this.expectedLength);
        this.buffer = this.buffer.subarray(this.expectedLength);
        this.state = 'HEADER';
        const byteCount = this.expectedLength;
        this.expectedLength = -1;
        if (byteCount === 0) continue;
        let text = '';
        try {
          text = payloadBuf.toString('utf8');
        } catch (err) {
          this.malformedPackets += 1;
          errors.push({ stage: 'utf8-decode', error: err && err.message ? err.message : String(err) });
          continue;
        }
        try {
          const parsed = JSON.parse(text);
          this.decodedCount += 1;
          messages.push(parsed);
        } catch (err) {
          this.malformedPackets += 1;
          errors.push({ stage: 'json-parse', error: err && err.message ? err.message : String(err), snippet: text.slice(0, 80) });
        }
      }
    }
    return { messages, errors };
  }

  // encode outgoing JSON-RPC object with exact UTF-8 byte Content-Length header
  encode(payload) {
    let serialized = '';
    try {
      serialized = JSON.stringify(payload);
    } catch (err) {
      throw new Error(`LSP encode failed: ${err && err.message ? err.message : String(err)}`);
    }
    const byteLength = Buffer.byteLength(serialized, 'utf8');
    return `Content-Length: ${byteLength}\r\n\r\n${serialized}`;
  }

  reset() {
    this.buffer = Buffer.alloc(0);
    this.state = 'HEADER';
    this.expectedLength = -1;
  }
}

// tracks open file text, version numbers, line-start offsets, and range edits without touching disk
class LspDocumentBuffer {
  constructor(uri, languageId, text = '', version = 1) {
    this.uri = manualPathToFileUri(uri);
    this.path = manualFileUriToPath(this.uri);
    this.languageId = String(languageId || 'plaintext');
    this.text = String(text == null ? '' : text);
    this.version = Math.max(1, Math.floor(Number(version) || 1));
    this.dirty = false;
    this.openedAt = Date.now();
    this.updatedAt = this.openedAt;
    this.diagnostics = [];
    this.symbols = [];
    this.lineStarts = [0];
    this._rebuildLineIndex();
  }

  // manual byte-by-byte newline scan so positionToOffset works in O(1) per line lookup
  _rebuildLineIndex() {
    const starts = [0];
    const src = this.text;
    for (let i = 0; i < src.length; i++) {
      if (src.charCodeAt(i) === 10) {
        starts.push(i + 1);
      }
    }
    this.lineStarts = starts;
  }

  // clamp LSP { line, character } coordinates inside buffer bounds so out-of-range edits never throw
  positionToOffset(pos) {
    if (!pos || typeof pos !== 'object') return 0;
    const lineIdx = Math.max(0, Math.min(this.lineStarts.length - 1, Math.floor(Number(pos.line) || 0)));
    const lineStart = this.lineStarts[lineIdx];
    const nextLineStart = lineIdx + 1 < this.lineStarts.length ? this.lineStarts[lineIdx + 1] : this.text.length;
    // exclude trailing newline chars from line length clamp
    let lineEnd = nextLineStart;
    if (lineEnd > lineStart && this.text.charCodeAt(lineEnd - 1) === 10) lineEnd -= 1;
    if (lineEnd > lineStart && this.text.charCodeAt(lineEnd - 1) === 13) lineEnd -= 1;
    const col = Math.max(0, Math.floor(Number(pos.character) || 0));
    return Math.min(lineEnd, lineStart + col);
  }

  offsetToPosition(offset) {
    const clamped = Math.max(0, Math.min(this.text.length, Math.floor(Number(offset) || 0)));
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    // manual binary search bc scanning 10k lines every hover feels terrible
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const start = this.lineStarts[mid];
      if (start === clamped) return { line: mid, character: 0 };
      if (start < clamped) lo = mid + 1;
      else hi = mid - 1;
    }
    const line = Math.max(0, hi);
    return { line, character: Math.max(0, clamped - this.lineStarts[line]) };
  }

  applyChanges(contentChanges, nextVersion = null) {
    const list = Array.isArray(contentChanges) ? contentChanges : [];
    for (let i = 0; i < list.length; i++) {
      const change = list[i];
      if (!change || typeof change !== 'object') continue;
      if (change.range && typeof change.range === 'object') {
        const startOff = this.positionToOffset(change.range.start);
        const endOff = Math.max(startOff, this.positionToOffset(change.range.end));
        const insertText = String(change.text == null ? '' : change.text);
        this.text = this.text.slice(0, startOff) + insertText + this.text.slice(endOff);
      } else if (typeof change.text === 'string') {
        this.text = change.text;
      }
      this._rebuildLineIndex();
    }
    this.version = nextVersion != null ? Math.max(this.version + 1, Math.floor(Number(nextVersion) || this.version + 1)) : this.version + 1;
    this.dirty = true;
    this.updatedAt = Date.now();
    return this.version;
  }

  getLineText(lineNumber) {
    const idx = Math.floor(Number(lineNumber) || 0);
    if (idx < 0 || idx >= this.lineStarts.length) return '';
    const start = this.lineStarts[idx];
    let end = idx + 1 < this.lineStarts.length ? this.lineStarts[idx + 1] : this.text.length;
    if (end > start && this.text.charCodeAt(end - 1) === 10) end -= 1;
    if (end > start && this.text.charCodeAt(end - 1) === 13) end -= 1;
    return this.text.slice(start, end);
  }
}

// pure JS fallback analyzer when typescript-language-server / pyright / clangd isn't installed locally
// keeps diagnostics, hover docs, symbols, and go-to-definition alive offline with zero binaries
function analyzeBufferOffline(buffer, workspaceRoot = process.cwd()) {
  const text = buffer && typeof buffer.text === 'string' ? buffer.text : '';
  const lang = buffer && buffer.languageId ? buffer.languageId : 'plaintext';
  const filePath = buffer && buffer.path ? buffer.path : '';
  const diagnostics = [];
  const symbols = [];
  const imports = [];

  if (!text) return { diagnostics, symbols, imports };

  const lines = text.split(/\r?\n/);
  // stack-based delimiter + quote tracker — handles JS/TS template ${...} holes and /regex/ literals cleanly
  const stack = [];
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const closers = { ')': '(', ']': '[', '}': '{' };
  const isJsLike = lang === 'javascript' || lang === 'typescript';
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inBlockComment = false;
  let inRegex = false;
  let inRegexClass = false;
  let prevNonWs = '';

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx];
    const trimmed = rawLine.trim();

    // grab JS/TS/Python/Go/Rust symbol defs on each line for documentSymbol + hover
    if (isJsLike) {
      const fnMatch = rawLine.match(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)/);
      if (fnMatch) {
        symbols.push({ name: fnMatch[1], kind: 'function', line: lineIdx, detail: `function ${fnMatch[1]}(${fnMatch[2].trim()})` });
      }
      const clsMatch = rawLine.match(/^\s*(?:export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
      if (clsMatch) {
        symbols.push({ name: clsMatch[1], kind: 'class', line: lineIdx, detail: `class ${clsMatch[1]}` });
      }
      const constFnMatch = rawLine.match(/^\s*(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?(?:\(([^)]*)\)|([A-Za-z_$][A-Za-z0-9_$]*))\s*=>/);
      if (constFnMatch) {
        symbols.push({ name: constFnMatch[1], kind: 'function', line: lineIdx, detail: `const ${constFnMatch[1]} = (${(constFnMatch[2] || constFnMatch[3] || '').trim()}) => ...` });
      }
      // track relative require() and check if local file actually exists on disk
      const reqMatch = rawLine.match(/require\s*\(\s*['"](\.[^'"]+)['"]\s*\)/);
      if (reqMatch) {
        const spec = reqMatch[1];
        imports.push({ specifier: spec, line: lineIdx });
        if (filePath) {
          const baseDir = path.dirname(filePath);
          const candidateBase = path.resolve(baseDir || workspaceRoot, spec);
          const probes = [candidateBase, `${candidateBase}.js`, `${candidateBase}.json`, `${candidateBase}.cjs`, `${candidateBase}.mjs`, path.join(candidateBase, 'index.js')];
          let resolvedOk = false;
          for (let p = 0; p < probes.length; p++) {
            try {
              if (fs.existsSync(probes[p])) { resolvedOk = true; break; }
            } catch (_) {}
          }
          if (!resolvedOk) {
            const col = Math.max(0, rawLine.indexOf(spec));
            diagnostics.push({
              severity: 2,
              source: 'hhr-lsp-fallback',
              code: 'unresolved-require',
              message: `Relative import "${spec}" does not resolve on disk.`,
              range: { start: { line: lineIdx, character: col }, end: { line: lineIdx, character: col + spec.length } },
            });
          }
        }
      }
    } else if (lang === 'python') {
      const pyDef = rawLine.match(/^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/);
      if (pyDef) symbols.push({ name: pyDef[1], kind: 'function', line: lineIdx, detail: `def ${pyDef[1]}(${pyDef[2].trim()})` });
      const pyCls = rawLine.match(/^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (pyCls) symbols.push({ name: pyCls[1], kind: 'class', line: lineIdx, detail: `class ${pyCls[1]}` });
    } else if (lang === 'rust' || lang === 'go') {
      const sysFn = rawLine.match(/^\s*(?:pub\s+)?(?:async\s+)?(?:fn|func)\s+(?:\([^)]*\)\s+)?([A-Za-z_][A-Za-z0-9_]*)/);
      if (sysFn) symbols.push({ name: sysFn[1], kind: 'function', line: lineIdx, detail: trimmed.slice(0, 80) });
    }

    // flag common debugger leftovers as hints/warnings
    if (/^\s*debugger\s*;?/.test(rawLine)) {
      diagnostics.push({
        severity: 2,
        source: 'hhr-lsp-fallback',
        code: 'debugger-statement',
        message: 'Stray debugger statement left in code.',
        range: { start: { line: lineIdx, character: 0 }, end: { line: lineIdx, character: rawLine.length } },
      });
    }

    // character-by-character delimiter scan for unmatched braces/brackets/parens
    let inLineComment = false;
    inRegex = false;
    inRegexClass = false;
    for (let col = 0; col < rawLine.length; col++) {
      const ch = rawLine[col];
      const next = col + 1 < rawLine.length ? rawLine[col + 1] : '';
      if (inBlockComment) {
        if (ch === '*' && next === '/') { inBlockComment = false; col += 1; }
        continue;
      }
      if (inLineComment) break;
      if (inRegex) {
        if (ch === '\\') { col += 1; continue; }
        if (ch === '[' && !inRegexClass) { inRegexClass = true; continue; }
        if (ch === ']' && inRegexClass) { inRegexClass = false; continue; }
        if (ch === '/' && !inRegexClass) { inRegex = false; prevNonWs = '/'; }
        continue;
      }
      if (inSingle) {
        if (ch === '\\') { col += 1; continue; }
        if (ch === "'") { inSingle = false; prevNonWs = "'"; }
        continue;
      }
      if (inDouble) {
        if (ch === '\\') { col += 1; continue; }
        if (ch === '"') { inDouble = false; prevNonWs = '"'; }
        continue;
      }
      if (inTemplate) {
        if (ch === '\\') { col += 1; continue; }
        if (ch === '$' && next === '{') {
          stack.push({ ch: '${', expected: '}', line: lineIdx, col, isTemplateExpr: true });
          inTemplate = false;
          prevNonWs = '{';
          col += 1;
          continue;
        }
        if (ch === '`') { inTemplate = false; prevNonWs = '`'; }
        continue;
      }
      if (lang === 'python' && ch === '#') { inLineComment = true; continue; }
      if (ch === '/' && next === '/') { inLineComment = true; continue; }
      if (ch === '/' && next === '*') { inBlockComment = true; col += 1; continue; }
      if (isJsLike && ch === '/' && next !== '/' && next !== '*' && (!prevNonWs || '=(:[,!?;&|+-*%^~{}<>'.includes(prevNonWs))) {
        inRegex = true;
        inRegexClass = false;
        continue;
      }
      if (ch === "'") { inSingle = true; continue; }
      if (ch === '"') { inDouble = true; continue; }
      if (ch === '`' && isJsLike) { inTemplate = true; continue; }

      if (pairs[ch]) {
        stack.push({ ch, expected: pairs[ch], line: lineIdx, col, isTemplateExpr: false });
        prevNonWs = ch;
      } else if (closers[ch]) {
        if (!stack.length) {
          diagnostics.push({
            severity: 1,
            source: 'hhr-lsp-fallback',
            code: 'unmatched-closer',
            message: `Unexpected closing "${ch}" with no matching "${closers[ch]}".`,
            range: { start: { line: lineIdx, character: col }, end: { line: lineIdx, character: col + 1 } },
          });
        } else {
          const top = stack[stack.length - 1];
          if (top.expected !== ch) {
            diagnostics.push({
              severity: 1,
              source: 'hhr-lsp-fallback',
              code: 'mismatched-bracket',
              message: `Mismatched "${ch}" — expected "${top.expected}" to close "${top.ch}" from line ${top.line + 1}.`,
              range: { start: { line: lineIdx, character: col }, end: { line: lineIdx, character: col + 1 } },
            });
          } else {
            stack.pop();
            if (top.isTemplateExpr) inTemplate = true;
          }
        }
        prevNonWs = ch;
      } else if (ch !== ' ' && ch !== '\t' && ch !== '\r') {
        prevNonWs = ch;
      }
    }
    // single/double quotes cannot span bare newlines in JS/Py/Rust/Go/C/JSON
    if (inSingle) {
      inSingle = false;
      diagnostics.push({
        severity: 1,
        source: 'hhr-lsp-fallback',
        code: 'unclosed-string',
        message: 'Unterminated single-quoted string literal.',
        range: { start: { line: lineIdx, character: Math.max(0, rawLine.length - 1) }, end: { line: lineIdx, character: rawLine.length } },
      });
    }
    if (inDouble) {
      inDouble = false;
      diagnostics.push({
        severity: 1,
        source: 'hhr-lsp-fallback',
        code: 'unclosed-string',
        message: 'Unterminated double-quoted string literal.',
        range: { start: { line: lineIdx, character: Math.max(0, rawLine.length - 1) }, end: { line: lineIdx, character: rawLine.length } },
      });
    }
  }

  // flush any unclosed openers left at EOF
  for (let i = 0; i < stack.length && i < 20; i++) {
    const left = stack[i];
    diagnostics.push({
      severity: 1,
      source: 'hhr-lsp-fallback',
      code: 'unclosed-bracket',
      message: `Unclosed "${left.ch}" opened on line ${left.line + 1}, column ${left.col + 1}.`,
      range: { start: { line: left.line, character: left.col }, end: { line: left.line, character: left.col + 1 } },
    });
  }

  return { diagnostics, symbols, imports };
}

// full multiplexer: manages real LSP child processes, JSON-RPC queues, open buffers, offline fallback, and health metrics
class LspMultiplexer extends EventEmitter {
  constructor(options = {}) {
    super();
    this.workspaceRoot = typeof options.workspaceRoot === 'string' && options.workspaceRoot
      ? options.workspaceRoot
      : process.cwd();
    this.servers = new Map();
    this.buffers = new Map();
    this.diagnosticsByUri = new Map();
    this.pending = new Map();
    this.nextId = 1;
    this.requestTimeoutMs = Math.max(500, Math.floor(Number(options.requestTimeoutMs) || 8000));
    this.maxRestarts = Math.max(0, Math.floor(Number(options.maxRestarts) || 4));
    this.autoStart = Boolean(options.autoStart);
    this.latenciesByLang = new Map();
    this.requestLog = [];
    this.maxRequestLog = 200;
  }

  // normalize user-facing aliases like "js" -> "javascript" unless explicitly registered verbatim
  normalizeLang(lang) {
    const raw = String(lang || '').trim().toLowerCase();
    if (!raw) return '';
    if (this.servers.has(raw)) return raw;
    return LANG_ALIASES[raw] || raw;
  }

  detectLanguage(filePath) {
    const ext = path.extname(String(filePath || '')).toLowerCase();
    return EXT_TO_LANG[ext] || 'plaintext';
  }

  // walk parent dirs up to filesystem root looking for Cargo.toml / package.json / .git etc
  findProjectRoot(filePath, lang = '') {
    const profile = DEFAULT_LSP_PROFILES[this.normalizeLang(lang)] || null;
    const markers = profile && Array.isArray(profile.rootMarkers) ? profile.rootMarkers : ['package.json', '.git'];
    let cur = '';
    try {
      const resolved = path.resolve(filePath || this.workspaceRoot);
      cur = fs.existsSync(resolved) && fs.statSync(resolved).isFile() ? path.dirname(resolved) : resolved;
    } catch (_) {
      return this.workspaceRoot;
    }
    let hops = 0;
    while (cur && hops < 24) {
      hops += 1;
      for (let i = 0; i < markers.length; i++) {
        try {
          if (fs.existsSync(path.join(cur, markers[i]))) return cur;
        } catch (_) {}
      }
      const parent = path.dirname(cur);
      if (!parent || parent === cur) break;
      cur = parent;
    }
    return this.workspaceRoot;
  }

  // preserve exact phase-11 signature & return shape so existing callers never break
  register(lang, command, args = [], extra = {}) {
    const key = String(lang || '').trim().toLowerCase();
    if (!key) throw new Error('LSP register requires a non-empty language identifier.');
    const safeArgs = Array.isArray(args) ? args.map((a) => String(a)) : [];
    const entry = {
      lang: key,
      canonicalLang: LANG_ALIASES[key] || key,
      command: String(command || (DEFAULT_LSP_PROFILES[LANG_ALIASES[key] || key] || {}).command || ''),
      args: safeArgs,
      rootPath: typeof extra.rootPath === 'string' && extra.rootPath ? extra.rootPath : this.workspaceRoot,
      env: extra.env && typeof extra.env === 'object' ? { ...extra.env } : null,
      status: 'ready',
      requests: 0,
      responses: 0,
      errors: 0,
      restarts: 0,
      lastRestartAt: 0,
      lastError: null,
      pid: null,
      proc: null,
      framer: new JsonRpcStreamFramer(),
      stderrTail: [],
      capabilities: null,
      initialized: false,
    };
    this.servers.set(key, entry);
    if (!this.latenciesByLang.has(key)) this.latenciesByLang.set(key, []);
    return entry;
  }

  // auto-register builtin server profile when user opens a file without pre-registering manually
  ensureLanguageRegistered(lang) {
    const raw = String(lang || '').trim().toLowerCase();
    if (!raw) return null;
    if (this.servers.has(raw)) return this.servers.get(raw);
    const canonical = LANG_ALIASES[raw] || raw;
    if (this.servers.has(canonical)) return this.servers.get(canonical);
    const profile = DEFAULT_LSP_PROFILES[canonical];
    if (!profile) return null;
    return this.register(raw, profile.command, profile.args.slice(), { rootPath: this.workspaceRoot });
  }

  get(lang) {
    const raw = String(lang || '').trim().toLowerCase();
    if (this.servers.has(raw)) return this.servers.get(raw);
    const canonical = LANG_ALIASES[raw];
    if (canonical && this.servers.has(canonical)) return this.servers.get(canonical);
    return null;
  }

  // synchronous envelope builder kept 100% compatible with legacy request() callers & tests
  request(lang, method, params = {}) {
    const srv = this.get(lang);
    if (!srv) throw new Error(`LSP server not registered for ${lang}. Register it before requesting ${method}.`);
    srv.requests += 1;
    const id = this.nextId++;
    const envelope = {
      jsonrpc: '2.0',
      id,
      method: String(method || ''),
      params: params && typeof params === 'object' ? params : {},
      server: srv.command,
    };
    this._recordRequestLog({ ts: Date.now(), lang: srv.lang, id, method: envelope.method, transport: srv.proc ? 'stdio' : 'offline-stub' });
    return envelope;
  }

  _recordRequestLog(entry) {
    this.requestLog.push(entry);
    if (this.requestLog.length > this.maxRequestLog) {
      this.requestLog.splice(0, this.requestLog.length - this.maxRequestLog);
    }
  }

  _recordLatency(lang, ms) {
    const key = String(lang || 'unknown');
    let list = this.latenciesByLang.get(key);
    if (!list) {
      list = [];
      this.latenciesByLang.set(key, list);
    }
    if (Number.isFinite(ms) && ms >= 0) {
      list.push(ms);
      if (list.length > 100) list.shift();
    }
  }

  // spawns actual child stdio server if binary exists; degrades cleanly to 'degraded' (offline analyzer) if ENOENT
  async startServer(lang) {
    const srv = this.get(lang);
    if (!srv) throw new Error(`Cannot start unregistered LSP server "${lang}".`);
    if (srv.proc && srv.status === 'initialized') return { ok: true, pid: srv.pid, mode: 'stdio' };
    if (srv.status === 'starting') return { ok: false, reason: 'already-starting' };
    if (!srv.command) {
      srv.status = 'degraded';
      srv.lastError = 'No LSP command configured';
      return { ok: false, mode: 'offline-fallback', reason: srv.lastError };
    }

    srv.status = 'starting';
    srv.framer.reset();

    let child = null;
    try {
      child = spawn(srv.command, srv.args || [], {
        cwd: srv.rootPath || this.workspaceRoot,
        env: srv.env ? { ...process.env, ...srv.env } : process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      srv.status = 'degraded';
      srv.lastError = err && err.message ? err.message : String(err);
      return { ok: false, mode: 'offline-fallback', reason: srv.lastError };
    }

    srv.proc = child;
    srv.pid = child.pid || null;

    // attach stdout stream framer, stderr log ring buffer, and crash recovery handler
    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        const decoded = srv.framer.push(chunk);
        if (decoded.errors && decoded.errors.length) {
          srv.errors += decoded.errors.length;
          this.emit('protocol-error', { lang: srv.lang, errors: decoded.errors });
        }
        for (let i = 0; i < decoded.messages.length; i++) {
          this._handleServerMessage(srv, decoded.messages[i]);
        }
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || '');
        const lines = text.split(/\r?\n/).filter(Boolean);
        for (let i = 0; i < lines.length; i++) {
          srv.stderrTail.push(lines[i].slice(0, 300));
          if (srv.stderrTail.length > 40) srv.stderrTail.shift();
        }
      });
    }

    const startupResult = await new Promise((resolve) => {
      let settled = false;
      const done = (payload) => {
        if (settled) return;
        settled = true;
        resolve(payload);
      };
      child.once('error', (err) => {
        srv.proc = null;
        srv.pid = null;
        srv.initialized = false;
        srv.status = 'degraded';
        srv.lastError = err && err.message ? err.message : String(err);
        this._rejectPendingForServer(srv.lang, new Error(`LSP spawn failed: ${srv.lastError}`));
        done({ ok: false, mode: 'offline-fallback', reason: srv.lastError });
      });
      child.once('exit', (code, sig) => {
        const wasInit = srv.initialized;
        srv.proc = null;
        srv.pid = null;
        srv.initialized = false;
        this._rejectPendingForServer(srv.lang, new Error(`LSP exited (code=${code}, sig=${sig})`));
        if (!wasInit) {
          srv.status = 'degraded';
          srv.lastError = `Process exited before initialization (code=${code})`;
          done({ ok: false, mode: 'offline-fallback', reason: srv.lastError });
        } else {
          srv.status = 'stopped';
          this.emit('server-exit', { lang: srv.lang, code, sig });
        }
      });

      // give child a tick to fail ENOENT cleanly before sending initialize handshake
      const bootTimer = setTimeout(async () => {
        if (!srv.proc || settled) return;
        try {
          const initRes = await this.sendRequest(srv.lang, 'initialize', {
            processId: process.pid,
            rootUri: manualPathToFileUri(srv.rootPath || this.workspaceRoot),
            capabilities: {
              textDocument: {
                synchronization: { dynamicRegistration: false, didSave: true },
                hover: { contentFormat: ['markdown', 'plaintext'] },
                definition: { linkSupport: true },
                documentSymbol: { hierarchicalDocumentSymbolSupport: true },
                publishDiagnostics: { relatedInformation: true },
              },
            },
          }, Math.min(this.requestTimeoutMs, 6000));
          srv.capabilities = initRes && initRes.capabilities ? initRes.capabilities : {};
          srv.initialized = true;
          srv.status = 'initialized';
          this.sendNotification(srv.lang, 'initialized', {});
          done({ ok: true, pid: srv.pid, mode: 'stdio', capabilities: srv.capabilities });
        } catch (err) {
          srv.status = 'degraded';
          srv.lastError = err && err.message ? err.message : String(err);
          done({ ok: false, mode: 'offline-fallback', reason: srv.lastError });
        }
      }, 25);
      if (typeof bootTimer.unref === 'function') bootTimer.unref();
    });

    return startupResult;
  }

  // graceful LSP shutdown -> exit -> forced SIGTERM/SIGKILL fallback
  async stopServer(lang) {
    const srv = this.get(lang);
    if (!srv) return false;
    this._rejectPendingForServer(srv.lang, new Error(`LSP server "${srv.lang}" stopped.`));
    const child = srv.proc;
    srv.proc = null;
    srv.pid = null;
    srv.initialized = false;
    srv.status = 'stopped';
    if (!child) return true;
    try {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.write(srv.framer.encode({ jsonrpc: '2.0', id: this.nextId++, method: 'shutdown', params: null }));
        child.stdin.write(srv.framer.encode({ jsonrpc: '2.0', method: 'exit', params: null }));
      }
    } catch (_) {}
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      child.once('exit', finish);
      const t = setTimeout(() => {
        try { child.kill('SIGTERM'); } catch (_) {}
        const t2 = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch (_) {}
          finish();
        }, 120);
        if (typeof t2.unref === 'function') t2.unref();
      }, 150);
      if (typeof t.unref === 'function') t.unref();
    });
    return true;
  }

  async stopAll() {
    const langs = Array.from(this.servers.keys());
    for (let i = 0; i < langs.length; i++) {
      await this.stopServer(langs[i]);
    }
  }

  _rejectPendingForServer(lang, error) {
    for (const [id, item] of this.pending.entries()) {
      if (item.lang === lang) {
        clearTimeout(item.timer);
        this.pending.delete(id);
        item.reject(error);
      }
    }
  }

  _handleServerMessage(srv, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.id !== undefined && msg.method === undefined) {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(msg.id);
      srv.responses += 1;
      this._recordLatency(srv.lang, Date.now() - pending.startedAt);
      if (msg.error) {
        srv.errors += 1;
        const errObj = new Error(msg.error.message || `LSP error ${msg.error.code || ''}`);
        errObj.code = msg.error.code;
        errObj.data = msg.error.data;
        pending.reject(errObj);
      } else {
        pending.resolve(msg.result);
      }
      return;
    }
    // handle server-to-client notifications cleanly, especially publishDiagnostics
    if (msg.method === 'textDocument/publishDiagnostics' && msg.params && typeof msg.params.uri === 'string') {
      const normUri = manualPathToFileUri(manualFileUriToPath(msg.params.uri));
      const diags = Array.isArray(msg.params.diagnostics) ? msg.params.diagnostics.slice() : [];
      this.diagnosticsByUri.set(normUri, diags);
      const buf = this.buffers.get(normUri);
      if (buf) buf.diagnostics = diags;
      this.emit('diagnostics', { uri: normUri, path: manualFileUriToPath(normUri), diagnostics: diags, lang: srv.lang });
      return;
    }
    this.emit('notification', { lang: srv.lang, method: msg.method, params: msg.params });
  }

  sendNotification(lang, method, params = {}) {
    const srv = this.get(lang);
    if (!srv || !srv.proc || !srv.proc.stdin || srv.proc.stdin.destroyed) return false;
    try {
      srv.proc.stdin.write(srv.framer.encode({ jsonrpc: '2.0', method: String(method), params }));
      return true;
    } catch (_) {
      return false;
    }
  }

  sendRequest(lang, method, params = {}, timeoutMs = this.requestTimeoutMs) {
    const srv = this.get(lang);
    if (!srv) return Promise.reject(new Error(`LSP server not registered for ${lang}`));
    if (!srv.proc || !srv.proc.stdin || srv.proc.stdin.destroyed) {
      return Promise.reject(new Error(`LSP server "${srv.lang}" has no active stdio process`));
    }
    const envelope = this.request(lang, method, params);
    const waitMs = Math.max(100, Math.floor(Number(timeoutMs) || this.requestTimeoutMs));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(envelope.id)) return;
        this.pending.delete(envelope.id);
        srv.errors += 1;
        this.sendNotification(srv.lang, '$/cancelRequest', { id: envelope.id });
        reject(new Error(`LSP request "${envelope.method}" timed out after ${waitMs}ms`));
      }, waitMs);
      if (typeof timer.unref === 'function') timer.unref();
      this.pending.set(envelope.id, { lang: srv.lang, startedAt: Date.now(), timer, resolve, reject });
      try {
        srv.proc.stdin.write(srv.framer.encode({ jsonrpc: '2.0', id: envelope.id, method: envelope.method, params: envelope.params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(envelope.id);
        srv.errors += 1;
        reject(err);
      }
    });
  }

  // document sync + immediate offline diagnostic refresh so local safety works even before server replies
  openDocument(filePath, text = null, langOverride = '') {
    const uri = manualPathToFileUri(filePath);
    const localPath = manualFileUriToPath(uri);
    const lang = langOverride ? this.normalizeLang(langOverride) : this.detectLanguage(localPath);
    let content = text;
    if (content == null && localPath) {
      try {
        content = fs.readFileSync(localPath, 'utf8');
      } catch (_) {
        content = '';
      }
    }
    const buf = new LspDocumentBuffer(uri, lang, content || '', 1);
    this.buffers.set(uri, buf);
    const localReport = analyzeBufferOffline(buf, this.workspaceRoot);
    buf.diagnostics = localReport.diagnostics;
    buf.symbols = localReport.symbols;
    this.diagnosticsByUri.set(uri, localReport.diagnostics);

    const srv = this.ensureLanguageRegistered(lang);
    if (srv && srv.initialized && srv.proc) {
      this.sendNotification(srv.lang, 'textDocument/didOpen', {
        textDocument: { uri, languageId: lang, version: buf.version, text: buf.text },
      });
    }
    return buf;
  }

  changeDocument(filePath, contentChanges, nextVersion = null) {
    const uri = manualPathToFileUri(filePath);
    let buf = this.buffers.get(uri);
    if (!buf) buf = this.openDocument(filePath, '');
    const changes = typeof contentChanges === 'string' ? [{ text: contentChanges }] : contentChanges;
    const version = buf.applyChanges(changes, nextVersion);
    const localReport = analyzeBufferOffline(buf, this.workspaceRoot);
    buf.diagnostics = localReport.diagnostics;
    buf.symbols = localReport.symbols;
    this.diagnosticsByUri.set(uri, localReport.diagnostics);

    const srv = this.get(buf.languageId);
    if (srv && srv.initialized && srv.proc) {
      this.sendNotification(srv.lang, 'textDocument/didChange', {
        textDocument: { uri, version },
        contentChanges: Array.isArray(changes) ? changes : [{ text: buf.text }],
      });
    }
    return buf;
  }

  saveDocument(filePath) {
    const uri = manualPathToFileUri(filePath);
    const buf = this.buffers.get(uri);
    if (!buf) return false;
    buf.dirty = false;
    const srv = this.get(buf.languageId);
    if (srv && srv.initialized && srv.proc) {
      this.sendNotification(srv.lang, 'textDocument/didSave', {
        textDocument: { uri },
        text: buf.text,
      });
    }
    return true;
  }

  closeDocument(filePath) {
    const uri = manualPathToFileUri(filePath);
    const buf = this.buffers.get(uri);
    if (!buf) return false;
    this.buffers.delete(uri);
    this.diagnosticsByUri.delete(uri);
    const srv = this.get(buf.languageId);
    if (srv && srv.initialized && srv.proc) {
      this.sendNotification(srv.lang, 'textDocument/didClose', { textDocument: { uri } });
    }
    return true;
  }

  // inspects any file quickly without keeping it permanently open (used by tools/diagnostics-engine)
  inspectFileQuick(filePath, text = null) {
    const uri = manualPathToFileUri(filePath);
    const existing = this.buffers.get(uri);
    if (existing && text == null) {
      return {
        uri,
        path: existing.path,
        languageId: existing.languageId,
        diagnostics: existing.diagnostics.slice(),
        symbols: existing.symbols.slice(),
      };
    }
    let content = text;
    if (content == null) {
      try { content = fs.readFileSync(manualFileUriToPath(uri), 'utf8'); } catch (_) { content = ''; }
    }
    const tempBuf = new LspDocumentBuffer(uri, this.detectLanguage(filePath), content, 1);
    const analyzed = analyzeBufferOffline(tempBuf, this.workspaceRoot);
    return {
      uri,
      path: tempBuf.path,
      languageId: tempBuf.languageId,
      diagnostics: analyzed.diagnostics,
      symbols: analyzed.symbols,
      imports: analyzed.imports,
    };
  }

  // returns LSP diagnostics with live stdio request if available, otherwise offline fallback diagnostics
  async diagnosticsForFile(filePath, text = null) {
    const inspected = this.inspectFileQuick(filePath, text);
    const srv = this.get(inspected.languageId);
    const uri = inspected.uri;
    const cached = this.diagnosticsByUri.get(uri);
    if (srv && srv.initialized && Array.isArray(cached) && cached.length) {
      return { mode: 'stdio', uri, languageId: inspected.languageId, diagnostics: cached, symbols: inspected.symbols };
    }
    return { mode: 'offline-fallback', uri, languageId: inspected.languageId, diagnostics: inspected.diagnostics, symbols: inspected.symbols };
  }

  // symbol hover / definition with automatic live-server -> offline-symbol fallback
  async hover(filePath, line, character) {
    const uri = manualPathToFileUri(filePath);
    const buf = this.buffers.get(uri) || this.openDocument(filePath);
    const srv = this.get(buf.languageId);
    if (srv && srv.initialized && srv.proc) {
      try {
        const res = await this.sendRequest(srv.lang, 'textDocument/hover', {
          textDocument: { uri },
          position: { line: Math.max(0, Math.floor(Number(line) || 0)), character: Math.max(0, Math.floor(Number(character) || 0)) },
        });
        if (res) return { mode: 'stdio', result: res };
      } catch (_) {}
    }
    // extract identifier under cursor manually when no live LSP server responded
    const lineText = buf.getLineText(line);
    const col = Math.max(0, Math.min(lineText.length, Math.floor(Number(character) || 0)));
    let left = col;
    let right = col;
    while (left > 0 && /[A-Za-z0-9_$]/.test(lineText[left - 1])) left -= 1;
    while (right < lineText.length && /[A-Za-z0-9_$]/.test(lineText[right])) right += 1;
    const ident = lineText.slice(left, right);
    if (!ident) return { mode: 'offline-fallback', result: null };
    const hit = (buf.symbols || []).find((s) => s.name === ident);
    if (hit) {
      return { mode: 'offline-fallback', result: { contents: `${hit.detail} (line ${hit.line + 1})` } };
    }
    return { mode: 'offline-fallback', result: { contents: `Identifier \`${ident}\` in ${path.basename(buf.path || filePath)}` } };
  }

  async definition(filePath, line, character) {
    const uri = manualPathToFileUri(filePath);
    const buf = this.buffers.get(uri) || this.openDocument(filePath);
    const srv = this.get(buf.languageId);
    if (srv && srv.initialized && srv.proc) {
      try {
        const res = await this.sendRequest(srv.lang, 'textDocument/definition', {
          textDocument: { uri },
          position: { line: Math.max(0, Math.floor(Number(line) || 0)), character: Math.max(0, Math.floor(Number(character) || 0)) },
        });
        if (res) return { mode: 'stdio', locations: Array.isArray(res) ? res : [res] };
      } catch (_) {}
    }
    const lineText = buf.getLineText(line);
    const col = Math.max(0, Math.min(lineText.length, Math.floor(Number(character) || 0)));
    let left = col;
    let right = col;
    while (left > 0 && /[A-Za-z0-9_$]/.test(lineText[left - 1])) left -= 1;
    while (right < lineText.length && /[A-Za-z0-9_$]/.test(lineText[right])) right += 1;
    const ident = lineText.slice(left, right);
    const locations = [];
    if (ident) {
      for (const openBuf of this.buffers.values()) {
        for (const sym of openBuf.symbols || []) {
          if (sym.name === ident) {
            locations.push({
              uri: openBuf.uri,
              range: { start: { line: sym.line, character: 0 }, end: { line: sym.line, character: ident.length } },
            });
          }
        }
      }
    }
    return { mode: 'offline-fallback', locations };
  }

  // summarize all pooled servers, open buffers, error counts, and p95 latency for /doctor or telemetry
  healthSnapshot() {
    const servers = [];
    for (const srv of this.servers.values()) {
      const samples = (this.latenciesByLang.get(srv.lang) || []).slice().sort((a, b) => a - b);
      const p50 = samples.length ? samples[Math.floor(samples.length * 0.5)] : 0;
      const p95 = samples.length ? samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.95))] : 0;
      servers.push({
        lang: srv.lang,
        command: srv.command,
        status: srv.status,
        pid: srv.pid,
        requests: srv.requests,
        responses: srv.responses,
        errors: srv.errors,
        p50Ms: p50,
        p95Ms: p95,
        lastError: srv.lastError,
      });
    }
    let errorCount = 0;
    let warningCount = 0;
    for (const diags of this.diagnosticsByUri.values()) {
      for (let i = 0; i < diags.length; i++) {
        if (diags[i] && diags[i].severity === 1) errorCount += 1;
        else if (diags[i] && diags[i].severity === 2) warningCount += 1;
      }
    }
    return {
      workspaceRoot: this.workspaceRoot,
      openBuffers: this.buffers.size,
      pendingRequests: this.pending.size,
      diagnosticErrors: errorCount,
      diagnosticWarnings: warningCount,
      servers,
    };
  }
}

module.exports = {
  LspMultiplexer,
  JsonRpcStreamFramer,
  LspDocumentBuffer,
  DEFAULT_LSP_PROFILES,
  LANG_ALIASES,
  EXT_TO_LANG,
  manualPathToFileUri,
  manualFileUriToPath,
  analyzeBufferOffline,
};
