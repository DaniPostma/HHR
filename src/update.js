const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const VERSION_URL = 'https://danipostma.nl/hhr-version.txt';
const INSTALLER_URL = 'https://danipostma.nl/hhr-install.sh';
const MIRROR_VERSION_URL = 'https://hhr-ai.vercel.app/version.txt';
const MIRROR_INSTALLER_URL = 'https://hhr-ai.vercel.app/install.sh';
const GITHUB_REPO = (process.env.HHR_GITHUB_REPO || 'DaniPostma/HHR').trim();
const GITHUB_BRANCH = (process.env.HHR_GITHUB_BRANCH || 'main').trim();
const GITHUB_RAW_BASE = `https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}`;
const GITHUB_PKG_URL = `${GITHUB_RAW_BASE}/package.json`;
const GITHUB_MANIFEST_URL = `${GITHUB_RAW_BASE}/manifest.json`;
const INSTALL_TIMEOUT_MS = 120000;
const VERSION_FETCH_TIMEOUT_MS = 2000;
// Brief negative-result cache: a failed or "up to date" check is remembered for
// this long so the startup probe plus an immediate /update never redo the same
// network work (or stall twice on a dead network).
const NEGATIVE_CACHE_TTL_MS = 30000;
// After SIGTERM on a timed-out installer, wait this long before escalating to
// SIGKILL so the 120s guard can never hang forever on a stubborn child.
const INSTALL_KILL_GRACE_MS = 5000;

function compareVersions(left, right) {
  const parse = (value) => {
    const match = String(value || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)$/);
    return match ? match.slice(1).map(Number) : null;
  };
  const a = parse(left);
  const b = parse(right);
  if (!a || !b) return null;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return 1;
    if (a[i] < b[i]) return -1;
  }
  return 0;
}

// Fetches a version file and returns its trimmed content, or null when the
// request fails, is non-OK, or yields nothing usable. Hard 2s abort cap.
async function fetchVersionFrom(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VERSION_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${url}?ts=${Date.now()}`, {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const text = (await response.text()).trim();
    return text || null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchGithubVersion() {
  const raw = await fetchVersionFrom(GITHUB_PKG_URL);
  if (!raw) return null;
  try {
    const pkg = JSON.parse(raw);
    return pkg && pkg.version ? String(pkg.version).trim() : null;
  } catch (_) {
    return null;
  }
}

// Probe primary, mirror, and GitHub package.json in parallel (worst case one timeout window).
async function probeRemoteVersion(currentVersion) {
  const [primary, mirror, githubVer] = await Promise.all([
    fetchVersionFrom(VERSION_URL),
    fetchVersionFrom(MIRROR_VERSION_URL),
    fetchGithubVersion(),
  ]);
  let best = null;
  for (const remote of [primary, mirror, githubVer]) {
    if (!remote) continue;
    const comparison = compareVersions(remote, currentVersion);
    if (comparison == null) continue;
    if (!best || compareVersions(remote, best.remote) > 0) best = { remote, comparison };
  }
  if (best && best.comparison > 0) return { available: true, version: best.remote };
  // 1.7.1: no newer version. Same-version content check — a stale tree whose
  // files changed without a version bump must still refresh. Fingerprint =
  // hash of the site manifest's sorted (name + sha256) lines vs the locally
  // recorded fingerprint (written after every successful update/install).
  try {
    const remoteFp = await fetchManifestFingerprint();
    // A MISSING local fingerprint means a fresh manual install (curl|bash
    // records it) or a first boot — never nag. Only a recorded-but-different
    // fingerprint (stale same-version tree) triggers the refresh prompt.
    const localFp = readLocalFingerprint();
    if (remoteFp && localFp && remoteFp !== localFp) {
      return { available: true, version: currentVersion, refresh: true };
    }
  } catch (_) { /* offline / no manifest: keep the quiet answer */ }
  return { available: false, version: currentVersion };
}

const MANIFEST_URL = 'https://danipostma.nl/tui/manifest.json';
const FINGERPRINT_PATH = path.join(os.homedir(), '.hhr', 'install-fingerprint.txt');

async function fetchManifestFingerprint() {
  for (const url of [MANIFEST_URL, GITHUB_MANIFEST_URL]) {
    try {
      const res = await fetch(`${url}?ts=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (!res.ok) continue;
      const manifest = await res.json();
      const files = manifest && manifest.files;
      if (!files || typeof files !== 'object') continue;
      const lines = Object.keys(files).sort().map((name) => name + ':' + files[name]);
      return crypto.createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 32);
    } catch (_) {}
  }
  return null;
}

