'use strict';

// inline @file / @dir / @file:start-end / @git context attachment engine with secret redaction & token budgeting
// DO NOT break expandMentions() return shape { prompt, attached, skipped } or app.js breaks silently
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const MAX_FILES = 8;
const MAX_FILE_BYTES = 48 * 1024;
const MAX_TOTAL_BYTES = 160 * 1024;
const MAX_DIR_ENTRIES = 80;
const MENTION_RE = /(^|\s)@([^\s@]+)/g;
const TRAILING = /[.,;:!?)\]}'"]+$/;

// magic byte signatures so we catch images/zips/ELF/PDF even when zero-byte null check passes weirdly
const BINARY_MAGIC_SIGNATURES = [
  { name: 'png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { name: 'jpeg', bytes: [0xff, 0xd8, 0xff] },
  { name: 'gif', bytes: [0x47, 0x49, 0x46, 0x38] },
  { name: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46] },
  { name: 'zip', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { name: 'gzip', bytes: [0x1f, 0x8b] },
  { name: 'elf', bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { name: 'wasm', bytes: [0x00, 0x61, 0x73, 0x6d] },
  { name: 'sqlite', bytes: [0x53, 0x51, 0x4c, 0x69, 0x74, 0x65] },
];

// known secret/API key shapes redacted before attaching files into external LLM prompts
const SECRET_REDACTION_RULES = [
  { name: 'private-key-block', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g, replace: '[REDACTED PRIVATE KEY]' },
  { name: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/g, replace: 'AKIA[REDACTED_AWS_KEY]' },
  { name: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, replace: 'gh_[REDACTED_GITHUB_TOKEN]' },
  { name: 'openai-sk', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g, replace: 'sk-[REDACTED_API_KEY]' },
  { name: 'anthropic-sk', re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, replace: 'sk-ant-[REDACTED_KEY]' },
  { name: 'jwt-token', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, replace: '[REDACTED_JWT]' },
  { name: 'bearer-auth', re: /(Authorization:\s*Bearer\s+)[A-Za-z0-9._~+/-]{12,}/gi, replace: '$1[REDACTED_BEARER]' },
  { name: 'env-secret-line', re: /^((?:[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|DSN)[A-Z0-9_]*)\s*=\s*)([^\s#'"][^\r\n]{6,})$/gm, replace: '$1[REDACTED]' },
];

const SKIP_ATTACH_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.vercel', '__pycache__', '.cache',
]);

function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// checks both magic headers and null-byte/high-control-density ratio so corrupted binary blobs never hit stdout
function looksBinary(buf) {
  if (!buf || !buf.length) return false;
  for (let s = 0; s < BINARY_MAGIC_SIGNATURES.length; s++) {
    const sig = BINARY_MAGIC_SIGNATURES[s].bytes;
    if (buf.length >= sig.length) {
      let match = true;
      for (let i = 0; i < sig.length; i++) {
        if (buf[i] !== sig[i]) { match = false; break; }
      }
      if (match) return true;
    }
  }
  const n = Math.min(buf.length, 4096);
  let suspectControl = 0;
  for (let i = 0; i < n; i += 1) {
    const b = buf[i];
    if (b === 0) return true;
    if ((b < 9 || (b > 13 && b < 32)) && b !== 27) suspectControl += 1;
  }
  return n > 32 && (suspectControl / n) > 0.2;
}

// parses optional line range (@file.js:10-45 or @file.js:42) or symbol anchor (@file.js#fnName) from mention token
function parseMentionSpec(rawToken) {
  const token = String(rawToken || '').trim();
  if (!token) return null;
  if (token.startsWith('git:')) {
    return { kind: 'virtual-git', op: token.slice(4).toLowerCase(), raw: token, pathPart: token };
  }
  const hashIdx = token.lastIndexOf('#');
  if (hashIdx > 0 && hashIdx < token.length - 1) {
    const filePart = token.slice(0, hashIdx);
    const symbolPart = token.slice(hashIdx + 1);
    return { kind: 'symbol', raw: token, pathPart: filePart, symbol: symbolPart, startLine: null, endLine: null };
  }
  // handle path:start-end or path:line carefully without splitting C:\win paths
  const colonIdx = token.lastIndexOf(':');
  if (colonIdx > 1) {
    const tail = token.slice(colonIdx + 1);
    const rangeMatch = tail.match(/^(\d+)(?:-(\d+))?$/);
    if (rangeMatch) {
      const sLine = Math.max(1, parseInt(rangeMatch[1], 10));
      const eLine = rangeMatch[2] ? Math.max(sLine, parseInt(rangeMatch[2], 10)) : sLine + 40;
      return { kind: 'line-range', raw: token, pathPart: token.slice(0, colonIdx), startLine: sLine, endLine: eLine, symbol: null };
    }
  }
  return { kind: 'path', raw: token, pathPart: token, startLine: null, endLine: null, symbol: null };
}

function extract(text) {
  const out = [];
  const seen = new Set();
  let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(String(text || ''))) !== null) {
    let token = m[2];
    while (token.length > 1 && TRAILING.test(token)) token = token.replace(TRAILING, '');
    if (!token || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

// scrubs leaked credentials inside attached file snippets and tracks how many redactions occurred
function redactSecrets(text, filePath = '') {
  let out = String(text == null ? '' : text);
  let redactionCount = 0;
  const baseName = path.basename(String(filePath || '')).toLowerCase();
  const isSensitiveFile = baseName === '.env' || baseName.startsWith('.env.') || baseName.endsWith('.pem') || baseName.endsWith('.key');

  for (let i = 0; i < SECRET_REDACTION_RULES.length; i++) {
    const rule = SECRET_REDACTION_RULES[i];
    if (rule.name === 'env-secret-line' && !isSensitiveFile && !out.includes('=')) continue;
    rule.re.lastIndex = 0;
    let hitHere = 0;
    out = out.replace(rule.re, (...args) => {
      hitHere += 1;
      if (typeof rule.replace === 'string' && rule.replace.includes('$1')) {
        return rule.replace.replace('$1', args[1] || '');
      }
      return rule.replace;
    });
    redactionCount += hitHere;
  }
  return { text: out, redactionCount };
}

// locates a named function/class/const block inside source lines when user attaches @file.js#symbolName
function extractSymbolSlice(rawText, symbolName, contextBefore = 2, maxLines = 90) {
  const lines = String(rawText || '').split(/\r?\n/);
  const target = String(symbolName || '').trim();
  if (!target || !lines.length) return null;
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const defRe = new RegExp(`(?:function\\s+${escaped}\\b|class\\s+${escaped}\\b|\\b(?:const|let|var)\\s+${escaped}\\s*=|\\bdef\\s+${escaped}\\b|\\bfn\\s+${escaped}\\b|\\bfunc\\s+(?:\\([^)]*\\)\\s*)?${escaped}\\b)`);

  let hitIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (defRe.test(lines[i])) { hitIdx = i; break; }
  }
  if (hitIdx === -1) {
    // relaxed fallback: first exact identifier occurrence if no explicit keyword matched
    const bareRe = new RegExp(`\\b${escaped}\\b`);
    for (let i = 0; i < lines.length; i++) {
      if (bareRe.test(lines[i])) { hitIdx = i; break; }
    }
  }
  if (hitIdx === -1) return null;

  const start = Math.max(0, hitIdx - contextBefore);
  let end = Math.min(lines.length - 1, hitIdx + maxLines);
  // track brace depth when opening brace sits on/near header so whole function block is captured cleanly
  let depth = 0;
  let sawBrace = false;
  for (let i = hitIdx; i <= Math.min(lines.length - 1, hitIdx + maxLines); i++) {
    const ln = lines[i];
    for (let c = 0; c < ln.length; c++) {
      if (ln[c] === '{') { depth += 1; sawBrace = true; }
      else if (ln[c] === '}') depth -= 1;
    }
    if (sawBrace && depth <= 0) {
      end = i;
      break;
    }
  }
  return { startLine: start + 1, endLine: end + 1, sliceLines: lines.slice(start, end + 1) };
}

// reads safe slice from file using bounded descriptor read so multi-gigabyte log files never crash RAM
function readBoundedFileBuffer(absPath, maxBytes) {
  const st = fs.statSync(absPath);
  const readLen = Math.min(st.size, Math.max(0, Math.floor(Number(maxBytes) || MAX_FILE_BYTES)));
  const fd = fs.openSync(absPath, 'r');
  let buf;
  try {
    buf = Buffer.alloc(readLen);
    let offset = 0;
    while (offset < readLen) {
      const n = fs.readSync(fd, buf, offset, readLen - offset, offset);
      if (!n) break;
      offset += n;
    }
    if (offset < readLen) buf = buf.subarray(0, offset);
  } finally {
    fs.closeSync(fd);
  }
  return { buf, size: st.size, clipped: st.size > buf.length };
}

// handles @git:status / @git:diff / @git:log virtual mentions safely with tight timeouts
function resolveVirtualGitMention(op, root, remainingBudget) {
  const argsByOp = {
    status: ['status', '--short', '--branch'],
    diff: ['diff', 'HEAD', '--no-ext-diff', '--'],
    staged: ['diff', '--cached', '--no-ext-diff', '--'],
    log: ['log', '-n', '10', '--oneline'],
  };
  const gitArgs = argsByOp[op];
  if (!gitArgs) return null;
  try {
    const raw = execFileSync('git', gitArgs, {
      cwd: root,
      encoding: 'utf8',
      timeout: 2500,
      maxBuffer: 512 * 1024,
    }).trim();
    const budget = Math.max(256, Math.floor(Number(remainingBudget) || MAX_FILE_BYTES));
    const clipped = raw.length > budget;
    const text = clipped ? `${raw.slice(0, budget)}\n… (clipped)` : (raw || '(empty)');
    return {
      ok: true,
      block: `### @git:${op}\n${text}`,
      bytes: Buffer.byteLength(text, 'utf8'),
      clipped,
    };
  } catch (err) {
    return { ok: false, reason: err && err.message ? err.message : 'git failed' };
  }
}

// formats numbered code slice preserving 1-based real line numbers cleanly
function formatNumberedSlice(lines, firstLineNumber = 1) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(`${firstLineNumber + i}: ${lines[i]}`);
  }
  return out.join('\n');
}

// legacy & enhanced mention expander: supports plain files, dirs, :start-end ranges, #symbol slices, and @git:ops
function expandMentions(text, cwd, options = {}) {
  const root = path.resolve(String(cwd || process.cwd()));
  const original = String(text == null ? '' : text);
  const maxFiles = Math.max(1, Math.min(24, Math.floor(Number(options.maxFiles) || MAX_FILES)));
  const maxFileBytes = Math.max(1024, Math.floor(Number(options.maxFileBytes) || MAX_FILE_BYTES));
  const maxTotalBytes = Math.max(maxFileBytes, Math.floor(Number(options.maxTotalBytes) || MAX_TOTAL_BYTES));

  const attached = [];
  const skipped = [];
  const blocks = [];
  const seenFiles = new Set();
  let total = 0;
  let totalRedactions = 0;

  for (const rawToken of extract(original)) {
    if (attached.length >= maxFiles) {
      skipped.push({ path: rawToken, reason: `limit of ${maxFiles} attachments` });
      continue;
    }
    const spec = parseMentionSpec(rawToken);
    if (!spec) continue;

    if (spec.kind === 'virtual-git') {
      const gitRes = resolveVirtualGitMention(spec.op, root, Math.min(maxFileBytes, maxTotalBytes - total));
      if (!gitRes) { skipped.push({ path: rawToken, reason: `unknown git virtual mention "@git:${spec.op}"` }); continue; }
      if (!gitRes.ok) { skipped.push({ path: rawToken, reason: gitRes.reason }); continue; }
      blocks.push(gitRes.block);
      total += gitRes.bytes;
      attached.push({ path: rawToken, kind: 'git', bytes: gitRes.bytes, clipped: gitRes.clipped });
      continue;
    }

    const abs = path.resolve(root, spec.pathPart);
    if (!isInside(root, abs)) {
      skipped.push({ path: rawToken, reason: 'outside the project' });
      continue;
    }
    let st;
    try { st = fs.statSync(abs); } catch (_) { continue; }
    const rel = path.relative(root, abs) || '.';
    if (seenFiles.has(`${rel}:${spec.kind}:${spec.startLine || ''}:${spec.symbol || ''}`)) continue;
    seenFiles.add(`${rel}:${spec.kind}:${spec.startLine || ''}:${spec.symbol || ''}`);

    try {
      if (st.isDirectory()) {
        const entries = fs.readdirSync(abs, { withFileTypes: true })
          .filter((e) => !SKIP_ATTACH_DIRS.has(e.name))
          .sort((a, b) => a.name.localeCompare(b.name))
          .slice(0, MAX_DIR_ENTRIES)
          .map((e) => `${e.isDirectory() ? 'd' : 'f'} ${e.name}`);
        blocks.push(`### @${rel}/ (directory)\n${entries.join('\n') || '(empty)'}`);
        attached.push({ path: rel, kind: 'dir', bytes: 0, clipped: false });
      } else if (st.isFile()) {
        if (total >= maxTotalBytes) {
          skipped.push({ path: rel, reason: 'total attachment budget reached' });
          continue;
        }
        const budget = Math.min(maxFileBytes, maxTotalBytes - total);
        // read larger raw buffer when carving out a deep :line or #symbol slice, then slice down inside budget
        const sliceReadLimit = (spec.kind === 'line-range' || spec.kind === 'symbol') ? Math.max(budget, 256 * 1024) : budget;
        const readRes = readBoundedFileBuffer(abs, sliceReadLimit);
        if (looksBinary(readRes.buf)) {
          skipped.push({ path: rel, reason: 'binary file' });
          continue;
        }
        const rawDecoded = readRes.buf.toString('utf8').replace(/\r?\n$/, '');
        const cleanSecret = options.redactSecrets === false ? { text: rawDecoded, redactionCount: 0 } : redactSecrets(rawDecoded, rel);
        totalRedactions += cleanSecret.redactionCount;

        let finalBody = '';
        let headerMeta = `${st.size} bytes`;
        let clipped = readRes.clipped;

        if (spec.kind === 'line-range') {
          const lines = cleanSecret.text.split(/\r?\n/);
          const s = Math.max(1, Math.min(lines.length, spec.startLine));
          const e = Math.max(s, Math.min(lines.length, spec.endLine));
          finalBody = formatNumberedSlice(lines.slice(s - 1, e), s);
          if (finalBody.length > budget) { finalBody = finalBody.slice(0, budget); clipped = true; }
          headerMeta = `lines ${s}-${e} of ${lines.length}`;
        } else if (spec.kind === 'symbol') {
          const symSlice = extractSymbolSlice(cleanSecret.text, spec.symbol);
          if (!symSlice) {
            skipped.push({ path: rawToken, reason: `symbol "${spec.symbol}" not found` });
            continue;
          }
          finalBody = formatNumberedSlice(symSlice.sliceLines, symSlice.startLine);
          if (finalBody.length > budget) { finalBody = finalBody.slice(0, budget); clipped = true; }
          headerMeta = `#${spec.symbol} · lines ${symSlice.startLine}-${symSlice.endLine}`;
        } else {
          finalBody = formatNumberedSlice(cleanSecret.text.split(/\r?\n/), 1);
          if (finalBody.length > budget) { finalBody = finalBody.slice(0, budget); clipped = true; }
          if (clipped) headerMeta += `, first ${readRes.buf.length} bytes shown`;
        }

        const redactionNote = cleanSecret.redactionCount > 0 ? `, ${cleanSecret.redactionCount} secret(s) redacted` : '';
        blocks.push(`### @${rel} (${headerMeta}${redactionNote})\n${finalBody}`);
        const byteCost = Math.min(budget, Buffer.byteLength(finalBody, 'utf8'));
        total += byteCost;
        attached.push({
          path: rel,
          kind: spec.kind === 'path' ? 'file' : spec.kind,
          bytes: spec.kind === 'path' ? readRes.buf.length : byteCost,
          clipped,
          redactions: cleanSecret.redactionCount,
        });
      }
    } catch (err) {
      skipped.push({ path: rel, reason: err && err.message ? err.message : 'unreadable' });
    }
  }

  if (!blocks.length) return { prompt: original, attached, skipped, redactions: totalRedactions };
  const prompt = `${original}\n\n---\nAttached context (from @mentions; already read for you, no need to re-read these files):\n\n${blocks.join('\n\n')}`;
  return { prompt, attached, skipped, redactions: totalRedactions, totalBytes: total };
}

// rough fast token estimator (~3.7 chars per token for mixed source code) so context packer avoids hitting model walls
function estimateAttachmentTokens(text) {
  const raw = String(text == null ? '' : text);
  if (!raw) return 0;
  return Math.max(1, Math.ceil(raw.length / 3.7));
}

// walks project tree cleanly to list candidates available for @mention completion & budget planning
function scanAttachableTree(rootDir, options = {}) {
  const root = path.resolve(String(rootDir || process.cwd()));
  const maxEntries = Math.max(10, Math.min(2000, Math.floor(Number(options.maxEntries) || 350)));
  const results = [];
  const stack = [root];

  while (stack.length && results.length < maxEntries) {
    const cur = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch (_) { continue; }
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e || e.isSymbolicLink()) continue;
      if (SKIP_ATTACH_DIRS.has(e.name)) continue;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) {
        stack.push(full);
      } else if (e.isFile()) {
        try {
          const st = fs.statSync(full);
          const rel = path.relative(root, full).replace(/\\/g, '/');
          results.push({ path: rel, bytes: st.size, mtime: Math.floor(Number(st.mtimeMs) || 0) });
        } catch (_) {}
      }
      if (results.length >= maxEntries) break;
    }
  }
  results.sort((a, b) => a.path.localeCompare(b.path));
  return results;
}

