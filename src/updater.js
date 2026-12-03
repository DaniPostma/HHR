'use strict';

// async website-first CLI & modal updater with sha256 verification, 1%..100% progress,
// non-blocking staged node --check validation, stale pruning, and atomic swap
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const DEFAULT_BASE_URL = 'https://danipostma.nl/tui';
const GITHUB_REPO = (process.env.HHR_GITHUB_REPO || 'DaniPostma/HHR').trim();
const GITHUB_BRANCH = (process.env.HHR_GITHUB_BRANCH || 'main').trim();
const GITHUB_RAW_URL = `https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}`;
const GITHUB_COMMIT_API = `https://api.github.com/repos/${GITHUB_REPO}/commits/${GITHUB_BRANCH}`;
const MANAGED_PREFIXES = ['bin/', 'src/', 'gui/', 'hack/', 'package.json', 'package-lock.json', 'PATCHNOTES.md'];

function normalizeBaseUrl(raw) {
  return String(raw || DEFAULT_BASE_URL).trim().replace(/\/+$/, '') || DEFAULT_BASE_URL;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  try {
    return sha256Buffer(fs.readFileSync(filePath));
  } catch (_) {
    return null;
  }
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {
    return null;
  }
}

function compareSemver(aRaw, bRaw) {
  const parse = (v) => {
    const m = String(v || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
    return m ? m.slice(1).map(Number) : null;
  };
  const a = parse(aRaw);
  const b = parse(bRaw);
  if (!a || !b) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return 1;
    if (a[i] < b[i]) return -1;
  }
  return 0;
}

function isManagedInstallPath(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/');
  if (!norm || norm.includes('\0') || norm.startsWith('/') || /^[A-Za-z]:/.test(norm)) return false;
  if (norm.split('/').some((seg) => seg === '..' || seg === '.')) return false;
  return MANAGED_PREFIXES.some((p) => (p.endsWith('/') ? norm.startsWith(p) : norm === p));
}

// diff local vs upstream manifest.files maps across managed install paths
function diffManifest(localFiles = {}, nextFiles = {}) {
  const localMap = localFiles && typeof localFiles === 'object' ? localFiles : {};
  const nextMap = nextFiles && typeof nextFiles === 'object' ? nextFiles : {};
  const added = [];
  const updated = [];
  const removed = [];
  let unchanged = 0;
  for (const key of Object.keys(nextMap)) {
    if (!isManagedInstallPath(key)) continue;
    if (!(key in localMap)) added.push(key);
    else if (localMap[key] !== nextMap[key]) updated.push(key);
    else unchanged += 1;
  }
  for (const key of Object.keys(localMap)) {
    if (!isManagedInstallPath(key)) continue;
    if (!(key in nextMap)) removed.push(key);
  }
  return { added: added.sort(), updated: updated.sort(), removed: removed.sort(), unchanged };
}

function scanManagedHashes(rootDir) {
  const map = {};
  const walk = (rel) => {
    const abs = rel ? path.join(rootDir, rel) : rootDir;
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch (_) { return; }
    for (const ent of entries) {
      const nextRel = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.name === 'node_modules' || ent.name === '.git' || ent.name.startsWith('.staging')) continue;
      if (ent.isDirectory()) {
        if (nextRel === 'bin' || nextRel === 'src' || nextRel.startsWith('src/') || nextRel === 'gui' || nextRel.startsWith('gui/') || nextRel === 'hack' || nextRel.startsWith('hack/')) walk(nextRel);
      } else if (ent.isFile() && isManagedInstallPath(nextRel)) {
        const hash = sha256File(path.join(rootDir, nextRel));
        if (hash) map[nextRel] = hash;
      }
    }
  };
  walk('');
  return map;
}

