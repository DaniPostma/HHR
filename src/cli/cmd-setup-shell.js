'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { createSpinner, useAnsiColor } = require('./format-output');
const { setupShellUsage } = require('./help');

const USER_SPECS_START = '<!-- HHR_USER_SPECS_START -->';
const USER_SPECS_END = '<!-- HHR_USER_SPECS_END -->';

function commandExists(bin) {
  try {
    const res = spawnSync('sh', ['-c', `command -v "${bin}" >/dev/null 2>&1`], { stdio: 'ignore' });
    return res.status === 0;
  } catch {
    return false;
  }
}

function runQuickProbe(cmd, args = []) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 1500 }).trim();
  } catch {
    return '';
  }
}

function detectPackageManager() {
  const candidates = process.platform === 'darwin'
    ? ['brew', 'port', 'nix']
    : process.platform === 'win32'
      ? ['winget', 'choco', 'scoop']
      : ['dnf', 'apt-get', 'apt', 'pacman', 'zypper', 'apk', 'emerge', 'nix'];
  for (const bin of candidates) {
    if (commandExists(bin)) return bin;
  }
  return 'unknown';
}

function detectGpuSummary() {
  const nv = runQuickProbe('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader']);
  if (nv) return nv.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).join(', ');
  if (process.platform === 'linux' && commandExists('lspci')) {
    const pci = runQuickProbe('lspci', []);
    if (pci) {
      const gpus = pci.split(/\r?\n/)
        .filter((l) => /VGA compatible controller|3D controller|Display controller/i.test(l))
        .map((l) => l.replace(/^.*?:\s+/, '').trim());
      if (gpus.length) return gpus.slice(0, 2).join('; ');
    }
  } else if (process.platform === 'darwin') {
    const sp = runQuickProbe('system_profiler', ['SPDisplaysDataType']);
    const chip = sp && sp.match(/Chipset Model:\s*(.+)/);
    if (chip && chip[1]) return chip[1].trim();
  }
  return 'integrated / unknown';
}

function detectUserDirs(home) {
  const wanted = ['Downloads', 'Desktop', 'Documents', 'Projects', 'workspace', 'mysite', 'Videos', 'Pictures'];
  const found = [];
  for (const dir of wanted) {
    try {
      const full = path.join(home, dir);
      if (fs.existsSync(full) && fs.statSync(full).isDirectory()) found.push(`~/${dir}`);
    } catch (_) {}
  }
  return found;
}

function collectHostEnvSummary(extraNotes = '') {
  const home = os.homedir();
  const hostname = (() => { try { return os.hostname() || 'localhost'; } catch (_) { return 'localhost'; } })();
  let username = process.env.USER || process.env.USERNAME || '';
  try {
    const info = os.userInfo();
    if (info && info.username) username = info.username;
  } catch (_) {}
  if (!username) username = path.basename(home) || 'user';
  const osType = os.type();
  const osRelease = os.release();
  let distro = '';
  try {
    if (process.platform === 'linux' && fs.existsSync('/etc/os-release')) {
      const m = fs.readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="([^"]+)"/m);
      if (m && m[1]) distro = m[1];
    } else if (process.platform === 'darwin') {
      const prod = runQuickProbe('sw_vers', ['-productVersion']);
      if (prod) distro = `macOS ${prod}`;
    }
  } catch (_) {}
  const cpus = (() => { try { return os.cpus() || []; } catch (_) { return []; } })();
  const cpuModel = cpus[0] && cpus[0].model ? String(cpus[0].model).replace(/\s+/g, ' ').trim() : 'unknown CPU';
  const cpu = `${cpuModel} (${cpus.length || 1} cores)`;
  const ramGb = `${Math.max(1, Math.round(os.totalmem() / (1024 ** 3)))} GiB`;
  const gpu = detectGpuSummary();
  const pkgManager = detectPackageManager();
  const userDirs = detectUserDirs(home);
  const notes = String(extraNotes || process.env.HHR_INSTALL_SPECS || '').trim() || 'none';
  return {
    hostname,
    osType: distro ? `${osType} (${distro}) ${osRelease}`.trim() : `${osType} ${osRelease}`.trim(),
    osRelease,
    platform: os.platform(),
    arch: os.arch(),
    cpu,
    ramGb,
    gpu,
    pkgManager,
    username,
    shell: String(process.env.SHELL || 'sh'),
    home,
    userDirs,
    notes,
  };
}