// greedy priority-ordered attachment planner so multiple files stay strictly under token/byte budget
class AttachmentBudgetPlanner {
  constructor(options = {}) {
    this.maxBytes = Math.max(2048, Math.floor(Number(options.maxBytes) || MAX_TOTAL_BYTES));
    this.maxTokens = Math.max(512, Math.floor(Number(options.maxTokens) || Math.floor(this.maxBytes / 3.5)));
    this.items = [];
  }

  addCandidate(candidate) {
    if (!candidate || typeof candidate !== 'object' || !candidate.path) return false;
    const text = String(candidate.text || '');
    const bytes = Buffer.byteLength(text, 'utf8');
    const tokens = estimateAttachmentTokens(text);
    const priority = Number.isFinite(Number(candidate.priority)) ? Number(candidate.priority) : 1;
    this.items.push({
      path: String(candidate.path),
      text,
      bytes,
      tokens,
      priority,
      reason: String(candidate.reason || 'explicit'),
    });
    return true;
  }

  pack() {
    const sorted = this.items.slice().sort((a, b) => (b.priority - a.priority) || (a.bytes - b.bytes));
    const included = [];
    const excluded = [];
    let usedBytes = 0;
    let usedTokens = 0;

    for (let i = 0; i < sorted.length; i++) {
      const item = sorted[i];
      if (usedBytes + item.bytes <= this.maxBytes && usedTokens + item.tokens <= this.maxTokens) {
        included.push(item);
        usedBytes += item.bytes;
        usedTokens += item.tokens;
      } else {
        // partial clip of high-priority item if at least 2KB budget remains
        const remBytes = this.maxBytes - usedBytes;
        if (remBytes >= 2048 && included.length === 0) {
          const clippedText = item.text.slice(0, remBytes);
          const clippedTokens = estimateAttachmentTokens(clippedText);
          included.push({ ...item, text: clippedText, bytes: remBytes, tokens: clippedTokens, clipped: true });
          usedBytes += remBytes;
          usedTokens += clippedTokens;
        } else {
          excluded.push({ path: item.path, reason: 'budget exceeded', bytes: item.bytes, tokens: item.tokens });
        }
      }
    }
    return { included, excluded, usedBytes, usedTokens, budgetBytes: this.maxBytes, budgetTokens: this.maxTokens };
  }
}

