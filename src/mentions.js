// CC19 (SPEC 1.6.0 R4 feature-gap #21/#93): @-file mentions for the composer.
// Pure CJS, zero deps. Three jobs:
//   extractMentions(text)     -> [{path, start, end}] for @path tokens
//   resolveMention(path, cwd) -> {exists, isDir, size} + ranked suggestions
//   suggestFiles(needle, cwd) -> fuzzy file suggestions (substring + prefix)
// Suggestions come from a bounded, TTL-cached walk of the working directory
// (ignored dirs + hidden entries skipped, file count capped) so calling it per
// keystroke stays cheap without any npm dependency.

const fs = require('fs');
const path = require('path');

// @path tokens: '@' followed by a run of non-whitespace. Trailing prose
// punctuation (a sentence period, a closing paren) is trimmed so "@README.md."
// resolves to README.md; characters *inside* the token are never altered.
const MENTION_RE = /@[^\s]+/g;
const TRAILING_TRIM = /[.,;:!?)\]}'"]$/;

function extractMentions(text) {
  const source = String(text == null ? '' : text);
  const out = [];
  MENTION_RE.lastIndex = 0;
  let match;
  while ((match = MENTION_RE.exec(source)) !== null) {
    let end = match.index + match[0].length;
    let token = match[0].slice(1);
    while (token.length > 1 && TRAILING_TRIM.test(token)) {
      token = token.slice(0, -1);
      end -= 1;
    }
    if (!token) continue;
    out.push({ path: token, start: match.index, end });
  }
  return out;
}

// --- project file scan (bounded, cached) ------------------------------------

const SCAN_TTL_MS = 2000;
const SCAN_MAX_FILES = 4000;
const SCAN_MAX_DEPTH = 8;
const SCAN_IGNORED = new Set([
  'node_modules', '.git', '.hhr', '.cache', 'dist', 'build', 'out', 'coverage',
  'vendor', '__pycache__', 'target', '.venv', 'venv',
]);

let scanCache = { cwd: null, at: 0, files: [] };

function scanProjectFiles(cwd) {
  const root = String(cwd || process.cwd());
  const now = Date.now();
  if (scanCache.cwd === root && now - scanCache.at < SCAN_TTL_MS) return scanCache.files;
  const files = [];
  const walk = (dir, rel, depth) => {
    if (files.length >= SCAN_MAX_FILES || depth > SCAN_MAX_DEPTH) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return; // unreadable subtree: skip silently, mention resolution is best-effort
    }
    for (const entry of entries) {
      if (files.length >= SCAN_MAX_FILES) return;
      const name = entry.name;
      if (entry.isDirectory()) {
        if (SCAN_IGNORED.has(name) || name.startsWith('.')) continue;
        walk(path.join(dir, name), rel ? `${rel}/${name}` : name, depth + 1);
      } else if (entry.isFile()) {
        if (name.startsWith('.')) continue;
        files.push({ path: rel ? `${rel}/${name}` : name, isDir: false });
      }
      // Symlinks and specials are skipped: no loop risk, no FIFO surprises.
    }
  };
  walk(root, '', 0);
  scanCache = { cwd: root, at: now, files };
  return files;
}

function clearScanCache() {
  scanCache = { cwd: null, at: 0, files: [] };
}

// --- fuzzy ranking -----------------------------------------------------------
// Prefix on basename > prefix on path > substring on basename > substring on
// path > in-order subsequence on basename. Ties break toward shorter paths,
// then alphabetically. Cap 8 per the R4 spec.

function isSubsequence(needle, hay) {
  let at = 0;
  for (const ch of hay) {
    if (ch === needle[at]) at += 1;
    if (at >= needle.length) return true;
  }
  return at >= needle.length;
}

function scoreCandidate(needle, filePath) {
  const lower = filePath.toLowerCase();
  const slash = lower.lastIndexOf('/');
  const base = slash >= 0 ? lower.slice(slash + 1) : lower;
  if (base === needle) return 100;
  if (lower === needle) return 95;
  if (base.startsWith(needle)) return 80 - Math.min(20, base.length - needle.length);
  if (lower.startsWith(needle)) return 60 - Math.min(20, lower.length - needle.length);
  if (base.includes(needle)) return 40 - Math.min(20, base.indexOf(needle));
  if (lower.includes(needle)) return 20 - Math.min(20, lower.indexOf(needle));
  if (isSubsequence(needle, base)) {
    // Rank by how early the subsequence starts (camelCase-ish initials win).
    for (let start = 0; start <= base.length - needle.length; start += 1) {
      if (isSubsequence(needle, base.slice(start))) return 10 - Math.min(9, start);
    }
  }
  return -1;
}

function rankSuggestions(needle, files, cap = 8) {
  const limit = Math.max(1, Math.floor(Number(cap) || 8));
  const clean = String(needle == null ? '' : needle).replace(/^\/+/, '').trim();
  if (!clean) return files.slice(0, limit);
  const n = clean.toLowerCase();
  const scored = [];
  for (const file of files) {
    const score = scoreCandidate(n, file.path);
    if (score > 0) scored.push({ path: file.path, isDir: Boolean(file.isDir), score });
  }
  scored.sort((a, b) => b.score - a.score
    || a.path.length - b.path.length
    || (a.path < b.path ? -1 : 1));
  return scored.slice(0, limit).map(({ path: p, isDir }) => ({ path: p, isDir }));
}

function suggestFiles(needle, cwd, cap = 8) {
  return rankSuggestions(needle, scanProjectFiles(cwd), cap);
}

// --- resolution --------------------------------------------------------------

function resolveMention(mentionPath, cwd) {
  const root = String(cwd || process.cwd());
  const raw = String(mentionPath == null ? '' : mentionPath).replace(/^\/+/, '');
  let exists = false;
  let isDir = false;
  let size = null;
  if (raw) {
    try {
      const st = fs.statSync(path.resolve(root, raw));
      exists = true;
      isDir = st.isDirectory();
      size = isDir ? null : st.size;
    } catch (e) {
      // Absent (or unreadable): exists stays false; suggestions still flow.
    }
  }
  const suggestions = suggestFiles(raw, root);
  return { exists, isDir, size, suggestions };
}

module.exports = {
  extractMentions,
  resolveMention,
  suggestFiles,
  scanProjectFiles,
  clearScanCache,
};
