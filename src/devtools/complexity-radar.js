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

const ANALYZABLE_EXTS = new Set(['.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '.py', '.go', '.rs']);

/**
 * Analyze a single source string for LoC, comments, cyclomatic branch count, nesting depth,
 * and top-level/nested function spans.
 * @param {string} source
 * @returns {{lines: number, codeLines: number, commentLines: number, blankLines: number, branchCount: number, complexityScore: number, maxNesting: number, functionCount: number, longestFunctionLines: number}}
 */
function scoreSourceMetrics(source) {
  const lines = String(source || '').split(/\r?\n/);
  let codeLines = 0;
  let commentLines = 0;
  let blankLines = 0;
  let branchCount = 0;
  let braceDepth = 0;
  let maxNesting = 0;
  let functionCount = 0;
  let longestFunctionLines = 0;
  let inBlockComment = false;

  const fnStack = [];
  const branchRe = /\b(if|else\s+if|for|while|case|catch|elif|except)\b|\?\s*[^:\n]+\s*:|&&|\|\|/g;
  const fnDeclRe = /(?:^|\s)(?:async\s+)?function\b|(?:^|\s)def\s+[A-Za-z_]|=>\s*\{|(?:^|\s)fn\s+[A-Za-z_]|(?:^|\s)func\s+/;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) {
      blankLines += 1;
      continue;
    }

    if (inBlockComment) {
      commentLines += 1;
      if (trimmed.includes('*/')) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith('/*')) {
      commentLines += 1;
      if (!trimmed.includes('*/')) inBlockComment = true;
      continue;
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
      commentLines += 1;
      continue;
    }

    codeLines += 1;
    const matches = trimmed.match(branchRe);
    if (matches) branchCount += matches.length;

    const opens = (trimmed.match(/\{/g) || []).length;
    const closes = (trimmed.match(/\}/g) || []).length;

    if (fnDeclRe.test(trimmed)) {
      functionCount += 1;
      if (opens > closes || trimmed.includes('{')) {
        fnStack.push({ startLine: i + 1, entryDepth: braceDepth });
      }
    }

    braceDepth += opens - closes;
    if (braceDepth < 0) braceDepth = 0;
    if (braceDepth > maxNesting) maxNesting = braceDepth;

    while (fnStack.length > 0 && braceDepth <= fnStack[fnStack.length - 1].entryDepth) {
      const finished = fnStack.pop();
      const span = (i + 1) - finished.startLine + 1;
      if (span > longestFunctionLines) longestFunctionLines = span;
    }
  }

  const complexityScore = 1 + branchCount + Math.max(0, maxNesting - 2) * 2;
  return {
    lines: lines.length,
    codeLines,
    commentLines,
    blankLines,
    branchCount,
    complexityScore,
    maxNesting,
    functionCount,
    longestFunctionLines,
  };
}

/**
 * Walk files and rank complexity hotspots in a directory or single file.
 * @param {{cwd?: string, targetPath?: string, topN?: number}} [options]
 * @returns {object}
 */
function analyzeComplexity(options = {}) {
  const baseCwd = path.resolve(options.cwd || process.cwd());
  const target = options.targetPath ? path.resolve(baseCwd, options.targetPath) : baseCwd;
  const topN = Math.min(Math.max(Number(options.topN) || 20, 5), 100);

  const files = [];
  try {
    const stat = fs.statSync(target);
    if (stat.isFile()) {
      files.push(target);
    } else if (stat.isDirectory()) {
      const queue = [target];
      while (queue.length > 0 && files.length < 800) {
        const cur = queue.shift();
        let entries;
        try {
          entries = fs.readdirSync(cur, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (SKIP_DIRS.has(entry.name)) continue;
          const full = path.join(cur, entry.name);
          if (entry.isDirectory()) {
            queue.push(full);
          } else if (entry.isFile() && ANALYZABLE_EXTS.has(path.extname(entry.name).toLowerCase())) {
            files.push(full);
          }
        }
      }
    }
  } catch (err) {
    return { ok: false, error: err.message, files: [], totals: {} };
  }

  const entries = [];
  let totalLines = 0;
  let totalCodeLines = 0;
  let totalComments = 0;
  let totalBranches = 0;

  for (const file of files) {
    let raw;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const m = scoreSourceMetrics(raw);
    totalLines += m.lines;
    totalCodeLines += m.codeLines;
    totalComments += m.commentLines;
    totalBranches += m.branchCount;
    entries.push({
      file: path.relative(baseCwd, file).replace(/\\/g, '/') || path.basename(file),
      ...m,
    });
  }

  entries.sort((a, b) => b.complexityScore - a.complexityScore || b.codeLines - a.codeLines);
  const hotspots = entries.slice(0, topN);

  return {
    ok: true,
    root: target,
    filesAnalyzed: entries.length,
    totals: {
      lines: totalLines,
      codeLines: totalCodeLines,
      commentLines: totalComments,
      branchCount: totalBranches,
      avgLinesPerFile: entries.length ? Math.round(totalLines / entries.length) : 0,
    },
    hotspots,
  };
}

/**
 * Format an analyzeComplexity() report.
 * @param {object} report
 * @returns {string}
 */
function formatComplexityReport(report) {
  if (!report.ok) return `Complexity Radar Error: ${report.error}`;
  const t = report.totals;
  const lines = [
    `Complexity Radar — ${report.filesAnalyzed} file(s), ${t.lines} lines (${t.codeLines} code, ${t.commentLines} comments, avg ${t.avgLinesPerFile}/file)`,
    '',
    'Top Hotspots (by cyclomatic/nesting score):',
  ];
  for (const h of report.hotspots) {
    lines.push(
      `  • ${h.file.padEnd(36)} score=${String(h.complexityScore).padStart(4)}  loc=${String(h.codeLines).padStart(4)}  branches=${String(h.branchCount).padStart(3)}  nest=${h.maxNesting}  fns=${h.functionCount}`,
    );
  }
  return lines.join('\n');
}

module.exports = {
  scoreSourceMetrics,
  analyzeComplexity,
  formatComplexityReport,
};
