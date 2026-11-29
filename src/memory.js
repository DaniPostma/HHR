'use strict';

// memory.js — HHR project memory + repository instructions + light codegraph.
// Zero deps, CommonJS, no timers: every mutation persists synchronously via an
// atomic temp-file rename. Spec: SPEC-161 A6 + SPEC-153 message(3) addendum
// (loadRepoInstructions, heuristic codegraph — NOT tree-sitter/LSP grade).
// loadRepoInstructions returns a STRING for system-prompt injection: repo
// instruction files (AGENTS.md -> CLAUDE.md -> .hhr/rules.md, first existing
// wins, 8KB clip) combined with the package.json "hhr" inline field
// ({instructions, style, constraints}); cached per project root.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VERSION = 1;
// GOAT-2 R5: cap 50 entries per project (memory state is per project root).
const MAX_ENTRIES = 50;
const MAX_TEXT = 4 * 1024;
const MAX_REFS = 16;
const MAX_REF_CHARS = 512;
const MAX_KIND_CHARS = 32;
const KINDS = ['architecture', 'failure', 'solution'];
const RECALL_LIMIT = 20;

// Repository instructions: first existing file wins, clipped to 8KB.
const REPO_INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md', path.join('.hhr', 'rules.md')];
const INSTRUCTIONS_CLIP_BYTES = 8 * 1024;
// Inline instructions from package.json "hhr": {instructions, style, constraints}.
const HHR_FIELD_KEYS = { instructions: 'Instructions', style: 'Style', constraints: 'Constraints' };
const HHR_FIELD_CLIP_BYTES = 2 * 1024;
const PACKAGE_JSON_MAX_BYTES = 1024 * 1024;
// Per-project-root cache; coherence via cheap stat signatures (mtime+size).
const repoInstructionsCache = new Map();
const REPO_CACHE_MAX_ROOTS = 32;

// Code index limits (heuristic scanner, keep it cheap and bounded).
const CODE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py']);
const CODE_MAX_FILES = 2000;
const CODE_MAX_FILE_BYTES = 256 * 1024;
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hhr', 'dist', 'build', 'out', 'coverage',
  'vendor', '__pycache__', '.venv', 'venv', 'data',
]);

function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  // Strip ANSI escapes and control chars except tab/newline/carriage return.
  return value
    .replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '')
    .slice(0, limit);
}

function clipUtf8(text, limit) {
  if (Buffer.byteLength(text, 'utf8') <= limit) return text;
  let end = limit;
  let candidate = text.slice(0, end);
  while (candidate.length > 0 && Buffer.byteLength(candidate, 'utf8') > limit) {
    const over = Buffer.byteLength(candidate, 'utf8') - limit;
    end = Math.max(0, end - over);
    candidate = text.slice(0, end);
  }
  return candidate;
}

function projectHash(projectRoot) {
  return crypto.createHash('sha256').update(projectRoot).digest('hex').slice(0, 12);
}

// Normalize a ref/changed path into a comparable form: relative to the project
// root when it lives inside it, otherwise a posix-style absolute path.
function normalizePathRef(projectRoot, value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let resolved;
  try {
    resolved = path.resolve(projectRoot, value.trim());
  } catch (_err) {
    return null;
  }
  const rel = path.relative(projectRoot, resolved);
  const target = (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) ? rel : resolved;
  return target.split(path.sep).join('/');
}

