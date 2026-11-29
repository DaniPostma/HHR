'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.venv', 'venv', '__pycache__']);
const CODE_EXTS = new Set(['.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '.py', '.go', '.rs', '.md', '.json']);
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'what', 'when', 'where',
  'how', 'why', 'are', 'was', 'were', 'can', 'will', 'all', 'not', 'but', 'use', 'add', 'fix',
]);

function extractQueryKeywords(query) {
  const words = String(query || '').toLowerCase().match(/[a-z0-9_.-]{3,}/g) || [];
  return [...new Set(words.filter((w) => !STOP_WORDS.has(w)))].slice(0, 20);
}

function getDirtyFileSet(cwd) {
  const dirty = new Set();
  try {
    const out = execFileSync('git', ['status', '--porcelain'], {
      cwd,
      encoding: 'utf8',
      timeout: 1200,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    for (const line of out.split(/\r?\n/)) {
      if (line.length > 3) {
        const rel = line.slice(3).trim().replace(/^"|"$/g, '');
        if (rel) dirty.add(rel);
      }
    }
  } catch {}
  return dirty;
}

function scoreFileRelevance(relPath, contentPreview, keywords, dirtySet) {
  const lowerPath = relPath.toLowerCase();
  const lowerBody = contentPreview.toLowerCase();
  let score = 0;
  const reasons = [];

  if (dirtySet && dirtySet.has(relPath)) {
    score += 4;
    reasons.push('git-dirty');
  }
  for (const kw of keywords) {
    if (lowerPath.includes(kw)) {
      score += 5;
      reasons.push(`path:${kw}`);
    } else if (lowerBody.includes(kw)) {
      score += 2;
      reasons.push(`hit:${kw}`);
    }
  }
  if (relPath.startsWith('src/')) score += 1;
  return { score, reasons: [...new Set(reasons)].slice(0, 5) };
}

function extractCompactSignatureDigest(content, maxChars = 700) {
  const lines = String(content || '').split(/\r?\n/);
  const picks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].trim();
    if (/^(?:(?:async\s+)?function\b|class\b|(?:module\.)?exports\b|export\s+(?:default|function|class|const)\b|def\s+|fn\s+)/.test(t)) {
      picks.push(`L${i + 1}: ${t.slice(0, 110)}`);
    }
  }
  const joined = picks.length ? picks.join('\n') : lines.slice(0, 12).join('\n');
  return joined.slice(0, maxChars);
}

/**
 * Rank workspace files by relevance to a query and pack high-signal digests inside maxChars.
 * @param {string} query
 * @param {{cwd?: string, maxChars?: number, maxFiles?: number}} [options]
 * @returns {object}
 */
function packRelevantContext(query, options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const maxChars = Math.min(Math.max(Number(options.maxChars) || 12000, 1000), 60000);
  const maxFiles = Math.min(Math.max(Number(options.maxFiles) || 12, 2), 40);
  const keywords = extractQueryKeywords(query);
  const dirtySet = getDirtyFileSet(cwd);

  const candidates = [];
  const queue = [cwd];
  let scanned = 0;

  while (queue.length > 0 && scanned < 600) {
    const dir = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        queue.push(full);
      } else if (entry.isFile() && CODE_EXTS.has(path.extname(entry.name).toLowerCase())) {
        scanned += 1;
        let preview = '';
        let size = 0;
        try {
          const st = fs.statSync(full);
          size = st.size;
          if (size > 512 * 1024) continue;
          const fd = fs.openSync(full, 'r');
          try {
            const buf = Buffer.alloc(Math.min(size, 4096));
            fs.readSync(fd, buf, 0, buf.length, 0);
            preview = buf.toString('utf8');
          } finally {
            fs.closeSync(fd);
          }
        } catch {
          continue;
        }
        const rel = path.relative(cwd, full).replace(/\\/g, '/');
        const { score, reasons } = scoreFileRelevance(rel, preview, keywords, dirtySet);
        if (score > 0 || dirtySet.has(rel)) {
          candidates.push({ full, rel, size, score, reasons });
        }
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.size - b.size || a.rel.localeCompare(b.rel));
  const selected = [];
  let usedChars = 0;

  for (const item of candidates) {
    if (selected.length >= maxFiles || usedChars >= maxChars) break;
    let fullText = '';
    try {
      fullText = fs.readFileSync(item.full, 'utf8');
    } catch {
      continue;
    }
    const perFileBudget = Math.min(900, Math.max(200, maxChars - usedChars));
    const digest = extractCompactSignatureDigest(fullText, perFileBudget);
    usedChars += digest.length + item.rel.length + 32;
    selected.push({
      file: item.rel,
      score: item.score,
      reasons: item.reasons,
      digest,
    });
  }

  return {
    ok: true,
    query: String(query || '').trim(),
    keywords,
    filesScanned: scanned,
    packedCount: selected.length,
    estimatedTokens: Math.ceil(usedChars / 3.8),
    usedChars,
    items: selected,
  };
}

function formatPackedContextReport(pack) {
  if (!pack || !pack.ok) return 'Context Packer unavailable.';
  const lines = [
    `Smart Context Pack — query: "${pack.query || '(dirty files)'}" · ${pack.packedCount} file(s) packed (~${pack.estimatedTokens} tokens from ${pack.filesScanned} scanned)`,
  ];
  for (const item of pack.items) {
    const why = item.reasons.length ? ` [${item.reasons.join(', ')}]` : '';
    lines.push(`  • ${item.file} (score=${item.score})${why}`);
  }
  return lines.join('\n');
}

module.exports = {
  extractQueryKeywords,
  scoreFileRelevance,
  packRelevantContext,
  formatPackedContextReport,
};