function buildUserSpecsBlock(hostEnv = collectHostEnvSummary()) {
  const dirsLine = Array.isArray(hostEnv.userDirs) && hostEnv.userDirs.length ? hostEnv.userDirs.join(', ') : `~ (${hostEnv.home})`;
  return [
    USER_SPECS_START,
    'Machine & User Specs (auto-configured during install):',
    `- Device: ${hostEnv.hostname}`,
    `- OS: ${hostEnv.osType}`,
    `- Platform / Arch: ${hostEnv.platform} / ${hostEnv.arch}`,
    `- CPU: ${hostEnv.cpu}`,
    `- RAM: ${hostEnv.ramGb}`,
    `- GPU: ${hostEnv.gpu}`,
    `- Package Manager: ${hostEnv.pkgManager}`,
    `- Shell: ${hostEnv.shell}`,
    `- Username: ${hostEnv.username}`,
    `- Home: ${hostEnv.home}`,
    `- User Directories: ${dirsLine}`,
    `- Notes: ${hostEnv.notes || 'none'}`,
    `Path-intent rule: Always resolve user directory typos (e.g. "/home/Downloads") directly to "${hostEnv.home}/Downloads" using the actual Home path above; never touch root-owned "/home/...".`,
    USER_SPECS_END,
  ].join('\n');
}

function sysPromptNeedsUserSpecsUpdate(content, hostEnv = collectHostEnvSummary()) {
  const text = String(content || '');
  if (!text.includes(USER_SPECS_START) || !text.includes(USER_SPECS_END)) return true;
  if (/\{\{(?:SPEC|HOST)_[A-Z_]+\}\}/.test(text)) return true;
  const expectedBlock = buildUserSpecsBlock(hostEnv);
  return !text.includes(expectedBlock);
}

function upsertUserSpecsInSysPrompt(beforeText, hostEnv = collectHostEnvSummary()) {
  const raw = String(beforeText || '');
  const block = buildUserSpecsBlock(hostEnv);
  const startIdx = raw.indexOf(USER_SPECS_START);
  const endIdx = raw.indexOf(USER_SPECS_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const afterEnd = endIdx + USER_SPECS_END.length;
    return `${raw.slice(0, startIdx)}${block}${raw.slice(afterEnd)}`;
  }
  if (raw.includes('{{IDENTITY}}')) {
    return raw.replace('{{IDENTITY}}', `{{IDENTITY}}\n\n${block}`);
  }
  return `${block}\n\n${raw}`;
}

function extractOutsideUserSpecs(text) {
  const raw = String(text || '');
  const startIdx = raw.indexOf(USER_SPECS_START);
  const endIdx = raw.indexOf(USER_SPECS_END);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) return null;
  const secondStart = raw.indexOf(USER_SPECS_START, startIdx + USER_SPECS_START.length);
  const secondEnd = raw.indexOf(USER_SPECS_END, endIdx + USER_SPECS_END.length);
  if (secondStart !== -1 || secondEnd !== -1) return null;
  return `${raw.slice(0, startIdx)}<<HHR_SPEC_SLOT>>${raw.slice(endIdx + USER_SPECS_END.length)}`;
}

// Strict character-level guardrail: if even 1 character outside <!-- HHR_USER_SPECS_START/END --> changed, return false
function preservesLinesOutsideUserSpecs(beforeText, afterText) {
  const outAfter = extractOutsideUserSpecs(afterText);
  if (outAfter === null) return false;
  const outBefore = extractOutsideUserSpecs(beforeText);
  if (outBefore !== null) {
    return outBefore === outAfter;
  }
  // If beforeText had no marker block yet, inserting the block must leave the exact original text unchanged when stripped
  const strippedAfter = outAfter.replace('<<HHR_SPEC_SLOT>>', '').replace(/\n{3,}/g, '\n\n').trim();
  const strippedBefore = String(beforeText || '').replace(/\n{3,}/g, '\n\n').trim();
  return strippedAfter === strippedBefore;
}

function isGitRepoInstall(promptFilePath) {
  try {
    const root = path.resolve(path.dirname(promptFilePath), '..', '..');
    return fs.existsSync(path.join(root, '.git'));
  } catch (_) {
    return false;
  }
}

function resolveSysPromptTargets(installDir, explicitPath = '') {
  const seen = new Set();
  const candidates = [];
  if (explicitPath) {
    candidates.push(path.resolve(String(explicitPath)));
  } else {
    const binParent = path.dirname(path.resolve(installDir || path.join(os.homedir(), '.local', 'bin')));
    candidates.push(
      path.join(binParent, 'lib', 'hhr-ai', 'src', 'prompts', 'sys-prompt.md'),
      path.join(os.homedir(), '.local', 'lib', 'hhr-ai', 'src', 'prompts', 'sys-prompt.md'),
      path.resolve(__dirname, '..', 'prompts', 'sys-prompt.md'),
    );
  }
  const out = [];
  for (const p of candidates) {
    const abs = path.resolve(p);
    if (seen.has(abs)) continue;
    seen.add(abs);
    if (!explicitPath && isGitRepoInstall(abs)) continue;
    if (fs.existsSync(abs)) {
      const before = fs.readFileSync(abs, 'utf8');
      out.push({ path: abs, before });
    }
  }
  return out;
}