// default to hosted website URL; use local checkout only when HHR_REPO_DIR or repoDir is passed
function resolveSourceRepo(explicitDir = '') {
  const baseUrl = normalizeBaseUrl(process.env.HHR_UPDATE_URL || process.env.HHR_INSTALL_BASE_URL || DEFAULT_BASE_URL);
  const candidates = [explicitDir, process.env.HHR_REPO_DIR]
    .filter((d) => typeof d === 'string' && d.trim());
  for (const cand of candidates) {
    const abs = path.resolve(cand);
    const hasPkg = fs.existsSync(path.join(abs, 'package.json'));
    const hasSrc = fs.existsSync(path.join(abs, 'src', 'app.js'));
    if (hasPkg && hasSrc) {
      return { mode: 'git-local', dir: abs, baseUrl };
    }
  }
  return { mode: 'remote', dir: null, baseUrl };
}

function pruneStaleFiles(targetRoot, validPaths) {
  const keep = new Set((validPaths || []).map((p) => String(p).replace(/\\/g, '/')));
  const removed = [];
  for (const sub of ['bin', 'src', 'gui', 'hack']) {
    const walk = (rel) => {
      const abs = path.join(targetRoot, rel);
      if (!fs.existsSync(abs)) return;
      for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
        const nextRel = `${rel}/${ent.name}`;
        if (ent.isDirectory()) walk(nextRel);
        else if (ent.isFile() && !keep.has(nextRel)) {
          if (nextRel.startsWith('gui/sys_prompts/')) continue;
          fs.unlinkSync(path.join(targetRoot, nextRel));
          removed.push(nextRel);
        }
      }
    };
    walk(sub);
  }
  return removed;
}

// async syntax + existence check across staged files so the event loop never stalls
async function verifyStagedFiles(stageDir, relPaths, onEach) {
  const list = Array.isArray(relPaths) ? relPaths.filter(isManagedInstallPath) : [];
  for (let i = 0; i < list.length; i += 1) {
    const rel = list[i];
    const full = path.join(stageDir, rel);
    if (!fs.existsSync(full)) throw new Error(`Missing staged file: ${rel}`);
    if (rel.endsWith('.js')) {
      await execFileAsync(process.execPath, ['--check', full], { timeout: 5000 });
    }
    if (typeof onEach === 'function') onEach(i + 1, list.length, rel);
  }
}

function ensureLauncher(binDir, libDir) {
  const entryJs = path.join(libDir, 'bin', 'hhr.js');
  if (fs.existsSync(entryJs)) fs.chmodSync(entryJs, 0o755);
  fs.mkdirSync(binDir, { recursive: true });
  const binPath = path.join(binDir, 'hhr');
  try {
    const st = fs.lstatSync(binPath);
    if (st.isSymbolicLink()) return;
  } catch (_) {}
  const tmpBin = path.join(binDir, `.hhr.${process.pid}.tmp`);
  fs.writeFileSync(tmpBin, `#!/bin/sh\nexec node "${entryJs}" "$@"\n`, { mode: 0o755 });
  fs.renameSync(tmpBin, binPath);
}

function writeFingerprint(filesMap) {
  try {
    const lines = Object.keys(filesMap || {}).sort().map((k) => `${k}:${filesMap[k]}`);
    const fp = crypto.createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 32);
    const dir = path.join(os.homedir(), '.hhr');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'install-fingerprint.txt'), `${fp}\n`, 'utf8');
  } catch (_) {}
}

function cacheBustUrl(url) {
  const raw = String(url || '');
  return `${raw}${raw.includes('?') ? '&' : '?'}ts=${Date.now()}`;
}

