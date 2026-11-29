'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
  '.venv',
  'venv',
  '__pycache__',
  'target',
]);

const CODE_EXTS = new Set([
  '.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx',
  '.py', '.go', '.rs', '.java', '.rb', '.php', '.sh',
]);

function escapeRegExp(text) {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Walk workspace code files for symbol cross-referencing.
 * @param {string} rootDir
 * @param {number} [maxFiles=1200]
 * @returns {string[]}
 */
function collectCodeFiles(rootDir, maxFiles = 1200) {
  const out = [];
  const queue = [rootDir];
  while (queue.length > 0 && out.length < maxFiles) {
    const cur = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (out.length >= maxFiles) break;
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        queue.push(full);
      } else if (entry.isFile() && CODE_EXTS.has(path.extname(entry.name).toLowerCase())) {
        out.push(full);
      }
    }
  }
  return out;
}

/**
 * Classify whether a line is a definition of `symbol`, an export, or a reference.
 * @param {string} line
 * @param {string} escapedSymbol
 * @returns {'definition'|'export'|'reference'}
 */
function classifyLineMatch(line, escapedSymbol) {
  const defPatterns = [
    new RegExp(`^\\s*(?:async\\s+)?function\\s+${escapedSymbol}\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:class|interface|type|enum|struct|trait)\\s+${escapedSymbol}\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:const|let|var)\\s+${escapedSymbol}\\s*=`),
    new RegExp(`^\\s*def\\s+${escapedSymbol}\\b`),
    new RegExp(`^\\s*(?:pub\\s+)?fn\\s+${escapedSymbol}\\b`),
    new RegExp(`^\\s*func\\s+(?:\\([^)]+\\)\\s+)?${escapedSymbol}\\b`),
    new RegExp(`^\\s*${escapedSymbol}\\s*:\\s*(?:async\\s+)?(?:function|\\([^)]*\\)\\s*=>)`),
  ];
  for (const re of defPatterns) {
    if (re.test(line)) return 'definition';
  }
  const exportPatterns = [
    new RegExp(`module\\.exports\\b.*\\b${escapedSymbol}\\b`),
    new RegExp(`^\\s*export\\s*\\{[^}]*\\b${escapedSymbol}\\b`),
    new RegExp(`^\\s*${escapedSymbol}\\s*,?\\s*$`),
  ];
  for (const re of exportPatterns) {
    if (re.test(line)) return 'export';
  }
  return 'reference';
}

/**
 * Find definitions, exports, and references for a symbol identifier across the workspace.
 * @param {string} symbol
 * @param {{cwd?: string, path?: string, maxMatches?: number}} [options]
 * @returns {{ok: boolean, symbol: string, error?: string, filesScanned: number, definitions: Array<object>, exports: Array<object>, references: Array<object>, filesTouched: number}}
 */
function findSymbolReferences(symbol, options = {}) {
  const cleanSymbol = String(symbol || '').trim();
  if (!cleanSymbol || !/^[A-Za-z_$][A-Za-z0-9_$.-]*$/.test(cleanSymbol)) {
    return {
      ok: false,
      symbol: cleanSymbol,
      error: 'Provide a valid identifier symbol name (e.g. runTurn or WorkflowRunner).',
      filesScanned: 0,
      definitions: [],
      exports: [],
      references: [],
      filesTouched: 0,
    };
  }

  const root = path.resolve(options.path || options.cwd || process.cwd());
  const maxMatches = Math.min(Math.max(Number(options.maxMatches) || 120, 10), 400);
  const escaped = escapeRegExp(cleanSymbol);
  const wordRegex = new RegExp(`(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`);

  const files = collectCodeFiles(root);
  const definitions = [];
  const exportsList = [];
  const references = [];
  const touchedFiles = new Set();

  for (const filePath of files) {
    let raw;
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > 512 * 1024) continue;
      raw = fs.readFileSync(filePath, 'utf8');
    } catch {
      continue;
    }
    if (!raw.includes(cleanSymbol)) continue;

    const rel = path.relative(root, filePath).replace(/\\/g, '/');
    const lines = raw.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      if (!wordRegex.test(line)) continue;
      const totalFound = definitions.length + exportsList.length + references.length;
      if (totalFound >= maxMatches) break;

      const kind = classifyLineMatch(line, escaped);
      const entry = {
        file: rel,
        line: idx + 1,
        kind,
        snippet: line.trim().slice(0, 140),
      };
      touchedFiles.add(rel);
      if (kind === 'definition') definitions.push(entry);
      else if (kind === 'export') exportsList.push(entry);
      else references.push(entry);
    }
  }

  return {
    ok: true,
    symbol: cleanSymbol,
    filesScanned: files.length,
    definitions,
    exports: exportsList,
    references,
    filesTouched: touchedFiles.size,
  };
}

/**
 * Format symbol reference results.
 * @param {object} report
 * @returns {string}
 */
function formatSymbolRefsReport(report) {
  if (!report.ok) return `Symbol XRef Error: ${report.error}`;
  const total = report.definitions.length + report.exports.length + report.references.length;
  const lines = [
    `Symbol XRef: \`${report.symbol}\` — ${total} hit(s) across ${report.filesTouched} file(s) (${report.filesScanned} scanned)`,
  ];
  if (report.definitions.length > 0) {
    lines.push('');
    lines.push(`Definitions (${report.definitions.length}):`);
    for (const d of report.definitions) {
      lines.push(`  • ${d.file}:${d.line}  ${d.snippet}`);
    }
  }
  if (report.exports.length > 0) {
    lines.push('');
    lines.push(`Exports (${report.exports.length}):`);
    for (const e of report.exports) {
      lines.push(`  • ${e.file}:${e.line}  ${e.snippet}`);
    }
  }
  if (report.references.length > 0) {
    lines.push('');
    lines.push(`References (${report.references.length}):`);
    for (const r of report.references.slice(0, 60)) {
      lines.push(`  • ${r.file}:${r.line}  ${r.snippet}`);
    }
    if (report.references.length > 60) {
      lines.push(`  ... (+${report.references.length - 60} more)`);
    }
  }
  if (total === 0) lines.push('  (no matching definitions or references found)');
  return lines.join('\n');
}

module.exports = {
  collectCodeFiles,
  classifyLineMatch,
  findSymbolReferences,
  formatSymbolRefsReport,
};
