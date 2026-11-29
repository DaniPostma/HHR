'use strict';

const path = require('node:path');

async function runAuditCli(args) {
  const securityScanner = require('../devtools/security-scanner');
  const depAudit = require('../devtools/dep-audit');
  const diffRisk = require('../devtools/diff-risk');

  let cwd = process.cwd();
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--cwd' && args[i + 1]) cwd = path.resolve(args[++i]);
    else if (args[i].startsWith('--cwd=')) cwd = path.resolve(args[i].slice(6));
  }

  const sec = securityScanner.scanWorkspaceSecurity({ cwd, maxFindings: 60 });
  const deps = depAudit.auditWorkspaceDeps({ cwd });
  const diff = await diffRisk.assessDiffRisk({ cwd, base: 'HEAD' });

  const summary = {
    ok: true,
    cwd,
    securityRisk: sec.riskScore || 0,
    totalFindings: sec.totalFindings || 0,
    depCycles: deps && deps.graph && Array.isArray(deps.graph.circularDependencies) ? deps.graph.circularDependencies.length : 0,
    undeclaredDeps: deps && deps.graph && Array.isArray(deps.graph.undeclaredPackages) ? deps.graph.undeclaredPackages.length : 0,
    diffRisk: diff.riskScore ?? diff.score ?? 0,
  };

  if (args.includes('--json')) {
    console.log(JSON.stringify({ summary, sec, deps, diff }, null, 2));
  } else {
    console.log([
      `HHR Workspace Audit — ${cwd}`,
      `Security risk:   ${summary.securityRisk}/100 (${summary.totalFindings} finding(s))`,
      `Dep graph:       ${summary.depCycles} cycle(s), ${summary.undeclaredDeps} undeclared pkg(s)`,
      `Git diff risk:   ${summary.diffRisk}/100`,
      '',
      securityScanner.formatSecurityReport(sec),
    ].join('\n'));
  }
  process.exit(0);
}

module.exports = { runAuditCli };