async function fetchJsonRemote(url) {
  const res = await fetch(cacheBustUrl(url), { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.json();
}

async function fetchBufferRemote(url) {
  const res = await fetch(cacheBustUrl(url), { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

// build integer-stepped 1%..100% progress emitter shared by CLI and TUI modal
function createProgressTracker({ quiet, onProgress }) {
  let current = 0;
  const isTty = Boolean(!quiet && process.stdout && process.stdout.isTTY);
  const drawCli = (pct, label) => {
    if (quiet) return;
    if (isTty) {
      const filled = Math.round((pct / 100) * 20);
      const bar = `${'━'.repeat(filled)}${'─'.repeat(20 - filled)}`;
      const txt = String(label || '').slice(0, 34).padEnd(34);
      process.stdout.write(`\r[${String(pct).padStart(3)}%] ${bar} ${txt}`);
    }
  };
  const stepTo = (targetPct, label, file = '') => {
    const goal = Math.max(current, Math.min(100, Math.floor(Number(targetPct) || 0)));
    for (let p = current + 1; p <= goal; p += 1) {
      current = p;
      drawCli(p, label);
      if (typeof onProgress === 'function') {
        try { onProgress({ pct: p, label, file }); } catch (_) {}
      }
    }
    if (goal === current && typeof onProgress === 'function' && label) {
      try { onProgress({ pct: current, label, file }); } catch (_) {}
    }
  };
  const finishLine = () => { if (isTty) process.stdout.write('\n'); };
  return { stepTo, finishLine, getCurrent: () => current };
}

// evaluate whether remote/upstream state actually differs meaningfully from local install
function computeUpdateAvailability(localManifest, localPkg, nextManifest, delta, remoteAhead = 0) {
  const totalChanges = delta.added.length + delta.updated.length + delta.removed.length;
  const curVer = String((localPkg && localPkg.version) || (localManifest && localManifest.version) || '0.0.0').replace(/^v/i, '');
  const nxtVer = String((nextManifest && nextManifest.version) || curVer).replace(/^v/i, '');
  const newerVer = compareSemver(nxtVer, curVer) > 0;
  const sameOrNewerVer = compareSemver(nxtVer, curVer) >= 0;
  const localAt = localManifest && localManifest.generatedAt ? Date.parse(localManifest.generatedAt) : 0;
  const nextAt = nextManifest && nextManifest.generatedAt ? Date.parse(nextManifest.generatedAt) : 0;
  const newerTime = Number.isFinite(nextAt) && Number.isFinite(localAt) && nextAt > localAt;
  // trigger update when files changed + (newer semver, newer manifest timestamp, no local manifest, or git remote ahead)
  const updateAvailable = remoteAhead > 0 || (totalChanges > 0 && (newerVer || (sameOrNewerVer && (newerTime || !localManifest))));
  return { totalChanges, curVer, nxtVer, newerVer, newerTime, remoteAhead, updateAvailable };
}

// async updater entry for both `hhr --update` CLI and animated TUI modal
async function runCliUpdate(options = {}) {
  const checkOnly = Boolean(options.checkOnly);
  const quiet = Boolean(options.quiet);
  const pull = options.pull !== false;
  const installDir = path.resolve(options.installDir || path.join(os.homedir(), '.local', 'lib', 'hhr-ai'));
  const binDir = path.resolve(options.binDir || path.join(os.homedir(), '.local', 'bin'));
  const tracker = createProgressTracker({ quiet: quiet || checkOnly, onProgress: options.onProgress });
  const log = (msg) => { if (!quiet && (!process.stdout.isTTY || checkOnly)) console.log(msg); };

  if (!checkOnly) tracker.stepTo(2, 'Checking upstream manifest…');
  let source = resolveSourceRepo(options.repoDir);
  const localManifest = readJsonSafe(path.join(installDir, 'manifest.json'));
  const localPkg = readJsonSafe(path.join(installDir, 'package.json'));
  const localFiles = (localManifest && localManifest.files) || scanManagedHashes(installDir);

  let nextManifest = null;
  let commitHash = '';
  let downloadBaseUrl = source.baseUrl;
  let remoteAhead = 0;

  if (source.mode === 'remote') {
    try {
      nextManifest = await fetchJsonRemote(`${source.baseUrl}/manifest.json`);
      commitHash = sha256Buffer(Buffer.from(JSON.stringify((nextManifest && nextManifest.files) || {}))).slice(0, 8);
    } catch (_) {
      // primary site unreachable or missing manifest -> try GitHub raw directly before local fallback
      try {
        nextManifest = await fetchJsonRemote(`${GITHUB_RAW_URL}/manifest.json`);
        downloadBaseUrl = GITHUB_RAW_URL;
        try {
          const ghCommit = await fetchJsonRemote(GITHUB_COMMIT_API);
          if (ghCommit && ghCommit.sha) commitHash = String(ghCommit.sha).slice(0, 8);
        } catch (_) {}
        if (!commitHash) commitHash = sha256Buffer(Buffer.from(JSON.stringify((nextManifest && nextManifest.files) || {}))).slice(0, 8);
      } catch (ghErr) {
        const fallbackDir = path.resolve(__dirname, '..');
        if (fs.existsSync(path.join(fallbackDir, '.git'))) {
          source = { mode: 'git-local', dir: fallbackDir, baseUrl: source.baseUrl };
        } else {
          throw ghErr;
        }
      }
    }
  }

  if (source.mode === 'git-local') {
    // fetch from GitHub origin even on checkOnly so we actually see remote commits
    if (pull) {
      try {
        await execFileAsync('git', ['fetch', 'origin', GITHUB_BRANCH, '--quiet'], { cwd: source.dir, timeout: 6000 });
        const aheadRaw = (await execFileAsync('git', ['rev-list', '--count', `HEAD..origin/${GITHUB_BRANCH}`], { cwd: source.dir, timeout: 3000 })).stdout.trim();
        remoteAhead = Number.parseInt(aheadRaw, 10) || 0;
      } catch (_) {}
    }
    if (pull && !checkOnly) {
      try {
        const dirty = (await execFileAsync('git', ['status', '--porcelain'], { cwd: source.dir, timeout: 4000 })).stdout.trim();
        if (!dirty) await execFileAsync('git', ['pull', '--ff-only', 'origin', GITHUB_BRANCH], { cwd: source.dir, timeout: 15000 });
      } catch (_) {}
    }
    if (checkOnly && remoteAhead > 0) {
      try {
        commitHash = (await execFileAsync('git', ['rev-parse', '--short', `origin/${GITHUB_BRANCH}`], { cwd: source.dir, timeout: 3000 })).stdout.trim();
        const remoteManRaw = (await execFileAsync('git', ['show', `origin/${GITHUB_BRANCH}:manifest.json`], { cwd: source.dir, timeout: 3000 })).stdout;
        nextManifest = JSON.parse(remoteManRaw);
      } catch (_) {}
    }
    if (!commitHash) {
      try {
        commitHash = (await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], { cwd: source.dir, timeout: 3000 })).stdout.trim();
      } catch (_) {}
    }
    if (!nextManifest) {
      nextManifest = readJsonSafe(path.join(source.dir, 'manifest.json'));
      if (!nextManifest || !nextManifest.files) {
        const pkg = readJsonSafe(path.join(source.dir, 'package.json')) || {};
        nextManifest = { version: pkg.version || '3.5.4', files: scanManagedHashes(source.dir) };
      } else {
        nextManifest = { ...nextManifest, files: { ...nextManifest.files, ...scanManagedHashes(source.dir) } };
      }
    }
  }

  const nextFiles = (nextManifest && nextManifest.files) || {};
  const managedKeys = Object.keys(nextFiles).filter(isManagedInstallPath).sort();
  const delta = diffManifest(localFiles, nextFiles);
  const avail = computeUpdateAvailability(localManifest, localPkg, nextManifest, delta, remoteAhead);

  if (checkOnly) {
    const status = avail.totalChanges === 0
      ? 'up to date'
      : `+${delta.added.length} added, ~${delta.updated.length} updated, -${delta.removed.length} removed`;
    if (!quiet) console.log(`hhr v${avail.curVer} (${commitHash || 'remote'}): ${status}`);
    return {
      ok: true,
      checkOnly: true,
      sourceMode: source.mode,
      upToDate: avail.totalChanges === 0,
      isNewer: avail.updateAvailable,
      updateAvailable: avail.updateAvailable,
      delta,
      version: avail.nxtVer,
      commitHash,
    };
  }

  tracker.stepTo(6, `Fetching ${managedKeys.length} manifest files…`);
  await fsp.mkdir(path.dirname(installDir), { recursive: true });
  const externalStage = path.join(path.dirname(installDir), `.hhr-ai-staging.${process.pid}`);
  const backupDir = path.join(path.dirname(installDir), `.hhr-ai-backup.${process.pid}`);
  let pruned = [];

  try {
    await fsp.rm(externalStage, { recursive: true, force: true });
    await fsp.mkdir(externalStage, { recursive: true });

    const dirtySet = new Set([...delta.added, ...delta.updated]);
    for (let i = 0; i < managedKeys.length; i += 1) {
      const rel = managedKeys[i];
      const dest = path.join(externalStage, rel);
      await fsp.mkdir(path.dirname(dest), { recursive: true });

      const existingLocal = path.join(installDir, rel);
      if (!dirtySet.has(rel) && fs.existsSync(existingLocal) && sha256File(existingLocal) === nextFiles[rel]) {
        await fsp.copyFile(existingLocal, dest);
      } else if (source.mode === 'git-local') {
        await fsp.copyFile(path.join(source.dir, rel), dest);
      } else {
        const buf = await fetchBufferRemote(`${downloadBaseUrl}/${rel}`);
        if (nextFiles[rel] && sha256Buffer(buf) !== nextFiles[rel]) {
          throw new Error(`Checksum mismatch on downloaded ${rel}`);
        }
        await fsp.writeFile(dest, buf);
      }
      const filePct = 6 + Math.round(((i + 1) / Math.max(1, managedKeys.length)) * 59);
      tracker.stepTo(filePct, `${rel}`, rel);
    }

    await fsp.writeFile(path.join(externalStage, 'manifest.json'), `${JSON.stringify(nextManifest, null, 2)}\n`, 'utf8');
    tracker.stepTo(67, 'Preparing dependencies…');

    const pkgChanged = (localFiles['package.json'] !== nextFiles['package.json'])
      || (localFiles['package-lock.json'] !== nextFiles['package-lock.json']);
    const prevModules = path.join(installDir, 'node_modules');
    if (!pkgChanged && fs.existsSync(prevModules)) {
      await fsp.cp(prevModules, path.join(externalStage, 'node_modules'), { recursive: true });
    } else if (fs.existsSync(path.join(externalStage, 'package.json'))) {
      try {
        await execFileAsync('npm', ['install', '--omit=dev', '--silent'], { cwd: externalStage, timeout: 90000 });
      } catch (_) {}
    }

    tracker.stepTo(70, 'Verifying staged syntax…');
    await verifyStagedFiles(externalStage, managedKeys, (done, total, rel) => {
      tracker.stepTo(70 + Math.round((done / Math.max(1, total)) * 22), `Checking ${rel}`, rel);
    });

    pruned = pruneStaleFiles(externalStage, managedKeys);
    tracker.stepTo(95, 'Swapping staged release atomically…');

    if (fs.existsSync(installDir)) {
      await fsp.rm(backupDir, { recursive: true, force: true });
      await fsp.rename(installDir, backupDir);
    }
    await fsp.rename(externalStage, installDir);
    await fsp.rm(backupDir, { recursive: true, force: true });
  } catch (err) {
    tracker.finishLine();
    await fsp.rm(externalStage, { recursive: true, force: true });
    if (fs.existsSync(backupDir) && !fs.existsSync(installDir)) {
      try { await fsp.rename(backupDir, installDir); } catch (_) {}
    }
    throw err;
  }

  tracker.stepTo(97, 'Updating permissions & launcher…');
  ensureLauncher(binDir, installDir);
  writeFingerprint(nextFiles);
  if (options.verifyCli !== false) {
    await execFileAsync(process.execPath, [path.join(installDir, 'bin', 'hhr.js'), '--help'], { timeout: 5000 });
  }
  tracker.stepTo(100, 'Complete');
  tracker.finishLine();

  const newVer = (readJsonSafe(path.join(installDir, 'package.json')) || {}).version || avail.nxtVer || '3.5.4';
  log(`✓ Updated hhr v${newVer} (${commitHash || 'remote'}): +${delta.added.length} added, ~${delta.updated.length} updated, -${delta.removed.length + pruned.length} removed.`);
  return { ok: true, version: newVer, commitHash, delta, prunedCount: pruned.length, fileCount: managedKeys.length };
}

module.exports = {
  isManagedInstallPath,
  diffManifest,
  computeUpdateAvailability,
  createProgressTracker,
  scanManagedHashes,
  resolveSourceRepo,
  pruneStaleFiles,
  verifyStagedFiles,
  ensureLauncher,
  runCliUpdate,
};
