'use strict';

const path = require('node:path');
const { printMainUsage } = require('./help');
const { runGuiLaunch } = require('./launch-gui');
const { runHackLaunch } = require('./launch-hack');
const { runBugswatterCli } = require('./cmd-bugswatter');
const { runProvidersCli } = require('./cmd-providers');
const { runDoctorCli } = require('./cmd-doctor');
const {
  runDiagnosticsCli,
  runIndexCli,
  runCompositorCheckCli,
  runVerifyAstCli,
  runDagCheckCli,
  runBrainCli,
} = require('./cmd-diagnostics');
const { runCommand, runProgressLine } = require('./cmd-run');
const { runSkillsCli } = require('./cmd-skills');
const { runSessionsCli } = require('./cmd-sessions');
const { runAuditCli } = require('./cmd-audit');
const { runSearchCli } = require('./cmd-search');
const { runTodosCli, runBudgetCli, runLicensesCli, runDeadExportsCli } = require('./cmd-inspect');

function dispatchCli(args, repoRoot) {
  if (args.includes('--version') || args.includes('-v')) {
    const pkg = require(path.join(repoRoot, 'package.json'));
    console.log(pkg.version);
    process.exit(0);
  }

  if (args.includes('--help') || args.includes('-h')) {
    console.log(printMainUsage());
    process.exit(0);
  }

  if (args.includes('--update') || args.includes('-u') || args.includes('--check-update')) {
    const updater = require('../updater');
    updater.runCliUpdate({ checkOnly: args.includes('--check-update') })
      .then((res) => process.exit(res && res.ok ? 0 : 1))
      .catch((err) => {
        console.error(`hhr: update failed: ${(err && err.message) || err}`);
        process.exit(1);
      });
    return true;
  }

  if (args.includes('--gui') || args[0] === 'gui') {
    runGuiLaunch(args, repoRoot);
    return true;
  }

  if (args.includes('--hack') || args[0] === 'hack') {
    runHackLaunch(args, repoRoot);
    return true;
  }

  switch (args[0]) {
    case 'bugswatter': runBugswatterCli(args); return true;
    case 'providers': runProvidersCli(); return true;
    case 'diag': runDiagnosticsCli(args); return true;
    case 'index': runIndexCli(args); return true;
    case 'compositor-check': runCompositorCheckCli(repoRoot); return true;
    case 'verify-ast': runVerifyAstCli(args); return true;
    case 'dag-check': runDagCheckCli(args); return true;
    case 'brain': runBrainCli(args); return true;
    case 'doctor': runDoctorCli(repoRoot); return true;
    case 'skills': runSkillsCli(args); return true;
    case 'sessions': runSessionsCli(args); return true;
    case 'audit': runAuditCli(args); return true;
    case 'search': runSearchCli(args); return true;
    case 'todos': runTodosCli(args); return true;
    case 'budget': runBudgetCli(args); return true;
    case 'licenses': runLicensesCli(args); return true;
    case 'dead-exports': runDeadExportsCli(args); return true;
    case 'run': runCommand(args.slice(1)); return true;
    default: return false;
  }
}

module.exports = { dispatchCli, runProgressLine, runCommand };
