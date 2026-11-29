'use strict';

// vanguard.js — HHR v2.4.0 ("Vanguard") zero-overhead local workflow commands:
//   /find <query>        — instant filename + content search across repo
//   /tree [dir] [depth]  — visual Unicode directory tree with file counts & sizes
//   /todo [dir]          — scan TODO / FIXME / BUG / HACK / XXX items with line numbers
//   /quickfix [target]   — pre-run syntax/lint/git checks & craft a 1-round fix prompt
//   /stash [op]          — safe git stash list / save / pop wrapper
//   /bench               — provider latency probe + session speed/token telemetry

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.vercel',
  'coverage', '__pycache__', 'target', '.tmp-s9', '.turbo', '.cache',
]);
const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.tar', '.gz',
  '.woff', '.woff2', '.ttf', '.otf', '.mp3', '.mp4', '.wav', '.iso', '.img', '.fat',
  '.exe', '.dll', '.so', '.dylib', '.o', '.a', '.pyc', '.wasm',
]);
const CODE_EXTS = new Set([
  '.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.rb',
  '.php', '.java', '.kt', '.swift', '.c', '.cc', '.cpp', '.h', '.hpp', '.cs',
  '.sh', '.bash', '.zsh', '.css', '.scss', '.html', '.json', '.yaml', '.yml',
  '.toml', '.md', '.sql', '.env',
]);

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
}

function resolveInside(cwd, rawTarget = '.') {
  const root = path.resolve(cwd || process.cwd());
  const clean = String(rawTarget || '.').trim().replace(/^["']|["']$/g, '') || '.';
  const target = path.resolve(root, clean);
  if (target !== root && !target.startsWith(root + path.sep)) {
    return { ok: false, error: `Path "${clean}" escapes the workspace root.` };
  }
  if (!fs.existsSync(target)) {
    // Try bugswatter's typo-tolerant folder lookup when available
    try {
      const bs = require('./bugswatter');
      if (bs && typeof bs.resolveTargetDir === 'function') {
        const res = bs.resolveTargetDir(root, clean);
        if (res && res.ok) return { ok: true, dir: res.dir, rel: res.rel, correctedFrom: res.correctedFrom || '' };
      }
    } catch (_) {}
    return { ok: false, error: `Path not found: ${clean}` };
  }
  const rel = path.relative(root, target) || '.';
  return { ok: true, dir: target, rel, correctedFrom: '' };
}

function walkSourceFiles(rootDir, maxFiles = 500) {
  const files = [];
  const stack = [rootDir];
  while (stack.length && files.length < maxFiles) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch (_) { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (files.length >= maxFiles) break;
      if (ent.name === '.git' || SKIP_DIRS.has(ent.name)) continue;
      if (ent.name.startsWith('.') && ent.name !== '.hhr' && ent.name !== '.vercelignore') continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!BINARY_EXTS.has(ext)) files.push(full);
      }
    }
  }
  return files;
}

// 1. /find <query> — combined filename + line content search
function runFind(cwd, rawQuery = '') {
  const query = String(rawQuery || '').trim();
  if (!query) {
    return {
      ok: false,
      text: 'Usage: /find <query>\nSearches file names and text contents across the workspace.',
    };
  }
  const root = path.resolve(cwd || process.cwd());
  const needle = query.toLowerCase();
  const files = walkSourceFiles(root, 600);
  const pathHits = [];
  const contentHits = [];

  for (const file of files) {
    const rel = path.relative(root, file) || path.basename(file);
    if (rel.toLowerCase().includes(needle) && pathHits.length < 20) {
      pathHits.push(rel);
    }
    if (contentHits.length >= 40) continue;
    let stat;
    try { stat = fs.statSync(file); } catch (_) { continue; }
    if (stat.size > 256 * 1024) continue;
    const ext = path.extname(file).toLowerCase();
    if (ext && !CODE_EXTS.has(ext) && ext !== '.txt') continue;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (_) { continue; }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes(needle)) {
        contentHits.push({ rel, line: i + 1, snippet: lines[i].trim().slice(0, 120) });
        if (contentHits.length >= 40) break;
      }
    }
  }

  const out = [`/find "${query}" (${files.length} files scanned)`];
  out.push('');
  out.push(`Path matches (${pathHits.length}):`);
  if (!pathHits.length) out.push('  (none)');
  else for (const p of pathHits) out.push(`  • ${p}`);

  out.push('');
  out.push(`Content matches (${contentHits.length}${contentHits.length >= 40 ? '+' : ''}):`);
  if (!contentHits.length) out.push('  (none)');
  else for (const h of contentHits) out.push(`  ${h.rel}:${h.line}  ${h.snippet}`);

  return { ok: true, pathHits, contentHits, text: out.join('\n') };
}

