'use strict';

// (1.6.0, GOAT-2/CC16) .gitignore-aware path filtering for the read-only
// discovery tools (list_files / search_files / find_files in tools.js).
//
// parseGitignore(root) returns a matcher compiled from root/.gitignore plus
// every nested .gitignore found up to three directory levels below root
// (deeper ignore files take precedence; within one file the last matching
// pattern wins, so negation "!pattern" re-includes).
//
// The matcher exposes:
//   - ignored(path, isDir?) -> true when a path is gitignored under root.
//     Paths may be relative to root (posix or windows separators, an
//     optional trailing "/" meaning "directory") or absolute under root.
//     isDir is inferred from a trailing "/" when omitted; git semantics
//     apply: a path under an excluded directory is ignored and cannot be
//     re-included (matching git's "parent directory excluded" rule).
//   - ignoredDirs() -> Set of bare directory names the rules exclude
//     anywhere (advisory fast-prune set; ignored() stays authoritative).
//
// Supported syntax (minimal, per research item C10): comments (#), blank
// lines, negation (!), trailing "/" (directory-only), anchored patterns
// (any "/" inside the pattern, incl. a leading "/"), unanchored basename
// patterns, and globs "*" / "?" / "[...]" with "**" spanning directories.
//
// Parsing is pure over the compiled rules and cached per root, keyed on a
// root-mtime stamp (root/.gitignore when present, else the root itself) so
// editing or creating the root ignore file invalidates the cache. Zero new
// dependencies; CJS.

const fs = require('fs');
const path = require('path');

const IGNORE_FILE = '.gitignore';
const MAX_GITIGNORE_DEPTH = 3;
const MATCHER_CACHE_MAX = 24;
// The discovery walk never descends into these: git itself does not read
// .gitignore files below .git, and vendor trees dominate walk cost. This
// bounds only the scan for ignore FILES — it never affects which paths the
// compiled matcher reports as ignored.
const SCAN_SKIP_DIRECTORIES = new Set(['.git', 'node_modules']);

const NOOP_MATCHER = {
  ignored() { return false; },
  ignoredDirs() { return new Set(); },
};

const matcherCache = new Map(); // absolute root -> { stamp, matcher }

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Parse a "[...]" character class starting at `start` (chars[start] === '[').
// A gitignore "!" negation becomes a regex "^"; an unterminated class falls
// back to a literal "[".
function parseCharClass(chars, start) {
  const length = chars.length;
  let index = start + 1;
  let negate = false;
  if (chars[index] === '!' || chars[index] === '^') {
    negate = true;
    index += 1;
  }
  let body = '';
  if (chars[index] === ']') {
    body += '\\]';
    index += 1;
  }
  let closed = false;
  while (index < length) {
    const char = chars[index];
    if (char === ']') { closed = true; break; }
    if (char === '\\') {
      index += 1;
      body += index < length ? `\\${chars[index]}` : '\\\\';
    } else if (char === '^') {
      body += '\\^';
    } else {
      body += char;
    }
    index += 1;
  }
  if (!closed) return { source: '\\[', next: start + 1 };
  return { source: `[${negate ? '^' : ''}${body}]`, next: index + 1 };
}

// Minimal glob → regex conversion: "*" stays within one path segment,
// "**" spans directories ("**/" at a segment boundary matches zero or more
// directories; a bounded trailing/embedded "**" matches anything), "?"
// matches one non-separator character, "[...]" is passed through as a
// character class, everything else is escaped literally.
function compileGlob(pattern) {
  const chars = String(pattern);
  const length = chars.length;
  let source = '';
  let index = 0;
  while (index < length) {
    const char = chars[index];
    if (char === '\\' && index + 1 < length) {
      const next = chars[index + 1];
      source += /[.+^${}()|[\]\\*?]/.test(next) ? `\\${next}` : next;
      index += 2;
      continue;
    }
    if (char === '*') {
      if (chars[index + 1] !== '*') {
        source += '[^/]*';
        index += 1;
        continue;
      }
      let end = index;
      while (chars[end] === '*') end += 1;
      const bounded = index === 0 || chars[index - 1] === '/';
      if (bounded && chars[end] === '/') {
        source += '(?:.*/)?';
        index = end + 1;
      } else {
        source += '.*';
        index = end;
      }
    } else if (char === '?') {
      source += '[^/]';
      index += 1;
    } else if (char === '[') {
      const parsed = parseCharClass(chars, index);
      source += parsed.source;
      index = parsed.next;
    } else {
      source += /[.+^${}()|[\]\\]/.test(char) ? `\\${char}` : char;
      index += 1;
    }
  }
  return source;
}

