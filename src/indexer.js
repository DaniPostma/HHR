'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// brute-force multi-language structural indexer + symbol slicer + call-graph builder
// never dumps whole 3000-line files when a 40-line skeleton or targeted slice gives exact truth
const DEFAULT_IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  'target',
  '.next',
  '.nuxt',
  '__pycache__',
  '.pytest_cache',
  '.venv',
  'venv',
  'coverage',
  '.tmp-s9',
]);

const LANGUAGE_EXTENSIONS = {
  '.js': 'javascript',
  '.cjs': 'javascript',
  '.mjs': 'javascript',
  '.jsx': 'javascript',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.cc': 'cpp',
  '.hh': 'cpp',
  '.zig': 'zig',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.json': 'json',
  '.md': 'markdown',
};

function detectLanguage(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return LANGUAGE_EXTENSIONS[ext] || 'text';
}

function sha256Text(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function extractJsTsSymbols(lines) {
  const symbols = [];
  const fnRe = /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*([A-Za-z0-9_$]+)\s*\(([^)]*)\)/;
  const classRe = /^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z0-9_$]+)(?:\s+extends\s+([A-Za-z0-9_$.]+))?/;
  const methodRe = /^\s*(?:async\s+|static\s+|get\s+|set\s+)*([A-Za-z0-9_$]+)\s*\(([^)]*)\)\s*\{/;
  const constFnRe = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>/;
  const constValRe = /^\s*(?:export\s+)?(?:const|let)\s+([A-Z][A-Z0-9_]{2,})\s*=/;
  const ifaceRe = /^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z0-9_$]+)/;

  let currentClass = null;
  let braceDepth = 0;
  let classDepth = -1;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
      continue;
    }

    let m;
    if ((m = fnRe.exec(raw))) {
      symbols.push({
        kind: 'function',
        name: m[1],
        params: m[2].trim(),
        line: i + 1,
        sig: trimmed.slice(0, 120),
        parent: currentClass,
      });
    } else if ((m = classRe.exec(raw))) {
      currentClass = m[1];
      classDepth = braceDepth;
      symbols.push({
        kind: 'class',
        name: m[1],
        extends: m[2] || null,
        line: i + 1,
        sig: trimmed.slice(0, 120),
        parent: null,
      });
    } else if ((m = ifaceRe.exec(raw))) {
      symbols.push({
        kind: 'type',
        name: m[1],
        line: i + 1,
        sig: trimmed.slice(0, 120),
        parent: null,
      });
    } else if ((m = constFnRe.exec(raw))) {
      symbols.push({
        kind: 'arrow',
        name: m[1],
        line: i + 1,
        sig: trimmed.slice(0, 120),
        parent: currentClass,
      });
    } else if ((m = constValRe.exec(raw))) {
      symbols.push({
        kind: 'constant',
        name: m[1],
        line: i + 1,
        sig: trimmed.slice(0, 120),
        parent: currentClass,
      });
    } else if (currentClass && (m = methodRe.exec(raw))) {
      const name = m[1];
      if (!['if', 'for', 'while', 'switch', 'catch', 'with'].includes(name)) {
        symbols.push({
          kind: 'method',
          name,
          params: m[2].trim(),
          line: i + 1,
          sig: trimmed.slice(0, 120),
          parent: currentClass,
        });
      }
    }

    // coarse brace depth tracking for class scope boundaries
    for (let k = 0; k < raw.length; k++) {
      if (raw[k] === '{') braceDepth++;
      else if (raw[k] === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        if (currentClass && braceDepth <= classDepth) {
          currentClass = null;
          classDepth = -1;
        }
      }
    }
  }
  return symbols;
}

function extractPythonSymbols(lines) {
  const symbols = [];
  const defRe = /^(\s*)(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)/;
  const classRe = /^(\s*)class\s+([A-Za-z0-9_]+)(?:\(([^)]*)\))?:/;
  const constRe = /^([A-Z][A-Z0-9_]{2,})\s*=/;
  let activeClass = null;
  let classIndent = -1;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    let m;
    if ((m = classRe.exec(raw))) {
      const indent = m[1].length;
      activeClass = m[2];
      classIndent = indent;
      symbols.push({
        kind: 'class',
        name: m[2],
        bases: (m[3] || '').trim(),
        line: i + 1,
        sig: trimmed.slice(0, 120),
        parent: null,
      });
    } else if ((m = defRe.exec(raw))) {
      const indent = m[1].length;
      if (activeClass && indent <= classIndent) {
        activeClass = null;
        classIndent = -1;
      }
      symbols.push({
        kind: activeClass ? 'method' : 'function',
        name: m[2],
        params: m[3].trim(),
        line: i + 1,
        sig: trimmed.slice(0, 120),
        parent: activeClass,
      });
    } else if ((m = constRe.exec(raw))) {
      symbols.push({
        kind: 'constant',
        name: m[1],
        line: i + 1,
        sig: trimmed.slice(0, 120),
        parent: null,
      });
    }
  }
  return symbols;
}

