'use strict';

// ============================================================================
// HHR 2.0 ("Horizon") — Anti-Hallucination Grounding & Self-Healing Engine
// 1. Live Workspace Repo Snapshot (injected into system prompt so the model
//    never hallucinates filenames, scripts, or project stack).
// 2. Read-Before-Edit Tracker (blocks blind edits on unread existing files).
// 3. Closest-Match Snippet Finder (when edit_file old_text misses, returns
//    exact line numbers + verbatim lines so the model self-heals in 1 shot).
// 4. Post-Response Claim Auditor (detects phantom test-pass claims and
//    non-existent file citations before returning an answer to the user).
// ============================================================================

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const IGNORED_TOP = new Set([
  '.git', 'node_modules', '.next', '.nuxt', '.cache', 'dist', 'build',
  'target', 'vendor', '__pycache__', '.venv', 'venv', '.turbo', '.vercel',
]);

const SNAPSHOT_TTL_MS = 15 * 1000;
const snapshotCache = new Map(); // cwd -> { text, meta, expiresAt }

function safeReadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {
    return null;
  }
}

function safeGitInfo(cwd) {
  try {
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      timeout: 1000,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    }).trim();
    const statusRaw = execFileSync('git', ['status', '--porcelain'], {
      cwd,
      timeout: 1000,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    });
    const dirtyLines = statusRaw.split(/\r?\n/).filter(Boolean);
    return { isRepo: true, branch, dirtyCount: dirtyLines.length, dirtyPreview: dirtyLines.slice(0, 8) };
  } catch (_) {
    return { isRepo: false, branch: '', dirtyCount: 0, dirtyPreview: [] };
  }
}

function detectProjectCommands(cwd) {
  const commands = [];
  const stack = [];

  const pkgPath = path.join(cwd, 'package.json');
  const pkg = safeReadJson(pkgPath);
  if (pkg) {
    stack.push('Node.js');
    if (pkg.scripts && typeof pkg.scripts === 'object') {
      const interesting = ['test', 'lint', 'typecheck', 'check', 'build', 'start', 'dev'];
      for (const name of interesting) {
        if (typeof pkg.scripts[name] === 'string' && pkg.scripts[name].trim()) {
          commands.push(`npm run ${name} (${pkg.scripts[name].trim().slice(0, 60)})`);
        }
      }
    }
  }
  if (fs.existsSync(path.join(cwd, 'Cargo.toml'))) {
    stack.push('Rust');
    commands.push('cargo test', 'cargo check');
  }
  if (fs.existsSync(path.join(cwd, 'go.mod'))) {
    stack.push('Go');
    commands.push('go test ./...', 'go vet ./...');
  }
  if (fs.existsSync(path.join(cwd, 'pyproject.toml')) || fs.existsSync(path.join(cwd, 'pytest.ini'))) {
    stack.push('Python');
    commands.push('pytest');
  }
  if (fs.existsSync(path.join(cwd, 'Makefile'))) {
    stack.push('Make');
  }
  if (fs.existsSync(path.join(cwd, 'tsconfig.json'))) {
    stack.push('TypeScript');
  }

  return { stack, commands: commands.slice(0, 8) };
}

function buildRepoSnapshot(cwd = process.cwd(), { force = false } = {}) {
  const root = path.resolve(cwd || process.cwd());
  const cached = snapshotCache.get(root);
  if (!force && cached && Date.now() < cached.expiresAt) return cached;

  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
      .filter((ent) => ent && !IGNORED_TOP.has(ent.name) && !ent.name.startsWith('.DS_Store'))
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 36)
      .map((ent) => (ent.isDirectory() ? `${ent.name}/` : ent.name));
  } catch (_) {}

  const git = safeGitInfo(root);
  const { stack, commands } = detectProjectCommands(root);

  const lines = [
    `Workspace Grounding Snapshot (verified from disk at ${path.basename(root)}):`,
    `- Root: ${root}`,
  ];
  if (stack.length) lines.push(`- Detected stack: ${stack.join(', ')}`);
  if (git.isRepo) {
    lines.push(`- Git: branch "${git.branch}", ${git.dirtyCount} uncommitted change(s)${git.dirtyPreview.length ? ` (${git.dirtyPreview.map((l) => l.trim()).join(', ')})` : ''}`);
  }
  if (entries.length) lines.push(`- Top-level entries: ${entries.join(', ')}`);
  if (commands.length) lines.push(`- Real project commands: ${commands.join(' | ')}`);
  lines.push('- Grounding rule: ONLY cite files, symbols, line numbers, and command outputs you directly observed via tools. Never fabricate file contents or test results.');

  const result = {
    text: lines.join('\n'),
    meta: { root, stack, commands, git, entries },
    expiresAt: Date.now() + SNAPSHOT_TTL_MS,
  };
  snapshotCache.set(root, result);
  return result;
}

