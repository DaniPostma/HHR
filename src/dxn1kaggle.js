'use strict';

// ============================================================================
// HHR Plug-and-Play Kaggle Provider (`dxn1kaggle`)
// Automatically detects the user's logged-in `kaggle` CLI account, attaches to
// an existing `dxai-hermes-3-8b-t4x2-server` kernel (or pushes one on 2x T4),
// scrapes ENDPOINT= + TOKEN=, and saves connection state in ~/.hhr/dxn1kaggle.json.
// ============================================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const KERNEL_NAME = 'dxai-hermes-3-8b-t4x2-server';
const KERNEL_TITLE = 'DXAI Gemma 4 E4B Q4 T4 Server';
const DEFAULT_MODEL = 'google/gemma-4-E4B-it-Q4_K_M';
const RUNTIME_SECONDS = 8 * 3600;
const START_MARKER = 'starting kaggle backend';
const SERVER_SOURCE_PATH = path.join(__dirname, 'dxn1kaggle-server.py');

function homeDir() {
  return process.env.HOME || os.homedir();
}

function stateFilePath() {
  return path.join(homeDir(), '.hhr', 'dxn1kaggle.json');
}

function legacyModalConfigPath() {
  return path.join(homeDir(), 'modal_ai', 'config.json');
}

function kernelBuildDir() {
  return path.join(homeDir(), '.hhr', 'dxn1kaggle-kernel');
}

function readJsonSafe(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

function readState() {
  const saved = readJsonSafe(stateFilePath());
  if (saved && saved.endpoint) return saved;
  // Seed seamlessly from ~/modal_ai/config.json if it holds an active Kaggle session
  const legacy = readJsonSafe(legacyModalConfigPath());
  if (legacy && legacy.backend === 'kaggle' && legacy.endpoint) {
    return {
      endpoint: String(legacy.endpoint).trim().replace(/\/+$/, ''),
      token: String(legacy.token || '').trim(),
      kernel: String(legacy.kernel || '').trim(),
      model: String(legacy.model || DEFAULT_MODEL).trim(),
      savedAt: legacy.saved_at || '',
      seededFromLegacy: true,
    };
  }
  return {};
}

function writeState(next) {
  const file = stateFilePath();
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const prev = readJsonSafe(file) || {};
  const merged = {
    ...prev,
    ...next,
    endpoint: String((next && next.endpoint) !== undefined ? next.endpoint : (prev.endpoint || '')).trim().replace(/\/+$/, ''),
    model: String((next && next.model) || prev.model || DEFAULT_MODEL).trim(),
    savedAt: new Date().toISOString(),
  };
  fs.writeFileSync(file, JSON.stringify(merged, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch (_) {}
  return merged;
}

function getEndpoint() {
  return String(readState().endpoint || '').trim().replace(/\/+$/, '');
}

function getBaseUrl() {
  const ep = getEndpoint();
  return ep ? `${ep}/v1` : '';
}

function getToken() {
  return String(readState().token || '').trim();
}

function findKaggleBin() {
  const candidates = [];
  const pathDirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const d of pathDirs) candidates.push(path.join(d, 'kaggle'));
  candidates.push(path.join(homeDir(), '.local', 'bin', 'kaggle'));
  candidates.push('/usr/local/bin/kaggle', '/usr/bin/kaggle');
  for (const c of candidates) {
    try {
      fs.accessSync(c, fs.constants.X_OK);
      return c;
    } catch (_) {}
  }
  return '';
}

function execKaggle(args, timeoutMs = 15000) {
  const bin = findKaggleBin();
  if (!bin) {
    return Promise.resolve({ ok: false, code: -1, stdout: '', stderr: 'kaggle CLI not found in PATH or ~/.local/bin/kaggle' });
  }
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err && typeof err.code === 'number' ? err.code : (err ? 1 : 0),
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
      });
    });
  });
}