// One .gitignore line → a compiled rule, or null for blank/comment lines.
// `base` is the owning ignore file's directory relative to the root ('' for
// the root itself); anchored rules match paths relative to that directory,
// unanchored rules match the basename at any depth under it.
function parseRule(rawLine, base) {
  let line = String(rawLine);
  // Trailing whitespace is stripped unless backslash-escaped.
  let end = line.length;
  while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) {
    if (end >= 2 && line[end - 2] === '\\') break;
    end -= 1;
  }
  line = line.slice(0, end);
  if (!line || line.startsWith('#')) return null;
  let negated = false;
  if (line.startsWith('!')) {
    negated = true;
    line = line.slice(1);
  } else if (line.startsWith('\\!') || line.startsWith('\\#')) {
    line = line.slice(1); // escaped literal '!' / '#'
  }
  // Preserve backslash escapes for glob/whitespace characters while unescaping \! / \# / \space.
  line = line.replace(/\\([!# ])/g, '$1');
  if (!line || line === '.' || line === '..' || line.includes('//')) return null;
  let dirOnly = false;
  if (line.endsWith('/')) {
    dirOnly = true;
    line = line.slice(0, -1);
  }
  if (!line || line === '.' || line === '..') return null;
  const anchored = line.includes('/');
  const body = anchored && line.startsWith('/') ? line.slice(1) : line;
  if (!body || body === '.' || body === '..') return null;
  const rule = { negated, dirOnly, anchored, base: base || '', regex: new RegExp(`^${compileGlob(body)}$`) };
  // Plain bare names (no glob or backslash-escape syntax) are remembered so
  // ignoredDirs() can offer a literal prune set.
  if (!anchored && !/[*?[\]\\]/.test(body)) rule.literal = body;
  return rule;
}

// Locate .gitignore files: the root's own file plus nested ones up to
// MAX_GITIGNORE_DEPTH directory levels below the root, ordered shallowest
// first so later (deeper) rules take precedence during evaluation.
function collectIgnoreFiles(rootAbs) {
  const found = [];
  const walk = (absDir, relDir, depth) => {
    const candidate = path.join(absDir, IGNORE_FILE);
    try {
      if (fs.statSync(candidate).isFile()) found.push({ base: relDir, abs: candidate });
    } catch (_) {}
    if (depth >= MAX_GITIGNORE_DEPTH) return;
    let entries;
    try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch (_) { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      if (SCAN_SKIP_DIRECTORIES.has(entry.name)) continue;
      walk(path.join(absDir, entry.name), relDir ? `${relDir}/${entry.name}` : entry.name, depth + 1);
    }
  };
  walk(rootAbs, '', 0);
  found.sort((left, right) => (left.base.split('/').length - right.base.split('/').length)
    || left.base.localeCompare(right.base));
  return found;
}

function compileRules(rootAbs) {
  const rules = [];
  for (const file of collectIgnoreFiles(rootAbs)) {
    let text;
    try { text = fs.readFileSync(file.abs, 'utf8'); } catch (_) { continue; }
    for (const line of String(text).split(/\r?\n/)) {
      const rule = parseRule(line, file.base);
      if (rule) rules.push(rule);
    }
  }
  return rules;
}

// Does one compiled rule apply to relPath (posix, relative to the root,
// no leading/trailing slash)? dirOnly rules only ever match directories;
// unanchored rules match the basename at any depth under their base.
function ruleMatches(rule, relPath, isDir) {
  if (rule.base) {
    if (relPath === rule.base || !relPath.startsWith(`${rule.base}/`)) return false;
  }
  const local = rule.base ? relPath.slice(rule.base.length + 1) : relPath;
  if (rule.dirOnly && !isDir) return false;
  if (rule.anchored) return rule.regex.test(local);
  const name = local.slice(local.lastIndexOf('/') + 1);
  return rule.regex.test(name);
}

// Normalize a query path to { rel, trailingDir } relative to rootAbs, or
// null when it cannot be judged (outside root / empty / the root itself).
function normalizeQuery(rootAbs, inputPath) {
  let value = String(inputPath == null ? '' : inputPath);
  if (!value.trim()) return null;
  let rel;
  if (path.isAbsolute(value)) {
    rel = path.relative(rootAbs, path.resolve(value));
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
  } else {
    rel = value;
  }
  const trailingDir = /[\\/]$/.test(rel);
  rel = rel.split(path.sep).join('/').replace(/\\/g, '/')
    .replace(/^\.\/+/, '').replace(/^\/+/, '')
    .replace(/\/+/g, '/').replace(/\/+$/, '');
  if (!rel || rel === '.') return null;
  return { rel, trailingDir };
}

function buildMatcher(rootAbs) {
  const rules = compileRules(rootAbs);
  // Last matching rule in precedence order wins (root files first, then
  // deeper ones; within a file, later lines win).
  const lastMatchingRule = (relPath, isDir) => {
    let winner = null;
    for (const rule of rules) {
      if (ruleMatches(rule, relPath, isDir)) winner = rule;
    }
    return winner;
  };
  const evaluate = (relPath, isDir) => {
    const winner = lastMatchingRule(relPath, isDir);
    if (winner && winner.negated) return false; // explicit re-include
    // Git semantics: a path under an excluded directory is ignored and
    // cannot be re-included, so each ancestor directory is checked too.
    const segments = relPath.split('/');
    for (let index = 1; index < segments.length; index += 1) {
      const ancestor = segments.slice(0, index).join('/');
      const ancestorWinner = lastMatchingRule(ancestor, true);
      if (ancestorWinner && !ancestorWinner.negated) return true;
    }
    return Boolean(winner);
  };
  return {
    ignored(inputPath, isDirExplicit) {
      const query = normalizeQuery(rootAbs, inputPath);
      if (!query) return false;
      if (typeof isDirExplicit === 'boolean') return evaluate(query.rel, isDirExplicit);
      // isDir omitted: judge as a file, then as a directory (trailing-slash
      // dir-only rules still apply for bare queries like ignored('dist')).
      if (evaluate(query.rel, false)) return true;
      return evaluate(query.rel, true);
    },
    ignoredDirs() {
      const names = new Set();
      for (const rule of rules) {
        if (!rule.literal) continue;
        if (rule.negated) names.delete(rule.literal);
        else names.add(rule.literal);
      }
      return names;
    },
  };
}

// Stamp across the root directory and all discovered .gitignore files up to
// MAX_GITIGNORE_DEPTH so edits to nested .gitignore files bust the cache too.
function rootStamp(rootAbs) {
  const parts = [];
  try {
    const rStat = fs.statSync(rootAbs);
    parts.push(`root:${Math.round(rStat.mtimeMs * 1000)}`);
  } catch (_) {}
  for (const file of collectIgnoreFiles(rootAbs)) {
    try {
      const st = fs.statSync(file.abs);
      parts.push(`${file.base || '.'}:${st.size}:${Math.round(st.mtimeMs * 1000)}`);
    } catch (_) {}
  }
  return parts.length ? parts.join('|') : 'missing';
}

function parseGitignore(root) {
  let rootAbs;
  try {
    rootAbs = path.resolve(String(root == null ? '.' : root));
  } catch (_) {
    return NOOP_MATCHER;
  }
  try {
    if (!fs.statSync(rootAbs).isDirectory()) return NOOP_MATCHER;
  } catch (_) {
    return NOOP_MATCHER;
  }
  const stamp = rootStamp(rootAbs);
  const cached = matcherCache.get(rootAbs);
  if (cached && cached.stamp === stamp) return cached.matcher;
  let matcher;
  try {
    matcher = buildMatcher(rootAbs);
  } catch (_) {
    matcher = NOOP_MATCHER;
  }
  matcherCache.delete(rootAbs);
  matcherCache.set(rootAbs, { stamp, matcher });
  while (matcherCache.size > MATCHER_CACHE_MAX) {
    const oldest = matcherCache.keys().next().value;
    if (oldest === undefined) break;
    matcherCache.delete(oldest);
  }
  return matcher;
}

module.exports = { parseGitignore };