// ----------------------------------------------------------------------------
// Read-Before-Edit Tracker
// Prevents blind edits on existing files the model has not actually inspected.
// ----------------------------------------------------------------------------
function createReadTracker() {
  const readFiles = new Map(); // absPath -> { readAt, mtimeMs }
  const createdFiles = new Set();

  function norm(filePath) {
    return path.resolve(String(filePath || ''));
  }

  return {
    markRead(filePath) {
      if (!filePath) return;
      const abs = norm(filePath);
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(abs).mtimeMs; } catch (_) {}
      readFiles.set(abs, { readAt: Date.now(), mtimeMs });
    },
    markCreated(filePath) {
      if (!filePath) return;
      const abs = norm(filePath);
      createdFiles.add(abs);
      this.markRead(abs);
    },
    hasRead(filePath) {
      if (!filePath) return false;
      const abs = norm(filePath);
      return readFiles.has(abs) || createdFiles.has(abs);
    },
    isStale(filePath) {
      if (!filePath) return false;
      const abs = norm(filePath);
      const rec = readFiles.get(abs);
      if (!rec) return false;
      try {
        return fs.statSync(abs).mtimeMs !== rec.mtimeMs;
      } catch (_) {
        return true;
      }
    },
    // Returns { ok: true } or { ok: false, reason, hint }
    checkEditPrecondition(filePath) {
      const abs = norm(filePath);
      if (!fs.existsSync(abs)) return { ok: true }; // new file creation
      if (this.hasRead(abs)) return { ok: true };
      return {
        ok: false,
        reason: 'unread-file',
        hint: `Grounding guard: you have not read "${filePath}" yet in this session. Call read_file on "${filePath}" first so your edit matches the real file contents instead of guessing.`,
      };
    },
    clear() {
      readFiles.clear();
      createdFiles.clear();
    },
    count() {
      return readFiles.size;
    },
  };
}

const sharedReadTracker = createReadTracker();

// ----------------------------------------------------------------------------
// Closest-Match Snippet Finder (Self-Healing edit_file diagnostics)
// When old_text fails to match verbatim, locate the best matching window in
// the file by normalized line similarity and return numbered lines.
// ----------------------------------------------------------------------------
function tokenizeLine(line) {
  return String(line || '').toLowerCase().replace(/[^a-z0-9_]+/g, ' ').trim().split(/\s+/).filter(Boolean);
}

function lineSimilarity(a, b) {
  const ta = a.trim();
  const tb = b.trim();
  if (!ta && !tb) return 1;
  if (!ta || !tb) return 0;
  if (ta === tb) return 1;
  if (ta.includes(tb) || tb.includes(ta)) return 0.8;
  const setA = new Set(tokenizeLine(ta));
  const setB = new Set(tokenizeLine(tb));
  if (!setA.size || !setB.size) return 0;
  let overlap = 0;
  for (const tok of setA) {
    if (setB.has(tok)) overlap += 1;
  }
  return (2 * overlap) / (setA.size + setB.size);
}

