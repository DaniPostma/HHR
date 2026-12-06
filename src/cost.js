'use strict';

// cost.js — honest session token/cost report for the /cost command
// (Wave MIDNIGHT-3, N2). DXN1 runs on free tiers: no gateway meters dollars,
// so $0.00 spent is fact, not an estimate. The honest metric is TOKENS —
// this module only counts them; it never prices them.
//
// Pure deterministic renderer: (usage, width) -> lines[]. No timers, no I/O,
// no ambient state. Every color goes through theme.js painters so
// HHR_NO_COLOR=1 strips every ANSI byte (AGENTS.md). Output is designed to
// survive anywhere: the panel path renders lines verbatim (alignment holds);
// arithmetic is self-consistent per row (TOTAL = IN + OUT + CACHE READ,
// matching the DXN1/Anthropic convention where cached tokens are reported
// beside, not inside, input_tokens).

const theme = require('./theme');

const MAX_TURN_ROWS = 12; // Default panel cap; callers may tighten via opts.maxTurnRows.

function paint(style, text) {
  return typeof style === 'function' ? style(text) : String(text);
}

function safeTokens(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function group(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// Per-1M-token USD prices for the paid routes hhr can reach. Keys are matched
// against the model id with a longest-prefix rule, so `deepseek-chat` and
// `deepseek-reasoner` are priced separately rather than blended. Anything not
// in the table falls back to the conservative blended estimate below; the
// caller decides free vs paid from the curated catalog's `free` flag, so a
// miss here never silently labels a paid model free.
const PRICE_PER_1M = Object.freeze({
  'deepseek-chat': Object.freeze({ input: 0.27, output: 1.1 }),
  'deepseek-reasoner': Object.freeze({ input: 0.55, output: 2.19 }),
  'gpt-4o-mini': Object.freeze({ input: 0.15, output: 0.6 }),
  'gpt-4o': Object.freeze({ input: 2.5, output: 10 }),
  'claude-sonnet-4': Object.freeze({ input: 3, output: 15 }),
  'kimi-k2': Object.freeze({ input: 0.6, output: 2.5 }),
});

const BLENDED_USD_PER_1M = 1.5; // Conservative fallback when the route is unpriced.

function priceFor(modelId) {
  const id = String(modelId || '').toLowerCase();
  if (!id) return null;
  let best = null;
  for (const key of Object.keys(PRICE_PER_1M)) {
    if (id === key || id.startsWith(`${key}-`) || id.startsWith(`${key}.`) || id.includes(`/${key}`)) {
      if (!best || key.length > best.length) best = key;
    }
  }
  return best ? PRICE_PER_1M[best] : null;
}

// estimateCostUsd(input, output, cacheRead, modelId) -> USD float.
// Cached reads are billed at the input rate (the common discount-free
// baseline); output tokens at the output rate.
function estimateCostUsd(input, output, cacheRead, modelId) {
  const billed = (safeTokens(input) + safeTokens(cacheRead)) / 1000000;
  const generated = safeTokens(output) / 1000000;
  const price = priceFor(modelId);
  const usd = price
    ? billed * price.input + generated * price.output
    : (billed + generated) * BLENDED_USD_PER_1M;
  return Number(usd.toFixed(6));
}

function padLeft(text, width) {
  return ' '.repeat(Math.max(0, width - text.length)) + text;
}

function padRight(text, width) {
  return text + ' '.repeat(Math.max(0, width - text.length));
}

// sessionCost(usage) -> { input, output, cacheRead, total, turns,
//   estimatedFree, perTurn }. `usage` is the session aggregate recorded by
// session_store.js / index.js recordSessionUsage(): nullable safe-integer
// fields, tolerant of nulls, missing fields, and non-objects. Per-turn
// breakdown rides `usage.turns` (best effort, memory-only in index.js);
// absent turns simply leave perTurn empty — session totals stand alone.
function sessionCost(usage) {
  const source = usage && typeof usage === 'object' && !Array.isArray(usage) ? usage : {};
  const input = safeTokens(source.inputTokens);
  const output = safeTokens(source.outputTokens);
  const cacheRead = safeTokens(source.cacheReadTokens);
  const rawTurns = Array.isArray(source.turns) ? source.turns : [];
  const perTurn = rawTurns.map((turn, index) => {
    const record = turn && typeof turn === 'object' && !Array.isArray(turn) ? turn : {};
    const turnInput = safeTokens(record.inputTokens);
    const turnOutput = safeTokens(record.outputTokens);
    const turnCache = safeTokens(record.cacheReadTokens);
    return {
      turn: index + 1,
      input: turnInput,
      output: turnOutput,
      cacheRead: turnCache,
      total: turnInput + turnOutput + turnCache,
    };
  });
  // Paid routes need a real dollar figure; free routes are honest with tokens
  // alone. `free` is resolved upstream from the curated model catalog, so a
  // paid model is never reported as free just because tokens are unpriced.
  const isFree = typeof source.free === 'boolean' ? source.free : true;
  const total = input + output + cacheRead;
  return {
    input,
    output,
    cacheRead,
    total,
    turns: perTurn.length,
    estimatedFree: isFree,
    costUsd: isFree ? 0 : estimateCostUsd(input, output, cacheRead, source.model),
    model: source.model || null,
    perTurn,
  };
}

// One compact record line — the narrow-width fallback. Single-space separated
// so it stays readable even where whitespace collapses.
function recordLine(row, style) {
  return paint(style, `turn ${row.turn} · in ${group(row.input)} · out ${group(row.output)} · cache ${group(row.cacheRead)} · total ${group(row.total)}`);
}

// renderCostReport(data, width, opts) -> lines[]. `data` is sessionCost()
// output; opts.maxTurnRows (default 12) caps per-turn rows so the report
// fits short terminals. Wide terminals get the ruled mono table (warm
// painters: accent header, dim rules, amber free-tier note); narrow
// terminals degrade to compact record lines. Deterministic: same input
// always renders byte-identically.
function renderCostReport(data, width, opts) {
  const report = data && typeof data === 'object' && !Array.isArray(data)
    ? data
    : sessionCost(null);
  const w = Number.isFinite(Number(width)) && Number(width) > 0 ? Math.floor(Number(width)) : 80;
  const maxRows = Number.isSafeInteger(opts && opts.maxTurnRows) && opts.maxTurnRows >= 0
    ? opts.maxTurnRows
    : MAX_TURN_ROWS;
  const accent = theme.colors.accent;
  const dim = theme.colors.dim;
  const fg = theme.colors.fg;
  const bold = theme.bold;
  const yellow = theme.colors.yellow;
  const muted = theme.colors.muted;
  const lines = [];
  const allRows = report.perTurn || [];
  const rows = maxRows > 0 ? allRows.slice(-maxRows) : [];
  const trimmed = allRows.length - rows.length;

  if (report.total <= 0) {
    lines.push(paint(muted, 'no token use recorded yet this session'));
    lines.push(paint(yellow, 'free tier — $0.00 spent · limits are token-rate, not dollar'));
    return lines;
  }

  const canTable = w >= 46;
  if (canTable) {
    const turnLabel = (row) => (row.all ? 'all' : String(row.turn));
    const cells = rows.map((row) => ({
      turn: turnLabel(row),
      input: group(row.input),
      output: group(row.output),
      cacheRead: group(row.cacheRead),
      total: group(row.total),
    }));
    cells.push({
      turn: 'all',
      input: group(report.input),
      output: group(report.output),
      cacheRead: group(report.cacheRead),
      total: group(report.total),
      all: true,
    });
    const widths = {
      turn: Math.max('TURN'.length, ...cells.map((cell) => cell.turn.length)),
      input: Math.max('IN'.length, ...cells.map((cell) => cell.input.length)),
      output: Math.max('OUT'.length, ...cells.map((cell) => cell.output.length)),
      cacheRead: Math.max('CACHE READ'.length, ...cells.map((cell) => cell.cacheRead.length)),
      total: Math.max('TOTAL'.length, ...cells.map((cell) => cell.total.length)),
    };
    const sep = paint(dim, ' │ ');
    const tableWidth = widths.turn + 3 + widths.input + 3 + widths.output + 3 + widths.cacheRead + 3 + widths.total;

    const tableRow = (cell, style) => [
      padRight(cell.turn, widths.turn),
      padLeft(cell.input, widths.input),
      padLeft(cell.output, widths.output),
      padLeft(cell.cacheRead, widths.cacheRead),
      padLeft(cell.total, widths.total),
    ].map((text) => paint(style, text)).join(sep);

    lines.push(tableRow({
      turn: 'TURN', input: 'IN', output: 'OUT', cacheRead: 'CACHE READ', total: 'TOTAL',
    }, accent));
    const rule = {
      turn: '─'.repeat(widths.turn),
      input: '─'.repeat(widths.input),
      output: '─'.repeat(widths.output),
      cacheRead: '─'.repeat(widths.cacheRead),
      total: '─'.repeat(widths.total),
    };
    lines.push(paint(dim, [
      rule.turn, rule.input, rule.output, rule.cacheRead, rule.total,
    ].join('─┼─')));
    for (const cell of cells.slice(0, -1)) lines.push(tableRow(cell, fg));
    lines.push(tableRow(cells[cells.length - 1], (text) => paint(bold, paint(accent, text))));
    if (trimmed > 0) lines.push(paint(dim, `… ${trimmed} earlier turn${trimmed === 1 ? '' : 's'}`));
    lines.push('');
  } else {
    for (const row of rows) lines.push(recordLine(row, fg));
    lines.push(paint((text) => paint(bold, paint(accent, text)), `all · in ${group(report.input)} · out ${group(report.output)} · cache ${group(report.cacheRead)} · total ${group(report.total)}`));
    if (trimmed > 0) lines.push(paint(dim, `… ${trimmed} earlier turn${trimmed === 1 ? '' : 's'}`));
    lines.push('');
  }
  lines.push(paint(yellow, 'free tier — $0.00 spent · limits are token-rate, not dollar'));
  return lines;
}

module.exports = { sessionCost, renderCostReport, estimateCostUsd, priceFor };
