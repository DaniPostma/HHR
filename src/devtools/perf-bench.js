'use strict';

const { execFileSync } = require('node:child_process');
const path = require('node:path');

/**
 * Compute summary latency statistics (min, max, mean, median, p95, p99, stddev) over ms samples.
 * @param {number[]} samplesMs
 * @returns {object}
 */
function summarizeLatencies(samplesMs) {
  const sorted = [...samplesMs].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) {
    return { count: 0, minMs: 0, maxMs: 0, meanMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, stddevMs: 0, opsPerSec: 0 };
  }
  const sum = sorted.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const variance = sorted.reduce((acc, v) => acc + ((v - mean) ** 2), 0) / n;
  const pick = (pct) => sorted[Math.min(n - 1, Math.max(0, Math.ceil((pct / 100) * n) - 1))];

  return {
    count: n,
    minMs: Number(sorted[0].toFixed(3)),
    maxMs: Number(sorted[n - 1].toFixed(3)),
    meanMs: Number(mean.toFixed(3)),
    p50Ms: Number(pick(50).toFixed(3)),
    p95Ms: Number(pick(95).toFixed(3)),
    p99Ms: Number(pick(99).toFixed(3)),
    stddevMs: Number(Math.sqrt(variance).toFixed(3)),
    opsPerSec: mean > 0 ? Math.round(1000 / mean) : 0,
  };
}

/**
 * Benchmark an in-process sync or async function with warmup and heap delta tracking.
 * @param {string} label
 * @param {() => any} fn
 * @param {{iterations?: number, warmup?: number}} [options]
 * @returns {Promise<object>}
 */
async function benchmarkFunction(label, fn, options = {}) {
  if (typeof fn !== 'function') {
    return { ok: false, error: 'benchmarkFunction requires a callable fn' };
  }
  const warmup = Math.max(0, Math.min(Number(options.warmup) || 3, 50));
  const iterations = Math.max(1, Math.min(Number(options.iterations) || 20, 5000));

  for (let w = 0; w < warmup; w += 1) {
    await fn(w);
  }

  const heapBefore = process.memoryUsage().heapUsed;
  const samples = [];
  for (let i = 0; i < iterations; i += 1) {
    const startNs = process.hrtime.bigint();
    await fn(i);
    const diffMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    samples.push(diffMs);
  }
  const heapAfter = process.memoryUsage().heapUsed;

  return {
    ok: true,
    kind: 'function',
    label: String(label || 'benchmark'),
    heapDeltaKb: Number(((heapAfter - heapBefore) / 1024).toFixed(1)),
    samples,
    stats: summarizeLatencies(samples),
  };
}

/**
 * Benchmark executing a CLI command or safe built-in target script repeatedly cleanly via execFileSync.
 * @param {string} commandLine
 * @param {{cwd?: string, iterations?: number, timeoutMs?: number}} [options]
 * @returns {object}
 */
function benchmarkCommand(commandLine, options = {}) {
  const raw = String(commandLine || '').trim();
  const parts = raw.split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return { ok: false, error: 'Provide a command to benchmark (e.g. `node bin/hhr.js --version`)' };
  }
  const cwd = path.resolve(options.cwd || process.cwd());
  const iterations = Math.max(2, Math.min(Number(options.iterations) || 5, 25));
  const timeoutMs = Math.max(500, Math.min(Number(options.timeoutMs) || 8000, 30000));
  const [bin, ...args] = parts;

  const samples = [];
  let failures = 0;
  for (let i = 0; i < iterations; i += 1) {
    const startNs = process.hrtime.bigint();
    try {
      execFileSync(bin, args, { cwd, timeout: timeoutMs, stdio: ['ignore', 'ignore', 'ignore'] });
    } catch {
      failures += 1;
    }
    samples.push(Number(process.hrtime.bigint() - startNs) / 1e6);
  }

  return {
    ok: failures === 0,
    kind: 'command',
    label: raw,
    failures,
    samples,
    stats: summarizeLatencies(samples),
  };
}

function formatBenchReport(rep) {
  if (!rep || (!rep.stats && !rep.ok)) {
    return `Benchmark Error: ${(rep && rep.error) || 'failed'}`;
  }
  const s = rep.stats;
  const lines = [
    `Microbench \`${rep.label}\` (${s.count} runs${rep.failures ? `, ${rep.failures} failed` : ''}):`,
    `  • p50=${s.p50Ms}ms  p95=${s.p95Ms}ms  p99=${s.p99Ms}ms  mean=${s.meanMs}ms  stddev=${s.stddevMs}ms`,
    `  • range=[${s.minMs}ms .. ${s.maxMs}ms]${s.opsPerSec ? ` · ~${s.opsPerSec} ops/sec` : ''}${rep.heapDeltaKb != null ? ` · heap delta=${rep.heapDeltaKb} KB` : ''}`,
  ];
  return lines.join('\n');
}

module.exports = {
  summarizeLatencies,
  benchmarkFunction,
  benchmarkCommand,
  formatBenchReport,
};
