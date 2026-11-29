'use strict';

const fs = require('node:fs');
const path = require('node:path');

const LEVEL_RE = /\b(FATAL|CRITICAL|ERROR|ERR|WARN|WARNING|INFO|DEBUG|TRACE)\b/i;
const TS_RE = /\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\b/;
const STACK_FRAME_RE = /^\s*(?:at\s+.+\(([^)]+:\d+(?::\d+)?)\)|at\s+([^(\s]+:\d+(?::\d+)?)|File\s+"([^"]+)",\s+line\s+(\d+))/;

/**
 * Normalize dynamic IDs, UUIDs, numbers, and timestamps in an error line to group duplicates cleanly.
 * @param {string} text
 * @returns {string}
 */
function normalizeErrorSignature(text) {
  return String(text || '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    .replace(/\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\]?/g, ' ')
    .replace(/^\s*(?:\[\s*)?(?:FATAL|CRITICAL|ERROR|ERR|WARN|WARNING|INFO|DEBUG|TRACE)(?:\s*\])?[:\-\s]+/i, '')
    .replace(/:\d+(?::\d+)?\b/g, ':<line>')
    .replace(/\b\d+\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

/**
 * Analyze raw log text (JSONL, syslog, or stack traces) for levels, error clusters, stack locations, and timeframe.
 * @param {string} rawText
 * @param {{maxClusters?: number}} [options]
 * @returns {object}
 */
function analyzeLogText(rawText, options = {}) {
  const maxClusters = Math.min(Math.max(Number(options.maxClusters) || 15, 3), 50);
  const lines = String(rawText || '').split(/\r?\n/);

  const levelCounts = { error: 0, warn: 0, info: 0, debug: 0, other: 0 };
  const clusters = new Map();
  const stackHotspots = new Map();
  let jsonLines = 0;
  let firstTs = null;
  let lastTs = null;
  let nonEmptyLines = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;
    nonEmptyLines += 1;

    let msg = trimmed;
    let levelToken = '';
    let ts = null;

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const obj = JSON.parse(trimmed);
        jsonLines += 1;
        levelToken = String(obj.level || obj.severity || obj.lvl || '');
        msg = String(obj.msg || obj.message || obj.error || trimmed);
        ts = obj.ts || obj.timestamp || obj.time || null;
      } catch {}
    }

    if (!ts) {
      const tsM = TS_RE.exec(trimmed);
      if (tsM) ts = tsM[1];
    }
    if (ts) {
      if (!firstTs) firstTs = String(ts);
      lastTs = String(ts);
    }

    if (!levelToken) {
      const lvM = LEVEL_RE.exec(trimmed);
      if (lvM) levelToken = lvM[1];
    }
    const normLvl = String(levelToken || '').toUpperCase();
    if (normLvl === 'FATAL' || normLvl === 'CRITICAL' || normLvl === 'ERROR' || normLvl === 'ERR' || /\b(?:Error|Exception|UnhandledPromiseRejection)\b/.test(trimmed)) {
      levelCounts.error += 1;
      const sig = normalizeErrorSignature(msg);
      const entry = clusters.get(sig) || { signature: sig, count: 0, firstLine: i + 1, sample: msg.slice(0, 160) };
      entry.count += 1;
      clusters.set(sig, entry);
    } else if (normLvl === 'WARN' || normLvl === 'WARNING') {
      levelCounts.warn += 1;
    } else if (normLvl === 'INFO') {
      levelCounts.info += 1;
    } else if (normLvl === 'DEBUG' || normLvl === 'TRACE') {
      levelCounts.debug += 1;
    } else {
      levelCounts.other += 1;
    }

    const stM = STACK_FRAME_RE.exec(line);
    if (stM) {
      const loc = stM[1] || stM[2] || (stM[3] ? `${stM[3]}:${stM[4]}` : '');
      if (loc && !loc.startsWith('node:internal')) {
        stackHotspots.set(loc, (stackHotspots.get(loc) || 0) + 1);
      }
    }
  }

  const topErrors = [...clusters.values()].sort((a, b) => b.count - a.count || a.firstLine - b.firstLine).slice(0, maxClusters);
  const topFrames = [...stackHotspots.entries()]
    .map(([location, hits]) => ({ location, hits }))
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 12);

  return {
    ok: true,
    totalLines: lines.length,
    nonEmptyLines,
    jsonLines,
    firstTs,
    lastTs,
    levels: levelCounts,
    uniqueErrorSignatures: clusters.size,
    topErrors,
    topFrames,
  };
}

/**
 * Analyze a log file on disk (bounded read for fast inspection).
 * @param {string} filePath
 * @param {{cwd?: string, maxBytes?: number, maxClusters?: number}} [options]
 * @returns {object}
 */
function analyzeLogFile(filePath, options = {}) {
  const base = path.resolve(options.cwd || process.cwd());
  const full = path.resolve(base, String(filePath || ''));
  if (!full || !fs.existsSync(full)) {
    return { ok: false, file: filePath, error: `Log file not found: ${filePath}` };
  }
  const st = fs.statSync(full);
  if (!st.isFile()) {
    return { ok: false, file: filePath, error: `Path is not a file: ${filePath}` };
  }

  const maxBytes = Math.min(Math.max(Number(options.maxBytes) || 1024 * 1024, 4096), 4 * 1024 * 1024);
  const readSize = Math.min(st.size, maxBytes);
  const fd = fs.openSync(full, 'r');
  let raw = '';
  try {
    const buf = Buffer.alloc(readSize);
    const offset = Math.max(0, st.size - readSize);
    fs.readSync(fd, buf, 0, readSize, offset);
    raw = buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }

  const parsed = analyzeLogText(raw, options);
  return {
    ...parsed,
    file: path.relative(base, full) || path.basename(full),
    fileBytes: st.size,
    truncatedFromHead: st.size > readSize,
  };
}

/**
 * Format an analyzeLogFile()/analyzeLogText() report.
 * @param {object} report
 * @returns {string}
 */
function formatLogReport(report) {
  if (!report.ok) return `Log Analyzer Error: ${report.error}`;
  const lv = report.levels;
  const lines = [
    `Log Analyzer${report.file ? ` — ${report.file}` : ''}: ${report.nonEmptyLines} line(s) (${report.jsonLines} JSON)`,
    `  Levels: error=${lv.error}  warn=${lv.warn}  info=${lv.info}  debug=${lv.debug}`,
  ];
  if (report.firstTs && report.lastTs) {
    lines.push(`  Window: ${report.firstTs} .. ${report.lastTs}`);
  }
  if (report.topErrors.length > 0) {
    lines.push('');
    lines.push(`Top Error Clusters (${report.uniqueErrorSignatures} unique):`);
    for (const err of report.topErrors) {
      lines.push(`  • [x${err.count} @ L${err.firstLine}] ${err.signature}`);
    }
  }
  if (report.topFrames.length > 0) {
    lines.push('');
    lines.push('Frequent Stack Locations:');
    for (const f of report.topFrames) {
      lines.push(`  • ${f.location} (${f.hits}x)`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  normalizeErrorSignature,
  analyzeLogText,
  analyzeLogFile,
  formatLogReport,
};
