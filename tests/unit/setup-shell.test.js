'use strict';

const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const setupShell = require('../../src/cli/cmd-setup-shell');

async function runSetupShellUnitTests() {
  const repoRoot = path.resolve(__dirname, '..', '..');

  // 1. Multi-shell PATH + non-globbing wrapper detection & generation
  const binDir = '/tmp/test-bin';

  const bashCheck = setupShell.rcNeedsUpdate('export FOO=1\n', binDir, 'bash');
  assert.strictEqual(bashCheck.needsPath, true);
  assert.strictEqual(bashCheck.needsNoglob, true);
  const bashOut = setupShell.appendDirectivesSafely('export FOO=1\n', binDir, { ...bashCheck, kind: 'bash' });
  assert.ok(bashOut.includes(`export PATH="${binDir}:$PATH"`));
  assert.ok(bashOut.includes('hhr() { set -f; command hhr "$@"; local _rc=$?; set +f; return $_rc; }'));
  assert.strictEqual(setupShell.preservesOriginalLines('export FOO=1\n', bashOut), true);
  assert.deepStrictEqual(setupShell.rcNeedsUpdate(bashOut, binDir, 'bash'), { needsPath: false, needsNoglob: false });

  const zshCheck = setupShell.rcNeedsUpdate('setopt AUTO_CD\n', binDir, 'zsh');
  assert.strictEqual(zshCheck.needsPath, true);
  assert.strictEqual(zshCheck.needsNoglob, true);
  const zshOut = setupShell.appendDirectivesSafely('setopt AUTO_CD\n', binDir, { ...zshCheck, kind: 'zsh' });
  assert.ok(zshOut.includes("alias hhr='noglob command hhr'"));
  assert.deepStrictEqual(setupShell.rcNeedsUpdate(zshOut, binDir, 'zsh'), { needsPath: false, needsNoglob: false });

  const fishCheck = setupShell.rcNeedsUpdate('set -x EDITOR vim\n', binDir, 'fish');
  assert.strictEqual(fishCheck.needsPath, true);
  assert.strictEqual(fishCheck.needsNoglob, true);
  const fishOut = setupShell.appendDirectivesSafely('set -x EDITOR vim\n', binDir, { ...fishCheck, kind: 'fish' });
  assert.ok(fishOut.includes(`fish_add_path "${binDir}"`));
  assert.ok(fishOut.includes('function hhr --wraps=hhr; command hhr $argv; end'));
  assert.deepStrictEqual(setupShell.rcNeedsUpdate(fishOut, binDir, 'fish'), { needsPath: false, needsNoglob: false });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-setup-shell-'));
  try {
    const bashFile = path.join(tmpDir, '.bashrc');
    const zshFile = path.join(tmpDir, '.zshrc');
    const fishFile = path.join(tmpDir, 'config.fish');
    fs.writeFileSync(bashFile, bashOut, 'utf8');
    fs.writeFileSync(zshFile, zshOut, 'utf8');
    fs.writeFileSync(fishFile, fishOut, 'utf8');
    assert.strictEqual(setupShell.validateShellSyntax(bashFile).ok, true);
    assert.strictEqual(setupShell.validateShellSyntax(zshFile).ok, true);
    assert.strictEqual(setupShell.validateShellSyntax(fishFile).ok, true);

    // 2. Rich device & machine spec collection + fenced sys-prompt.md patching
    const host = setupShell.collectHostEnvSummary('CUDA dev box');
    assert.strictEqual(host.platform, os.platform());
    assert.strictEqual(host.arch, os.arch());
    assert.strictEqual(host.home, os.homedir());
    assert.ok(host.hostname && host.cpu && host.ramGb && host.gpu && host.pkgManager && host.username && host.shell);
    assert.strictEqual(host.notes, 'CUDA dev box');

    const repoPromptPath = path.join(repoRoot, 'src', 'prompts', 'sys-prompt.md');
    const repoPromptText = fs.readFileSync(repoPromptPath, 'utf8');
    // Repo prompt stays 100% free of hardcoded personal paths
    assert.ok(repoPromptText.includes('<!-- HHR_USER_SPECS_START -->'));
    assert.ok(repoPromptText.includes('{{SPEC_HOME}}'));
    assert.ok(!repoPromptText.includes(`/home/${host.username}`), 'repo sys-prompt.md must stay free of hardcoded user paths');
    assert.ok(!repoPromptText.includes(host.hostname), 'repo sys-prompt.md must stay free of hardcoded hostname');

    // Tracked repo copy must NOT be picked up automatically by resolveSysPromptTargets
    const autoTargets = setupShell.resolveSysPromptTargets('/tmp/nonexistent-bin');
    assert.ok(!autoTargets.some((t) => path.resolve(t.path) === path.resolve(repoPromptPath)));

    const installedPrompt = path.join(tmpDir, 'sys-prompt.md');
    fs.writeFileSync(installedPrompt, repoPromptText, 'utf8');
    assert.strictEqual(setupShell.sysPromptNeedsUserSpecsUpdate(repoPromptText, host), true);
    const patched = setupShell.upsertUserSpecsInSysPrompt(repoPromptText, host);
    assert.strictEqual(setupShell.sysPromptNeedsUserSpecsUpdate(patched, host), false);
    assert.strictEqual(setupShell.preservesLinesOutsideUserSpecs(repoPromptText, patched), true);
    assert.ok(patched.includes(`- Device: ${host.hostname}`));
    assert.ok(patched.includes(`- CPU: ${host.cpu}`));
    assert.ok(patched.includes(`- RAM: ${host.ramGb}`));
    assert.ok(patched.includes(`- Package Manager: ${host.pkgManager}`));
    assert.ok(patched.includes(`- Home: ${host.home}`));
    assert.ok(patched.includes('- Notes: CUDA dev box'));

    // 3. Strict character-level out-of-bounds edit detection & automatic rollback
    const tamperedOutside = patched.replace('Doing tasks:', 'Doing tasks!');
    assert.strictEqual(setupShell.preservesLinesOutsideUserSpecs(repoPromptText, tamperedOutside), false);

    // Simulate an AI run that tampered with a single character outside the specs markers
    fs.writeFileSync(installedPrompt, tamperedOutside, 'utf8');
    const guardRes = setupShell.applySysPromptSpecsWithGuard({ path: installedPrompt, before: repoPromptText }, host, true);
    assert.strictEqual(guardRes.ok, true);
    assert.strictEqual(guardRes.rolledBack, true);
    assert.strictEqual(guardRes.mode, 'verified-fallback');
    const restoredContent = fs.readFileSync(installedPrompt, 'utf8');
    assert.strictEqual(setupShell.preservesLinesOutsideUserSpecs(repoPromptText, restoredContent), true);
    assert.ok(restoredContent.includes('Doing tasks:'), 'rolled-back file must preserve every outer character');

    // 4. Transparent setup-shell CLI output & clean GPU summary
    assert.ok(!/^\d+\.\d+\s/.test(host.gpu), `GPU summary should strip PCI slot prefix, got: ${host.gpu}`);
    const binPath = path.join(repoRoot, 'bin', 'hhr.js');
    fs.writeFileSync(installedPrompt, repoPromptText, 'utf8');
    const cliOut = execFileSync('node', [binPath, 'setup-shell', '--no-ai', '--skip-shell', '--sys-prompt-path', installedPrompt, '--specs', 'Test box'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    assert.ok(cliOut.includes('Specs') && cliOut.includes('outer lines untouched'), 'CLI output should state guardrail status');
    assert.ok(cliOut.includes('Host:') && cliOut.includes('HW:') && cliOut.includes('Env:'), 'CLI output should display patched specs summary');
    assert.ok(!cliOut.includes('source ~/.zshrc'), 'must not emit source ~/.zshrc hint when .zshrc was not modified');

    fs.writeFileSync(installedPrompt, repoPromptText, 'utf8');
    const jsonReport = JSON.parse(execFileSync('node', [binPath, 'setup-shell', '--no-ai', '--skip-shell', '--sys-prompt-path', installedPrompt, '--json'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }));
    assert.strictEqual(jsonReport.ok, true);
    assert.ok(jsonReport.agentTrace && Array.isArray(jsonReport.agentTrace.actions));
    assert.strictEqual(jsonReport.sysPromptUpdated.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = { runSetupShellUnitTests };