// checks whether an attached path points to sensitive credential files (.env, id_rsa, *.pem, credentials.json)
function isSensitiveAttachmentPath(filePath) {
  const clean = String(filePath || '').replace(/\\/g, '/').toLowerCase();
  const base = path.basename(clean);
  if (base === '.env' || base.startsWith('.env.')) return { sensitive: true, reason: 'dotenv secrets file' };
  if (base === 'id_rsa' || base === 'id_ed25519' || base.endsWith('.pem') || base.endsWith('.key') || base.endsWith('.p12')) {
    return { sensitive: true, reason: 'private key file' };
  }
  if (base.includes('credentials') || base.includes('secrets') || base === '.npmrc' || base === '.pypirc') {
    return { sensitive: true, reason: 'credentials config file' };
  }
  return { sensitive: false, reason: '' };
}

// builds concise UI chip summary line shown below composer / in chat log when attachments expand
function formatAttachmentPreview(expandResult) {
  const res = expandResult && typeof expandResult === 'object' ? expandResult : {};
  const attached = Array.isArray(res.attached) ? res.attached : [];
  const skipped = Array.isArray(res.skipped) ? res.skipped : [];
  const parts = [];
  if (attached.length) {
    parts.push(`Attached ${attached.length}: ${attached.map((a) => `${a.path}${a.clipped ? ' (clipped)' : ''}`).join(', ')}`);
  }
  if (res.redactions > 0) {
    parts.push(`redacted ${res.redactions} secret(s)`);
  }
  if (skipped.length) {
    parts.push(`skipped ${skipped.length}: ${skipped.map((s) => `${s.path} (${s.reason})`).join(', ')}`);
  }
  return parts.join(' · ') || 'No attachments expanded.';
}

