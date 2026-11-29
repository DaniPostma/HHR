'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');

let lastSnapshot = null;

function parseTestOutputMetrics(rawText) {
  const text = String(rawText || '');
  let passed = null;
  let failed = null;

  const nodePassM = /(?:tests?|pass)\s+(\d+)/i.exec(text);
  const jestM = /Tests:\s*(?:(\d+)\s+failed,\s*)?(\d+)\s+passed/i.exec(text);
  const pytestM = /(\d+)\s+passed(?:,\s*(\d+)\s+failed)?/i.exec(text);

  if (jestM) {
    failed = Number(jestM[1] || 0);
    passed = Number(jestM[2] || 0);
  } else if (pytestM) {
    passed = Number(pytestM[1] || 0);
    failed = Number(pytestM[2] || 0);
  } else if (nodePassM) {
    passed = Number(nodePassM[1] || 0);
  }

  const failingLines = text
    .split(/\r?\n/)
    .filter((l) => /\b(AssertionError|FAIL|ERROR:|ERR_ASSERTION)\b/.test(l))
    .slice(0, 8)
    .map((l) => l.trim().slice(0, 120));

  return { passed, failed, failingLines };
}

function computeCheckDelta(prev, current) {
  if (!prev) return { hasPrevious: false, transition: current.ok ? 'baseline-pass' : 'baseline-fail', durationDeltaMs: 0 };
  let transition = current.ok ? 'still-passing' : 'still-failing';
  if (!prev.ok && current.ok) transition = 'FIXED (was failing -> now passing)';
  else if (prev.ok && !current.ok) transition = 'REGRESSED (was passing -> now failing)';
  return {
    hasPrevious: true,
    transition,
    durationDeltaMs: current.durationMs - prev.durationMs,
  };
}

/**
 * Execute a shell-safe project check (e.g. `npm test` or custom test file) and compare against previous snapshot.
 * @param {string} [command='npm test']
 * @param {{cwd?: string, timeoutMs?: number}} [options]
 * @returns {Promise<object>}
 */
function runCheckSnapshot(command = 'npm test', options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const timeoutMs = Math.min(Math.max(Number(options.timeoutMs) || 30000, 1000), 120000);
  const rawCmd = String(command || 'npm test').trim();
  const parts = rawCmd.split(/\s+/).filter(Boolean);
  const bin = parts[0];
  const args = parts.slice(1);
  const startedAt = Date.now();

  return new Promise((resolve) => {
    execFile(bin, args, { cwd, timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const durationMs = Date.now() - startedAt;
      const combined = `${stdout || ''}\n${stderr || ''}`.trim();
      const metrics = parseTestOutputMetrics(combined);
      const snapshot = {
        ok: !err,
        command: rawCmd,
        exitCode: err && Number.isInteger(err.code) ? err.code : (err ? 1 : 0),
        durationMs,
        metrics,
        tail: combined.split(/\r?\n/).slice(-12).join('\n'),
        ts: Date.now(),
      };
      snapshot.delta = computeCheckDelta(lastSnapshot, snapshot);
      lastSnapshot = snapshot;
      resolve(snapshot);
    });
  });
}

function formatCheckSnapshotReport(rep) {
  if (!rep) return 'No check run yet.';
  const status = rep.ok ? 'PASS' : `FAIL (exit ${rep.exitCode})`;
  const deltaInfo = rep.delta && rep.delta.hasPrevious
    ? ` · ${rep.delta.transition} (${rep.delta.durationDeltaMs >= 0 ? '+' : ''}${rep.delta.durationDeltaMs}ms)`
    : ` · ${rep.delta ? rep.delta.transition : 'baseline'}`;
  const lines = [`Check Watch \`${rep.command}\`: ${status} in ${rep.durationMs}ms${deltaInfo}`];
  if (rep.metrics && rep.metrics.failingLines && rep.metrics.failingLines.length) {
    lines.push('Failure signals:');
    for (const fl of rep.metrics.failingLines) lines.push(`  • ${fl}`);
  }
  return lines.join('\n');
}

function resetWatchHistory() {
  lastSnapshot = null;
}

module.exports = {
  parseTestOutputMetrics,
  computeCheckDelta,
  runCheckSnapshot,
  formatCheckSnapshotReport,
  resetWatchHistory,
};