// 2. /tree [dir] [depth] — formatted Unicode directory tree
function runTree(cwd, rawArg = '') {
  const parts = String(rawArg || '').trim().split(/\s+/).filter(Boolean);
  let targetRaw = '.';
  let maxDepth = 3;
  for (const part of parts) {
    if (/^\d+$/.test(part)) {
      maxDepth = Math.max(1, Math.min(5, Number(part)));
    } else if (targetRaw === '.') {
      targetRaw = part;
    }
  }
  const resolved = resolveInside(cwd, targetRaw);
  if (!resolved.ok) return { ok: false, text: resolved.error };
  let stat;
  try { stat = fs.statSync(resolved.dir); } catch (_) { stat = null; }
  if (!stat || !stat.isDirectory()) return { ok: false, text: `"${resolved.rel}" is not a directory.` };

  const lines = [];
  if (resolved.correctedFrom) lines.push(`(resolved "${resolved.correctedFrom}" → "${resolved.rel}")`);
  lines.push(`${resolved.rel === '.' ? path.basename(resolved.dir) : resolved.rel}/`);

  let dirCount = 0;
  let fileCount = 0;
  let totalBytes = 0;
  const MAX_LINES = 160;
  let truncated = false;

  const visit = (dir, prefix, depth) => {
    if (lines.length >= MAX_LINES) { truncated = true; return; }
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    const filtered = entries
      .filter((e) => !SKIP_DIRS.has(e.name) && !(e.name.startsWith('.') && e.name !== '.hhr'))
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

    filtered.forEach((ent, index) => {
      if (lines.length >= MAX_LINES) { truncated = true; return; }
      const isLast = index === filtered.length - 1;
      const connector = isLast ? '└── ' : '├── ';
      const nextPrefix = prefix + (isLast ? '    ' : '│   ');
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        dirCount += 1;
        lines.push(`${prefix}${connector}${ent.name}/`);
        if (depth < maxDepth) visit(full, nextPrefix, depth + 1);
      } else if (ent.isFile()) {
        fileCount += 1;
        let size = 0;
        try { size = fs.statSync(full).size; } catch (_) {}
        totalBytes += size;
        lines.push(`${prefix}${connector}${ent.name} (${formatBytes(size)})`);
      }
    });
  };

  visit(resolved.dir, '', 1);
  if (truncated) lines.push('… (tree clipped at 160 rows; pass smaller path or depth)');
  lines.push('');
  lines.push(`Summary: ${dirCount} director${dirCount === 1 ? 'y' : 'ies'}, ${fileCount} file${fileCount === 1 ? '' : 's'}, ${formatBytes(totalBytes)} total (depth ${maxDepth}).`);
  return { ok: true, text: lines.join('\n') };
}

// 3. /todo [dir] — scan TODO / FIXME / BUG / HACK / XXX markers
function runTodoScan(cwd, rawTarget = '.') {
  const resolved = resolveInside(cwd, rawTarget || '.');
  if (!resolved.ok) return { ok: false, text: resolved.error };
  const root = path.resolve(cwd || process.cwd());
  const files = fs.statSync(resolved.dir).isDirectory()
    ? walkSourceFiles(resolved.dir, 500)
    : [resolved.dir];

  const items = [];
  const TAG_RE = /\b(FIXME|BUG|TODO|HACK|XXX)\b[:\s-]*(.*)/;

  for (const file of files) {
    if (items.length >= 80) break;
    let stat;
    try { stat = fs.statSync(file); } catch (_) { continue; }
    if (stat.size > 256 * 1024) continue;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (_) { continue; }
    const lines = text.split(/\r?\n/);
    const rel = path.relative(root, file) || path.basename(file);
    for (let i = 0; i < lines.length; i += 1) {
      const m = TAG_RE.exec(lines[i]);
      if (m) {
        items.push({
          tag: m[1].toUpperCase(),
          rel,
          line: i + 1,
          detail: (m[2] || lines[i]).trim().slice(0, 110),
        });
        if (items.length >= 80) break;
      }
    }
  }

  const out = [
    `/todo in ${resolved.rel === '.' ? 'workspace' : resolved.rel} (${files.length} files scanned · ${items.length} item${items.length === 1 ? '' : 's'})`,
  ];
  if (!items.length) {
    out.push('✓ No TODO / FIXME / BUG / HACK / XXX markers found.');
  } else {
    out.push('');
    for (const item of items) {
      out.push(`  [${item.tag}] ${item.rel}:${item.line} — ${item.detail}`);
    }
  }
  return { ok: true, items, text: out.join('\n') };
}