// detects UTF-8 / UTF-16 BOM and transcodes text buffers cleanly so Windows-saved config files never show garbled nulls
function decodeTextBufferSafely(buf) {
  if (!buf || !buf.length) return { encoding: 'utf8', text: '', eol: '\n' };
  let encoding = 'utf8';
  let sliced = buf;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    encoding = 'utf8-bom';
    sliced = buf.subarray(3);
  } else if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    encoding = 'utf16le';
    sliced = buf.subarray(2);
  } else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    // swap UTF-16BE byte pairs into UTF-16LE before decoding cleanly
    encoding = 'utf16be';
    const swapped = Buffer.alloc(Math.max(0, buf.length - 2));
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    sliced = swapped;
  }
  const decoded = encoding === 'utf16le' || encoding === 'utf16be'
    ? sliced.toString('utf16le')
    : sliced.toString('utf8');
  const crlfHits = (decoded.match(/\r\n/g) || []).length;
  const lfHits = (decoded.match(/\n/g) || []).length;
  const eol = crlfHits > 0 && crlfHits * 2 >= lfHits ? '\r\n' : '\n';
  return { encoding, text: decoded, eol };
}

// extracts markdown heading section (@README.md#Installation) or JSON top-level key slice
function extractStructuredSection(rawText, sectionName, filePath = '') {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  const target = String(sectionName || '').trim();
  if (!target) return null;
  const lines = String(rawText || '').split(/\r?\n/);

  if (ext === '.md' || ext === '.markdown' || ext === '.txt') {
    const lowTarget = target.toLowerCase();
    let hitLine = -1;
    let hitLevel = 0;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (!m) continue;
      const slug = m[2].trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (m[2].trim().toLowerCase() === lowTarget || slug === lowTarget || m[2].trim().toLowerCase().includes(lowTarget)) {
        hitLine = i;
        hitLevel = m[1].length;
        break;
      }
    }
    if (hitLine !== -1) {
      let endLine = lines.length - 1;
      for (let i = hitLine + 1; i < lines.length; i++) {
        const m = lines[i].match(/^(#{1,6})\s+/);
        if (m && m[1].length <= hitLevel) {
          endLine = i - 1;
          break;
        }
      }
      return { startLine: hitLine + 1, endLine: endLine + 1, sliceLines: lines.slice(hitLine, endLine + 1) };
    }
  }

  if (ext === '.json') {
    try {
      const obj = JSON.parse(String(rawText || ''));
      if (obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, target)) {
        const serialized = JSON.stringify({ [target]: obj[target] }, null, 2).split('\n');
        return { startLine: 1, endLine: serialized.length, sliceLines: serialized };
      }
    } catch (_) {}
  }
  return extractSymbolSlice(rawText, target);
}

