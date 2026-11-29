'use strict';

const assert = require('node:assert');
const path = require('node:path');

const widgets = require('../../src/ui/rich-widgets');
const bench = require('../../src/devtools/perf-bench');
const extra = require('../../src/commands/extra-commands');

async function runWidgetsAndBenchTests() {
  const tuiRoot = path.join(__dirname, '..', '..');

  // 1. Rich widgets: sparkline, bar chart, histogram in Unicode + ASCII
  const prevAscii = process.env.HHR_ASCII;
  delete process.env.HHR_ASCII;
  try {
    const sp = widgets.renderSparkline([1, 5, 10, 2, 8]);
    assert.strictEqual(sp.length, 5);
    assert.ok(sp.includes('█'));

    const bars = widgets.renderBarChart('Hotspots', [{ label: 'app.js', value: 50 }, { label: 'cli.js', value: 10 }], { width: 52 });
    assert.strictEqual(bars.length, 3);
    assert.ok(bars[1].includes('app.js'));

    const hist = widgets.renderHistogram('Latencies', [5, 8, 12, 18, 22, 30], { buckets: 3, unit: 'ms' });
    assert.strictEqual(hist.length, 4);
  } finally {
    if (prevAscii !== undefined) process.env.HHR_ASCII = prevAscii;
  }

  process.env.HHR_ASCII = '1';
  try {
    const spAscii = widgets.renderSparkline([0, 10]);
    assert.strictEqual(spAscii, '.#');
  } finally {
    if (prevAscii === undefined) delete process.env.HHR_ASCII;
    else process.env.HHR_ASCII = prevAscii;
  }

  // 2. Perf microbench
  const fnRep = await bench.benchmarkFunction('array-map', () => [1, 2, 3].map((x) => x * 2), { warmup: 2, iterations: 10 });
  assert.strictEqual(fnRep.ok, true);
  assert.strictEqual(fnRep.stats.count, 10);
  assert.ok(fnRep.stats.p95Ms >= fnRep.stats.p50Ms);
  assert.ok(bench.formatBenchReport(fnRep).includes('ops/sec'));

  const cmdRep = await extra.runExtraCommandAction('/microbench', `${process.execPath} --version`, { cwd: tuiRoot });
  assert.ok(cmdRep.handled && cmdRep.output.includes('Microbench'));

  return { ok: true };
}

module.exports = { runWidgetsAndBenchTests };
