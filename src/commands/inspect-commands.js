'use strict';

const todoTracker = require('../devtools/todo-tracker');
const bundleBudget = require('../devtools/bundle-budget');
const licenseAudit = require('../devtools/license-audit');
const deadExports = require('../devtools/dead-exports');

function runInspectExtraCommand(cmd, arg, cwd) {
  if (cmd === '/todos') {
    const rep = todoTracker.scanWorkspaceTodos({ cwd, tag: arg || undefined });
    return { handled: true, output: todoTracker.formatTodosReport(rep) };
  }
  if (cmd === '/budget') {
    const rep = bundleBudget.analyzeWorkspaceBudget({ cwd, warnLines: Number(arg) || 900 });
    return { handled: true, output: bundleBudget.formatBudgetReport(rep) };
  }
  if (cmd === '/licenses') {
    const rep = licenseAudit.auditLicenses({ cwd });
    return { handled: true, output: licenseAudit.formatLicenseReport(rep) };
  }
  if (cmd === '/dead-exports') {
    const rep = deadExports.findUnusedExports({ cwd, dir: arg || 'src' });
    return { handled: true, output: deadExports.formatUnusedExportsReport(rep) };
  }
  return null;
}

module.exports = { runInspectExtraCommand };
