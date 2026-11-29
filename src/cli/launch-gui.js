'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function runGuiLaunch(args, repoRoot) {
  const guiDir = path.join(repoRoot, 'gui');
  const nativeHostPath = path.join(guiDir, 'native', 'native-host.js');
  const guiLauncher = path.join(guiDir, 'launcher.py');

  let backend = 'native';
  let action = 'launcher';
  let cwdArg = '';
  let modelArg = '';
  let thinkingArg = '';
  let compact = false;
  let selftest = args.includes('--selftest');

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--gui' || a === 'gui') continue;
    if (a === 'tk' || a === '--tk') { backend = 'tk'; continue; }
    if (a === 'native' || a === '--native') { backend = 'native'; continue; }
    if (a === 'launcher' || a === 'compact' || a === 'selftest') {
      action = a;
      if (a === 'compact') compact = true;
      if (a === 'selftest') selftest = true;
      continue;
    }
    if (a === '--cwd' && args[i + 1]) cwdArg = args[++i];
    else if (a.startsWith('--cwd=')) cwdArg = a.slice(6);
    else if (a === '--model' && args[i + 1]) modelArg = args[++i];
    else if (a.startsWith('--model=')) modelArg = a.slice(8);
    else if (a === '--thinking' && args[i + 1]) thinkingArg = args[++i];
    else if (a.startsWith('--thinking=')) thinkingArg = a.slice(11);
    else if (a === '--compact') compact = true;
  }

  let handled = false;
  if (backend === 'native' && fs.existsSync(nativeHostPath)) {
    try {
      const nativeHost = require(nativeHostPath);
      if (selftest) {
        process.exit(nativeHost.runSelftest());
      } else {
        nativeHost.launchNativeGui({
          cwd: cwdArg || process.cwd(),
          model: modelArg,
          thinking: thinkingArg,
          compact,
        });
        handled = true;
      }
    } catch (nativeErr) {
      if (args.includes('native') || args.includes('--native')) {
        console.error(`hhr --gui native: ${(nativeErr && nativeErr.message) || nativeErr}`);
        process.exit(1);
      }
    }
  }

  if (!handled) {
    if (!fs.existsSync(guiLauncher)) {
      console.error(`hhr --gui: GUI launcher missing at ${guiLauncher}`);
      process.exit(1);
    }
    const pyArgs = [guiLauncher, action, '--repo-root', repoRoot];
    if (cwdArg) pyArgs.push('--cwd', cwdArg);
    if (modelArg) pyArgs.push('--model', modelArg);
    if (thinkingArg) pyArgs.push('--thinking', thinkingArg);
    if (compact) pyArgs.push('--compact');
    if (selftest) pyArgs.push('--selftest');
    const res = spawnSync('python3', pyArgs, { stdio: 'inherit' });
    if (res.error) {
      console.error(`hhr --gui: failed to launch python3 tkinter (${res.error.message})`);
      process.exit(1);
    }
    process.exit(typeof res.status === 'number' ? res.status : 0);
  }
}

module.exports = { runGuiLaunch };
