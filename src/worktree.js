// HHR Safe Mode (A14) — git worktree isolation for `hhr --sandbox` experiments.
//
// createWorktree(repoRoot) -> { create(name), list(), diff(name), accept(name), discard(name) }
//
// Sandboxes live under <repoRoot>/.hhr/worktrees/<name> on branches named
// hhr-sandbox/<name>. accept() merges the branch back into the current working
// tree (with conflict detection; the merge is aborted and left clean on
// conflict). discard() removes the worktree AND the branch — no temp state is
// ever left behind. Pure CommonJS, zero deps beyond child_process, no timers.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const WORKTREE_DIR = path.join('.hhr', 'worktrees');
const BRANCH_PREFIX = 'hhr-sandbox/';
const GIT_TIMEOUT_MS = 30000;
const GIT_MAX_BUFFER = 16 * 1024 * 1024;
// Sandboxed branch names become path segments; keep them boring and safe.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

class WorktreeError extends Error {
  constructor(message, code, extra) {
    super(message);
    this.name = 'WorktreeError';
    this.code = code || 'HHR_WORKTREE_ERROR';
    if (extra) Object.assign(this, extra);
  }
}

// One git invocation, synchronous. Never throws; callers decide.
function runGit(repoRoot, args) {
  const res = spawnSync(
    'git',
    ['-C', repoRoot, '--no-pager', ...args],
    { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER }
  );
  if (res.error) {
    return { ok: false, status: -1, stdout: '', stderr: String(res.error.message || res.error) };
  }
  return {
    ok: res.status === 0,
    status: res.status,
    stdout: res.stdout || '',
    stderr: (res.stderr || '').trim(),
  };
}

function validName(name) {
  const value = String(name || '').trim();
  if (!value || !NAME_RE.test(value) || value.includes('..')) return null;
  return value;
}

function sandboxPath(repoRoot, name) {
  return path.join(repoRoot, WORKTREE_DIR, name);
}

function branchFor(name) {
  return BRANCH_PREFIX + name;
}

function assertGitRepo(repoRoot) {
  const probe = runGit(repoRoot, ['rev-parse', '--is-inside-work-tree']);
  if (probe.status === -1) {
    throw new WorktreeError(
      'HHR Safe Mode requires git, but git could not be executed: ' + probe.stderr,
      'HHR_GIT_UNAVAILABLE'
    );
  }
  if (!probe.ok || probe.stdout.trim() !== 'true') {
    throw new WorktreeError(
      `HHR Safe Mode requires a git repository: '${repoRoot}' is not inside one. ` +
        'Run `git init` (with an initial commit) or use --sandbox only in git projects.',
      'HHR_NOT_A_GIT_REPO'
    );
  }
}

