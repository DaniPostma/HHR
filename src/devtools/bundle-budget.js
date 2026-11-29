'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.venv', 'venv', '__pycache__']);
const TEXT_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.cpp', '.hpp', '.h', '.py', '.json', '.md', '.sh', '.css']);

function analyzeWorkspaceBudget(options = {}) {
  const root = path.resolve(options.cwd || process.cwd());
  const warnLines = Math.max(200, Number(options.warnLines) || 900);
  const byExt = new Map();
  const byTopDir = new Map();
  const largeFiles = [];
  let totalFiles = 0;
  let totalBytes = 0;
  let totalLines = 0;

  const queue = [root];
  while (queue.length > 0 && totalFiles < 2000) {
    const dir = queue.shift();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (SKIP_DIRS.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { queue.push(full); continue; }
      if (!ent.isFile()) continue;
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      const rel = path.relative(root, full).replace(/\\/g, '/');
      const ext = path.extname(ent.name).toLowerCase() || '(none)';
      const top = rel.includes('/') ? rel.split('/')[0] : '.';
      let linesCount = 0;
      if (TEXT_EXTS.has(ext) && st.size <= 512 * 1024) {
        try { linesCount = fs.readFileSync(full, 'utf8').split(/\r?\n/).length; } catch {}
      }

      totalFiles += 1;
      totalBytes += st.size;
      totalLines += linesCount;

      const extRec = byExt.get(ext) || { ext, files: 0, bytes: 0, lines: 0 };
      extRec.files += 1;
      extRec.bytes += st.size;
      extRec.lines += linesCount;
      byExt.set(ext, extRec);

      const dirRec = byTopDir.get(top) || { dir: top, files: 0, bytes: 0, lines: 0 };
      dirRec.files += 1;
      dirRec.bytes += st.size;
      dirRec.lines += linesCount;
      byTopDir.set(top, dirRec);

      if (linesCount >= warnLines) {
        largeFiles.push({ path: rel, lines: linesCount, kb: Math.round(st.size / 1024) });
      }
    }
  }

  largeFiles.sort((a, b) => b.lines - a.lines);
  return {
    ok: true,
    root,
    totalFiles,
    totalKb: Math.round(totalBytes / 1024),
    totalLines,
    byExt: [...byExt.values()].sort((a, b) => b.lines - a.lines || b.bytes - a.bytes),
    byTopDir: [...byTopDir.values()].sort((a, b) => b.lines - a.lines || b.bytes - a.bytes),
    largeFiles: largeFiles.slice(0, 20),
    warnLines,
  };
}

function formatBudgetReport(report) {
  const r = report || {};
  const lines = [
    `Workspace Code & Size Budget — ${r.root || '.'}`,
    `Total: ${r.totalFiles || 0} files · ${r.totalLines || 0} lines · ${r.totalKb || 0} KB`,
    '',
    'By Directory:',
  ];
  for (const d of (r.byTopDir || []).slice(0, 10)) {
    lines.push(`  ${d.dir.padEnd(14)} ${String(d.files).padStart(4)} files  ${String(d.lines).padStart(7)} lines  ${String(Math.round(d.bytes / 1024)).padStart(5)} KB`);
  }
  lines.push('', `Oversized Files (>= ${r.warnLines || 900} lines):`);
  if (!r.largeFiles || !r.largeFiles.length) lines.push('  None.');
  else for (const f of r.largeFiles.slice(0, 12)) lines.push(`  ${f.path} (${f.lines} lines, ${f.kb} KB)`);
  return lines.join('\n');
}

module.exports = { analyzeWorkspaceBudget, formatBudgetReport };