function extractRustSymbols(lines) {
  const symbols = [];
  const fnRe = /^\s*(?:pub(?:\([^)]+\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z0-9_]+)/;
  const structRe = /^\s*(?:pub(?:\([^)]+\))?\s+)?(?:struct|enum|trait|type)\s+([A-Za-z0-9_]+)/;
  const implRe = /^\s*impl(?:<[^>]+>)?\s+(?:([A-Za-z0-9_:]+)\s+for\s+)?([A-Za-z0-9_:]+)/;
  const modRe = /^\s*(?:pub(?:\([^)]+\))?\s+)?mod\s+([A-Za-z0-9_]+)/;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//')) continue;
    let m;
    if ((m = fnRe.exec(raw))) symbols.push({ kind: 'function', name: m[1], line: i + 1, sig: trimmed.slice(0, 120) });
    else if ((m = structRe.exec(raw))) symbols.push({ kind: 'type', name: m[1], line: i + 1, sig: trimmed.slice(0, 120) });
    else if ((m = implRe.exec(raw))) symbols.push({ kind: 'impl', name: m[2], trait: m[1] || null, line: i + 1, sig: trimmed.slice(0, 120) });
    else if ((m = modRe.exec(raw))) symbols.push({ kind: 'module', name: m[1], line: i + 1, sig: trimmed.slice(0, 120) });
  }
  return symbols;
}

function extractCSymbols(lines) {
  const symbols = [];
  const structRe = /^\s*(?:typedef\s+)?(?:struct|enum|union)\s+([A-Za-z0-9_]+)/;
  const defineRe = /^\s*#define\s+([A-Za-z0-9_]+)/;
  const fnRe = /^([A-Za-z_][A-Za-z0-9_*\s]+?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^;{}]*)\)\s*\{?\s*$/;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*')) continue;
    let m;
    if ((m = defineRe.exec(raw))) {
      symbols.push({ kind: 'macro', name: m[1], line: i + 1, sig: trimmed.slice(0, 120) });
    } else if ((m = structRe.exec(raw))) {
      symbols.push({ kind: 'struct', name: m[1], line: i + 1, sig: trimmed.slice(0, 120) });
    } else if ((m = fnRe.exec(raw))) {
      const name = m[2];
      if (!['if', 'for', 'while', 'switch', 'return', 'sizeof'].includes(name)) {
        symbols.push({ kind: 'function', name, params: m[3].trim(), line: i + 1, sig: trimmed.slice(0, 120) });
      }
    }
  }
  return symbols;
}

function extractGoSymbols(lines) {
  const symbols = [];
  const fnRe = /^\s*func\s+(?:\(([^)]+)\)\s+)?([A-Za-z0-9_]+)\s*\(([^)]*)\)/;
  const typeRe = /^\s*type\s+([A-Za-z0-9_]+)\s+(struct|interface|[A-Za-z0-9_\[\]*]+)/;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//')) continue;
    let m;
    if ((m = fnRe.exec(raw))) {
      symbols.push({
        kind: m[1] ? 'method' : 'function',
        name: m[2],
        receiver: m[1] ? m[1].trim() : null,
        params: m[3].trim(),
        line: i + 1,
        sig: trimmed.slice(0, 120),
      });
    } else if ((m = typeRe.exec(raw))) {
      symbols.push({
        kind: 'type',
        name: m[1],
        line: i + 1,
        sig: trimmed.slice(0, 120),
      });
    }
  }
  return symbols;
}

function extractSkeleton(filePath, maxSymbols = 160) {
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n');
  const lang = detectLanguage(filePath);
  const hash = sha256Text(content);

  let rawSymbols = [];
  if (lang === 'javascript' || lang === 'typescript') rawSymbols = extractJsTsSymbols(lines);
  else if (lang === 'python') rawSymbols = extractPythonSymbols(lines);
  else if (lang === 'rust') rawSymbols = extractRustSymbols(lines);
  else if (lang === 'c' || lang === 'cpp') rawSymbols = extractCSymbols(lines);
  else if (lang === 'go') rawSymbols = extractGoSymbols(lines);

  const truncated = rawSymbols.length > maxSymbols;
  const symbols = truncated ? rawSymbols.slice(0, maxSymbols) : rawSymbols;

  return {
    file: filePath,
    language: lang,
    hash,
    totalLines: lines.length,
    totalBytes: Buffer.byteLength(content, 'utf8'),
    symbolCount: rawSymbols.length,
    truncated,
    symbols,
  };
}

