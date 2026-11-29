'use strict';

const path = require('node:path');

function runDiagnosticsCli(args) {
  const diagnostics = require('../diagnostics-engine');
  const report = diagnostics.runFullDiagnostics(process.cwd(), { skipToolchains: args.includes('--fast') });
  console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : diagnostics.formatDiagnosticsReport(report));
  process.exit(report.requires.missing.length > 0 ? 1 : 0);
}

function runIndexCli(args) {
  const { RepoIndex } = require('../indexer');
  const repo = new RepoIndex(process.cwd());
  repo.scan();
  const stats = repo.stats();
  console.log(args.includes('--json') ? JSON.stringify(stats, null, 2) : `Indexed ${stats.files} file(s), ${stats.totalSymbols} symbol(s) across ${stats.totalLines} lines in ${stats.lastScanMs}ms`);
  process.exit(0);
}

function runCompositorCheckCli(repoRoot) {
  const { buildDiagnosticCompositorSnapshot } = require('../compositor');
  const pkg = require(path.join(repoRoot, 'package.json'));
  const snap = buildDiagnosticCompositorSnapshot(80, 20, { version: pkg.version, noColor: Boolean(process.env.NO_COLOR) });
  console.log(snap.lines.join('\n'));
  process.exit(0);
}

function runVerifyAstCli(args) {
  const astRepair = require('../ast-repair');
  const res = astRepair.verifyWorkspaceAstSanity(process.cwd());
  console.log(args.includes('--json') ? JSON.stringify(res, null, 2) : `AST sanity: checked ${res.checked} JS file(s), failures=${res.failures.length}`);
  process.exit(res.ok ? 0 : 1);
}

function runDagCheckCli(args) {
  const swarm = require('../swarm-scheduler');
  const dag = swarm.generateSyntheticStressDag(20);
  const report = swarm.buildSwarmTelemetryReport(dag, 4);
  console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : `DAG check: ${report.taskCount} tasks, ${report.waveCount} waves, speedup=${report.theoreticalSpeedup}x`);
  process.exit(report.ok ? 0 : 1);
}

function runBrainCli(args) {
  const { EpisodicBrain, formatBrainStatusLine } = require('../episodic-brain');
  const brain = new EpisodicBrain();
  brain.load();
  console.log(args.includes('--json') ? JSON.stringify(brain.stats(), null, 2) : formatBrainStatusLine(brain));
  process.exit(0);
}

module.exports = {
  runDiagnosticsCli,
  runIndexCli,
  runCompositorCheckCli,
  runVerifyAstCli,
  runDagCheckCli,
  runBrainCli,
};