function findClosestSnippet(fileContent, oldText, maxLines = 18) {
  const fileLines = String(fileContent || '').split(/\r?\n/);
  const targetLines = String(oldText || '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (!fileLines.length || !targetLines.length) return null;

  let bestStart = -1;
  let bestScore = 0;
  const anchorCount = Math.min(3, targetLines.length);
  const span = Math.min(targetLines.length, 6);

  for (let anchorOffset = 0; anchorOffset < anchorCount; anchorOffset += 1) {
    const anchor = targetLines[anchorOffset];
    for (let i = anchorOffset; i < fileLines.length; i += 1) {
      const headSim = lineSimilarity(fileLines[i], anchor);
      if (headSim < 0.35) continue;
      const startIdx = i - anchorOffset;
      let total = 0;
      for (let k = 0; k < span; k += 1) {
        if (startIdx + k >= 0 && startIdx + k < fileLines.length) {
          total += lineSimilarity(fileLines[startIdx + k], targetLines[k]);
        }
      }
      const avg = total / span;
      if (avg > bestScore) {
        bestScore = avg;
        bestStart = startIdx;
      }
    }
  }

  if (bestStart < 0 || bestScore < 0.4) return null;
  const from = Math.max(0, bestStart - 2);
  const to = Math.min(fileLines.length, bestStart + Math.min(Math.max(targetLines.length + 2, 6), maxLines));
  const snippet = fileLines
    .slice(from, to)
    .map((line, idx) => `${from + idx + 1}: ${line}`)
    .join('\n');
  return {
    startLine: from + 1,
    endLine: to,
    score: Number(bestScore.toFixed(2)),
    snippet,
  };
}

// ----------------------------------------------------------------------------
// Post-Response Claim Auditor
// Catches phantom verification claims and nonexistent file path citations.
// ----------------------------------------------------------------------------
const TEST_PASS_CLAIM_RE = /\b(?:all\s+)?(?:tests?|checks?|specs?|lint(?:ing)?|typecheck|build)\s+(?:pass(?:ed|ing)?|succeeded|are\s+green|is\s+clean|ran\s+cleanly)\b/ig;
const NEGATED_PASS_RE = /\b(?:no|not|never|none|zero|neither|nor|without|failed\s+to|didn't|did\s+not|don't|doesn't|haven't|hasn't)\s+$/i;

function isWithinRoot(root, candidate) {
  const rel = path.relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function hasPositiveTestPassClaim(text) {
  TEST_PASS_CLAIM_RE.lastIndex = 0;
  let match;
  while ((match = TEST_PASS_CLAIM_RE.exec(text)) !== null) {
    const prefix = text.slice(Math.max(0, match.index - 24), match.index);
    if (!NEGATED_PASS_RE.test(prefix)) return true;
  }
  return false;
}

function auditResponseClaims({ answer = '', cwd = process.cwd(), verificationPerformed = false, verificationPassed = null, changedPaths = [] }) {
  const text = String(answer || '');
  const issues = [];
  if (!text.trim()) return { ok: true, issues };

  // 1. Check phantom verification pass claims
  if (hasPositiveTestPassClaim(text)) {
    if (verificationPassed === false) {
      issues.push('Response claims checks/tests passed, but verification actually FAILED.');
    } else if (!verificationPerformed && verificationPassed !== true) {
      issues.push('Response claims checks/tests passed, but no verification command was executed in this turn.');
    }
  }

  // 2. Check backtick-quoted relative file paths that look like project files
  const root = path.resolve(cwd || process.cwd());
  const changedSet = new Set((Array.isArray(changedPaths) ? changedPaths : []).map((p) => path.resolve(root, String(p))));
  const codeSpans = text.match(/`([a-zA-Z0-9._/-]+\.[a-zA-Z0-9]{1,8})`/g) || [];
  const missingFiles = new Set();
  for (const raw of codeSpans.slice(0, 30)) {
    const rel = raw.slice(1, -1).trim();
    if (!rel || rel.startsWith('http') || rel.includes('://') || !rel.includes('/')) continue;
    if (/^(?:e\.g\.|foo\/|bar\/|path\/to\/)/i.test(rel)) continue;
    const candidate = path.resolve(root, rel);
    if (!isWithinRoot(root, candidate)) continue;
    if (!changedSet.has(candidate) && !fs.existsSync(candidate)) {
      missingFiles.add(rel);
    }
  }
  if (missingFiles.size > 0) {
    issues.push(`Cited file path(s) not found on disk: ${Array.from(missingFiles).slice(0, 5).join(', ')}`);
  }

  // 3 (v2.5.1). Phantom edits: "I updated `src/x.js`" while no write tool
  // touched that file this turn.
  const claimRe = /\b(?:I(?:'ve|\s+have)?|we(?:'ve|\s+have)?)\s+(?:just\s+)?(created|updated|edited|modified|fixed|added|wrote|rewrote|removed|deleted|patched|changed)\b[^.\n`]{0,60}`([a-zA-Z0-9._/-]+\.[a-zA-Z0-9]{1,8})`/gi;
  const phantom = new Set();
  let claim;
  let guard = 0;
  while ((claim = claimRe.exec(text)) !== null && guard < 20) {
    guard += 1;
    const abs = path.resolve(root, claim[2]);
    if (!isWithinRoot(root, abs)) continue;
    const touched = changedSet.has(abs) || [...changedSet].some((p) => path.basename(p) === path.basename(abs) && p.endsWith(claim[2]));
    if (!touched) phantom.add(claim[2]);
  }
  if (phantom.size > 0) {
    issues.push(`Response says it changed ${Array.from(phantom).slice(0, 5).join(', ')}, but no file edit to that path happened this turn.`);
  }

  // 4 (v2.5.1). Fabricated line citations: `path:123` beyond the file length.
  const lineRe = /`?([a-zA-Z0-9._/-]+\.[a-zA-Z0-9]{1,8}):(\d{1,6})(?:-(\d{1,6}))?`?/g;
  const badLines = new Set();
  let cite;
  let seen = 0;
  while ((cite = lineRe.exec(text)) !== null && seen < 12) {
    seen += 1;
    const rel = cite[1];
    if (rel.includes('://') || rel.startsWith('http')) continue;
    const abs = path.resolve(root, rel);
    if (!isWithinRoot(root, abs)) continue;
    let size = 0;
    try { const st = fs.statSync(abs); if (!st.isFile()) continue; size = st.size; } catch (_) { continue; }
    if (size > 2 * 1024 * 1024) continue;
    let total;
    try { total = fs.readFileSync(abs, 'utf8').split(/\r?\n/).length; } catch (_) { continue; }
    const hi = Number(cite[3] || cite[2]);
    if (hi > total + 1) badLines.add(`${rel}:${cite[2]}${cite[3] ? `-${cite[3]}` : ''} (file has ${total} lines)`);
  }
  if (badLines.size > 0) {
    issues.push(`Cited line(s) past end of file: ${Array.from(badLines).slice(0, 4).join(', ')}`);
  }

  return { ok: issues.length === 0, issues };
}

module.exports = {
  buildRepoSnapshot,
  createReadTracker,
  sharedReadTracker,
  findClosestSnippet,
  auditResponseClaims,
};
