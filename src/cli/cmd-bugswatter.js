'use strict';

function runBugswatterCli(args) {
  const bugswatter = require('../bugswatter');
  const rawTokens = args.slice(1).filter((a) => !a.startsWith('--'));
  const rawTarget = rawTokens[0] || '.';
  const focus = rawTokens.slice(1).join(' ').trim();
  const resolved = bugswatter.resolveTargetDir(process.cwd(), rawTarget);
  if (!resolved.ok) {
    console.error(`Bugswatter: ${resolved.reason}`);
    process.exit(1);
  }
  const report = bugswatter.buildBugswatterReport({
    cwd: process.cwd(),
    targetDir: resolved.dir,
    targetRel: resolved.rel,
    correctedFrom: resolved.correctedFrom || '',
    focus,
  });
  const outPath = bugswatter.writeBugswatterFile(resolved.dir, report.markdown);
  if (resolved.correctedFrom) console.log(`Resolved "${resolved.correctedFrom}" → "${resolved.rel}"`);
  console.log(`Bugswatter (${report.stamp}) wrote ${outPath}`);
  console.log(`Scanned ${report.scan.scannedFiles} file(s) · ${report.scan.hotspots.length} hotspot(s) · ${report.checks.length} check(s) (${report.failedCount} failed)`);
  for (const c of report.checks) {
    console.log(`  ${c.ok ? 'PASS' : 'FAIL'} ${c.label} (exit ${c.exitCode}, ${c.durationMs}ms)`);
  }
  process.exit(report.failedCount > 0 ? 1 : 0);
}

module.exports = { runBugswatterCli };
