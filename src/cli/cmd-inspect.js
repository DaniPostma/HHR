'use strict';

const todoTracker = require('../devtools/todo-tracker');
const bundleBudget = require('../devtools/bundle-budget');
const licenseAudit = require('../devtools/license-audit');
const deadExports = require('../devtools/dead-exports');

function printOrJson(args, report, formatter) {
  console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatter(report));
  process.exit(0);
}

function runTodosCli(args) {
  const tag = args.slice(1).find((a) => !a.startsWith('--'));
  const rep = todoTracker.scanWorkspaceTodos({ cwd: process.cwd(), tag });
  printOrJson(args, rep, todoTracker.formatTodosReport);
}

function runBudgetCli(args) {
  const rep = bundleBudget.analyzeWorkspaceBudget({ cwd: process.cwd() });
  printOrJson(args, rep, bundleBudget.formatBudgetReport);
}

function runLicensesCli(args) {
  const rep = licenseAudit.auditLicenses({ cwd: process.cwd() });
  printOrJson(args, rep, licenseAudit.formatLicenseReport);
}

function runDeadExportsCli(args) {
  const dir = args.slice(1).find((a) => !a.startsWith('--')) || 'src';
  const rep = deadExports.findUnusedExports({ cwd: process.cwd(), dir });
  printOrJson(args, rep, deadExports.formatUnusedExportsReport);
}

module.exports = {
  runTodosCli,
  runBudgetCli,
  runLicensesCli,
  runDeadExportsCli,
};