function extractSymbolRange(filePath, symbolName) {
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n');
  const skel = extractSkeleton(filePath, 500);
  const hit = skel.symbols.find((s) => s.name === symbolName);
  if (!hit) return null;

  const startLine = hit.line;
  let endLine = startLine;
  if (skel.language === 'python') {
    const baseIndent = (lines[startLine - 1].match(/^(\s*)/) || ['', ''])[1].length;
    for (let i = startLine; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const ind = (line.match(/^(\s*)/) || ['', ''])[1].length;
      if (ind <= baseIndent && i > startLine - 1) {
        endLine = i;
        break;
      }
      endLine = i + 1;
    }
  } else {
    let depth = 0;
    let sawOpen = false;
    for (let i = startLine - 1; i < lines.length; i++) {
      const line = lines[i];
      for (let k = 0; k < line.length; k++) {
        if (line[k] === '{') {
          depth++;
          sawOpen = true;
        } else if (line[k] === '}') {
          depth--;
          if (sawOpen && depth <= 0) {
            endLine = i + 1;
            i = lines.length;
            break;
          }
        }
      }
      endLine = i + 1;
      if (i - (startLine - 1) > 400) break;
    }
  }

  return {
    file: filePath,
    symbol: symbolName,
    startLine,
    endLine,
    snippet: lines.slice(startLine - 1, endLine).join('\n'),
  };
}

function sliceFileWindow(filePath, startLine = 1, endLine = 80) {
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n');
  const s = Math.max(1, Math.floor(startLine));
  const e = Math.min(lines.length, Math.max(s, Math.floor(endLine)));
  const numbered = [];
  for (let i = s - 1; i < e; i++) {
    numbered.push(`${i + 1}: ${lines[i]}`);
  }
  return {
    file: filePath,
    startLine: s,
    endLine: e,
    totalLines: lines.length,
    text: numbered.join('\n'),
  };
}

