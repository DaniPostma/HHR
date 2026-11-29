'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.venv', 'venv', '__pycache__']);
const JS_TS_EXTS = new Set(['.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx']);
const BUILTIN_WORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'await', 'async', 'new', 'throw',
  'require', 'console', 'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Promise',
  'Date', 'RegExp', 'Error', 'Map', 'Set', 'Buffer', 'process', 'parseInt', 'parseFloat', 'isNaN',
]);

function walkJsFiles(root, maxFiles = 500) {
  const out = [];
  const queue = [root];
  while (queue.length > 0 && out.length < maxFiles) {
    const cur = queue.shift();
    let entries;
    try {
      const st = fs.statSync(cur);
      if (st.isFile()) {
        if (JS_TS_EXTS.has(path.extname(cur).toLowerCase())) out.push(cur);
        continue;
      }
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (SKIP_DIRS.has(e.name)) continue;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) queue.push(full);
      else if (e.isFile() && JS_TS_EXTS.has(path.extname(e.name).toLowerCase())) out.push(full);
    }
  }
  return out;
}

/**
 * Extract function declarations and intra-file/inter-file call edges from source text.
 * @param {string} relPath
 * @param {string} source
 * @returns {{functions: Array<{id: string, name: string, file: string, line: number, calls: string[]}>}}
 */
function extractFunctionUnits(relPath, source) {
  const lines = String(source || '').split(/\r?\n/);
  const functions = [];
  const fnRe = /(?:^|\s)(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(|(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>\s*\{/;
  const callRe = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;

  let braceDepth = 0;
  let currentFn = null;
  let currentEntryDepth = 0;
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (inBlockComment) {
      if (trimmed.includes('*/')) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) inBlockComment = true;
      continue;
    }
    if (trimmed.startsWith('//')) continue;

    if (!currentFn) {
      const m = fnRe.exec(trimmed);
      if (m) {
        const name = m[1] || m[2];
        currentFn = {
          id: `${relPath}:${name}`,
          name,
          file: relPath,
          line: i + 1,
          calls: new Set(),
        };
        currentEntryDepth = braceDepth;
      }
    }

    if (currentFn) {
      let cm;
      callRe.lastIndex = 0;
      while ((cm = callRe.exec(trimmed)) !== null) {
        const callee = cm[1];
        if (!BUILTIN_WORDS.has(callee) && callee !== currentFn.name) {
          currentFn.calls.add(callee);
        }
      }
    }

    const opens = (trimmed.match(/\{/g) || []).length;
    const closes = (trimmed.match(/\}/g) || []).length;
    braceDepth = Math.max(0, braceDepth + opens - closes);

    if (currentFn && braceDepth <= currentEntryDepth && (trimmed.includes('}') || opens > 0)) {
      if (braceDepth <= currentEntryDepth) {
        functions.push({
          ...currentFn,
          calls: [...currentFn.calls],
        });
        currentFn = null;
      }
    }
  }

  if (currentFn) {
    functions.push({ ...currentFn, calls: [...currentFn.calls] });
  }
  return { functions };
}

/**
 * Build workspace call graph, compute fan-in/fan-out per function, and rank architectural hubs.
 * @param {{cwd?: string, path?: string, topN?: number}} [options]
 * @returns {object}
 */
function analyzeModuleCallGraph(options = {}) {
  const base = path.resolve(options.cwd || process.cwd());
  const target = options.path ? path.resolve(base, options.path) : base;
  const topN = Math.min(Math.max(Number(options.topN) || 15, 5), 60);

  const files = walkJsFiles(target);
  const allFns = [];
  const nameCounts = new Map();
  const fanIn = new Map();
  const rawContents = [];

  for (const full of files) {
    let raw;
    try {
      raw = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    const rel = path.relative(base, full).replace(/\\/g, '/') || path.basename(full);
    rawContents.push({ rel, raw });
    const { functions } = extractFunctionUnits(rel, raw);
    for (const fn of functions) {
      allFns.push(fn);
      nameCounts.set(fn.name, (nameCounts.get(fn.name) || 0) + 1);
      if (!fanIn.has(fn.name)) fanIn.set(fn.name, 0);
    }
  }

  for (const fn of allFns) {
    for (const callee of fn.calls) {
      if (fanIn.has(callee)) {
        fanIn.set(callee, fanIn.get(callee) + 1);
      }
    }
  }

  const rankedHubs = allFns
    .map((fn) => ({
      id: fn.id,
      name: fn.name,
      file: fn.file,
      line: fn.line,
      fanOut: fn.calls.length,
      fanIn: fanIn.get(fn.name) || 0,
      centrality: fn.calls.length + (fanIn.get(fn.name) || 0) * 2,
    }))
    .sort((a, b) => b.centrality - a.centrality || b.fanIn - a.fanIn || a.name.localeCompare(b.name));

  // Uncalled helpers (declared cleanly inside scanned files with zero internal callers & non-exported guess)
  const exportedBlob = rawContents.map((c) => c.raw).join('\n');
  const potentialDead = allFns
    .filter((fn) => (fanIn.get(fn.name) || 0) === 0 && !new RegExp(`\\b(?:exports\\.|module\\.exports[^;]*\\b)${fn.name}\\b`).test(exportedBlob))
    .map((fn) => ({ name: fn.name, file: fn.file, line: fn.line }));

  return {
    ok: true,
    filesScanned: files.length,
    totalFunctions: allFns.length,
    totalEdges: allFns.reduce((acc, f) => acc + f.calls.length, 0),
    topHubs: rankedHubs.slice(0, topN),
    orphanFunctions: potentialDead.slice(0, topN),
  };
}

function formatCallGraphReport(report) {
  if (!report || !report.ok) return 'Call Graph Analyzer failed.';
  const lines = [
    `Call Graph & Cohesion — ${report.totalFunctions} function(s) across ${report.filesScanned} file(s), ${report.totalEdges} call edge(s)`,
    '',
    'Top Architectural Hubs (by fan-in + fan-out):',
  ];
  for (const h of report.topHubs) {
    lines.push(`  • ${h.name.padEnd(28)} in=${String(h.fanIn).padStart(2)} out=${String(h.fanOut).padStart(2)}  (${h.file}:${h.line})`);
  }
  if (report.orphanFunctions.length > 0) {
    lines.push('');
    lines.push(`Potentially Unreferenced Non-Exported Functions (${report.orphanFunctions.length}):`);
    for (const o of report.orphanFunctions.slice(0, 12)) {
      lines.push(`  • ${o.name} (${o.file}:${o.line})`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  extractFunctionUnits,
  analyzeModuleCallGraph,
  formatCallGraphReport,
};
