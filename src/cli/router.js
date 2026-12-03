'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { printMainUsage } = require('./help');
const { formatCliError, suggestClosestToken } = require('./format-output');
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
const { runSetupShellCli } = require('./cmd-setup-shell');
const { runCrawlCli } = require('./cmd-crawl');
const { runForgeCli } = require('./cmd-forge');
const { runSwarmCli } = require('./cmd-swarm');
const { runTradeLaunch } = require('./launch-trade');
const { runStudioLaunch } = require('./launch-studio');
const { runAddAiCli } = require('./cmd-add-ai');
const { runHhr2Cli } = require('./cmd-hhr2');
const { runFlowCli } = require('./cmd-flow');

const TUI_BOOT_FLAGS = new Set(['--god', '--tui']);
const KNOWN_CLI_TOKENS = [
  '--hhr-2', '--flow', '--orchestrate', '--gui', '--hack', '--studio', '--crawl', '--forge', '--swarm', '--trade', '--add-ai',
  '--add-ai-tui', '--add-ai-gui', '--update', '--check-update', '--version', '--help',
  'hhr-2', 'flow', 'orchestrate', 'run', 'providers', 'skills', 'sessions', 'search', 'audit', 'bugswatter', 'todos',
  'budget', 'licenses', 'dead-exports', 'setup-shell', 'doctor', 'diag', 'index', 'help', 'version',
  'gui', 'hack', 'studio', 'crawl', 'forge', 'swarm', 'trade', 'update',
];

function dispatchCli(args, repoRoot) {
  if (args.includes('--version') || args.includes('-v') || args[0] === 'version') {
    const pkg = require(path.join(repoRoot, 'package.json'));
    console.log(pkg.version);
    process.exit(0);
  }

  if (args[0] === '--help' || args[0] === '-h' || args[0] === 'help' || args[0] === 'h') {
    console.log(printMainUsage());
    process.exit(0);
  }

  if (args.includes('--update') || args.includes('-u') || args.includes('--check-update') || args[0] === 'update') {
    const updater = require('../updater');
    updater.runCliUpdate({ checkOnly: args.includes('--check-update') })
      .then((res) => process.exit(res && res.ok ? 0 : 1))
      .catch((err) => {
        console.error(formatCliError(`update failed: ${(err && err.message) || err}`));
        process.exit(1);
      });
    return true;
  }

  if (args.includes('--crawl') || args.some((a) => a.startsWith('--crawl=')) || args[0] === 'crawl') {
    runCrawlCli(args);
    return true;
  }

  if (args.includes('--forge') || args.some((a) => a.startsWith('--forge=')) || args[0] === 'forge') {
    runForgeCli(args);
    return true;
  }

  if (args.includes('--swarm') || args.some((a) => a.startsWith('--swarm=')) || args[0] === 'swarm') {
    runSwarmCli(args);
    return true;
  }

  if (
    args.some((a) => /^--(?:hhr-?2|orchestrate)(?:=|$)/.test(a))
    || args[0] === 'hhr-2'
    || args[0] === 'hhr2'
    || args[0] === 'orchestrate'
  ) {
    runHhr2Cli(args);
    return true;
  }

  if (args.includes('--flow') || args.some((a) => a.startsWith('--flow=')) || args[0] === 'flow') {
    runFlowCli(args);
    return true;
  }

  if (args.includes('--trade') || args[0] === 'trade') {
    runTradeLaunch(args, repoRoot);
    return true;
  }

  if (args.includes('--studio') || args[0] === 'studio') {
    runStudioLaunch(args.filter((a) => a !== '--studio' && a !== 'studio'), repoRoot);
    return true;
  }

  if (args.some((a) => /^--add-ai(?:-(?:tui|gui))?(?:=|$)/.test(a) || /^add-ai(?:-(?:tui|gui))?$/.test(a))) {
    runAddAiCli(args);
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
    case 'setup-shell': runSetupShellCli(args.slice(1)); return true;
    case 'run': runCommand(args.slice(1)); return true;
    default: {
      if (args.length > 0 && !TUI_BOOT_FLAGS.has(args[0]) && (args[0].startsWith('-') || !fs.existsSync(args[0]))) {
        const token = args[0];
        const suggestion = suggestClosestToken(token, KNOWN_CLI_TOKENS);
        const hints = [];
        if (suggestion) {
          hints.push(`Did you mean \`hhr ${suggestion}\`?`);
        } else if (!token.startsWith('-')) {
          const fullPrompt = args.join(' ').replace(/"/g, '\\"');
          hints.push(`To send a headless prompt, use \`hhr run "${fullPrompt}"\``);
        }
        hints.push('Run `hhr --help` or `hhr help` for all commands and options.');
        console.error(formatCliError(`unknown command or option "${token}"`, { hints }));
        process.exit(1);
      }
      return false;
    }
  }
}

module.exports = { dispatchCli, runProgressLine, runCommand };