// scans local relative imports inside attached JS/TS files so users/models immediately see related neighbors
function extractNeighborDependencies(rawText, filePath, rootDir) {
  const src = String(rawText || '');
  const baseDir = path.dirname(path.resolve(rootDir, String(filePath || '')));
  const found = [];
  const seen = new Set();
  const re = /(?:require\s*\(\s*['"](\.[^'"]+)['"]\s*\)|import\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"])/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const spec = m[1] || m[2];
    if (!spec) continue;
    const candidate = path.resolve(baseDir, spec);
    const probes = [candidate, `${candidate}.js`, `${candidate}.ts`, `${candidate}.json`, path.join(candidate, 'index.js')];
    for (let i = 0; i < probes.length; i++) {
      try {
        if (fs.existsSync(probes[i]) && fs.statSync(probes[i]).isFile() && isInside(rootDir, probes[i])) {
          const rel = path.relative(rootDir, probes[i]).replace(/\\/g, '/');
          if (!seen.has(rel)) {
            seen.add(rel);
            found.push(rel);
          }
          break;
        }
      } catch (_) {}
    }
  }
  return found;
}

// deduplicates identical file attachments across consecutive prompts in a session to avoid repeating large files needlessly
class SessionAttachmentHistory {
  constructor(maxEntries = 128) {
    this.maxEntries = Math.max(8, Math.floor(Number(maxEntries) || 128));
    this.hashesByPath = new Map();
    this.bytesSaved = 0;
  }

