'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { createSpinner, useAnsiColor } = require('./format-output');

function commandExists(bin) {
  try {
    const res = spawnSync('sh', ['-c', `command -v "${bin}" >/dev/null 2>&1`], { stdio: 'ignore' });
    return res.status === 0;
  } catch {
    return false;
  }
}

function loadInstallerSystemPrompt() {
  try {
    const promptPath = path.join(__dirname, '..', 'prompts', 'installer-shell.md');
    if (fs.existsSync(promptPath)) return fs.readFileSync(promptPath, 'utf8').trim();
  } catch (_) {}
  return [
    'You are the HHR Installer Shell Agent.',
    'ONLY append the minimal 1-2 missing lines requested to the listed shell rc file(s) so hhr and hhr run work fluently.',
    'Never rewrite or delete any existing lines, verify with zsh -n / bash -n / fish -n, and touch no other files.',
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

function rcNeedsUpdate(content, installDir, kind) {
  const text = String(content || '');
  const hasPath = text.includes(installDir) || text.includes('$HOME/.local/bin') || text.includes('${HOME}/.local/bin');
  const hasNoglob = kind !== 'zsh' || /\bnoglob\s+hhr\b/.test(text);
  return { needsPath: !hasPath, needsNoglob: !hasNoglob };
}

function appendDirectivesSafely(beforeText, installDir, { needsPath, needsNoglob, kind }) {
  const lines = [];
  if (needsPath) {
    lines.push(kind === 'fish' ? `fish_add_path "${installDir}"` : `export PATH="${installDir}:$PATH"`);
  }
  if (needsNoglob) lines.push("alias hhr='noglob hhr'");
  if (!lines.length) return beforeText;
  const trimmedEnd = String(beforeText || '').replace(/\s+$/, '');
  const prefix = trimmedEnd ? `${trimmedEnd}\n` : '';
  return `${prefix}${lines.join('\n')}\n`;
}

async function tryAiShellFix(targets, installDir, timeoutMs) {
  let headless;
  try {
    headless = require('../headless');
  } catch {
    return { attempted: false, ok: false };
  }
  const runHeadless = headless && (headless.runHeadless || (headless.default && headless.default.runHeadless));
  if (typeof runHeadless !== 'function') return { attempted: false, ok: false };

  const taskLines = targets.map((t) => {
    const reqs = [];
    if (t.needsPath) {
      reqs.push(t.kind === 'fish'
        ? `append fish_add_path "${installDir}"`
        : `append export PATH="${installDir}:$PATH"`);
    }
    if (t.needsNoglob) reqs.push(`append alias hhr='noglob hhr'`);
    return `- ${t.path}: ${reqs.join(' and ')}`;
  });

  const prompt = [
    'Apply ONLY these exact 1-2 line additions so `hhr` and `hhr run` work cleanly:',
    ...taskLines,
  ].join('\n');

  try {
    const res = await runHeadless({
      task: prompt,
      cwd: os.homedir(),
      history: [],
      systemPromptOverride: loadInstallerSystemPrompt(),
      allowSubagents: false,
      approval: 'auto',
      timeoutMs: Math.max(4000, Number(timeoutMs) || 12000),
      maxToolRounds: 4,
      maxToolCalls: 6,
      onEvent: () => {},
    });
    return { attempted: true, ok: Boolean(res && res.ok) };
  } catch {
    return { attempted: true, ok: false };
  }
}

async function runSetupShellCli(argv = []) {
  const home = os.homedir();
  let installDir = path.join(home, '.local', 'bin');
  let useAi = process.env.HHR_INSTALL_NO_AI !== '1';
  let fromInstaller = false;
  let json = false;
  let dryRun = false;
  let timeoutMs = 12000;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-ai') useAi = false;
    else if (arg === '--from-installer') fromInstaller = true;
    else if (arg === '--json') json = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--install-dir') installDir = argv[++i] || installDir;
    else if (arg.startsWith('--install-dir=')) installDir = arg.slice('--install-dir='.length) || installDir;
    else if (arg === '--timeout-ms') timeoutMs = Number(argv[++i]) || timeoutMs;
    else if (arg.startsWith('--timeout-ms=')) timeoutMs = Number(arg.slice('--timeout-ms='.length)) || timeoutMs;
    else if (arg === '-h' || arg === '--help') {
      console.log([
        'Usage: hhr setup-shell [options]',
        '',
        'Safely configures ~/.zshrc (noglob hhr + PATH) and ~/.bashrc (PATH) using HHR AI',
        'with zsh -n / bash -n syntax verification and automatic rollback.',
        '',
        'Options:',
        '  --install-dir <dir>   Launcher bin directory (default: ~/.local/bin)',
        '  --no-ai               Use deterministic syntax-verified updater without AI call',
        '  --dry-run             Inspect and report needed changes without writing files',
        '  --json                Emit structured JSON report',
        '  --timeout-ms <n>      AI verification timeout in ms (default: 12000)',
      ].join('\n'));
      process.exitCode = 0;
      return;
    }
  }

  const shellEnv = String(process.env.SHELL || '');
  const hasZsh = commandExists('zsh') || shellEnv.endsWith('zsh') || fs.existsSync(path.join(home, '.zshrc'));
  const hasBash = commandExists('bash') || shellEnv.endsWith('bash') || fs.existsSync(path.join(home, '.bashrc'));
  const hasFish = shellEnv.endsWith('fish') || fs.existsSync(path.join(home, '.config', 'fish', 'config.fish'));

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

  if (dryRun) {
    const report = { ok: true, dryRun: true, targets: targets.map((t) => ({ path: t.path, needsPath: t.needsPath, needsNoglob: t.needsNoglob })), alreadyOk, skipped };
    if (json) console.log(JSON.stringify(report, null, 2));
    else console.log(`setup-shell dry-run: ${targets.length} file(s) need updates, ${alreadyOk.length} already configured`);
    process.exitCode = 0;
    return;
  }

  const updated = [];
  const color = useAnsiColor(process.stdout);

  if (targets.length > 0) {
    const labelList = targets.map((t) => path.basename(t.path)).join(' & ');
    const spinner = !json
      ? createSpinner(process.stderr, `${useAi ? 'HHR AI fixing' : 'Fixing'} ${labelList} for hhr run (noglob + PATH)…`)
      : null;

    let aiUsed = false;
    try {
      if (useAi) {
        await tryAiShellFix(targets, installDir, timeoutMs);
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
            mode: 'ai',
            addedPath: t.needsPath,
            addedNoglob: t.needsNoglob,
            interpreter: aiSyntax.interpreter,
          });
          continue;
        }

        // Restore exact snapshot first if AI tampered or failed, then apply verified append.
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
            mode: 'verified-fallback',
            addedPath: t.needsPath,
            addedNoglob: t.needsNoglob,
            interpreter: postSyntax.interpreter,
          });
        }
      }
    } finally {
      if (spinner) spinner.stop();
    }

    if (json) {
      console.log(JSON.stringify({ ok: skipped.length === 0, aiUsed, updated, alreadyOk, skipped }, null, 2));
      process.exitCode = skipped.length === 0 ? 0 : 1;
      return;
    }

    for (const u of updated) {
      const changes = [u.addedNoglob ? "alias hhr='noglob hhr'" : '', u.addedPath ? 'PATH' : ''].filter(Boolean).join(' + ');
      const shortPath = u.path.startsWith(home) ? `~${u.path.slice(home.length)}` : u.path;
      const badge = u.mode === 'ai' ? 'AI' : 'ok';
      const checkTag = u.interpreter ? `${u.interpreter} -n` : badge;
      if (color) {
        console.log(`  \x1b[38;5;114m✔\x1b[0m ${'Shell'.padEnd(11)} \x1b[38;5;81m${shortPath}\x1b[0m  \x1b[2m(${changes} · ${badge} · ${checkTag})\x1b[0m`);
      } else {
        console.log(`  ✔ ${'Shell'.padEnd(11)} ${shortPath}  (${changes} · ${badge} · ${checkTag})`);
      }
    }
    for (const s of skipped) {
      const shortPath = s.path.startsWith(home) ? `~${s.path.slice(home.length)}` : s.path;
      console.log(`  ! ${'Shell'.padEnd(11)} skipped ${shortPath}: ${s.reason}`);
    }
  } else {
    if (json) {
      console.log(JSON.stringify({ ok: true, aiUsed: false, updated: [], alreadyOk, skipped }, null, 2));
      process.exitCode = 0;
      return;
    }
    for (const p of alreadyOk) {
      const shortPath = p.startsWith(home) ? `~${p.slice(home.length)}` : p;
      const note = p.endsWith('.zshrc') ? 'noglob hhr + PATH' : 'PATH';
      if (color) {
        console.log(`  \x1b[38;5;114m✔\x1b[0m ${'Shell'.padEnd(11)} \x1b[38;5;81m${shortPath}\x1b[0m  \x1b[2m(already ready · ${note})\x1b[0m`);
      } else {
        console.log(`  ✔ ${'Shell'.padEnd(11)} ${shortPath}  (already ready · ${note})`);
      }
    }
  }
  if (!fromInstaller && (updated.some((u) => path.basename(u.path) === '.zshrc') || alreadyOk.some((p) => path.basename(p) === '.zshrc'))) {
    console.log(color
      ? `  \x1b[2m${''.padEnd(13)}if this tab was open before setup, run: source ~/.zshrc\x1b[0m`
      : `  ${''.padEnd(13)}if this tab was open before setup, run: source ~/.zshrc`);
  }
  process.exitCode = 0;
}

module.exports = {
  loadInstallerSystemPrompt,
  validateShellSyntax,
  preservesOriginalLines,
  rcNeedsUpdate,
  appendDirectivesSafely,
  runSetupShellCli,
};
