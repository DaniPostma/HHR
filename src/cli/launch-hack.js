'use strict';

const fs = require('node:fs');
const path = require('node:path');

function runHackLaunch(args, repoRoot) {
  const hackHostPath = path.join(repoRoot, 'hack', 'native', 'hack-host.js');
  let cwdArg = '';
  let modelArg = '';
  let compact = false;
  let selftest = args.includes('--selftest');

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--hack' || a === 'hack') continue;
    if (a === 'compact' || a === '--compact') { compact = true; continue; }
    if (a === 'selftest') { selftest = true; continue; }
    if (a === '--cwd' && args[i + 1]) cwdArg = args[++i];
    else if (a.startsWith('--cwd=')) cwdArg = a.slice(6);
    else if (a === '--model' && args[i + 1]) modelArg = args[++i];
    else if (a.startsWith('--model=')) modelArg = a.slice(8);
  }

  if (!fs.existsSync(hackHostPath)) {
    console.error(`hhr --hack: native host missing at ${hackHostPath}`);
    process.exit(1);
  }
  const hackHost = require(hackHostPath);
  if (selftest) {
    process.exit(hackHost.runSelftest());
  }
  hackHost.launchHackGui({
    cwd: cwdArg || process.cwd(),
    model: modelArg,
    compact,
  });
}

module.exports = { runHackLaunch };
