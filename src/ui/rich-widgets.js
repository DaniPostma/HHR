'use strict';

// High-density Unicode/ASCII terminal sparklines, bar charts, and histograms (NO_COLOR & HHR_ASCII safe).
const { fit, clip } = require('../ansi');

const SPARK_BLOCKS = [' ', '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
const SPARK_ASCII = ['.', '_', '.', '-', ':', '=', '+', '*', '#'];

/**
 * Render a horizontal numeric sparkline across any numeric series.
 * @param {number[]} values
 * @param {{width?: number}} [options]
 * @returns {string}
 */
function renderSparkline(values = [], options = {}) {
  const nums = Array.isArray(values) ? values.map((n) => Number(n) || 0) : [];
  if (nums.length === 0) return '';
  const targetWidth = options.width ? Math.max(4, Math.floor(Number(options.width))) : nums.length;
  const sampled = nums.length <= targetWidth
    ? nums
    : Array.from({ length: targetWidth }, (_, idx) => nums[Math.floor((idx * nums.length) / targetWidth)]);

  const min = Math.min(...sampled);
  const max = Math.max(...sampled);
  const span = max - min;
  const palette = process.env.HHR_ASCII === '1' ? SPARK_ASCII : SPARK_BLOCKS;

  return sampled.map((v) => {
    if (span <= 0) return palette[Math.floor(palette.length / 2)];
    const norm = (v - min) / span;
    const idx = Math.max(0, Math.min(palette.length - 1, Math.round(norm * (palette.length - 1))));
    return palette[idx];
  }).join('');
}

/**
 * Render an aligned horizontal bar chart of labeled numeric entries.
 * @param {string} title
 * @param {Array<{label: string, value: number, suffix?: string}>} items
 * @param {{width?: number, labelWidth?: number}} [options]
 * @returns {string[]}
 */
function renderBarChart(title, items = [], options = {}) {
  const w = Math.max(36, Math.min(Number(options.width) || 72, 110));
  const labelW = Math.max(8, Math.min(Number(options.labelWidth) || 20, Math.floor(w * 0.4)));
  const fill = process.env.HHR_ASCII === '1' ? '#' : '█';
  const empty = process.env.HHR_ASCII === '1' ? '-' : '░';
  const list = Array.isArray(items) ? items : [];
  const maxVal = Math.max(1, ...list.map((it) => Number(it && it.value) || 0));
  const barW = Math.max(8, w - labelW - 14);

  const lines = [String(title || 'Chart')];
  if (list.length === 0) {
    lines.push('  (no data)');
    return lines;
  }

  for (const item of list) {
    const val = Math.max(0, Number(item && item.value) || 0);
    const filled = Math.round((val / maxVal) * barW);
    const lbl = fit(clip(String((item && item.label) || ''), labelW), labelW);
    const bar = `${fill.repeat(filled)}${empty.repeat(Math.max(0, barW - filled))}`;
    const suffix = item && item.suffix ? ` ${item.suffix}` : '';
    lines.push(`  ${lbl}  ${bar}  ${val}${suffix}`);
  }
  return lines;
}

/**
 * Build histogram buckets from raw numeric samples and render them as a bar chart.
 * @param {string} title
 * @param {number[]} samples
 * @param {{buckets?: number, width?: number, unit?: string}} [options]
 * @returns {string[]}
 */
function renderHistogram(title, samples = [], options = {}) {
  const nums = Array.isArray(samples) ? samples.filter((n) => Number.isFinite(Number(n))).map(Number) : [];
  if (nums.length === 0) return [String(title || 'Histogram'), '  (no samples)'];

  const bucketCount = Math.max(2, Math.min(Number(options.buckets) || 5, 12));
  const unit = String(options.unit || '');
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = Math.max(1, max - min);
  const step = span / bucketCount;
  const counts = new Array(bucketCount).fill(0);

  for (const v of nums) {
    const rawIdx = Math.floor((v - min) / step);
    const idx = Math.max(0, Math.min(bucketCount - 1, rawIdx));
    counts[idx] += 1;
  }

  const items = counts.map((count, idx) => {
    const lo = Math.round(min + idx * step);
    const hi = Math.round(min + (idx + 1) * step);
    return { label: `${lo}..${hi}${unit}`, value: count };
  });

  return renderBarChart(title, items, { width: options.width || 68, labelWidth: 16 });
}

module.exports = {
  renderSparkline,
  renderBarChart,
  renderHistogram,
};