// 4. /quickfix [target] — fast in-process pre-checks + 1-round fix prompt
function runQuickfixPrecheck(cwd, rawTarget = '.') {
  const resolved = resolveInside(cwd, rawTarget || '.');
  if (!resolved.ok) return { ok: false, error: resolved.error };
  const root = path.resolve(cwd || process.cwd());
  const target = resolved.dir;
  const issues = [];

  // Syntax check all JS files in target
  const jsFiles = (fs.statSync(target).isDirectory() ? walkSourceFiles(target, 150) : [target])
    .filter((f) => /\.(js|cjs|mjs)$/.test(f));
  for (const file of jsFiles) {
    const res = spawnSync('node', ['--check', file], { cwd: root, encoding: 'utf8', timeout: 3000 });
    if (res.status !== 0) {
      issues.push(`Syntax error in ${path.relative(root, file)}:\n${(res.stderr || '').trim().slice(0, 600)}`);
    }
  }

  // Package lint check if available
  const pkgDirs = [target, path.join(root, 'tui')].filter((d, idx, arr) =>
    arr.indexOf(d) === idx && fs.existsSync(path.join(d, 'package.json')));
  for (const pkgDir of pkgDirs) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
      if (pkg && pkg.scripts && pkg.scripts.lint) {
        const res = spawnSync('npm', ['run', 'lint'], { cwd: pkgDir, encoding: 'utf8', timeout: 15000 });
        if (res.status !== 0) {
          issues.push(`Lint failed in ${path.relative(root, pkgDir) || '.'}:\n${(`${res.stdout || ''}\n${res.stderr || ''}`).trim().slice(0, 800)}`);
        }
      }
    } catch (_) {}
  }

  let gitStatus = '';
  try {
    gitStatus = execFileSync('git', ['status', '--short'], { cwd: root, encoding: 'utf8', timeout: 2500 }).trim();
  } catch (_) {}

  const prompt = [
    `Quickfix mode for ${resolved.rel === '.' ? 'workspace' : resolved.rel}.`,
    issues.length
      ? `Pre-check already found ${issues.length} issue(s):\n\n${issues.join('\n\n')}\n\nFix these exact issues directly in the minimal number of steps, then re-verify with one combined command.`
      : `All syntax/lint pre-checks passed (${jsFiles.length} JS files checked).${gitStatus ? ` Working tree changes:\n${gitStatus}\n\nInspect only the modified files for subtle bugs, regressions, or missing edge-case guards, fix anything broken, and verify in one pass.` : ' Inspect the target for subtle runtime bugs or broken edge cases and verify cleanly.'}`,
  ].join('\n\n');

  return {
    ok: true,
    targetRel: resolved.rel,
    checkedJsFiles: jsFiles.length,
    issues,
    prompt,
  };
}

// 5. /stash [list|save [msg]|pop] — safe git stash helper
function runStash(cwd, rawArg = '') {
  const root = path.resolve(cwd || process.cwd());
  const parts = String(rawArg || '').trim().split(/\s+/).filter(Boolean);
  const sub = (parts[0] || 'list').toLowerCase();
  const rest = parts.slice(1).join(' ').trim();

  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 8000 }).trim();

  try {
    if (sub === 'list' || sub === 'ls') {
      const out = git(['stash', 'list']);
      return { ok: true, text: out ? `Git stashes:\n${out}` : 'No stashes saved.' };
    }
    if (sub === 'save' || sub === 'push') {
      const label = rest || `hhr-stash-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      const out = git(['stash', 'push', '-u', '-m', label]);
      return { ok: true, text: out || `Saved stash: ${label}` };
    }
    if (sub === 'pop' || sub === 'apply') {
      const out = git(['stash', sub]);
      return { ok: true, text: out || `Applied stash (${sub}).` };
    }
    return { ok: false, text: 'Usage: /stash [list | save [message] | pop | apply]' };
  } catch (err) {
    return { ok: false, text: `Git stash failed: ${(err && (err.stderr || err.message)) || err}` };
  }
}

// 6. /bench — format live provider probe + session speed telemetry
function formatBenchReport({ providerId, providerLabel, modelId, probe, usage, turns = [] }) {
  const lines = [
    `Benchmark · ${providerLabel || providerId} (${providerId}) · model: ${modelId}`,
    '',
  ];
  if (probe) {
    if (probe.ok) {
      const modelsNote = probe.modelCount != null ? ` · ${probe.modelCount} model(s)` : '';
      lines.push(`Endpoint /models probe: ✓ ${probe.latencyMs}ms HTTP ${probe.status}${modelsNote}`);
    } else {
      lines.push(`Endpoint /models probe: ✗ ${probe.error || 'failed'} (${probe.latencyMs || 0}ms)`);
    }
  }
  const tps = usage && Number.isFinite(Number(usage.tokensPerSec)) && Number(usage.tokensPerSec) > 0
    ? `${Number(usage.tokensPerSec).toFixed(1)} t/s`
    : '—';
  const cachePct = usage && usage.cacheReadTokens > 0 && usage.inputTokens > 0
    ? ` (${Math.min(100, Math.round((usage.cacheReadTokens / usage.inputTokens) * 100))}% hit)`
    : '';
  lines.push(`Last stream speed:      ${tps}`);
  lines.push(`Session tokens:         In ${usage && usage.inputTokens != null ? usage.inputTokens.toLocaleString() : '—'} · Out ${usage && usage.outputTokens != null ? usage.outputTokens.toLocaleString() : '—'} · Cache ${usage && usage.cacheReadTokens != null ? usage.cacheReadTokens.toLocaleString() : '—'}${cachePct}`);
  lines.push(`Recorded turns:         ${Array.isArray(turns) ? turns.length : 0}`);
  return lines.join('\n');
}

module.exports = {
  runFind,
  runTree,
  runTodoScan,
  runQuickfixPrecheck,
  runStash,
  formatBenchReport,
};
