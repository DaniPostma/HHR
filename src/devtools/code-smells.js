'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.venv', 'venv', '__pycache__']);
const CODE_EXTS = new Set(['.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '.py']);

/**
 * Scan one source file for structural maintainability smells without false-positive noise.
 * @param {string} relPath
 * @param {string} source
 * @returns {Array<{file: string, line: number, kind: string, severity: string, detail: string}>}
 */
function scanFileSmells(relPath, source) {
  const lines = String(source || '').split(/\r?\n/);
  const smells = [];

  if (lines.length > 900) {
    smells.push({
      file: relPath,
      line: 1,
      kind: 'oversized-file',
      severity: lines.length > 2000 ? 'high' : 'medium',
      detail: `${lines.length} lines — consider splitting cohesive submodules`,
    });
  }

  let braceDepth = 0;
  const fnStack = [];
  const fnStartRe = /(?:^|\s)(?:async\s+)?function(?:\s+([A-Za-z0-9_$]+))?\s*\(([^)]*)\)/;
  let blockComment = false;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    if (blockComment) {
      if (trimmed.includes('*/')) blockComment = false;
      continue;
    }
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) blockComment = true;
      continue;
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('#')) continue;

    // Empty catch without even an ignored comment or error var usage
    if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(trimmed) && !trimmed.includes('/*')) {
      smells.push({
        file: relPath,
        line: i + 1,
        kind: 'empty-catch',
        severity: 'medium',
        detail: 'Empty catch block silently drops errors',
      });
    }

    const fnM = fnStartRe.exec(trimmed);
    if (fnM) {
      const fnName = fnM[1] || '<anonymous>';
      const params = fnM[2].trim() ? fnM[2].split(',').length : 0;
      if (params > 6) {
        smells.push({
          file: relPath,
          line: i + 1,
          kind: 'param-bloat',
          severity: 'low',
          detail: `Function ${fnName} takes ${params} parameters (prefer an options object)`,
        });
      }
      if (trimmed.includes('{')) {
        fnStack.push({ name: fnName, startLine: i + 1, entryDepth: braceDepth, maxLocalDepth: 0 });
      }
    }

    let peakDepth = braceDepth;
    for (let c = 0; c < trimmed.length; c += 1) {
      if (trimmed[c] === '{') {
        braceDepth += 1;
        if (braceDepth > peakDepth) peakDepth = braceDepth;
      } else if (trimmed[c] === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
      }
    }

    for (const f of fnStack) {
      const relDepth = peakDepth - f.entryDepth;
      if (relDepth > f.maxLocalDepth) f.maxLocalDepth = relDepth;
    }

    while (fnStack.length > 0 && braceDepth <= fnStack[fnStack.length - 1].entryDepth) {
      const finished = fnStack.pop();
      const span = (i + 1) - finished.startLine + 1;
      if (span > 110) {
        smells.push({
          file: relPath,
          line: finished.startLine,
          kind: 'long-function',
          severity: span > 200 ? 'high' : 'medium',
          detail: `Function ${finished.name} spans ${span} lines`,
        });
      }
      if (finished.maxLocalDepth >= 6) {
        smells.push({
          file: relPath,
          line: finished.startLine,
          kind: 'deep-nesting',
          severity: 'medium',
          detail: `Function ${finished.name} nests ${finished.maxLocalDepth} levels deep`,
        });
      }
    }
  }

  return smells;
}

/**
 * Scan workspace source files for maintainability smells.
 * @param {{cwd?: string, path?: string, maxResults?: number}} [options]
 * @returns {object}
 */
function scanWorkspaceSmells(options = {}) {
  const base = path.resolve(options.cwd || process.cwd());
  const target = options.path ? path.resolve(base, options.path) : base;
  const maxResults = Math.min(Math.max(Number(options.maxResults) || 40, 5), 150);

  const files = [];
  const queue = [target];
  while (queue.length > 0 && files.length < 600) {
    const cur = queue.shift();
    let entries;
    try {
      const st = fs.statSync(cur);
      if (st.isFile()) {
        files.push(cur);
        continue;
      }
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.isFile() && CODE_EXTS.has(path.extname(entry.name).toLowerCase())) files.push(full);
    }
  }

  const allSmells = [];
  const byKind = {};
  for (const full of files) {
    let raw;
    try {
      raw = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    const rel = path.relative(base, full).replace(/\\/g, '/') || path.basename(full);
    const hits = scanFileSmells(rel, raw);
    for (const h of hits) {
      byKind[h.kind] = (byKind[h.kind] || 0) + 1;
      allSmells.push(h);
    }
  }

  const sevRank = { high: 3, medium: 2, low: 1 };
  allSmells.sort((a, b) => (sevRank[b.severity] || 0) - (sevRank[a.severity] || 0) || a.file.localeCompare(b.file));

  return {
    ok: true,
    filesScanned: files.length,
    totalSmells: allSmells.length,
    byKind,
    smells: allSmells.slice(0, maxResults),
  };
}

function formatSmellsReport(report) {
  if (!report || !report.ok) return 'Code Smells Scanner failed.';
  const kindSummary = Object.entries(report.byKind).map(([k, v]) => `${k}=${v}`).join(', ') || 'none';
  const lines = [
    `Code Smells Scanner — ${report.totalSmells} finding(s) across ${report.filesScanned} file(s) [${kindSummary}]`,
  ];
  for (const s of report.smells.slice(0, 25)) {
    lines.push(`  • [${s.severity.toUpperCase()}] ${s.file}:${s.line} (${s.kind}) — ${s.detail}`);
  }
  return lines.join('\n');
}

module.exports = {
  scanFileSmells,
  scanWorkspaceSmells,
  formatSmellsReport,
};
