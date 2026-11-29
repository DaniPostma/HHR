'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.venv', 'venv', '__pycache__']);
const TEST_FILE_RE = /(?:\.(?:test|spec)|run-tests)\.(?:[cm]?js|tsx?|py)$/i;
const SRC_FILE_RE = /\.(?:[cm]?js|tsx?|py)$/i;

function walkAllFiles(dir, out = [], limit = 1200) {
  if (out.length >= limit) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    if (out.length >= limit) break;
    if (SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkAllFiles(full, out, limit);
    else if (e.isFile() && SRC_FILE_RE.test(e.name)) out.push(full);
  }
  return out;
}

/**
 * Resolve relative requires/imports inside a test file to concrete workspace paths.
 * @param {string} testFile
 * @param {string} content
 * @returns {string[]}
 */
function extractTestedTargets(testFile, content) {
  const hits = new Set();
  const re = /(?:require\s*\(\s*|\bfrom\s+)['"](\.[^'"]+)['"]/g;
  const exts = ['', '.js', '.cjs', '.mjs', '.ts', '.tsx', '.py'];
  let m;
  while ((m = re.exec(content)) !== null) {
    const base = path.resolve(path.dirname(testFile), m[1]);
    for (const ext of exts) {
      const cand = base + ext;
      try {
        if (fs.statSync(cand).isFile()) {
          hits.add(cand);
          break;
        }
      } catch {}
    }
  }
  return [...hits];
}

/**
 * Map workspace source modules to test files that import or target them, surfacing coverage gaps.
 * @param {{cwd?: string, path?: string}} [options]
 * @returns {object}
 */
function mapTestsToSources(options = {}) {
  const root = path.resolve(options.path || options.cwd || process.cwd());
  const allFiles = walkAllFiles(root);

  const testFiles = [];
  const sourceFiles = [];

  for (const full of allFiles) {
    const rel = path.relative(root, full).replace(/\\/g, '/');
    const inTestsDir = rel.startsWith('tests/') || rel.startsWith('test/') || rel.includes('/__tests__/');
    if (inTestsDir || TEST_FILE_RE.test(full)) {
      testFiles.push({ full, rel });
    } else if (!rel.startsWith('scripts/')) {
      sourceFiles.push({ full, rel });
    }
  }

  const coverageMap = new Map();
  for (const s of sourceFiles) coverageMap.set(s.full, []);

  for (const tf of testFiles) {
    let raw = '';
    try {
      raw = fs.readFileSync(tf.full, 'utf8');
    } catch {
      continue;
    }
    const directTargets = extractTestedTargets(tf.full, raw);
    for (const tgt of directTargets) {
      if (coverageMap.has(tgt)) {
        coverageMap.get(tgt).push(tf.rel);
      }
    }
  }

  const covered = [];
  const uncovered = [];
  for (const s of sourceFiles) {
    const linked = [...new Set(coverageMap.get(s.full) || [])];
    if (linked.length > 0) {
      covered.push({ source: s.rel, tests: linked });
    } else {
      uncovered.push(s.rel);
    }
  }

  const coveragePct = sourceFiles.length > 0
    ? Math.round((covered.length / sourceFiles.length) * 100)
    : 100;

  return {
    ok: true,
    root,
    sourceCount: sourceFiles.length,
    testFileCount: testFiles.length,
    coveredCount: covered.length,
    uncoveredCount: uncovered.length,
    coveragePct,
    covered,
    uncovered,
    testFiles: testFiles.map((t) => t.rel),
  };
}

/**
 * Format a mapTestsToSources() report.
 * @param {object} report
 * @returns {string}
 */
function formatTestMapReport(report) {
  if (!report.ok) return `Test Mapper Error: ${report.error}`;
  const lines = [
    `Test-to-Source Map — ${report.coveredCount}/${report.sourceCount} source files directly referenced (${report.coveragePct}%), ${report.testFileCount} test file(s)`,
  ];
  if (report.covered.length > 0) {
    lines.push('');
    lines.push(`Covered Modules (${report.covered.length}):`);
    for (const item of report.covered.slice(0, 20)) {
      lines.push(`  • ${item.source} <- ${item.tests.join(', ')}`);
    }
  }
  if (report.uncovered.length > 0) {
    lines.push('');
    lines.push(`Untargeted Modules (${report.uncovered.length}):`);
    for (const u of report.uncovered.slice(0, 25)) {
      lines.push(`  • ${u}`);
    }
    if (report.uncovered.length > 25) {
      lines.push(`  ... (+${report.uncovered.length - 25} more)`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  extractTestedTargets,
  mapTestsToSources,
  formatTestMapReport,
};