function loadInstallerSystemPrompt() {
  try {
    const promptPath = path.join(__dirname, '..', 'prompts', 'installer-shell.md');
    if (fs.existsSync(promptPath)) return fs.readFileSync(promptPath, 'utf8').trim();
  } catch (_) {}
  return [
    'You are the HHR Installer Setup Agent.',
    '1) Append ONLY the minimal 1-2 missing lines requested to the listed shell rc file(s) (PATH + non-globbing hhr wrapper for zsh/bash/fish), never altering existing lines, and verify with zsh -n / bash -n / fish -n.',
    '2) Patch ONLY the content inside <!-- HHR_USER_SPECS_START --> ... <!-- HHR_USER_SPECS_END --> in the listed installed sys-prompt.md file(s), never altering a single character outside those markers.',
    'File-access permissions are strictly restricted to the listed shell rc and installed sys-prompt.md paths.',
  ].join(' ');
}

function validateShellSyntax(filePath) {
  const base = path.basename(filePath);
  const interpreter = base.includes('zsh') ? 'zsh' : base.endsWith('.fish') ? 'fish' : 'bash';
  if (!commandExists(interpreter)) return { ok: true, interpreter: null, skipped: true };
  try {
    execFileSync(interpreter, ['-n', filePath], { stdio: 'pipe', timeout: 3000 });
    return { ok: true, interpreter, skipped: false };
  } catch (err) {
    const msg = err && err.stderr ? String(err.stderr).trim() : (err && err.message) || 'syntax check failed';
    return { ok: false, interpreter, error: msg.slice(0, 240) };
  }
}