function detectKaggleUsernameSync() {
  const envUser = String(process.env.KAGGLE_USERNAME || '').trim();
  if (envUser) return envUser;
  const kaggleDir = path.join(homeDir(), '.kaggle');
  for (const fname of ['kaggle.json', 'credentials.json']) {
    const data = readJsonSafe(path.join(kaggleDir, fname));
    if (data && typeof data.username === 'string' && data.username.trim()) {
      return data.username.trim();
    }
  }
  return '';
}

async function detectKaggleUsername() {
  const fast = detectKaggleUsernameSync();
  if (fast) return fast;
  const res = await execKaggle(['config', 'view'], 8000);
  const combined = `${res.stdout}\n${res.stderr}`;
  const m = combined.match(/username:\s*([a-zA-Z0-9_-]+)/i);
  if (m && m[1] && m[1].toLowerCase() !== 'none') return m[1].trim();
  const listRes = await execKaggle(['kernels', 'list', '--mine', '--csv'], 10000);
  const lines = listRes.stdout.split(/\r?\n/).slice(1);
  for (const ln of lines) {
    const ref = ln.split(',')[0].trim();
    if (ref.includes('/')) return ref.split('/')[0].trim();
  }
  return '';
}

async function resolveKernelSlug() {
  const saved = readState();
  const owner = await detectKaggleUsername();
  if (owner) return `${owner}/${KERNEL_NAME}`;
  if (saved.kernel && saved.kernel.includes('/')) return saved.kernel;
  return '';
}

async function pingEndpoint(endpoint = null, token = null, timeoutMs = 2500) {
  const ep = String(endpoint != null ? endpoint : getEndpoint()).trim().replace(/\/+$/, '');
  const tok = String(token != null ? token : getToken()).trim();
  if (!ep || !/^https?:\/\//i.test(ep)) return { ok: false, error: 'No tunnel URL saved yet' };
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = { 'User-Agent': 'hhr-dxn1kaggle/1.0' };
    if (tok) headers.Authorization = `Bearer ${tok}`;
    const res = await fetch(`${ep}/v1/models`, { method: 'GET', headers, signal: controller.signal, cache: 'no-store' });
    const latencyMs = Date.now() - started;
    if (res.ok) {
      let modelCount = null;
      try {
        const data = await res.json();
        if (Array.isArray(data && data.data)) modelCount = data.data.length;
      } catch (_) {}
      return { ok: true, latencyMs, modelCount, status: res.status };
    }
    return { ok: false, latencyMs, status: res.status, error: `HTTP ${res.status}` };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: err && err.name === 'AbortError' ? 'Timed out' : String((err && err.message) || err || 'Unreachable'),
    };
  } finally {
    clearTimeout(timer);
  }
}

function parseLogsEndpointAndToken(text) {
  const raw = String(text || '');
  const idx = raw.lastIndexOf(START_MARKER);
  const slice = idx >= 0 ? raw.slice(idx) : raw;
  const epMatches = [...slice.matchAll(/ENDPOINT=(https:\/\/\S+)/g)];
  const tokMatches = [...slice.matchAll(/TOKEN=(\S+)/g)];
  const endpoint = epMatches.length ? epMatches[epMatches.length - 1][1].replace(/[.,)]+$/, '') : '';
  const token = tokMatches.length ? tokMatches[tokMatches.length - 1][1] : '';
  return { endpoint, token };
}

