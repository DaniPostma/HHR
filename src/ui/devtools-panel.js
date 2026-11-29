'use strict';

// Pure renderer helpers for tables, risk gauges, and DAG wave diagrams (NO_COLOR & HHR_ASCII safe).
const { fit, clip, visibleWidth } = require('../ansi');

function boxChars() {
  return process.env.HHR_ASCII === '1'
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', fill: '#', empty: '-' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', fill: '█', empty: '░' };
}

/**
 * Render an aligned framed table with clipped columns.
 * @param {string} title
 * @param {string[]} headers
 * @param {Array<string[]>} rows
 * @param {number} [width=76]
 * @returns {string[]}
 */
function renderFramedTable(title, headers, rows, width = 76) {
  const b = boxChars();
  const w = Math.max(32, Math.min(Number(width) || 76, 120));
  const inner = w - 4;
  const cols = Math.max(1, headers.length);
  const colWidth = Math.max(6, Math.floor((inner - (cols - 1) * 2) / cols));

  const formatRow = (cells) => {
    const formatted = headers.map((_, idx) => fit(clip(String((cells && cells[idx]) ?? ''), colWidth), colWidth));
    return `${b.v} ${fit(formatted.join('  '), inner)} ${b.v}`;
  };

  const titleLabel = clip(String(title || 'TABLE'), Math.max(8, inner - 4));
  const topFill = Math.max(2, w - visibleWidth(titleLabel) - 5);
  const out = [`${b.tl}${b.h} ${titleLabel} ${b.h.repeat(topFill)}${b.tr}`];
  out.push(formatRow(headers));
  out.push(`${b.v} ${b.h.repeat(inner)} ${b.v}`);
  const list = Array.isArray(rows) ? rows : [];
  if (list.length === 0) {
    out.push(`${b.v} ${fit('(none)', inner)} ${b.v}`);
  } else {
    for (const row of list) out.push(formatRow(row));
  }
  out.push(`${b.bl}${b.h.repeat(Math.max(2, w - 2))}${b.br}`);
  return out;
}

/**
 * Render a horizontal gauge bar (e.g. risk score, test coverage percentage).
 * @param {number} value
 * @param {number} [max=100]
 * @param {number} [barWidth=20]
 * @returns {string}
 */
function renderMetricGauge(value, max = 100, barWidth = 20) {
  const b = boxChars();
  const clamped = Math.max(0, Math.min(max, Number(value) || 0));
  const w = Math.max(6, Math.floor(Number(barWidth) || 20));
  const filled = max > 0 ? Math.round((clamped / max) * w) : 0;
  return `${b.fill.repeat(filled)}${b.empty.repeat(Math.max(0, w - filled))} ${clamped}/${max}`;
}

/**
 * Render a compact multi-wave DAG card from computeExecutionWaves() output.
 * @param {object} wavePlan
 * @param {string} [title='DAG Execution Waves']
 * @param {number} [width=76]
 * @returns {string[]}
 */
function renderWavePlanCard(wavePlan, title = 'DAG Execution Waves', width = 76) {
  const waves = wavePlan && Array.isArray(wavePlan.waves) ? wavePlan.waves : [];
  const crit = new Set((wavePlan && wavePlan.criticalPathIds) || []);
  const rows = [];
  waves.forEach((wave, idx) => {
    const names = wave.map((s) => `${crit.has(s.id) ? '*' : ''}${s.id}`).join(', ');
    rows.push([`Wave ${idx + 1}`, `${wave.length} parallel`, names]);
  });
  return renderFramedTable(title, ['Stage', 'Concurrency', 'Steps (* critical path)'], rows, width);
}

module.exports = {
  renderFramedTable,
  renderMetricGauge,
  renderWavePlanCard,
};
