'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.venv', 'venv', '__pycache__']);
const SCAN_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.cpp', '.hpp', '.h', '.py', '.sh']);
const TAG_RE = /\b(TODO|FIXME|HACK|XXX|BUG|NOTE)\b\s*[:\-]?\s*(.*)$/i;

function walkFiles(rootDir, maxFiles = 600) {
  const files = [];
  const queue = [rootDir];
  while (queue.length > 0 && files.length < maxFiles) {
    const dir = queue.shift();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (files.length >= maxFiles) break;
      if (SKIP_DIRS.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) queue.push(full);
      else if (ent.isFile() && SCAN_EXTS.has(path.extname(ent.name).toLowerCase())) files.push(full);
    }
  }
  return files;
}

function scanWorkspaceTodos(options = {}) {
  const root = path.resolve(options.cwd || process.cwd());
  const limit = Math.min(Math.max(Number(options.limit) || 120, 10), 400);
  const tagFilter = options.tag ? String(options.tag).toUpperCase() : '';
  const files = walkFiles(root);
  const counts = { FIXME: 0, BUG: 0, HACK: 0, XXX: 0, TODO: 0, NOTE: 0 };
  const items = [];

  for (const file of files) {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const rel = path.relative(root, file).replace(/\\/g, '/');
    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const m = TAG_RE.exec(lines[i]);
      if (!m) continue;
      const tag = m[1].toUpperCase();
      if (tagFilter && tag !== tagFilter) continue;
      counts[tag] = (counts[tag] || 0) + 1;
      if (items.length < limit) {
        items.push({ tag, file: rel, line: i + 1, text: String(m[2] || lines[i]).trim().slice(0, 140) });
      }
    }
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { ok: true, root, filesScanned: files.length, total, counts, items };
}

function formatTodosReport(report) {
  const r = report || {};
  const lines = [
    `Workspace Annotations — ${r.root || '.'}`,
    `Scanned ${r.filesScanned || 0} file(s) · ${r.total || 0} marker(s): ` +
      Object.entries(r.counts || {}).map(([k, v]) => `${k}=${v}`).join(', '),
    '',
  ];
  for (const item of (r.items || []).slice(0, 40)) {
    lines.push(`  [${item.tag}] ${item.file}:${item.line} — ${item.text}`);
  }
  if ((r.total || 0) > 40) lines.push(`  … (${r.total - 40} more)`);
  return lines.join('\n');
}

module.exports = { scanWorkspaceTodos, formatTodosReport };
