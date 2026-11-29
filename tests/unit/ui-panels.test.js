'use strict';

const assert = require('node:assert');
const panel = require('../../src/ui/devtools-panel');

async function runUiPanelsUnitTests() {
  // Unicode mode
  const prevAscii = process.env.HHR_ASCII;
  delete process.env.HHR_ASCII;
  try {
    const tbl = panel.renderFramedTable('Ports', ['Proto', 'Addr'], [['tcp', '127.0.0.1:3000']], 50);
    assert.ok(tbl.length >= 5);
    assert.ok(tbl[0].startsWith('╭') && tbl[0].endsWith('╮'));
    assert.ok(tbl[tbl.length - 1].startsWith('╰') && tbl[tbl.length - 1].endsWith('╯'));

    const gauge = panel.renderMetricGauge(50, 100, 10);
    assert.ok(gauge.includes('50/100') && gauge.includes('█'));

    const card = panel.renderWavePlanCard({
      waves: [[{ id: 's1' }], [{ id: 's2' }, { id: 's3' }]],
      criticalPathIds: ['s1', 's3'],
    }, 'Wave Card', 60);
    assert.ok(card.join('\n').includes('*s1') && card.join('\n').includes('2 parallel'));
  } finally {
    if (prevAscii !== undefined) process.env.HHR_ASCII = prevAscii;
  }

  // ASCII mode
  process.env.HHR_ASCII = '1';
  try {
    const tblAscii = panel.renderFramedTable('Ascii', ['K', 'V'], [['a', '1']], 40);
    assert.ok(tblAscii[0].startsWith('+') && tblAscii[0].endsWith('+'));
    assert.ok(panel.renderMetricGauge(100, 100, 8).includes('########'));
  } finally {
    if (prevAscii === undefined) delete process.env.HHR_ASCII;
    else process.env.HHR_ASCII = prevAscii;
  }

  return { ok: true };
}

module.exports = { runUiPanelsUnitTests };