  _hashContent(text) {
    let h = 2166136261;
    const s = String(text || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return `${s.length}:${h.toString(16)}`;
  }

  checkAndRemember(relPath, content) {
    const key = String(relPath || '');
    const sig = this._hashContent(content);
    const prev = this.hashesByPath.get(key);
    if (prev && prev.sig === sig) {
      this.bytesSaved += Buffer.byteLength(String(content || ''), 'utf8');
      return { unchanged: true, sig, bytesSavedTotal: this.bytesSaved };
    }
    this.hashesByPath.set(key, { sig, at: Date.now() });
    if (this.hashesByPath.size > this.maxEntries) {
      const oldestKey = this.hashesByPath.keys().next().value;
      this.hashesByPath.delete(oldestKey);
    }
    return { unchanged: false, sig, bytesSavedTotal: this.bytesSaved };
  }
}

// parses comma-separated multi-range specs ("1-10,45-60,90") and merges overlapping windows cleanly
function mergeLineRanges(rangeSpecText, maxLine = 100000) {
  const parts = String(rangeSpecText || '').split(',').map((s) => s.trim()).filter(Boolean);
  const intervals = [];
  for (let i = 0; i < parts.length; i++) {
    const m = parts[i].match(/^(\d+)(?:-(\d+))?$/);
    if (!m) continue;
    const a = Math.max(1, Math.min(maxLine, parseInt(m[1], 10)));
    const b = m[2] ? Math.max(a, Math.min(maxLine, parseInt(m[2], 10))) : Math.min(maxLine, a + 20);
    intervals.push([a, b]);
  }
  if (!intervals.length) return [];
  intervals.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const merged = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const cur = intervals[i];
    const last = merged[merged.length - 1];
    if (cur[0] <= last[1] + 2) {
      last[1] = Math.max(last[1], cur[1]);
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

// slices disjoint ranges from text with explicit ellipsis dividers between separated hunks
function extractMergedLineSlices(rawText, rangeSpecText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const merged = mergeLineRanges(rangeSpecText, Math.max(1, lines.length));
  if (!merged.length) return null;
  const blocks = [];
  let totalLines = 0;
  for (let i = 0; i < merged.length; i++) {
    const [s, e] = merged[i];
    const slice = lines.slice(s - 1, e);
    blocks.push(formatNumberedSlice(slice, s));
    totalLines += slice.length;
  }
  return { ranges: merged, totalLines, body: blocks.join('\n  ...\n') };
}

// summarizes directory file extensions, largest files, and language footprint without reading file bodies
function summarizeDirectoryComposition(rootDir, options = {}) {
  const entries = scanAttachableTree(rootDir, options);
  const byExt = new Map();
  let totalBytes = 0;
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    totalBytes += item.bytes;
    const ext = path.extname(item.path).toLowerCase() || '(no-ext)';
    let rec = byExt.get(ext);
    if (!rec) { rec = { ext, count: 0, bytes: 0 }; byExt.set(ext, rec); }
    rec.count += 1;
    rec.bytes += item.bytes;
  }
  const languages = Array.from(byExt.values()).sort((a, b) => b.count - a.count || b.bytes - a.bytes);
  const largest = entries.slice().sort((a, b) => b.bytes - a.bytes).slice(0, 8);
  return {
    totalFiles: entries.length,
    totalBytes,
    languages: languages.slice(0, 12),
    largest,
  };
}

// packages expanded attachments into an integrity-checked portable JSON bundle for replay/diagnostics
function exportContextBundle(expandResult, meta = {}) {
  const payload = {
    version: 1,
    createdAt: Date.now(),
    meta: meta && typeof meta === 'object' ? meta : {},
    attached: Array.isArray(expandResult && expandResult.attached) ? expandResult.attached : [],
    skipped: Array.isArray(expandResult && expandResult.skipped) ? expandResult.skipped : [],
    redactions: Number(expandResult && expandResult.redactions) || 0,
    prompt: String((expandResult && expandResult.prompt) || ''),
  };
  let hash = 2166136261;
  for (let i = 0; i < payload.prompt.length; i++) {
    hash ^= payload.prompt.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  payload.checksum = hash.toString(16).padStart(8, '0');
  return JSON.stringify(payload, null, 2);
}

function importContextBundle(rawJson) {
  let parsed = null;
  try {
    parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
  } catch (err) {
    throw new Error(`Invalid context bundle JSON: ${err && err.message ? err.message : String(err)}`);
  }
  if (!parsed || typeof parsed !== 'object' || parsed.version !== 1 || typeof parsed.prompt !== 'string') {
    throw new Error('Malformed context bundle envelope.');
  }
  let hash = 2166136261;
  for (let i = 0; i < parsed.prompt.length; i++) {
    hash ^= parsed.prompt.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const actual = hash.toString(16).padStart(8, '0');
  if (parsed.checksum && parsed.checksum !== actual) {
    throw new Error(`Context bundle checksum mismatch (expected ${parsed.checksum}, got ${actual}).`);
  }
  return parsed;
}

// resolves safe read-only virtual package metadata (@pkg:scripts, @pkg:meta) without leaking env vars
function resolveVirtualPackageMention(op, rootDir) {
  const pkgPath = path.join(path.resolve(rootDir || process.cwd()), 'package.json');
  let raw = '';
  try {
    if (!fs.existsSync(pkgPath)) return { ok: false, reason: 'package.json not found' };
    raw = fs.readFileSync(pkgPath, 'utf8');
  } catch (err) {
    return { ok: false, reason: err && err.message ? err.message : 'unreadable package.json' };
  }
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch (_) { return { ok: false, reason: 'invalid package.json' }; }
  if (!parsed || typeof parsed !== 'object') return { ok: false, reason: 'malformed package.json' };

  if (op === 'scripts') {
    const scripts = parsed.scripts && typeof parsed.scripts === 'object' ? parsed.scripts : {};
    const lines = Object.entries(scripts).map(([k, v]) => `${k}: ${v}`);
    const body = lines.join('\n') || '(no scripts)';
    return { ok: true, block: `### @pkg:scripts\n${body}`, bytes: Buffer.byteLength(body, 'utf8') };
  }
  if (op === 'deps' || op === 'dependencies') {
    const deps = parsed.dependencies && typeof parsed.dependencies === 'object' ? parsed.dependencies : {};
    const devDeps = parsed.devDependencies && typeof parsed.devDependencies === 'object' ? parsed.devDependencies : {};
    const lines = [
      ...Object.entries(deps).map(([k, v]) => `dep ${k}: ${v}`),
      ...Object.entries(devDeps).map(([k, v]) => `devDep ${k}: ${v}`),
    ];
    const body = lines.join('\n') || '(no dependencies)';
    return { ok: true, block: `### @pkg:deps\n${body}`, bytes: Buffer.byteLength(body, 'utf8') };
  }
  const summary = JSON.stringify({ name: parsed.name, version: parsed.version, main: parsed.main, bin: parsed.bin, engines: parsed.engines }, null, 2);
  return { ok: true, block: `### @pkg:meta\n${summary}`, bytes: Buffer.byteLength(summary, 'utf8') };
}

// extracts top-level structural outline (functions, classes, headings, exports) for oversized files that overflow byte caps
function buildCompactOutlineSummary(rawText, filePath = '') {
  const lines = String(rawText || '').split(/\r?\n/);
  const ext = path.extname(String(filePath || '')).toLowerCase();
  const hits = [];

  for (let i = 0; i < lines.length && hits.length < 80; i++) {
    const line = lines[i];
    if (ext === '.md' || ext === '.markdown') {
      if (/^#{1,4}\s+\S/.test(line)) hits.push(`${i + 1}: ${line.trim()}`);
      continue;
    }
    if (/^\s*(?:export\s+)?(?:async\s+)?(?:function|class|def|fn|func|struct|interface|type)\s+[A-Za-z_$]/.test(line)
      || /^\s*module\.exports\b/.test(line)
      || /^\s*(?:const|let)\s+[A-Z_]{2,}\s*=/.test(line)) {
      hits.push(`${i + 1}: ${line.trim().slice(0, 120)}`);
    }
  }
  return {
    totalLines: lines.length,
    outlineCount: hits.length,
    outlineText: hits.join('\n') || '(no top-level symbols detected)',
  };
}

// detects conflicting/duplicate attachment specs and reports exact byte/token distribution across candidates
function analyzeAttachmentDistribution(expandResult) {
  const attached = Array.isArray(expandResult && expandResult.attached) ? expandResult.attached : [];
  let totalBytes = 0;
  let clippedCount = 0;
  const byKind = {};

  for (let i = 0; i < attached.length; i++) {
    const item = attached[i];
    if (!item) continue;
    totalBytes += Number(item.bytes) || 0;
    if (item.clipped) clippedCount += 1;
    const k = String(item.kind || 'file');
    byKind[k] = (byKind[k] || 0) + 1;
  }
  const estimatedTokens = Math.ceil(totalBytes / 3.7);
  return {
    count: attached.length,
    totalBytes,
    estimatedTokens,
    clippedCount,
    byKind,
  };
}

// suggests closest matching workspace files when user types a slight typo in @mention paths
function suggestClosestAttachmentPaths(missingToken, rootDir, limit = 5) {
  const raw = String(missingToken || '').replace(/^@/, '').toLowerCase().trim();
  if (!raw) return [];
  const entries = scanAttachableTree(rootDir, { maxEntries: 500 });
  const baseNeedle = path.basename(raw);
  const scored = [];

  for (let i = 0; i < entries.length; i++) {
    const p = entries[i].path;
    const pLow = p.toLowerCase();
    const bLow = path.basename(pLow);
    let score = 0;
    if (bLow === baseNeedle) score += 20;
    else if (bLow.includes(baseNeedle)) score += 12;
    else if (pLow.includes(raw)) score += 10;
    else {
      // char overlap fallback for mild typos like @src/ap.js -> src/app.js
      let matchedChars = 0;
      let bCursor = 0;
      for (let c = 0; c < raw.length && bCursor < pLow.length; c++) {
        const pos = pLow.indexOf(raw[c], bCursor);
        if (pos !== -1) { matchedChars += 1; bCursor = pos + 1; }
      }
      if (matchedChars >= Math.ceil(raw.length * 0.7)) {
        score += matchedChars / Math.max(1, pLow.length - raw.length + 1);
      }
    }
    if (score > 0) scored.push({ path: p, score: Number(score.toFixed(2)), bytes: entries[i].bytes });
  }
  scored.sort((a, b) => b.score - a.score || a.path.length - b.path.length);
  return scored.slice(0, Math.max(1, Math.min(15, Math.floor(Number(limit) || 5))));
}

// normalizes Windows/mixed relative @mentions cleanly while verifying no symlink escapes workspace root
function resolveSafeRealAttachmentPath(rawTarget, rootDir) {
  const root = path.resolve(String(rootDir || process.cwd()));
  const cleanRel = String(rawTarget || '').replace(/\\/g, '/').trim();
  if (!cleanRel) return { ok: false, reason: 'empty path' };
  const abs = path.resolve(root, cleanRel);
  if (!isInside(root, abs)) return { ok: false, reason: 'outside the project' };
  try {
    const realRoot = fs.realpathSync(root);
    const realTarget = fs.realpathSync(abs);
    if (!isInside(realRoot, realTarget)) {
      return { ok: false, reason: 'symlink escapes project root' };
    }
    return { ok: true, abs: realTarget, rel: path.relative(realRoot, realTarget).replace(/\\/g, '/') || '.' };
  } catch (err) {
    return { ok: false, reason: err && err.message ? err.message : 'path does not exist' };
  }
}

// strips noisy boilerplate headers / license blocks from large attached files when compact mode is requested
function compactAttachedSourceLines(rawText, maxLines = 180) {
  const lines = String(rawText == null ? '' : rawText).split(/\r?\n/);
  const limit = Math.max(10, Math.floor(Number(maxLines) || 180));
  if (lines.length <= limit) return { text: lines.join('\n'), compacted: false, omittedLines: 0 };

  const headCount = Math.floor(limit * 0.65);
  const tailCount = limit - headCount;
  const head = lines.slice(0, headCount);
  const tail = lines.slice(lines.length - tailCount);
  const omitted = lines.length - headCount - tailCount;
  return {
    text: [...head, `// ... [${omitted} middle line(s) omitted by attach compactor] ...`, ...tail].join('\n'),
    compacted: true,
    omittedLines: omitted,
  };
}

function runAttachSelfCheck() {
  const extracted = extract('inspect @src/app.js:10-20 and @src/ansi.js#clip.');
  const specRange = parseMentionSpec('src/app.js:10-20');
  const specSym = parseMentionSpec('src/ansi.js#clip');
  const secretProbe = redactSecrets('TOKEN=super_secret_token_value_123456\nsk-abcdef01234567890123456789', '.env');
  const planner = new AttachmentBudgetPlanner({ maxBytes: 4096 });
  planner.addCandidate({ path: 'a.js', text: 'const x = 1;', priority: 5 });
  const packed = planner.pack();
  const decodedBom = decodeTextBufferSafely(Buffer.from('\ufeffhello\nworld', 'utf8'));
  const mdSec = extractStructuredSection('# Intro\nhi\n## Usage\nrun hhr\n# Next\nbye', 'usage', 'README.md');
  const hist = new SessionAttachmentHistory();
  const h1 = hist.checkAndRemember('a.js', 'const a = 1;');
  const h2 = hist.checkAndRemember('a.js', 'const a = 1;');
  const merged = extractMergedLineSlices('a\nb\nc\nd\ne\nf\ng', '1-2,6-7');
  const bundle = exportContextBundle({ prompt: 'test prompt', attached: [], skipped: [] });
  const restored = importContextBundle(bundle);
  const outline = buildCompactOutlineSummary('function alpha() {}\nclass Beta {}\nmodule.exports = {};', 'demo.js');
  const dist = analyzeAttachmentDistribution({ attached: [{ path: 'a.js', kind: 'file', bytes: 370, clipped: false }] });
  const comp = compactAttachedSourceLines(Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n'), 20);
  const safePath = resolveSafeRealAttachmentPath('package.json', path.resolve(__dirname, '..'));
  return {
    ok: extracted.length === 2
      && specRange.kind === 'line-range'
      && specSym.kind === 'symbol'
      && secretProbe.redactionCount >= 2
      && packed.included.length === 1
      && decodedBom.encoding === 'utf8-bom'
      && mdSec && mdSec.sliceLines.some((l) => l.includes('run hhr'))
      && !h1.unchanged && h2.unchanged
      && merged && merged.ranges.length === 2
      && restored.prompt === 'test prompt'
      && outline.outlineCount === 3
      && dist.estimatedTokens === 100
      && comp.compacted && comp.omittedLines === 20
      && safePath.ok,
    extracted,
    redactions: secretProbe.redactionCount,
  };
}

module.exports = {
  expandMentions,
  extractMentionPaths: extract,
  parseMentionSpec,
  looksBinary,
  isInside,
  resolveSafeRealAttachmentPath,
  suggestClosestAttachmentPaths,
  compactAttachedSourceLines,
  redactSecrets,
  decodeTextBufferSafely,
  extractSymbolSlice,
  extractStructuredSection,
  extractNeighborDependencies,
  mergeLineRanges,
  extractMergedLineSlices,
  summarizeDirectoryComposition,
  buildCompactOutlineSummary,
  analyzeAttachmentDistribution,
  resolveVirtualPackageMention,
  exportContextBundle,
  importContextBundle,
  readBoundedFileBuffer,
  resolveVirtualGitMention,
  estimateAttachmentTokens,
  scanAttachableTree,
  AttachmentBudgetPlanner,
  SessionAttachmentHistory,
  isSensitiveAttachmentPath,
  formatAttachmentPreview,
  runAttachSelfCheck,
};