function readLocalFingerprint() {
  try { return fs.readFileSync(FINGERPRINT_PATH, 'utf8').trim() || null; } catch (_) { return null; }
}

function writeLocalFingerprint(fp) {
  try {
    fs.mkdirSync(path.dirname(FINGERPRINT_PATH), { recursive: true });
    fs.writeFileSync(FINGERPRINT_PATH, fp + '\n');
  } catch (_) { /* best-effort */ }
}

// Module-level memo: one brief negative cache plus in-flight dedupe. Only
// "no update available" results (including failed checks) are cached, so an
// available update always re-verifies against the live version file.
let negativeCache = null; // { version, result, expires }
let inFlight = null; // { version, promise }

async function checkUpdate(currentVersion, opts) {
  if (process.env.HHR_FAKE_REMOTE != null) {
    const remote = String(process.env.HHR_FAKE_REMOTE).trim();
    if (!remote) return { available: false, version: null };
    const comparison = compareVersions(remote, currentVersion);
    const available = comparison != null && comparison > 0;
    return { available, version: remote };
  }
  const force = !!(opts && opts.force);
  if (!force && negativeCache && negativeCache.version === currentVersion && negativeCache.expires > Date.now()) {
    return { available: negativeCache.result.available, version: negativeCache.result.version };
  }
  if (inFlight && inFlight.version === currentVersion) return inFlight.promise;
  const promise = (async () => {
    try {
      const result = await probeRemoteVersion(currentVersion);
      if (!result.available) {
        negativeCache = { version: currentVersion, result, expires: Date.now() + NEGATIVE_CACHE_TTL_MS };
      }
      return result;
    } catch (_) {
      const failed = { available: false, version: null };
      negativeCache = { version: currentVersion, result: failed, expires: Date.now() + NEGATIVE_CACHE_TTL_MS };
      return failed;
    } finally {
      if (inFlight && inFlight.promise === promise) inFlight = null;
    }
  })();
  inFlight = { version: currentVersion, promise };
  return promise;
}

async function runInstaller(url) {
  const controller = new AbortController();
  let child = null;
  let timedOut = false;
  let killTimer = null;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
    if (child && child.exitCode == null) {
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        if (child && child.exitCode == null && child.signalCode == null) child.kill('SIGKILL');
      }, INSTALL_KILL_GRACE_MS);
    }
  }, INSTALL_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`Installer download failed with HTTP ${response.status}.`);
    const script = await response.text();
    if (!script.trim()) throw new Error('The installer download was empty.');
    await new Promise((resolve, reject) => {
      child = spawn('/bin/bash', ['--norc'], { stdio: ['pipe', 'ignore', 'ignore'] });
      child.once('error', (error) => {
        reject(error);
      });
      child.once('exit', (code, signal) => {
        if (code === 0) resolve();
        else if (timedOut) reject(new Error('Installer timed out after 120 seconds.'));
        else reject(new Error(signal ? `Installer stopped (${signal}).` : `Installer exited with code ${code}.`));
      });
      child.stdin.end(script);
    });
    return { relaunch: true };
  } catch (e) {
    return { relaunch: false, error: timedOut ? 'Installer timed out after 120 seconds.' : String((e && e.message) || e) };
  } finally {
    clearTimeout(timeout);
    if (killTimer) clearTimeout(killTimer);
  }
}

async function doUpdate() {
  const primary = await runInstaller(INSTALLER_URL);
  if (primary.relaunch) {
    await recordInstalledFingerprint();
    return primary;
  }
  const mirror = await runInstaller(MIRROR_INSTALLER_URL);
  if (mirror.relaunch) {
    await recordInstalledFingerprint();
    return mirror;
  }
  try {
    const cliUpd = require('./updater');
    const ghRes = await cliUpd.runCliUpdate({ checkOnly: false, quiet: true });
    if (ghRes && ghRes.ok) {
      await recordInstalledFingerprint();
      return { relaunch: true };
    }
  } catch (ghErr) {
    return { relaunch: false, error: `${primary.error} Mirror failed: ${mirror.error} GitHub fallback failed: ${(ghErr && ghErr.message) || ghErr}` };
  }
  return { relaunch: false, error: `${primary.error} Mirror fallback also failed: ${mirror.error}` };
}

// After a successful install/update, record the site manifest fingerprint so
// the next same-version boot doesn't re-prompt (refresh detection).
async function recordInstalledFingerprint() {
  try {
    const fp = await fetchManifestFingerprint();
    if (fp) writeLocalFingerprint(fp);
  } catch (_) { /* best-effort */ }
}

module.exports = { checkUpdate, doUpdate };