function findIdentifierReferences(rootDir, identifier, maxHits = 100) {
  const hits = [];
  const wordRe = new RegExp(`\\b${String(identifier).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
  const validExts = new Set(['.js', '.cjs', '.mjs', '.ts', '.tsx', '.py', '.rs', '.go', '.c', '.h', '.cpp']);

  function walk(dir) {
    if (hits.length >= maxHits) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const entry of entries) {
      if (hits.length >= maxHits) return;
      if (DEFAULT_IGNORE_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (validExts.has(path.extname(entry.name))) {
        let lines;
        try {
          lines = fs.readFileSync(full, 'utf8').split('\n');
        } catch (_) {
          continue;
        }
        for (let i = 0; i < lines.length; i++) {
          if (wordRe.test(lines[i])) {
            hits.push({ file: full, line: i + 1, text: lines[i].trim().slice(0, 140) });
            if (hits.length >= maxHits) return;
          }
        }
      }
    }
  }

  walk(rootDir);
  return hits;
}

class RepoIndex {
  constructor(rootDir) {
    this.rootDir = rootDir;
    this.files = new Map();
    this.symbolTable = new Map(); // symbolName -> [{ file, kind, line, sig }]
    this.lastScanMs = 0;
  }

  scan(exts = ['.js', '.cjs', '.mjs', '.ts', '.tsx', '.py', '.rs', '.go', '.c', '.h']) {
    const started = Date.now();
    const extSet = new Set(exts);
    const seenFiles = new Set();

    const walk = (dir) => {
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (_) {
        return;
      }
      for (const entry of entries) {
        if (DEFAULT_IGNORE_DIRS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (extSet.has(path.extname(entry.name))) {
          seenFiles.add(full);
          this.indexFile(full);
        }
      }
    };

    walk(this.rootDir);
    for (const oldFile of this.files.keys()) {
      if (!seenFiles.has(oldFile)) this.removeFile(oldFile);
    }
    this.lastScanMs = Date.now() - started;
    return this;
  }

  indexFile(filePath) {
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch (_) {
      return null;
    }
    const prev = this.files.get(filePath);
    if (prev && prev.mtimeMs === stat.mtimeMs && prev.size === stat.size) {
      return prev;
    }
    const skel = extractSkeleton(filePath);
    const entry = {
      ...skel,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    };
    this.removeFile(filePath);
    this.files.set(filePath, entry);
    for (const sym of entry.symbols) {
      if (!this.symbolTable.has(sym.name)) this.symbolTable.set(sym.name, []);
      this.symbolTable.get(sym.name).push({
        file: filePath,
        kind: sym.kind,
        line: sym.line,
        sig: sym.sig,
      });
    }
    return entry;
  }

  removeFile(filePath) {
    const prev = this.files.get(filePath);
    if (!prev) return;
    for (const sym of prev.symbols) {
      const list = this.symbolTable.get(sym.name);
      if (!list) continue;
      const filtered = list.filter((item) => item.file !== filePath);
      if (filtered.length > 0) this.symbolTable.set(sym.name, filtered);
      else this.symbolTable.delete(sym.name);
    }
    this.files.delete(filePath);
  }

  lookupSymbol(name) {
    return this.symbolTable.get(name) || [];
  }

  searchSymbols(query, limit = 25) {
    const q = String(query || '').toLowerCase();
    if (!q) return [];
    const matches = [];
    for (const [name, defs] of this.symbolTable.entries()) {
      if (name.toLowerCase().includes(q)) {
        for (const def of defs) {
          matches.push({ name, ...def });
          if (matches.length >= limit) return matches;
        }
      }
    }
    return matches;
  }

  formatCompactSkeleton(filePath, maxSymbols = 40) {
    const entry = this.files.get(filePath) || extractSkeleton(filePath, maxSymbols);
    const rel = path.relative(this.rootDir, filePath) || filePath;
    const header = `${rel} (${entry.language}, ${entry.totalLines} lines, ${entry.symbolCount} symbols)`;
    const body = entry.symbols.slice(0, maxSymbols).map((s) => `  L${s.line} [${s.kind}] ${s.sig}`);
    return [header, ...body].join('\n');
  }

  stats() {
    let totalLines = 0;
    let totalSymbols = 0;
    const byLang = {};
    for (const entry of this.files.values()) {
      totalLines += entry.totalLines;
      totalSymbols += entry.symbolCount;
      byLang[entry.language] = (byLang[entry.language] || 0) + 1;
    }
    return {
      files: this.files.size,
      uniqueSymbolNames: this.symbolTable.size,
      totalSymbols,
      totalLines,
      lastScanMs: this.lastScanMs,
      byLang,
    };
  }
}

function indexDirectory(rootDir, exts = ['.js', '.ts', '.py', '.rs', '.c', '.h']) {
  const repo = new RepoIndex(rootDir);
  repo.scan(exts);
  return repo.files;
}

module.exports = {
  DEFAULT_IGNORE_DIRS,
  LANGUAGE_EXTENSIONS,
  detectLanguage,
  sha256Text,
  extractJsTsSymbols,
  extractPythonSymbols,
  extractRustSymbols,
  extractCSymbols,
  extractGoSymbols,
  extractSkeleton,
  extractSymbolRange,
  sliceFileWindow,
  findIdentifierReferences,
  RepoIndex,
  indexDirectory,
};

function extractZigSymbols(lines) {
  const symbols = [];
  const fnRe = /^\s*(?:pub\s+)?(?:inline\s+)?fn\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)/;
  const constRe = /^\s*(?:pub\s+)?const\s+([A-Za-z0-9_]+)\s*=\s*(?:struct|enum|union|extern\s+struct)/;
  const testRe = /^\s*test\s+"([^"]+)"/;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//')) continue;
    let m;
    if ((m = fnRe.exec(raw))) symbols.push({ kind: 'function', name: m[1], params: m[2].trim(), line: i + 1, sig: trimmed.slice(0, 120) });
    else if ((m = constRe.exec(raw))) symbols.push({ kind: 'type', name: m[1], line: i + 1, sig: trimmed.slice(0, 120) });
    else if ((m = testRe.exec(raw))) symbols.push({ kind: 'test', name: m[1], line: i + 1, sig: trimmed.slice(0, 120) });
  }
  return symbols;
}

function extractShellSymbols(lines) {
  const symbols = [];
  const fnRe = /^\s*(?:function\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(\)\s*\{?/;
  const exportRe = /^\s*export\s+([A-Z0-9_]+)=/;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    let m;
    if ((m = fnRe.exec(raw))) symbols.push({ kind: 'function', name: m[1], line: i + 1, sig: trimmed.slice(0, 120) });
    else if ((m = exportRe.exec(raw))) symbols.push({ kind: 'env', name: m[1], line: i + 1, sig: trimmed.slice(0, 120) });
  }
  return symbols;
}

function extractMarkdownHeadings(lines) {
  const headings = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (m) {
      headings.push({ kind: `h${m[1].length}`, name: m[2], line: i + 1, sig: line.trim().slice(0, 120) });
    }
  }
  return headings;
}

function extractJsonTopKeys(content) {
  try {
    const parsed = JSON.parse(content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    return Object.keys(parsed).map((k, idx) => ({
      kind: 'key',
      name: k,
      line: idx + 1,
      sig: `${k}: ${Array.isArray(parsed[k]) ? `[array:${parsed[k].length}]` : typeof parsed[k]}`,
    }));
  } catch (_) {
    return [];
  }
}

function buildFileCallGraph(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n');
  const skel = extractSkeleton(filePath, 500);
  const definedNames = new Set(skel.symbols.map((s) => s.name));
  const edges = [];

  for (const sym of skel.symbols) {
    if (sym.kind !== 'function' && sym.kind !== 'method' && sym.kind !== 'arrow') continue;
    const range = extractSymbolRange(filePath, sym.name);
    if (!range) continue;
    const bodyLines = range.snippet.split('\n').slice(1);
    const callRe = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
    const seenTargets = new Set();
    for (const bLine of bodyLines) {
      callRe.lastIndex = 0;
      let m;
      while ((m = callRe.exec(bLine)) !== null) {
        const callee = m[1];
        if (callee === sym.name) continue;
        if (['if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'require', 'Number', 'String', 'Boolean', 'Array', 'Object', 'Math', 'console'].includes(callee)) continue;
        if (!seenTargets.has(callee)) {
          seenTargets.add(callee);
          edges.push({
            caller: sym.name,
            callee,
            internal: definedNames.has(callee),
            line: sym.line,
          });
        }
      }
    }
  }
  return { file: filePath, definedCount: definedNames.size, edges };
}

function sliceVariableDataFlow(filePath, varName, maxLines = 60) {
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n');
  const escaped = String(varName || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!escaped) return { file: filePath, variable: varName, lines: [] };
  const re = new RegExp(`\\b${escaped}\\b`);
  const matching = [];
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) {
      matching.push({
        line: i + 1,
        text: lines[i],
        isWrite: new RegExp(`\\b${escaped}\\s*(?:=|\\+=|-=|\\+\\+|--)`).test(lines[i]),
      });
      if (matching.length >= maxLines) break;
    }
  }
  return {
    file: filePath,
    variable: varName,
    totalMatches: matching.length,
    lines: matching,
    formatted: matching.map((m) => `${m.line}${m.isWrite ? '*' : ':'} ${m.text}`).join('\n'),
  };
}

function buildEditContextBundle(repoIndex, targetFile, queryTerms = [], budgetLines = 120) {
  const bundle = [];
  let usedLines = 0;

  if (fs.existsSync(targetFile)) {
    const skel = repoIndex.formatCompactSkeleton(targetFile, 45);
    const skelLines = skel.split('\n').length;
    bundle.push({ kind: 'skeleton', file: targetFile, text: skel });
    usedLines += skelLines;
  }

  for (const term of queryTerms) {
    if (usedLines >= budgetLines) break;
    const defs = repoIndex.lookupSymbol(term);
    for (const def of defs.slice(0, 3)) {
      if (usedLines >= budgetLines) break;
      const range = extractSymbolRange(def.file, term);
      if (!range) continue;
      const snippetLines = range.snippet.split('\n');
      const remaining = Math.max(5, budgetLines - usedLines);
      const clipped = snippetLines.slice(0, remaining).join('\n');
      bundle.push({
        kind: 'symbol-slice',
        file: def.file,
        symbol: term,
        startLine: range.startLine,
        endLine: range.startLine + Math.min(snippetLines.length, remaining) - 1,
        text: clipped,
      });
      usedLines += Math.min(snippetLines.length, remaining);
    }
  }

  return {
    targetFile,
    usedLines,
    budgetLines,
    sections: bundle,
  };
}

function findDeadExports(rootDir) {
  const srcDir = path.join(rootDir, 'src');
  if (!fs.existsSync(srcDir)) return [];
  const files = [];
  const allContents = new Map();

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (DEFAULT_IGNORE_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) {
        files.push(full);
        allContents.set(full, fs.readFileSync(full, 'utf8'));
      }
    }
  };
  walk(srcDir);

  const unused = [];
  for (const file of files) {
    const content = allContents.get(file);
    const objMatch = /module\.exports\s*=\s*\{([\s\S]*?)\}/m.exec(content);
    if (!objMatch) continue;
    const exportedNames = objMatch[1]
      .split(',')
      .map((p) => p.replace(/\/\/.*$/gm, '').trim().split(':')[0].trim())
      .filter((n) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(n));

    for (const sym of exportedNames) {
      let externalRefs = 0;
      const symRe = new RegExp(`\\b${sym}\\b`);
      for (const [otherFile, otherContent] of allContents.entries()) {
        if (otherFile === file) continue;
        if (symRe.test(otherContent)) {
          externalRefs++;
          break;
        }
      }
      if (externalRefs === 0) {
        unused.push({ file: path.relative(rootDir, file), exportName: sym });
      }
    }
  }
  return unused;
}

class ContentAddressedTruthCache {
  constructor(cacheFilePath) {
    this.cacheFilePath = cacheFilePath;
    this.entries = new Map();
    this.dirty = false;
  }

  load() {
    if (!this.cacheFilePath || !fs.existsSync(this.cacheFilePath)) return false;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.cacheFilePath, 'utf8'));
      if (parsed && typeof parsed.entries === 'object') {
        for (const [k, v] of Object.entries(parsed.entries)) {
          this.entries.set(k, v);
        }
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  getVerified(filePath, contentHash) {
    const item = this.entries.get(filePath);
    if (!item || item.hash !== contentHash) return null;
    return item;
  }

  putVerified(filePath, contentHash, skeleton) {
    this.entries.set(filePath, {
      hash: contentHash,
      updatedAt: Date.now(),
      symbolCount: skeleton.symbolCount,
      symbols: skeleton.symbols,
      language: skeleton.language,
    });
    this.dirty = true;
  }

  flush() {
    if (!this.cacheFilePath || !this.dirty) return false;
    try {
      fs.mkdirSync(path.dirname(this.cacheFilePath), { recursive: true });
      const serialized = {};
      for (const [k, v] of this.entries.entries()) serialized[k] = v;
      fs.writeFileSync(this.cacheFilePath, JSON.stringify({ version: 1, entries: serialized }, null, 2) + '\n', 'utf8');
      this.dirty = false;
      return true;
    } catch (_) {
      return false;
    }
  }
}

module.exports.extractZigSymbols = extractZigSymbols;
module.exports.extractShellSymbols = extractShellSymbols;
module.exports.extractMarkdownHeadings = extractMarkdownHeadings;
module.exports.extractJsonTopKeys = extractJsonTopKeys;
module.exports.buildFileCallGraph = buildFileCallGraph;
module.exports.sliceVariableDataFlow = sliceVariableDataFlow;
module.exports.buildEditContextBundle = buildEditContextBundle;
module.exports.findDeadExports = findDeadExports;
module.exports.ContentAddressedTruthCache = ContentAddressedTruthCache;

function parsePackageManifestDeps(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return {
      type: 'npm',
      name: pkg.name || '',
      version: pkg.version || '',
      scripts: Object.keys(pkg.scripts || {}),
      dependencies: Object.keys(pkg.dependencies || {}),
      devDependencies: Object.keys(pkg.devDependencies || {}),
    };
  } catch (_) {
    return null;
  }
}

function parseMakefileTargets(rootDir) {
  const mkPath = path.join(rootDir, 'Makefile');
  if (!fs.existsSync(mkPath)) return [];
  const targets = [];
  const lines = fs.readFileSync(mkPath, 'utf8').split('\n');
  const targetRe = /^([A-Za-z0-9_.\-/]+)\s*:(?!=)/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.startsWith('\t') || line.startsWith('#') || line.startsWith('.')) continue;
    const m = targetRe.exec(line);
    if (m) targets.push({ target: m[1], line: i + 1 });
  }
  return targets;
}

function parseCargoManifest(rootDir) {
  const cargoPath = path.join(rootDir, 'Cargo.toml');
  if (!fs.existsSync(cargoPath)) return null;
  const raw = fs.readFileSync(cargoPath, 'utf8');
  const pkgName = (/^\s*name\s*=\s*"([^"]+)"/m.exec(raw) || [])[1] || '';
  const pkgVer = (/^\s*version\s*=\s*"([^"]+)"/m.exec(raw) || [])[1] || '';
  const deps = [];
  let inDeps = false;
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[')) {
      inDeps = trimmed === '[dependencies]' || trimmed === '[dev-dependencies]';
      continue;
    }
    if (inDeps && trimmed && !trimmed.startsWith('#')) {
      const m = /^([A-Za-z0-9_-]+)\s*=/.exec(trimmed);
      if (m) deps.push(m[1]);
    }
  }
  return { type: 'cargo', name: pkgName, version: pkgVer, dependencies: deps };
}

function discoverBuildSystems(rootDir) {
  const systems = [];
  const npmInfo = parsePackageManifestDeps(rootDir);
  if (npmInfo) systems.push(npmInfo);
  const mkTargets = parseMakefileTargets(rootDir);
  if (mkTargets.length > 0) systems.push({ type: 'make', targets: mkTargets });
  const cargoInfo = parseCargoManifest(rootDir);
  if (cargoInfo) systems.push(cargoInfo);
  if (fs.existsSync(path.join(rootDir, 'CMakeLists.txt'))) systems.push({ type: 'cmake', file: 'CMakeLists.txt' });
  if (fs.existsSync(path.join(rootDir, 'pyproject.toml'))) systems.push({ type: 'python', file: 'pyproject.toml' });
  if (fs.existsSync(path.join(rootDir, 'go.mod'))) systems.push({ type: 'go', file: 'go.mod' });
  return systems;
}

function buildReverseDependencyMap(rootDir) {
  const srcDir = path.join(rootDir, 'src');
  const reverse = new Map();
  if (!fs.existsSync(srcDir)) return reverse;
  const reqRe = /require\(\s*['"](\.[^'"]+)['"]\s*\)/g;

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (DEFAULT_IGNORE_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) {
        const content = fs.readFileSync(full, 'utf8');
        reqRe.lastIndex = 0;
        let m;
        while ((m = reqRe.exec(content)) !== null) {
          let resolved = path.resolve(path.dirname(full), m[1]);
          if (!resolved.endsWith('.js') && fs.existsSync(resolved + '.js')) resolved += '.js';
          if (!reverse.has(resolved)) reverse.set(resolved, []);
          const list = reverse.get(resolved);
          if (!list.includes(full)) list.push(full);
        }
      }
    }
  };
  walk(srcDir);
  return reverse;
}

function rankHotZonesBySizeAndCoupling(rootDir, limit = 15) {
  const reverse = buildReverseDependencyMap(rootDir);
  const repo = new RepoIndex(rootDir);
  repo.scan(['.js', '.cjs', '.mjs', '.ts', '.tsx']);
  const zones = [];
  for (const [filePath, entry] of repo.files.entries()) {
    const importers = reverse.get(filePath) || [];
    const couplingScore = entry.totalLines * 0.25 + entry.symbolCount * 4 + importers.length * 35;
    zones.push({
      file: path.relative(rootDir, filePath),
      lines: entry.totalLines,
      symbols: entry.symbolCount,
      importers: importers.length,
      couplingScore: Math.round(couplingScore),
    });
  }
  zones.sort((a, b) => b.couplingScore - a.couplingScore);
  return zones.slice(0, limit);
}

function searchSkeletonsAcrossRepo(repoIndex, pattern, maxResults = 30) {
  const needle = String(pattern || '').toLowerCase();
  if (!needle) return [];
  const hits = [];
  for (const [filePath, entry] of repoIndex.files.entries()) {
    for (const sym of entry.symbols) {
      if (sym.name.toLowerCase().includes(needle) || sym.sig.toLowerCase().includes(needle)) {
        hits.push({
          file: path.relative(repoIndex.rootDir, filePath),
          line: sym.line,
          kind: sym.kind,
          name: sym.name,
          sig: sym.sig,
        });
        if (hits.length >= maxResults) return hits;
      }
    }
  }
  return hits;
}

/**
 * Ranks repository files using Personalized PageRank over import/reference
 * edges (inspired by Aider's `repomap.py`) biased toward `focusFiles` and
 * `focusSymbols`, and formats a compact skeleton summary within `budgetChars`.
 */
function buildDependencyEdges(rootDir, repoIndex) {
  const reverse = buildReverseDependencyMap(rootDir);
  const files = Array.from(repoIndex.files.keys());
  const fileSet = new Set(files);
  const outgoing = new Map(files.map((f) => [f, new Set()]));
  const byBasename = new Map();

  for (const absPath of files) {
    const base = path.basename(absPath);
    if (!byBasename.has(base)) byBasename.set(base, []);
    byBasename.get(base).push(absPath);
  }

  for (const [target, importers] of reverse.entries()) {
    if (!fileSet.has(target)) continue;
    for (const importer of importers) {
      if (outgoing.has(importer) && importer !== target) outgoing.get(importer).add(target);
    }
  }

  const importRe = /(?:from\s+['"](\.[^'"]+)['"]|import\s+(?:[^'"]+\s+from\s+)?['"](\.[^'"]+)['"]|#include\s+"([^"]+)")/g;
  for (const absPath of files) {
    let raw = '';
    try { raw = fs.readFileSync(absPath, 'utf8'); } catch (_) { continue; }
    importRe.lastIndex = 0;
    let m;
    while ((m = importRe.exec(raw)) !== null) {
      const ref = m[1] || m[2] || m[3] || '';
      if (!ref) continue;
      const base = path.basename(ref);
      const exactDir = path.resolve(path.dirname(absPath), ref);
      const candidates = [exactDir, `${exactDir}.js`, `${exactDir}.ts`, `${exactDir}.py`, ...(byBasename.get(base) || [])];
      for (const cand of candidates) {
        if (fileSet.has(cand) && cand !== absPath) {
          outgoing.get(absPath).add(cand);
          break;
        }
      }
    }
  }
  return outgoing;
}

function rankRepoMapPageRank(rootDir, options = {}) {
  const root = path.resolve(rootDir || process.cwd());
  const exts = Array.isArray(options.exts) && options.exts.length
    ? options.exts
    : ['.js', '.cjs', '.mjs', '.ts', '.tsx', '.py', '.go', '.rs', '.cpp', '.hpp', '.c', '.h'];
  const damping = Number.isFinite(options.damping) ? Math.min(0.95, Math.max(0.5, options.damping)) : 0.85;
  const iterations = Number.isFinite(options.iterations) ? Math.max(5, Math.floor(options.iterations)) : 25;
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.floor(options.limit)) : 20;
  const maxSymbolsPerFile = Number.isFinite(options.maxSymbolsPerFile) ? Math.max(1, Math.floor(options.maxSymbolsPerFile)) : 8;
  const budgetChars = Number.isFinite(options.budgetChars) ? Math.max(200, Math.floor(options.budgetChars)) : 4000;

  const repo = new RepoIndex(root);
  repo.scan(exts);
  const files = Array.from(repo.files.keys());
  if (!files.length) return { ranked: [], formatted: '' };

  const focusFileSet = new Set((options.focusFiles || []).map((f) => path.resolve(root, String(f))));
  const focusSymSet = new Set((options.focusSymbols || []).map((s) => String(s).toLowerCase()));
  const outgoing = buildDependencyEdges(root, repo);

  const personal = new Map();
  let personalSum = 0;
  for (const filePath of files) {
    const entry = repo.files.get(filePath);
    let weight = 1 + Math.min(3, entry.symbolCount * 0.05);
    if (focusFileSet.has(filePath)) weight += 12;
    for (const sym of entry.symbols) {
      if (focusSymSet.has(String(sym.name || '').toLowerCase())) weight += 4;
    }
    personal.set(filePath, weight);
    personalSum += weight;
  }
  for (const filePath of files) personal.set(filePath, personal.get(filePath) / personalSum);

  let scores = new Map(personal);
  for (let step = 0; step < iterations; step += 1) {
    const next = new Map();
    for (const f of files) next.set(f, (1 - damping) * personal.get(f));
    let dangling = 0;
    for (const u of files) {
      const targets = outgoing.get(u);
      const r = scores.get(u) || 0;
      if (!targets || targets.size === 0) {
        dangling += r;
        continue;
      }
      const share = (damping * r) / targets.size;
      for (const v of targets) next.set(v, (next.get(v) || 0) + share);
    }
    if (dangling > 0) {
      for (const f of files) next.set(f, next.get(f) + damping * dangling * personal.get(f));
    }
    scores = next;
  }

  const ranked = files
    .map((filePath) => {
      const entry = repo.files.get(filePath);
      return {
        file: path.relative(root, filePath) || filePath,
        absPath: filePath,
        score: Number((scores.get(filePath) || 0).toFixed(6)),
        lines: entry.totalLines,
        symbols: entry.symbolCount,
        topSymbols: entry.symbols.slice(0, maxSymbolsPerFile).map((s) => `L${s.line} ${s.kind} ${s.name}`),
      };
    })
    .sort((a, b) => b.score - a.score || b.symbols - a.symbols || a.file.localeCompare(b.file))
    .slice(0, limit);

  const blocks = [];
  let usedChars = 0;
  for (const item of ranked) {
    const block = repo.formatCompactSkeleton(item.absPath, maxSymbolsPerFile);
    if (blocks.length > 0 && usedChars + block.length + 2 > budgetChars) break;
    blocks.push(block);
    usedChars += block.length + 2;
  }

  return {
    ranked: ranked.map(({ absPath: _abs, ...rest }) => rest),
    formatted: blocks.join('\n\n'),
  };
}

module.exports.parsePackageManifestDeps = parsePackageManifestDeps;
module.exports.parseMakefileTargets = parseMakefileTargets;
module.exports.parseCargoManifest = parseCargoManifest;
module.exports.discoverBuildSystems = discoverBuildSystems;
module.exports.buildReverseDependencyMap = buildReverseDependencyMap;
module.exports.rankHotZonesBySizeAndCoupling = rankHotZonesBySizeAndCoupling;
module.exports.searchSkeletonsAcrossRepo = searchSkeletonsAcrossRepo;
module.exports.rankRepoMapPageRank = rankRepoMapPageRank;