function preservesOriginalLines(beforeText, afterText) {
  const afterLines = new Set(String(afterText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  for (const raw of String(beforeText || '').split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (!afterLines.has(trimmed)) return false;
  }
  return true;
}

function wrapperDirectiveForShell(kind) {
  if (kind === 'zsh') return "alias hhr='noglob command hhr'";
  if (kind === 'bash') return 'hhr() { set -f; command hhr "$@"; local _rc=$?; set +f; return $_rc; }';
  if (kind === 'fish') return 'function hhr --wraps=hhr; command hhr $argv; end';
  return '';
}

function rcNeedsUpdate(content, installDir, kind) {
  const text = String(content || '');
  const hasPath = text.includes(installDir) || text.includes('$HOME/.local/bin') || text.includes('${HOME}/.local/bin');
  let hasNoglob = true;
  if (kind === 'zsh') {
    hasNoglob = /\bnoglob\s+(?:command\s+)?hhr\b/.test(text);
  } else if (kind === 'bash') {
    hasNoglob = /\bhhr\s*\(\)\s*\{[^}]*set\s+-f[^}]*set\s+\+f/.test(text);
  } else if (kind === 'fish') {
    hasNoglob = /\bfunction\s+hhr\b[\s\S]*\bcommand\s+hhr\b/.test(text);
  }
  return { needsPath: !hasPath, needsNoglob: !hasNoglob };
}

function appendDirectivesSafely(beforeText, installDir, { needsPath, needsNoglob, kind }) {
  const lines = [];
  if (needsPath) {
    lines.push(kind === 'fish' ? `fish_add_path "${installDir}"` : `export PATH="${installDir}:$PATH"`);
  }
  if (needsNoglob) {
    const wrapper = wrapperDirectiveForShell(kind);
    if (wrapper) lines.push(wrapper);
  }
  if (!lines.length) return beforeText;
  const trimmedEnd = String(beforeText || '').replace(/\s+$/, '');
  const prefix = trimmedEnd ? `${trimmedEnd}\n` : '';
  return `${prefix}${lines.join('\n')}\n`;
}

function toHomePath(targetPath, home = os.homedir()) {
  const s = String(targetPath || '');
  return home && s.startsWith(home) ? `~${s.slice(home.length)}` : s;
}

function diffAddedLines(beforeText, afterText) {
  const beforeLines = new Set(String(beforeText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  return String(afterText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !beforeLines.has(l));
}

function formatActionSummary(event, home = os.homedir()) {
  const name = String((event && event.name) || 'tool');
  const args = (event && event.args && typeof event.args === 'object') ? event.args : {};
  const rawTarget = args.command || args.CommandLine || event.target || args.path || args.file || '';
  const target = toHomePath(String(rawTarget || '').replace(/\s+/g, ' ').trim(), home);
  let detail = '';
  if (name === 'run_command' && (args.command || args.CommandLine)) {
    detail = String(args.command || args.CommandLine).replace(/\s+/g, ' ').trim();
  } else if (target) {
    detail = target;
  } else if (event && event.summary) {
    detail = String(event.summary).split(/\r?\n/)[0].trim();
  }
  if (detail.length > 56) detail = `${detail.slice(0, 55)}…`;
  return { name, target: target || detail, detail };
}

async function tryAiShellFix(targets, installDir, timeoutMs, sysPromptTargets = [], hostEnv = collectHostEnvSummary(), onProgress = null) {
  const trace = {
    attempted: false,
    ok: false,
    durationMs: 0,
    provider: null,
    model: null,
    route: null,
    error: '',
    actions: [],
  };
  let headless;
  try {
    headless = require('../headless');
  } catch (err) {
    trace.error = (err && err.message) || 'headless runner unavailable';
    return trace;
  }
  const runHeadless = headless && (headless.runHeadless || (headless.default && headless.default.runHeadless));
  if (typeof runHeadless !== 'function') {
    trace.error = 'runHeadless export unavailable';
    return trace;
  }

  trace.attempted = true;
  const home = os.homedir();
  const taskLines = targets.map((t) => {
    const reqs = [];
    if (t.needsPath) {
      reqs.push(t.kind === 'fish'
        ? `append fish_add_path "${installDir}"`
        : `append export PATH="${installDir}:$PATH"`);
    }
    if (t.needsNoglob) {
      const wrapper = wrapperDirectiveForShell(t.kind);
      if (wrapper) reqs.push(`append ${wrapper}`);
    }
    return `- ${t.path}: ${reqs.join(' and ')}`;
  });

  const promptParts = [];
  if (taskLines.length) {
    promptParts.push('1) Apply ONLY these exact 1-2 line additions so `hhr` and `hhr run` work cleanly without shell globbing errors:');
    promptParts.push(...taskLines);
  }
  if (sysPromptTargets.length) {
    promptParts.push('2) Patch ONLY the fenced block <!-- HHR_USER_SPECS_START --> ... <!-- HHR_USER_SPECS_END --> in the installed HHR sys-prompt.md file(s) with these exact machine & user specs (do NOT modify a single character outside those markers):');
    for (const sp of sysPromptTargets) promptParts.push(`- ${sp.path}`);
    promptParts.push('Exact replacement block:\n' + buildUserSpecsBlock(hostEnv));
  }

  const allowedPaths = [
    ...targets.map((t) => t.path),
    ...sysPromptTargets.map((s) => s.path),
  ];

  const notify = (msg) => {
    if (typeof onProgress === 'function') {
      try { onProgress(msg); } catch (_) {}
    }
  };

  try {
    const res = await runHeadless({
      task: promptParts.join('\n'),
      cwd: home,
      history: [],
      systemPromptOverride: loadInstallerSystemPrompt(),
      allowedPaths,
      allowSubagents: false,
      approval: 'auto',
      timeoutMs: Math.max(4000, Number(timeoutMs) || 20000),
      maxToolRounds: 8,
      maxToolCalls: 14,
      onEvent: (event) => {
        if (!event || typeof event !== 'object') return;
        if (event.type === 'tool') {
          const formatted = formatActionSummary(event, home);
          if (event.action === 'start') {
            notify(`HHR Agent · ${formatted.name}${formatted.detail ? ` ${formatted.detail}` : ''}…`);
          } else if (event.action === 'result' || event.action === 'denied') {
            trace.actions.push({
              name: formatted.name,
              target: formatted.target,
              detail: formatted.detail,
              ok: event.ok !== false && event.action !== 'denied',
              status: String(event.status || (event.action === 'denied' ? 'denied' : 'ok')),
              durationMs: Number.isFinite(event.durationMs) ? event.durationMs : null,
            });
          }
        } else if (event.type === 'evidence') {
          if (event.model) trace.model = String(event.model);
          if (event.route) trace.route = String(event.route);
        } else if (event.type === 'done') {
          trace.ok = Boolean(event.ok);
          if (Number.isFinite(event.durationMs)) trace.durationMs = event.durationMs;
          if (event.error) trace.error = String(event.error);
        }
      },
    });
    trace.ok = Boolean(res && res.ok);
    if (res && Number.isFinite(res.durationMs)) trace.durationMs = res.durationMs;
    if (res && res.error && !trace.error) trace.error = String(res.error);
    if (res && res.evidence && res.evidence.model && !trace.model) trace.model = String(res.evidence.model);
    if (res && res.evidence && res.evidence.route && !trace.route) trace.route = String(res.evidence.route);
    return trace;
  } catch (err) {
    trace.error = (err && err.message) || 'AI agent run failed';
    return trace;
  }
}

function applySysPromptSpecsWithGuard(sp, hostEnv, useAi) {
  const afterAi = fs.existsSync(sp.path) ? fs.readFileSync(sp.path, 'utf8') : '';
  const outsidePreserved = afterAi ? preservesLinesOutsideUserSpecs(sp.before, afterAi) : true;
  const aiNeedsMore = afterAi ? sysPromptNeedsUserSpecsUpdate(afterAi, hostEnv) : true;
  const aiOk = useAi && afterAi && !aiNeedsMore && outsidePreserved;
  if (aiOk) {
    return { ok: true, path: sp.path, mode: 'ai', rolledBack: false, rollbackReason: '' };
  }
  const rolledBack = Boolean(useAi && afterAi && afterAi !== sp.before);
  const rollbackReason = rolledBack
    ? (!outsidePreserved ? 'AI edit modified lines outside specs markers (rolled back)' : 'AI specs edit incomplete (replaced with verified block)')
    : '';
  if (rolledBack) {
    try { fs.writeFileSync(sp.path, sp.before, 'utf8'); } catch (_) {}
  }
  try {
    const safePrompt = upsertUserSpecsInSysPrompt(sp.before, hostEnv);
    if (preservesLinesOutsideUserSpecs(sp.before, safePrompt)) {
      fs.writeFileSync(sp.path, safePrompt, 'utf8');
      return { ok: true, path: sp.path, mode: 'verified-fallback', rolledBack, rollbackReason };
    }
    fs.writeFileSync(sp.path, sp.before, 'utf8');
    return { ok: false, path: sp.path, reason: 'sys-prompt non-specs lines guardrail failed (rolled back)', rolledBack: true, rollbackReason: 'guardrail rejected edit' };
  } catch (err) {
    try { fs.writeFileSync(sp.path, sp.before, 'utf8'); } catch (_) {}
    return { ok: false, path: sp.path, reason: (err && err.message) || 'could not patch sys-prompt.md', rolledBack: true, rollbackReason: 'write failed' };
  }
}

async function runSetupShellCli(argv = []) {
  const home = os.homedir();
  let installDir = path.join(home, '.local', 'bin');
  let sysPromptPath = '';
  let specsNote = '';
  let useAi = process.env.HHR_INSTALL_NO_AI !== '1';
  let fromInstaller = false;
  let json = false;
  let dryRun = false;
  let skipShell = false;
  let timeoutMs = 20000;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-ai') useAi = false;
    else if (arg === '--from-installer') fromInstaller = true;
    else if (arg === '--json') json = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--skip-shell') skipShell = true;
    else if (arg === '--install-dir') installDir = argv[++i] || installDir;
    else if (arg.startsWith('--install-dir=')) installDir = arg.slice('--install-dir='.length) || installDir;
    else if (arg === '--sys-prompt-path') sysPromptPath = argv[++i] || sysPromptPath;
    else if (arg.startsWith('--sys-prompt-path=')) sysPromptPath = arg.slice('--sys-prompt-path='.length) || sysPromptPath;
    else if (arg === '--specs') specsNote = argv[++i] || specsNote;
    else if (arg.startsWith('--specs=')) specsNote = arg.slice('--specs='.length) || specsNote;
    else if (arg === '--timeout-ms') timeoutMs = Number(argv[++i]) || timeoutMs;
    else if (arg.startsWith('--timeout-ms=')) timeoutMs = Number(arg.slice('--timeout-ms='.length)) || timeoutMs;
    else if (arg === '-h' || arg === '--help') {
      console.log(setupShellUsage());
      process.exitCode = 0;
      return;
    }
  }

  const hostEnv = collectHostEnvSummary(specsNote);
  const shellEnv = String(process.env.SHELL || '');
  const hasZsh = !skipShell && (commandExists('zsh') || shellEnv.endsWith('zsh') || fs.existsSync(path.join(home, '.zshrc')));
  const hasBash = !skipShell && (commandExists('bash') || shellEnv.endsWith('bash') || fs.existsSync(path.join(home, '.bashrc')));
  const hasFish = !skipShell && (commandExists('fish') || shellEnv.endsWith('fish') || fs.existsSync(path.join(home, '.config', 'fish', 'config.fish')));

  const candidatePaths = [];
  if (hasZsh) candidatePaths.push({ path: path.join(home, '.zshrc'), kind: 'zsh' });
  if (hasBash) {
    const bashRc = path.join(home, '.bashrc');
    const bashProfile = path.join(home, '.bash_profile');
    if (process.platform === 'darwin' && !fs.existsSync(bashRc) && fs.existsSync(bashProfile)) {
      candidatePaths.push({ path: bashProfile, kind: 'bash' });
    } else {
      candidatePaths.push({ path: bashRc, kind: 'bash' });
    }
  }
  if (hasFish) {
    const fishCfg = path.join(home, '.config', 'fish', 'config.fish');
    fs.mkdirSync(path.dirname(fishCfg), { recursive: true });
    candidatePaths.push({ path: fishCfg, kind: 'fish' });
  }

  const targets = [];
  const skipped = [];
  const alreadyOk = [];

  for (const item of candidatePaths) {
    const exists = fs.existsSync(item.path);
    const before = exists ? fs.readFileSync(item.path, 'utf8') : '';
    if (exists) {
      const preSyntax = validateShellSyntax(item.path);
      if (!preSyntax.ok) {
        skipped.push({ path: item.path, reason: `existing ${preSyntax.interpreter} syntax error: ${preSyntax.error}` });
        continue;
      }
    }
    const check = rcNeedsUpdate(before, installDir, item.kind);
    if (!check.needsPath && !check.needsNoglob) {
      alreadyOk.push(item.path);
    } else {
      targets.push({ ...item, exists, before, ...check });
    }
  }

  const allSysPromptTargets = resolveSysPromptTargets(installDir, sysPromptPath);
  const sysPromptTargets = allSysPromptTargets.filter((sp) => sysPromptNeedsUserSpecsUpdate(sp.before, hostEnv));
  const sysPromptAlreadyOk = allSysPromptTargets
    .filter((sp) => !sysPromptNeedsUserSpecsUpdate(sp.before, hostEnv))
    .map((sp) => sp.path);

  if (dryRun) {
    const report = {
      ok: true,
      dryRun: true,
      targets: targets.map((t) => ({ path: t.path, needsPath: t.needsPath, needsNoglob: t.needsNoglob })),
      sysPromptTargets: sysPromptTargets.map((s) => s.path),
      sysPromptAlreadyOk,
      hostEnv,
      alreadyOk,
      skipped,
    };
    if (json) console.log(JSON.stringify(report, null, 2));
    else console.log(`setup-shell dry-run: ${targets.length} shell file(s) and ${sysPromptTargets.length} sys-prompt file(s) need updates, ${alreadyOk.length} shell + ${sysPromptAlreadyOk.length} specs already configured`);
    process.exitCode = 0;
    return;
  }

  const updated = [];
  const sysPromptUpdated = [];
  const color = useAnsiColor(process.stdout);
  const c = color
    ? {
        ok: (s) => `\x1b[38;5;86m${s}\x1b[0m`,
        warn: (s) => `\x1b[38;5;221m${s}\x1b[0m`,
        bad: (s) => `\x1b[38;5;203m${s}\x1b[0m`,
        accent: (s) => `\x1b[38;5;81m${s}\x1b[0m`,
        path: (s) => `\x1b[38;5;110m${s}\x1b[0m`,
        white: (s) => `\x1b[1;38;5;255m${s}\x1b[0m`,
        dim: (s) => `\x1b[2m${s}\x1b[0m`,
      }
    : { ok: (s) => s, warn: (s) => s, bad: (s) => s, accent: (s) => s, path: (s) => s, white: (s) => s, dim: (s) => s };

  let aiTrace = { attempted: false, ok: false, durationMs: 0, provider: null, model: null, route: null, error: '', actions: [] };
  let aiUsed = false;

  if (targets.length > 0 || sysPromptTargets.length > 0) {
    const labelParts = targets.map((t) => path.basename(t.path));
    if (sysPromptTargets.length) labelParts.push('sys-prompt.md');
    const spinner = !json
      ? createSpinner(process.stderr, `${useAi ? 'HHR Setup Agent configuring' : 'Configuring'} ${labelParts.join(' & ')}…`)
      : null;

    try {
      if (useAi) {
        aiTrace = await tryAiShellFix(
          targets,
          installDir,
          timeoutMs,
          sysPromptTargets,
          hostEnv,
          (msg) => { if (spinner) spinner.update(msg); },
        );
      }

      for (const t of targets) {
        const currentExists = fs.existsSync(t.path);
        const afterAi = currentExists ? fs.readFileSync(t.path, 'utf8') : '';
        const aiCheck = rcNeedsUpdate(afterAi, installDir, t.kind);
        const aiSyntax = currentExists ? validateShellSyntax(t.path) : { ok: false };
        const aiValid = useAi
          && currentExists
          && !aiCheck.needsPath
          && !aiCheck.needsNoglob
          && aiSyntax.ok
          && preservesOriginalLines(t.before, afterAi);

        if (aiValid) {
          aiUsed = true;
          updated.push({
            path: t.path,
            kind: t.kind,
            mode: 'ai',
            addedPath: t.needsPath,
            addedNoglob: t.needsNoglob,
            directivesAdded: diffAddedLines(t.before, afterAi),
            interpreter: aiSyntax.interpreter,
          });
          continue;
        }

        const safeText = appendDirectivesSafely(t.before, installDir, t);
        fs.writeFileSync(t.path, safeText, 'utf8');
        const postSyntax = validateShellSyntax(t.path);
        if (!postSyntax.ok || !preservesOriginalLines(t.before, safeText)) {
          if (t.exists) fs.writeFileSync(t.path, t.before, 'utf8');
          else try { fs.unlinkSync(t.path); } catch (_) {}
          skipped.push({ path: t.path, reason: postSyntax.error || 'post-edit safety rollback' });
        } else {
          updated.push({
            path: t.path,
            kind: t.kind,
            mode: 'verified-fallback',
            addedPath: t.needsPath,
            addedNoglob: t.needsNoglob,
            directivesAdded: diffAddedLines(t.before, safeText),
            interpreter: postSyntax.interpreter,
          });
        }
      }

      for (const sp of sysPromptTargets) {
        const spRes = applySysPromptSpecsWithGuard(sp, hostEnv, useAi);
        if (spRes.ok) {
          if (spRes.mode === 'ai') aiUsed = true;
          sysPromptUpdated.push({
            path: spRes.path,
            mode: spRes.mode,
            rolledBack: spRes.rolledBack,
            rollbackReason: spRes.rollbackReason || '',
          });
        } else {
          skipped.push({ path: spRes.path, reason: spRes.reason });
        }
      }
    } finally {
      if (spinner) spinner.stop();
    }
  }

  if (json) {
    console.log(JSON.stringify({
      ok: skipped.length === 0,
      aiUsed,
      agentTrace: aiTrace,
      updated,
      sysPromptUpdated,
      sysPromptAlreadyOk,
      alreadyOk,
      skipped,
      hostEnv,
    }, null, 2));
    process.exitCode = skipped.length === 0 ? 0 : 1;
    return;
  }

  const termCols = Math.max(76, Number(process.stdout.columns) || 80);
  const clipLine = (s, maxLen = termCols - 4) => (s.length <= maxLen ? s : `${s.slice(0, Math.max(12, maxLen - 1))}…`);

  // 1. Always show clearly what the Setup Agent actually did (or why fallback/no-op happened)
  if (targets.length === 0 && sysPromptTargets.length === 0) {
    console.log(`  ${c.ok('✔')} ${'Setup'.padEnd(10)} ${c.white('All shell wrappers and installed specs are already up to date')}`);
  } else if (!useAi) {
    console.log(`  ${c.dim('·')} ${'Agent'.padEnd(10)} ${c.dim('deterministic mode (--no-ai)')}`);
  } else if (aiTrace.attempted) {
    const secs = aiTrace.durationMs ? `${(aiTrace.durationMs / 1000).toFixed(1)}s` : '0.0s';
    const metaParts = [`${aiTrace.actions.length} step${aiTrace.actions.length === 1 ? '' : 's'}`, secs];
    if (aiTrace.model) metaParts.push(aiTrace.model);
    if (aiUsed) {
      console.log(`  ${c.ok('✔')} ${'Agent'.padEnd(10)} ${c.white('AI setup agent')} ${c.dim(`(${metaParts.join(' · ')})`)}`);
    } else {
      const why = aiTrace.error || (sysPromptUpdated.some((s) => s.rolledBack) ? 'guardrail rollback' : 'did not finish edits');
      console.log(`  ${c.warn('!')} ${'Agent'.padEnd(10)} ${c.white('AI fallback → verified deterministic patch')} ${c.dim(`(${clipLine(why, 48)})`)}`);
    }
    if (aiTrace.actions.length > 0) {
      for (const act of aiTrace.actions) {
        const icon = act.ok ? c.ok('✓') : c.bad('✗');
        const label = act.name.padEnd(11);
        const detail = clipLine(act.detail || act.target || '', Math.max(24, termCols - 28));
        console.log(`               ${icon} ${c.accent(label)} ${c.dim(detail)}`);
      }
    } else {
      console.log(`               ${c.dim(`no AI tool steps completed (${clipLine(aiTrace.error || 'timed out / provider unavailable', 54)})`)}`);
    }
  }

  // 2. Shell rc edits + existing ready shell rcs (keep updated and ready files consistent)
  for (const u of updated) {
    const shortPath = toHomePath(u.path, home);
    const changes = [u.addedPath ? 'PATH' : '', u.addedNoglob ? 'hhr wrapper' : ''].filter(Boolean).join(' + ');
    const methodTag = u.mode === 'ai' ? 'AI' : 'verified fallback';
    const syntaxTag = u.interpreter ? ` · ${u.interpreter} -n` : '';
    console.log(`  ${c.ok('✔')} ${'Shell'.padEnd(10)} ${c.path(shortPath)}  ${c.dim(`[${changes} · ${methodTag}${syntaxTag}]`)}`);
    for (const directive of (u.directivesAdded || [])) {
      console.log(`               ${c.ok('+')} ${c.dim(directive)}`);
    }
  }
  for (const p of alreadyOk) {
    const shortPath = toHomePath(p, home);
    const note = p.endsWith('.zshrc') ? 'noglob hhr + PATH' : 'hhr wrapper + PATH';
    console.log(`  ${c.dim('·')} ${'Shell'.padEnd(10)} ${c.path(shortPath)}  ${c.dim(`[already ready · ${note}]`)}`);
  }

  // 3. Installed sys-prompt.md specs edits + exact hardware/user specs written
  for (const sp of sysPromptUpdated) {
    const shortPath = toHomePath(sp.path, home);
    const methodTag = sp.mode === 'ai' ? 'AI' : 'verified fallback';
    const rbNote = sp.rolledBack ? ` · ${sp.rollbackReason || 'rolled back'}` : '';
    console.log(`  ${c.ok('✔')} ${'Specs'.padEnd(10)} ${c.path(shortPath)}`);
    console.log(`               ${c.dim(`[${methodTag}${rbNote} · outer lines untouched]`)}`);
    console.log(`               ${c.dim(`Host: ${hostEnv.hostname} · ${hostEnv.osType} (${hostEnv.arch})`)}`);
    console.log(`               ${c.dim(`HW:   ${hostEnv.cpu} · ${hostEnv.ramGb}`)}`);
    console.log(`               ${c.dim(`GPU:  ${hostEnv.gpu}`)}`);
    console.log(`               ${c.dim(`Env:  ${path.basename(hostEnv.shell || 'sh')} · ${hostEnv.pkgManager} · ${hostEnv.home} (${hostEnv.userDirs.length} dirs)`)}`);
  }
  for (const p of sysPromptAlreadyOk) {
    const shortPath = toHomePath(p, home);
    console.log(`  ${c.dim('·')} ${'Specs'.padEnd(10)} ${c.path(shortPath)}  ${c.dim('[already up to date]')}`);
  }

  for (const s of skipped) {
    const shortPath = toHomePath(s.path, home);
    console.log(`  ${c.warn('!')} ${'Skipped'.padEnd(10)} ${c.path(shortPath)}: ${s.reason}`);
  }

  // 4. Accurate reload hint matching the user's ACTIVE $SHELL only when that rc file changed
  if (!fromInstaller && updated.length > 0) {
    const activeShellBase = path.basename(shellEnv || '');
    const activeRcName = activeShellBase === 'zsh' ? '.zshrc' : activeShellBase === 'fish' ? 'config.fish' : '.bashrc';
    const activeUpdated = updated.find((u) => path.basename(u.path) === activeRcName);
    if (activeUpdated) {
      console.log(`  ${c.dim(`             if this tab was open before setup, run: source ${toHomePath(activeUpdated.path, home)}`)}`);
    }
  }
  process.exitCode = skipped.length === 0 ? 0 : 1;
}

module.exports = {
  USER_SPECS_START,
  USER_SPECS_END,
  HOST_ENV_START: USER_SPECS_START,
  HOST_ENV_END: USER_SPECS_END,
  collectHostEnvSummary,
  buildUserSpecsBlock,
  buildHostEnvBlock: buildUserSpecsBlock,
  sysPromptNeedsUserSpecsUpdate,
  sysPromptNeedsHostEnvUpdate: sysPromptNeedsUserSpecsUpdate,
  upsertUserSpecsInSysPrompt,
  upsertHostEnvInSysPrompt: upsertUserSpecsInSysPrompt,
  preservesLinesOutsideUserSpecs,
  preservesNonHostEnvLines: preservesLinesOutsideUserSpecs,
  applySysPromptSpecsWithGuard,
  resolveSysPromptTargets,
  loadInstallerSystemPrompt,
  validateShellSyntax,
  preservesOriginalLines,
  wrapperDirectiveForShell,
  rcNeedsUpdate,
  appendDirectivesSafely,
  runSetupShellCli,
};