async function fetchKernelLogsSnapshot(kernelSlug) {
  const snap = await execKaggle(['kernels', 'logs', kernelSlug], 12000);
  const text = `${snap.stdout}\n${snap.stderr}`;
  if (text.includes('ENDPOINT=')) return text;

  // Fallback: brief live stream tail when snapshot hasn't flushed yet
  const bin = findKaggleBin();
  if (!bin) return text;
  return new Promise((resolve) => {
    const child = spawn(bin, ['kernels', 'logs', kernelSlug, '-f'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    const done = () => {
      try { child.kill('SIGTERM'); } catch (_) {}
      resolve(buf);
    };
    const timer = setTimeout(done, 4500);
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      if (buf.includes('ENDPOINT=') && buf.includes('TOKEN=')) {
        clearTimeout(timer);
        done();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', () => {
      clearTimeout(timer);
      resolve(buf);
    });
  });
}

async function getKernelStatus(kernelSlug) {
  const res = await execKaggle(['kernels', 'status', kernelSlug], 10000);
  const combined = `${res.stdout}\n${res.stderr}`.trim();
  if (/KernelWorkerStatus\.RUNNING/i.test(combined)) return { state: 'RUNNING', raw: combined };
  if (/KernelWorkerStatus\.QUEUED/i.test(combined)) return { state: 'QUEUED', raw: combined };
  if (/KernelWorkerStatus\.COMPLETE/i.test(combined)) return { state: 'COMPLETE', raw: combined };
  if (/KernelWorkerStatus\.ERROR/i.test(combined)) return { state: 'ERROR', raw: combined };
  if (/KernelWorkerStatus\.CANCEL/i.test(combined)) return { state: 'CANCELLED', raw: combined };
  if (/404|not found|permission|slug/i.test(combined)) return { state: 'MISSING', raw: combined };
  return { state: res.ok ? 'UNKNOWN' : 'ERROR', raw: combined };
}

async function attachIfRunning() {
  const slug = await resolveKernelSlug();
  if (!slug) return { ok: false, error: 'Kaggle CLI not logged in (no username found in ~/.kaggle/).' };
  const st = await getKernelStatus(slug);
  if (st.state !== 'RUNNING') {
    return { ok: false, kernel: slug, state: st.state, error: `Kernel status is ${st.state}` };
  }
  const logs = await fetchKernelLogsSnapshot(slug);
  const { endpoint, token } = parseLogsEndpointAndToken(logs);
  if (!endpoint) {
    return { ok: false, kernel: slug, state: 'RUNNING', error: 'Kernel is RUNNING and still booting model/tunnel.' };
  }
  const saved = writeState({ endpoint, token, kernel: slug, model: DEFAULT_MODEL });
  return { ok: true, kernel: slug, state: 'RUNNING', ...saved };
}

function prepareKernelDir(kernelSlug) {
  const dir = kernelBuildDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(SERVER_SOURCE_PATH, path.join(dir, 'server.py'));
  const metadata = {
    id: kernelSlug,
    title: KERNEL_TITLE,
    code_file: 'server.py',
    language: 'python',
    kernel_type: 'script',
    is_private: true,
    enable_gpu: true,
    enable_internet: true,
    dataset_sources: [],
    competition_sources: [],
    kernel_sources: [],
    model_sources: [],
  };
  fs.writeFileSync(path.join(dir, 'kernel-metadata.json'), JSON.stringify(metadata, null, 2) + '\n', 'utf8');
  return dir;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new Error('Aborted'));
    const t = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => {
        clearTimeout(t);
        reject(new Error('Aborted'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

let inflightConnect = null;
let lastVerifiedEndpoint = '';
let lastVerifiedAt = 0;
const VERIFY_TTL_MS = 30000;

async function ensureConnected({ pushIfMissing = true, waitTimeoutMs = 900000, onProgress = null, signal = null } = {}) {
  const notify = (msg) => {
    if (typeof onProgress === 'function') {
      try { onProgress(msg); } catch (_) {}
    }
  };

  // Fast path: existing saved endpoint was verified recently or is live
  const curEp = getEndpoint();
  const curTok = getToken();
  if (curEp) {
    if (curEp === lastVerifiedEndpoint && (Date.now() - lastVerifiedAt) < VERIFY_TTL_MS) {
      return { ok: true, endpoint: curEp, token: curTok, alreadyLive: true, cached: true };
    }
    const check = await pingEndpoint(curEp, curTok, 2200);
    if (check.ok) {
      lastVerifiedEndpoint = curEp;
      lastVerifiedAt = Date.now();
      return { ok: true, endpoint: curEp, token: curTok, latencyMs: check.latencyMs, alreadyLive: true };
    }
  }

  if (inflightConnect) return inflightConnect;

  inflightConnect = (async () => {
    const bin = findKaggleBin();
    if (!bin) {
      throw new Error('kaggle CLI not found. Install it (`pip install kaggle`) and sign in.');
    }
    const slug = await resolveKernelSlug();
    if (!slug) {
      throw new Error('Kaggle CLI is not logged in (~/.kaggle/kaggle.json or credentials.json missing username).');
    }

    let st = await getKernelStatus(slug);
    notify(`dxn1kaggle: ${slug} status = ${st.state}`);

    if (st.state === 'RUNNING') {
      const attached = await attachIfRunning();
      if (attached.ok) {
        notify(`dxn1kaggle: attached -> ${attached.endpoint}`);
        return attached;
      }
    } else if (st.state !== 'QUEUED') {
      if (!pushIfMissing) {
        throw new Error(`Kaggle kernel ${slug} is ${st.state}. Run /provider start dxn1kaggle to launch it.`);
      }
      notify(`dxn1kaggle: pushing 2× T4 kernel (${slug})…`);
      const dir = prepareKernelDir(slug);
      const pushed = await execKaggle(
        ['kernels', 'push', '-p', dir, '--accelerator', 'NvidiaTeslaT4', '-t', String(RUNTIME_SECONDS)],
        30000,
      );
      if (!pushed.ok) {
        throw new Error(`kaggle kernels push failed: ${(pushed.stderr || pushed.stdout).trim()}`);
      }
      notify('dxn1kaggle: kernel pushed — waiting in Kaggle T4×2 queue & booting vLLM…');
    }

    const deadline = Date.now() + waitTimeoutMs;
    let lastState = st.state;
    while (Date.now() < deadline) {
      if (signal && signal.aborted) throw new Error('Canceled');
      st = await getKernelStatus(slug);
      if (st.state !== lastState) {
        lastState = st.state;
        notify(`dxn1kaggle: kernel is ${st.state}…`);
      }
      if (st.state === 'ERROR' || st.state === 'CANCELLED' || st.state === 'COMPLETE') {
        throw new Error(`Kaggle kernel ended with state ${st.state}`);
      }
      if (st.state === 'RUNNING') {
        const logs = await fetchKernelLogsSnapshot(slug);
        const { endpoint, token } = parseLogsEndpointAndToken(logs);
        if (endpoint) {
          const check = await pingEndpoint(endpoint, token, 3500);
          if (check.ok) {
            const saved = writeState({ endpoint, token, kernel: slug, model: DEFAULT_MODEL });
            lastVerifiedEndpoint = endpoint;
            lastVerifiedAt = Date.now();
            notify(`dxn1kaggle: live -> ${endpoint} (${check.latencyMs}ms)`);
            return { ok: true, ...saved, latencyMs: check.latencyMs };
          }
        }
      }
      await sleep(8000, signal);
    }
    throw new Error('Timed out waiting for Kaggle kernel ENDPOINT= tunnel.');
  })();

  try {
    return await inflightConnect;
  } finally {
    inflightConnect = null;
  }
}

async function stopSession() {
  lastVerifiedEndpoint = '';
  lastVerifiedAt = 0;
  const slug = await resolveKernelSlug();
  if (!slug) {
    return { ok: false, error: 'Kaggle CLI not logged in (cannot determine kernel slug).' };
  }
  const res = await execKaggle(['kernels', 'delete', slug, '-y'], 20000);
  const out = `${res.stdout}\n${res.stderr}`.trim();
  writeState({ endpoint: '', token: '', kernel: slug, model: DEFAULT_MODEL });
  if (!res.ok && !/404|not found/i.test(out)) {
    return { ok: false, kernel: slug, error: out || 'Failed to delete Kaggle kernel.' };
  }
  return { ok: true, kernel: slug, message: out || `Deleted ${slug} (GPU session stopped).` };
}

module.exports = {
  KERNEL_NAME,
  DEFAULT_MODEL,
  stateFilePath,
  readState,
  writeState,
  getEndpoint,
  getBaseUrl,
  getToken,
  findKaggleBin,
  detectKaggleUsernameSync,
  detectKaggleUsername,
  resolveKernelSlug,
  pingEndpoint,
  getKernelStatus,
  attachIfRunning,
  ensureConnected,
  stopSession,
};