// Parse `git worktree list --porcelain` into [{ path, head, branch, bare, detached }].
function parseWorktrees(repoRoot) {
  const res = runGit(repoRoot, ['worktree', 'list', '--porcelain']);
  if (!res.ok) {
    throw new WorktreeError('git worktree list failed: ' + (res.stderr || 'unknown git error'));
  }
  const out = [];
  let current = null;
  for (const line of res.stdout.split('\n')) {
    if (!line.trim()) { if (current) out.push(current); current = null; continue; }
    const idx = line.indexOf(' ');
    const key = idx === -1 ? line : line.slice(0, idx);
    const value = idx === -1 ? '' : line.slice(idx + 1);
    if (key === 'worktree') {
      if (current) out.push(current);
      current = { path: value, head: '', branch: null, bare: false, detached: false };
    } else if (current && key === 'HEAD') {
      current.head = value;
    } else if (current && key === 'branch') {
      current.branch = value.replace(/^refs\/heads\//, '');
    } else if (current && key === 'bare') {
      current.bare = true;
    } else if (current && key === 'detached') {
      current.detached = true;
    }
  }
  if (current) out.push(current);
  return out;
}

// Only worktrees that live in .hhr/worktrees/<name> count as HHR sandboxes.
function listSandboxes(repoRoot) {
  const root = path.join(repoRoot, WORKTREE_DIR);
  return parseWorktrees(repoRoot)
    .filter((wt) => !wt.bare && wt.path === path.resolve(wt.path) && wt.path.startsWith(root + path.sep))
    .map((wt) => ({
      name: path.basename(wt.path),
      path: wt.path,
      branch: wt.branch || branchFor(path.basename(wt.path)),
      head: wt.head,
      detached: wt.detached,
    }));
}

function sandboxEntry(repoRoot, name) {
  const entry = listSandboxes(repoRoot).find((wt) => wt.name === name);
  if (!entry) {
    throw new WorktreeError(
      `No HHR sandbox named '${name}'. Run hhr.list() or create one with hhr.create('${name}').`,
      'HHR_SANDBOX_NOT_FOUND'
    );
  }
  return entry;
}

// Best ref to diff the sandbox against: main, then master, then the remote
// tracking copies, else the merge-base with the repo's current HEAD.
function detectBase(repoRoot, branch) {
  const candidates = ['main', 'master', 'origin/main', 'origin/master'];
  for (const ref of candidates) {
    if (runGit(repoRoot, ['rev-parse', '--verify', '--quiet', ref + '^{commit}']).ok) return ref;
  }
  const mergeBase = runGit(repoRoot, ['merge-base', 'HEAD', branch]);
  if (mergeBase.ok) return mergeBase.stdout.trim();
  throw new WorktreeError(
    `Cannot determine a base to diff sandbox branch '${branch}' against (no main/master and no common ancestor with HEAD).`,
    'HHR_DIFF_BASE_NOT_FOUND'
  );
}

function removeWorktree(repoRoot, wtPath) {
  const removed = runGit(repoRoot, ['worktree', 'remove', '--force', wtPath]);
  if (!removed.ok) {
    // Last-resort sweep so a stubborn worktree never leaks temp state.
    try { fs.rmSync(wtPath, { recursive: true, force: true }); } catch (_) { /* prune below */ }
  }
  runGit(repoRoot, ['worktree', 'prune']);
  if (fs.existsSync(wtPath)) {
    throw new WorktreeError(
      `Failed to fully remove worktree at '${wtPath}'. Remove it manually, then run \`git worktree prune\`.`,
      'HHR_WORKTREE_REMOVE_FAILED'
    );
  }
  // Drop the sandbox area entirely if this was the last sandbox, so nothing
  // is left behind; keep the ignore marker alive while siblings remain.
  try {
    if (listSandboxes(repoRoot).length === 0) {
      fs.unlinkSync(path.join(repoRoot, WORKTREE_DIR, '.gitignore'));
      fs.rmdirSync(path.join(repoRoot, WORKTREE_DIR));
    }
  } catch (_) { /* still in use or already gone */ }
}

function createWorktree(repoRoot) {
  const root = path.resolve(String(repoRoot || process.cwd()));
  assertGitRepo(root);

  // Keep the sandbox area invisible to the user's own `git add -A`: a worktree
  // under .hhr/worktrees/ would otherwise be staged as an embedded-repo
  // gitlink. The ignore lives inside HHR's own namespace and is swept away
  // with everything else on the final discard/accept.
  const worktreeRoot = path.join(root, WORKTREE_DIR);
  function ensureSandboxIgnored() {
    fs.mkdirSync(worktreeRoot, { recursive: true });
    const marker = path.join(worktreeRoot, '.gitignore');
    if (!fs.existsSync(marker)) fs.writeFileSync(marker, '*\n');
  }

  return {
    // -> absolute path of the new sandbox worktree
    create(name) {
      const safe = validName(name);
      if (!safe) {
        throw new WorktreeError(
          `Invalid sandbox name '${name}': use 1-64 chars of [A-Za-z0-9._-], starting alphanumeric.`,
          'HHR_BAD_SANDBOX_NAME'
        );
      }
      const wtPath = sandboxPath(root, safe);
      const branch = branchFor(safe);
      if (fs.existsSync(wtPath)) {
        throw new WorktreeError(
          `Sandbox path already exists: '${wtPath}'. Discard it or pick another name.`,
          'HHR_SANDBOX_EXISTS'
        );
      }
      if (runGit(root, ['rev-parse', '--verify', '--quiet', branch]).ok) {
        throw new WorktreeError(
          `Branch '${branch}' already exists. Accept or discard the old sandbox first.`,
          'HHR_SANDBOX_EXISTS'
        );
      }
      ensureSandboxIgnored();
      const res = runGit(root, ['worktree', 'add', '-b', branch, wtPath]);
      if (!res.ok) {
        try { fs.unlinkSync(path.join(root, WORKTREE_DIR, '.gitignore')); fs.rmdirSync(path.join(root, WORKTREE_DIR)); } catch (_) { /* ignore */ }
        throw new WorktreeError(
          `git worktree add failed for sandbox '${safe}': ${res.stderr || res.stdout || 'unknown git error'}`,
          'HHR_WORKTREE_ADD_FAILED'
        );
      }
      return wtPath;
    },

    // -> [{ name, path, branch, head, detached }]
    list() {
      return listSandboxes(root);
    },

    // -> diff text of the sandbox branch vs main/master ('' when identical)
    diff(name) {
      const safe = validName(name);
      if (!safe) throw new WorktreeError(`Invalid sandbox name '${name}'.`, 'HHR_BAD_SANDBOX_NAME');
      const entry = sandboxEntry(root, safe);
      const base = detectBase(root, entry.branch);
      const res = runGit(root, ['diff', `${base}...${entry.branch}`]);
      if (!res.ok) {
        throw new WorktreeError(
          `git diff failed for sandbox '${safe}': ${res.stderr || 'unknown git error'}`,
          'HHR_DIFF_FAILED'
        );
      }
      return res.stdout;
    },

    // Merge the sandbox branch back into the current working tree, then clean
    // up the worktree and its branch. On conflict: aborts the merge (repo left
    // clean) and throws with .code === 'HHR_MERGE_CONFLICT' and .files.
    accept(name) {
      const safe = validName(name);
      if (!safe) throw new WorktreeError(`Invalid sandbox name '${name}'.`, 'HHR_BAD_SANDBOX_NAME');
      const entry = sandboxEntry(root, safe);
      const res = runGit(root, ['merge', entry.branch]);
      const conflicted = !res.ok || /(^|\n)CONFLICT /.test(res.stdout);
      if (conflicted) {
        const files = (res.stdout.match(/CONFLICT .* in (.+)$/gm) || [])
          .map((line) => (line.match(/ in (.+)$/) || [])[1])
          .filter(Boolean);
        // Never leave the repo mid-merge; the user decides what to do next.
        runGit(root, ['merge', '--abort']);
        throw new WorktreeError(
          `Merge conflict while accepting sandbox '${safe}'. Merge aborted; resolve conflicts ` +
            `between '${entry.branch}' and your working tree, then retry. Files: ${files.join(', ') || 'unknown'}.`,
          'HHR_MERGE_CONFLICT',
          { files }
        );
      }
      removeWorktree(root, entry.path);
      // The merge succeeded, so the branch is fully integrated: safe-delete,
      // with -D as a fallback so cleanup cannot strand the branch.
      let branchDeleted = runGit(root, ['branch', '-d', entry.branch]).ok;
      if (!branchDeleted) branchDeleted = runGit(root, ['branch', '-D', entry.branch]).ok;
      return { ok: true, name: safe, branch: entry.branch, path: entry.path, branchDeleted };
    },

    // Delete the sandbox worktree AND its branch. Leaves no temp state behind.
    discard(name) {
      const safe = validName(name);
      if (!safe) throw new WorktreeError(`Invalid sandbox name '${name}'.`, 'HHR_BAD_SANDBOX_NAME');
      const entry = sandboxEntry(root, safe);
      removeWorktree(root, entry.path);
      const branch = branchFor(safe);
      const branchDeleted = runGit(root, ['branch', '-D', branch]).ok;
      return { ok: true, name: safe, branch, path: entry.path, branchDeleted };
    },
  };
}

module.exports = { createWorktree, WorktreeError };