function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : `e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Stable content hash for dedupe: an identical text (per kind) refreshes the
// existing entry instead of stacking a duplicate.
function hashText(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex').slice(0, 24);
}

// GOAT-2 R5: recall ranking favors verified success (solution) entries over
// failure entries, so known-good approaches outrank known-bad ones at equal
// keyword overlap. Architecture entries stay neutral (weight 1).
const KIND_WEIGHTS = { solution: 1.25, architecture: 1, failure: 0.75 };

function emptyState() {
  return { version: VERSION, entries: [] };
}

function sanitizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = typeof raw.kind === 'string' && raw.kind.trim() ? raw.kind.trim().toLowerCase().slice(0, MAX_KIND_CHARS) : 'architecture';
  const text = cleanText(raw.text, MAX_TEXT);
  if (!text) return null;
  const refs = Array.isArray(raw.refs)
    ? raw.refs.map((r) => (typeof r === 'string' ? r.slice(0, MAX_REF_CHARS) : '')).filter((r) => r).slice(0, MAX_REFS)
    : [];
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 64) : newId(),
    kind,
    text,
    // GOAT-2 R5: legacy entries without a stored hash get one computed on load.
    textHash: typeof raw.textHash === 'string' && raw.textHash ? raw.textHash.slice(0, 24) : hashText(text),
    refs,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
    stale: raw.stale === true,
    invalidatedAt: Number.isFinite(raw.invalidatedAt) ? raw.invalidatedAt : null,
  };
}

function tokenize(query) {
  const text = typeof query === 'string' ? query.toLowerCase() : '';
  const tokens = text.match(/[a-z0-9_]+/g) || [];
  return tokens.filter((t) => t.length >= 2).slice(0, 32);
}

function scoreEntry(entry, tokens) {
  if (!tokens.length) return 0;
  const text = entry.text.toLowerCase();
  const refs = entry.refs.join(' ').toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (text.includes(token)) score += 2;
    if (refs.includes(token)) score += 1;
  }
  if (entry.stale) score *= 0.5;
  // Kind weight: verified solutions outrank failures at equal keyword overlap.
  score *= KIND_WEIGHTS[entry.kind] || 1;
  return score;
}

// ---------------------------------------------------------------------------
// createMemory(projectRoot, dataDir)
// ---------------------------------------------------------------------------

function createMemory(projectRoot, dataDir) {
  const root = path.resolve(projectRoot || process.cwd());
  const dir = path.resolve(dataDir || path.join(root, '.hhr'));
  const file = path.join(dir, `memory-${projectHash(root)}.json`);

  function load() {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw);
      const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
      return {
        version: VERSION,
        entries: entries.map(sanitizeEntry).filter(Boolean).slice(0, MAX_ENTRIES),
      };
    } catch (_err) {
      return emptyState();
    }
  }

  function save(state) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
      fs.renameSync(tmp, file);
      return true;
    } catch (_err) {
      return false;
    }
  }

  function remember(input) {
    const source = input && typeof input === 'object' ? input : {};
    const text = cleanText(source.text, MAX_TEXT).trim();
    if (!text) return null;
    const kind = typeof source.kind === 'string' && source.kind.trim()
      ? source.kind.trim().toLowerCase().slice(0, MAX_KIND_CHARS)
      : 'architecture';
    const seen = new Set();
    const refs = [];
    for (const raw of Array.isArray(source.refs) ? source.refs : []) {
      const ref = typeof raw === 'string' ? raw.slice(0, MAX_REF_CHARS) : '';
      if (!ref) continue;
      const normalized = normalizePathRef(root, ref);
      const key = normalized || ref;
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push(normalized || ref);
      if (refs.length >= MAX_REFS) break;
    }

    const state = load();
    const now = Date.now();
    const textHash = hashText(text);
    // Refresh an identical active entry instead of stacking duplicates
    // (GOAT-2 R5: dedupe by text hash; legacy entries fall back to exact text).
    const existing = state.entries.find((e) => !e.stale && e.kind === kind
      && (e.textHash ? e.textHash === textHash : e.text === text));
    let entry;
    if (existing) {
      existing.refs = refs;
      existing.updatedAt = now;
      entry = existing;
    } else {
      entry = { id: newId(), kind, text, textHash, refs, createdAt: now, updatedAt: now, stale: false, invalidatedAt: null };
      state.entries.push(entry);
      if (state.entries.length > MAX_ENTRIES) {
        // Drop stale entries first, then the oldest.
        state.entries.sort((a, b) => (a.stale === b.stale ? a.updatedAt - b.updatedAt : (a.stale ? -1 : 1)));
        state.entries = state.entries.slice(state.entries.length - MAX_ENTRIES);
      }
    }
    entry.persisted = save(state);
    return entry;
  }

  function recall(query) {
    const tokens = tokenize(query);
    if (!tokens.length) return [];
    const scored = [];
    for (const entry of load().entries) {
      const score = scoreEntry(entry, tokens);
      if (score > 0) scored.push(Object.assign({}, entry, { score }));
    }
    scored.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
    return scored.slice(0, RECALL_LIMIT);
  }

  function invalidateChanged(changedFiles) {
    const list = Array.isArray(changedFiles) ? changedFiles : [];
    const changed = new Set();
    for (const raw of list) {
      const normalized = normalizePathRef(root, raw);
      if (normalized) changed.add(normalized);
    }
    if (!changed.size) return 0;
    const state = load();
    const now = Date.now();
    let count = 0;
    for (const entry of state.entries) {
      if (entry.stale) continue;
      if (entry.refs.some((ref) => changed.has(ref))) {
        entry.stale = true;
        entry.invalidatedAt = now;
        count += 1;
      }
    }
    if (count > 0) save(state);
    return count;
  }

  function stats() {
    const state = load();
    const byKind = {};
    let active = 0;
    let stale = 0;
    for (const entry of state.entries) {
      byKind[entry.kind] = (byKind[entry.kind] || 0) + 1;
      if (entry.stale) stale += 1; else active += 1;
    }
    let bytes = 0;
    try {
      bytes = fs.statSync(file).size;
    } catch (_err) { /* not persisted yet */ }
    return { entries: state.entries.length, active, stale, byKind, file, bytes };
  }

  function loadRepoInstructions() {
    return loadRepoInstructionsFrom(root);
  }

  return { remember, recall, invalidateChanged, stats, loadRepoInstructions, root, file };
}

// ---------------------------------------------------------------------------
// loadRepoInstructions(projectRoot) — returns a STRING (or null) for system-
// prompt injection. Sources, combined when both present:
//   1. AGENTS.md -> CLAUDE.md -> .hhr/rules.md  (first existing wins, 8KB clip)
//   2. package.json "hhr" inline object: {instructions, style, constraints}
// Cached per project root; reloaded when any source's mtime/size changes.
// ---------------------------------------------------------------------------

function instructionSignature(root) {
  const files = REPO_INSTRUCTION_FILES.map((rel) => path.join(root, rel));
  files.push(path.join(root, 'package.json'));
  const parts = [];
  for (const file of files) {
    try {
      const stat = fs.statSync(file);
      parts.push(`${stat.mtimeMs}:${stat.size}`);
    } catch (_err) {
      parts.push('-');
    }
  }
  return parts.join('|');
}

function readInstructionFile(root) {
  for (const rel of REPO_INSTRUCTION_FILES) {
    const file = path.join(root, rel);
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size <= 0) continue;
      const text = clipUtf8(cleanText(fs.readFileSync(file, 'utf8'), stat.size + 1), INSTRUCTIONS_CLIP_BYTES).trim();
      if (!text) continue;
      return `${rel}:\n${text}`;
    } catch (_err) { /* missing or unreadable — try next candidate */ }
  }
  return null;
}

function readPackageHhrField(root) {
  const file = path.join(root, 'package.json');
  let raw;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size <= 0 || stat.size > PACKAGE_JSON_MAX_BYTES) return null;
    raw = fs.readFileSync(file, 'utf8');
  } catch (_err) {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (_err) {
    return null; // malformed package.json — skip silently, never crash the agent
  }
  const hhr = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed.hhr : null;
  if (!hhr || typeof hhr !== 'object' || Array.isArray(hhr)) return null;
  const lines = [];
  for (const [key, label] of Object.entries(HHR_FIELD_KEYS)) {
    const value = clipUtf8(cleanText(hhr[key], HHR_FIELD_CLIP_BYTES + 1), HHR_FIELD_CLIP_BYTES).trim();
    if (value) lines.push(`${label}: ${value}`);
  }
  return lines.length ? `package.json "hhr":\n${lines.join('\n')}` : null;
}

function readRepoInstructions(root) {
  const sections = [];
  const fromFile = readInstructionFile(root);
  if (fromFile) sections.push(fromFile);
  const fromPackage = readPackageHhrField(root);
  if (fromPackage) sections.push(fromPackage);
  return sections.join('\n\n') || null;
}

function loadRepoInstructionsFrom(projectRoot) {
  const root = path.resolve(projectRoot || process.cwd());
  let sig = null;
  try {
    sig = instructionSignature(root);
  } catch (_err) { /* stats unavailable — fall through to a fresh read */ }
  const cached = repoInstructionsCache.get(root);
  if (cached && cached.sig === sig) return cached.value;
  const value = readRepoInstructions(root);
  if (sig !== null) {
    if (repoInstructionsCache.size >= REPO_CACHE_MAX_ROOTS) {
      const oldest = repoInstructionsCache.keys().next().value;
      repoInstructionsCache.delete(oldest);
    }
    repoInstructionsCache.set(root, { value, sig });
  }
  return value;
}

// ---------------------------------------------------------------------------
// buildCodeIndex(cwd) — heuristic codegraph (imports + symbols, regex-based)
// ---------------------------------------------------------------------------

function listCodeFiles(root) {
  const files = [];
  const queue = [root];
  let truncated = false;
  while (queue.length && files.length < CODE_MAX_FILES) {
    const dir = queue.shift();
    let names;
    try {
      names = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_err) {
      continue;
    }
    names.sort((a, b) => a.name.localeCompare(b.name));
    for (const name of names) {
      if (files.length >= CODE_MAX_FILES) { truncated = true; break; }
      const full = path.join(dir, name.name);
      if (name.isDirectory()) {
        if (SKIP_DIRS.has(name.name) || name.name.startsWith('.')) continue;
        queue.push(full);
        continue;
      }
      if (!name.isFile()) continue;
      if (!CODE_EXTENSIONS.has(path.extname(name.name))) continue;
      files.push(full);
    }
  }
  if (queue.length) truncated = true;
  return { files, truncated };
}

function posixNormalize(p) {
  return path.posix.normalize(p).replace(/\\/g, '/');
}

// Resolve an import specifier against its importing file using the indexed
// file set. Returns an in-repo posix relative path, or null for externals.
function resolveSpecifier(indexSet, fromRel, spec) {
  if (!/^\.{1,2}\//.test(spec)) return null;
  const base = posixNormalize(path.posix.join(path.posix.dirname(fromRel), spec.split('?')[0].split('#')[0]));
  const candidates = [base, `${base}.js`, `${base}.ts`, `${base}.mjs`, `${base}.jsx`, `${base}.tsx`,
    path.posix.join(base, 'index.js'), path.posix.join(base, 'index.ts')];
  for (const candidate of candidates) {
    if (indexSet.has(candidate)) return candidate;
  }
  return null;
}

function extractSymbols(text, ext, rel, symbols) {
  const patterns = ext === '.py'
    ? [/^\s*(?:def|class)\s+([A-Za-z_]\w*)/gm]
    : [
      /\bfunction\s*\*?\s+([A-Za-z_$][\w$]*)/g,
      /\bclass\s+([A-Za-z_$][\w$]*)/g,
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/g,
    ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const name = match[1];
      if (!name) continue;
      const bucket = symbols[name] || (symbols[name] = []);
      if (!bucket.includes(rel)) bucket.push(rel);
    }
  }
}

function extractImports(text, ext, rel, indexSet, imports) {
  const found = imports[rel] || (imports[rel] = []);
  const push = (target) => { if (target && !found.includes(target)) found.push(target); };
  if (ext === '.py') {
    const pyPatterns = [/^from\s+(\.+[\w.]*)\s+import/gm, /^import\s+(\.+[\w.]*)/gm];
    for (const pattern of pyPatterns) {
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const target = resolveSpecifier(indexSet, rel, match[1].replace(/\./g, '/'));
        push(target);
      }
    }
    return;
  }
  const patterns = [
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\b(?:import|export)\b[^'"()]*?['"]([^'"]+)['"]/g,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(text)) !== null) {
      push(resolveSpecifier(indexSet, rel, match[1]));
    }
  }
}

function buildCodeIndex(cwd) {
  const root = path.resolve(cwd || process.cwd());
  const { files: absoluteFiles, truncated } = listCodeFiles(root);
  const files = [];
  const imports = {};
  const symbols = {};
  const indexSet = new Set();

  const relOf = (abs) => path.relative(root, abs).split(path.sep).join('/');
  for (const abs of absoluteFiles) {
    const rel = relOf(abs);
    try {
      if (fs.statSync(abs).size > CODE_MAX_FILE_BYTES) continue;
    } catch (_err) {
      continue;
    }
    files.push(rel);
    indexSet.add(rel);
  }
  files.sort((a, b) => a.localeCompare(b));

  for (const rel of files) {
    let text;
    try {
      text = fs.readFileSync(path.join(root, rel), 'utf8');
    } catch (_err) {
      continue;
    }
    const ext = path.extname(rel);
    extractSymbols(text, ext, rel, symbols);
    extractImports(text, ext, rel, indexSet, imports);
  }

  for (const name of Object.keys(symbols)) symbols[name].sort();
  const sortedImports = {};
  for (const key of Object.keys(imports).sort()) {
    if (imports[key].length) sortedImports[key] = imports[key].sort();
  }
  return { root, files, imports: sortedImports, symbols, truncated, generatedAt: Date.now() };
}

// impact(index, changedPath) — "what breaks if I change this": files that
// import the changed file, directly or transitively (regex heuristic only).
function impact(index, changedPath) {
  if (!index || !index.root || !index.files) return { target: null, direct: [], transitive: [] };
  const target = normalizePathRef(index.root, changedPath);
  if (!target || !index.files.includes(target)) return { target: target || changedPath, direct: [], transitive: [] };

  const importers = new Map();
  for (const [from, targets] of Object.entries(index.imports || {})) {
    for (const to of targets) {
      if (!importers.has(to)) importers.set(to, new Set());
      importers.get(to).add(from);
    }
  }

  const direct = Array.from(importers.get(target) || []).sort();
  const transitive = new Set();
  const queue = direct.slice();
  while (queue.length) {
    const current = queue.shift();
    for (const parent of importers.get(current) || []) {
      if (parent !== target && !transitive.has(parent) && !direct.includes(parent)) {
        transitive.add(parent);
        queue.push(parent);
      }
    }
  }
  return { target, direct, transitive: Array.from(transitive).sort() };
}

module.exports = {
  createMemory,
  loadRepoInstructions: loadRepoInstructionsFrom,
  buildCodeIndex,
  impact,
  KINDS,
};
