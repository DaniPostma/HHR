'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage']);

function walkJsFiles(rootDir) {
  const out = [];
  const queue = [rootDir];
  while (queue.length > 0 && out.length < 800) {
    const dir = queue.shift();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (SKIP_DIRS.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) queue.push(full);
      else if (ent.isFile() && ent.name.endsWith('.js')) out.push(full);
    }
  }
  return out;
}

function extractModuleExports(code) {
  const names = new Set();
  const block = /module\.exports\s*=\s*\{([\s\S]*?)\};/m.exec(code);
  if (block) {
    for (const part of block[1].split(',')) {
      const m = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)/.exec(part.replace(/\/\/[^\n]*/g, ''));
      if (m) names.add(m[1]);
    }
  }
  for (const m of code.matchAll(/exports\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g)) {
    names.add(m[1]);
  }
  return [...names];
}

function findUnusedExports(options = {}) {
  const root = path.resolve(options.cwd || process.cwd());
  const scanSubdir = path.join(root, options.dir || 'src');
  const sourceFiles = walkJsFiles(fs.existsSync(scanSubdir) ? scanSubdir : root);
  const searchCorpusFiles = [...sourceFiles];
  const testsDir = path.join(root, 'tests');
  if (fs.existsSync(testsDir)) searchCorpusFiles.push(...walkJsFiles(testsDir));

  const contents = new Map();
  for (const f of searchCorpusFiles) {
    try { contents.set(f, fs.readFileSync(f, 'utf8')); } catch {}
  }

  const unused = [];
  let totalExports = 0;
  for (const file of sourceFiles) {
    const code = contents.get(file) || '';
    const rel = path.relative(root, file).replace(/\\/g, '/');
    const exportsList = extractModuleExports(code);
    totalExports += exportsList.length;
    for (const sym of exportsList) {
      if (sym === 'default' || sym.length <= 2) continue;
      let externalRefs = 0;
      const symRe = new RegExp(`\\b${sym}\\b`);
      for (const [otherFile, otherCode] of contents.entries()) {
        if (otherFile === file) continue;
        if (symRe.test(otherCode)) { externalRefs += 1; break; }
      }
      if (externalRefs === 0) unused.push({ file: rel, symbol: sym });
    }
  }

  return { ok: true, root, filesScanned: sourceFiles.length, totalExports, unusedCount: unused.length, unused };
}

function formatUnusedExportsReport(report) {
  const r = report || {};
  const lines = [
    `Dead Exports Scan — ${r.root || '.'}`,
    `Checked ${r.totalExports || 0} exports across ${r.filesScanned || 0} files · ${r.unusedCount || 0} unreferenced externally`,
  ];
  for (const item of (r.unused || []).slice(0, 35)) {
    lines.push(`  • ${item.file} -> ${item.symbol}`);
  }
  if ((r.unusedCount || 0) > 35) lines.push(`  … (${r.unusedCount - 35} more)`);
  return lines.join('\n');
}

module.exports = { findUnusedExports, formatUnusedExportsReport };
