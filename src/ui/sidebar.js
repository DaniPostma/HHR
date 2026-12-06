'use strict';

// scrollable high-density telemetry sidebar — fixed outer borders, right-rail scrollbar,
// zero 2-cell emojis, fg-only ANSI resets so parent surface bg never bleeds grey
const os = require('node:os');
const path = require('node:path');
const { visibleWidth, stripAnsi, clip, padRight } = require('../ansi');
const { isNoColor, isAsciiMode, clipPreserveSurface } = require('./rich-widgets');
// border glyph presets — rounded default, ascii when HHR_ASCII=1
const BORDER_SETS = {
  rounded: { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', bar: '┃', thumb: '┃', mark: '▎', up: '↑', down: '↓' },
  ascii: { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', bar: '#', thumb: '#', mark: '|', up: '^', down: 'v' },
};

// fg/attr-only ANSI wrappers — never emit \x1b[0m or surface bg leaks to terminal grey
function styleFn(code, reset = '\x1b[39m') {
  return (text) => {
    if (isNoColor()) return String(text == null ? '' : text);
    return `\x1b[${code}m${String(text == null ? '' : text)}${reset}`;
  };
}

// HHR warm/violet/slate palette tokens without needing chalk at startup
const paint = {
  border: styleFn('38;5;240', '\x1b[39m'),
  accent: styleFn('38;5;209', '\x1b[39m'),
  violet: styleFn('38;5;141', '\x1b[39m'),
  ok: styleFn('38;5;114', '\x1b[39m'),
  warn: styleFn('38;5;221', '\x1b[39m'),
  bad: styleFn('38;5;203', '\x1b[39m'),
  fg: styleFn('38;5;252', '\x1b[39m'),
  dim: styleFn('2', '\x1b[22m'),
  bold: styleFn('1', '\x1b[22m'),
};

// scrub control bytes and newlines so one weird title never breaks sidebar frame math
function cleanText(value) {
  return stripAnsi(String(value == null ? '' : value))
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// compact token formatter (3.5k, 128k, 1.2M)
function formatCompactTokens(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '0';
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.floor(n));
}

// word wrapper bounded strictly by visibleWidth
function wrapPlainLines(text, maxCols) {
  const limit = Math.max(1, Math.floor(maxCols));
  const raw = cleanText(text);
  if (!raw) return [];
  const words = raw.split(' ');
  const out = [];
  let line = '';
  // pack words greedily without overflowing maxCols
  for (const word of words) {
    if (!line) {
      line = visibleWidth(word) <= limit ? word : clip(word, limit);
      continue;
    }
    if (visibleWidth(`${line} ${word}`) <= limit) {
      line = `${line} ${word}`;
    } else {
      out.push(line);
      line = visibleWidth(word) <= limit ? word : clip(word, limit);
    }
  }
  if (line) out.push(line);
  return out;
}

// relative age string for active session header
function formatRelAge(startedAt, nowMs) {
  if (!startedAt) return 'now';
  const d = startedAt instanceof Date ? startedAt : new Date(startedAt);
  if (Number.isNaN(d.getTime())) return 'now';
  const diffSec = Math.max(0, Math.floor((nowMs - d.getTime()) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m`;
  return `${Math.floor(hrs / 24)}d ago`;
}

// █░ context-window bar + pct + used/limit label guaranteed to stay inside innerWidth
function formatTokenBarRow(usedTokens, limitTokens, innerWidth) {
  const used = Math.max(0, Number(usedTokens) || 0);
  const limit = Math.max(1, Number(limitTokens) || 128000);
  const ratio = Math.max(0, Math.min(1, used / limit));
  const pct = Math.round(ratio * 100);
  const ascii = isAsciiMode();
  const label = `${pct}% ${ascii ? '|' : '·'} ${formatCompactTokens(used)}/${formatCompactTokens(limit)}`;

  // color thresholds: <60% violet, 60-85% warn, >=85% bad
  const fillPainter = ratio >= 0.85 ? paint.bad : ratio >= 0.6 ? paint.warn : paint.violet;

  // drop bar before dropping numbers on narrow columns — keep pct colored as fallback signal
  const barBudget = innerWidth - visibleWidth(label) - 1;
  if (barBudget < 4) return fillPainter(clip(label, innerWidth));

  const filled = Math.round(ratio * barBudget);
  const empty = Math.max(0, barBudget - filled);
  const fillChar = ascii ? '#' : '█';
  const emptyChar = ascii ? '-' : '░';
  return `${fillPainter(fillChar.repeat(filled))}${paint.dim(emptyChar.repeat(empty))} ${paint.dim(label)}`;
}

// shorten home path to ~ so cwd stays readable inside narrow panels
function formatShortCwd(cwdPath) {
  const raw = String(cwdPath || process.cwd());
  const home = os.homedir();
  if (raw === home) return '~';
  if (raw.startsWith(home + path.sep)) return `~${raw.slice(home.length)}`;
  return raw;
}

// wrap one content line inside exact `│ <padded> │` (or scrollbar thumb `┃` when scrollable)
function frameBoxRow(innerText, outerWidth, borderSet, rightWallGlyph = null) {
  const total = Math.max(6, Math.floor(outerWidth));
  const innerWidth = total - 4;
  const clipped = clipPreserveSurface(String(innerText == null ? '' : innerText), innerWidth);
  const padded = padRight(clipped, innerWidth);
  const rightWall = rightWallGlyph === borderSet.thumb
    ? paint.accent(borderSet.thumb)
    : paint.border(rightWallGlyph || borderSet.v);
  return `${paint.border(borderSet.v)} ${padded} ${rightWall}`;
}

// consistent `┃ SECTION ──────` divider spanning exact innerWidth
function buildSectionHeader(label, innerWidth, borderSet) {
  const title = cleanText(label).toUpperCase();
  const prefix = `${paint.accent(borderSet.bar)} ${paint.bold(paint.fg(title))} `;
  const prefixCols = visibleWidth(prefix);
  const ruleCols = Math.max(0, innerWidth - prefixCols);
  const rule = ruleCols > 0 ? paint.dim(borderSet.h.repeat(ruleCols)) : '';
  return prefix + rule;
}

// single-width glyph + label + value row clipped safely to innerWidth
function buildFieldRow(glyph, glyphPainter, label, value, valuePainter, innerWidth) {
  const emptyDash = isAsciiMode() ? '-' : '—';
  const safeVal = cleanText(value) || emptyDash;
  const left = `${glyphPainter(glyph)} ${paint.dim(label + ':')} `;
  const avail = Math.max(1, innerWidth - visibleWidth(left));
  return left + valuePainter(clip(safeVal, avail));
}

// build top border with [Ctrl+B] + optional ↑ scroll hint when scrolled down
function buildTopBorder(outer, borderSet, canScrollUp) {
  const innerSpan = Math.max(4, outer - 2);
  const hint = canScrollUp ? `${borderSet.up} [Ctrl+B]` : '[Ctrl+B]';
  if (innerSpan >= hint.length + 6) {
    const dashLen = innerSpan - hint.length - 2;
    return paint.border(borderSet.tl + borderSet.h.repeat(dashLen) + ' ')
      + (canScrollUp ? paint.accent(`${borderSet.up} `) + paint.dim('[Ctrl+B]') : paint.dim('[Ctrl+B]'))
      + paint.border(' ' + borderSet.tr);
  }
  return paint.border(borderSet.tl + borderSet.h.repeat(innerSpan) + borderSet.tr);
}

// build bottom border with optional down-scroll indicator (ascii-safe via borderSet.down)
function buildBottomBorder(outer, borderSet, canScrollDown) {
  const innerSpan = Math.max(4, outer - 2);
  const hint = canScrollDown ? `${borderSet.down} scroll` : '';
  if (hint && innerSpan >= hint.length + 6) {
    const dashLen = innerSpan - hint.length - 2;
    return paint.border(borderSet.bl + borderSet.h.repeat(dashLen) + ' ')
      + paint.accent(hint)
      + paint.border(' ' + borderSet.br);
  }
  return paint.border(borderSet.bl + borderSet.h.repeat(innerSpan) + borderSet.br);
}

// build full scrollable telemetry rows and slice to viewport with right-rail scrollbar
function renderSidebar(width, options = {}) {
  const outer = Math.max(12, Math.floor(Number(width) || 32));
  const ascii = isAsciiMode();
  const borderSet = ascii ? BORDER_SETS.ascii : BORDER_SETS.rounded;
  const glyphs = ascii
    ? { dot: '*', diamond: '+', tri: '>', horizon: '*', ok: '+', bad: 'x', skip: '>', pending: 'o', bullet: '-', dash: '-', sep: '|' }
    : { dot: '●', diamond: '◆', tri: '▸', horizon: '◈', ok: '✓', bad: '✗', skip: '↷', pending: '○', bullet: '·', dash: '—', sep: '·' };
  const collapsed = Boolean(options.collapsed);
  const nowMs = Date.now();

  // collapsed rail mode — honors requested width (min 4 cells) instead of full panel width
  if (collapsed) {
    const reqW = Math.floor(Number(width));
    const railWidth = Math.max(4, Number.isFinite(reqW) && reqW > 0 ? reqW : 4);
    const initial = Array.from(cleanText(options.sessionTitle || 'H'))[0] || 'H';
    const rail = [
      padRight(paint.border(borderSet.v), railWidth),
      padRight(paint.accent(ascii ? '>' : '▸'), railWidth),
      padRight(paint.bold(paint.accent(initial.toUpperCase())), railWidth),
      padRight(paint.border(borderSet.v), railWidth),
    ];
    rail.lines = rail;
    rail.maxScroll = 0;
    rail.contentHeight = rail.length;
    rail.scrollOffset = 0;
    return rail;
  }

  const innerWidth = Math.max(4, outer - 4);
  const contentRows = [];

  // 1. SESSION
  contentRows.push(buildSectionHeader('SESSION', innerWidth, borderSet));
  const titleLines = wrapPlainLines(options.sessionTitle || 'New session', Math.max(1, innerWidth - 2));
  for (const tl of (titleLines.length ? titleLines.slice(0, 2) : ['New session'])) {
    contentRows.push(`${paint.accent(borderSet.mark)} ${paint.bold(paint.fg(tl))}`);
  }
  const msgCount = Math.max(0, Math.floor(Number(options.messageCount) || 0));
  const msgBreak = options.messageBreakdown && typeof options.messageBreakdown === 'object'
    ? `u:${options.messageBreakdown.user || 0} a:${options.messageBreakdown.assistant || 0} t:${options.messageBreakdown.tool || 0}`
    : `${msgCount} msgs`;
  const ageText = formatRelAge(options.startedAt, nowMs);
  contentRows.push(paint.dim(`${ageText} ${glyphs.sep} ${msgBreak}`));
  if (options.lastMessage) {
    const prevLines = wrapPlainLines(options.lastMessage, innerWidth).slice(0, 1);
    for (const pl of prevLines) contentRows.push(paint.dim(pl));
  }
  contentRows.push('');

  // 2. MODEL & THROUGHPUT
  const usage = options.usage && typeof options.usage === 'object' ? options.usage : {};
  const modelName = cleanText(options.model || 'default');
  const providerName = cleanText(options.provider || (Array.isArray(options.gateways) ? options.gateways[0] : '') || 'Kilo Code');
  const tpsValid = Number.isFinite(Number(usage.tokensPerSec)) && Number(usage.tokensPerSec) > 0;
  const tpsText = tpsValid ? `${Number(usage.tokensPerSec).toFixed(1)} t/s` : 'idle';
  const ttftRaw = Number(usage.ttftMs != null ? usage.ttftMs : options.ttftMs);
  const ttftMs = Number.isFinite(ttftRaw) && ttftRaw > 0 ? `${Math.round(ttftRaw)}ms` : glyphs.dash;
  const gwStatus = options.thinking ? 'active' : 'ready';
  const accessMode = cleanText(options.permissionMode || 'auto');

  contentRows.push(buildSectionHeader('MODEL', innerWidth, borderSet));
  contentRows.push(buildFieldRow(glyphs.dot, options.thinking ? paint.warn : paint.ok, 'Gateway', `${providerName} (${gwStatus})`, paint.fg, innerWidth));
  contentRows.push(buildFieldRow(glyphs.diamond, paint.violet, 'Model', modelName, paint.violet, innerWidth));
  contentRows.push(buildFieldRow(glyphs.tri, tpsValid ? paint.ok : paint.dim, 'Speed', `${tpsText} ${glyphs.sep} TTFT ${ttftMs}`, tpsValid ? paint.ok : paint.dim, innerWidth));
  contentRows.push(buildFieldRow(glyphs.dot, accessMode === 'full-access' ? paint.bad : paint.ok, 'Access', accessMode, paint.fg, innerWidth));
  contentRows.push('');

  // 3. TOKENS & CACHE
  const inTok = Math.max(0, Number(usage.inputTokens) || 0);
  const outTok = Math.max(0, Number(usage.outputTokens) || 0);
  const cacheReadTok = Math.max(0, Number(usage.cacheReadTokens) || 0);
  const cacheWriteTok = Math.max(0, Number(usage.cacheWriteTokens) || 0);
  const cacheHitPct = inTok > 0 ? Math.min(100, Math.round((cacheReadTok / inTok) * 100)) : 0;
  const costNum = Number(usage.costUsd);
  // Never infer "free route" from a zero/missing dollar amount: a paid model
  // with no priced tokens yet is still paid. Only an explicit freeRoute===true
  // (resolved from the curated catalog / pricing table in app.js) may claim it.
  const costIsFree = usage.freeRoute === true;
  const hasCost = Number.isFinite(costNum) && costNum > 0;
  const estCost = Number.isFinite(costNum) ? `$${costNum.toFixed(3)}` : '$0.000';
  const contextLimit = Math.max(1024, Number(usage.contextLimit || options.contextLimit) || 128000);
  // prefer latest-round contextTokens for window bar so multi-round sessions don't show cumulative 100%
  const contextTok = Number.isFinite(Number(usage.contextTokens)) && Number(usage.contextTokens) > 0
    ? Number(usage.contextTokens)
    : (inTok + outTok);

  contentRows.push(buildSectionHeader('TOKENS & CACHE', innerWidth, borderSet));
  contentRows.push(buildFieldRow(glyphs.tri, paint.fg, 'In / Out', `${formatCompactTokens(inTok)} / ${formatCompactTokens(outTok)}`, paint.fg, innerWidth));
  contentRows.push(buildFieldRow(glyphs.tri, cacheReadTok > 0 ? paint.ok : paint.dim, 'Cache R/W', `${formatCompactTokens(cacheReadTok)} (${cacheHitPct}%) / ${formatCompactTokens(cacheWriteTok)}`, paint.dim, innerWidth));
  contentRows.push(buildFieldRow(glyphs.tri, hasCost ? paint.warn : paint.ok, 'Cost', hasCost ? estCost : (costIsFree ? `${estCost} (free route)` : estCost), hasCost ? paint.warn : paint.ok, innerWidth));
  contentRows.push(formatTokenBarRow(contextTok, contextLimit, innerWidth));
  contentRows.push('');

  // 4. ACTIVE TOOLS & FILES (or WORKFLOW when active)
  const wf = options.workflow && typeof options.workflow === 'object' ? options.workflow : null;
  let workflowStartIdx = null;
  let workflowEndIdx = null;
  if (wf && Array.isArray(wf.steps) && wf.steps.length > 0) {
    workflowStartIdx = contentRows.length;
    contentRows.push(buildSectionHeader('WORKFLOW', innerWidth, borderSet));
    const totalSteps = wf.steps.length;
    const doneSteps = wf.steps.filter((s) => s && (s.status === 'done' || s.status === 'completed' || s.status === 'verified')).length;
    const failedSteps = wf.steps.filter((s) => s && (s.status === 'failed' || s.status === 'error')).length;
    const activeIdx = wf.steps.findIndex((s) => s && (s.status === 'active' || s.status === 'running'));
    const nextIdx = activeIdx >= 0 ? activeIdx : wf.steps.findIndex((s) => s && s.status !== 'done' && s.status !== 'skipped');
    const pausedWf = Boolean(options.workflowPaused || wf.paused || wf.status === 'paused');
    const pct = totalSteps ? Math.round((doneSteps / totalSteps) * 100) : 0;
    // mini-bar shrinks on narrow panels instead of overflowing; ascii-safe glyphs
    const barCells = innerWidth >= 20 ? 6 : innerWidth >= 14 ? 4 : 2;
    const fillCount = Math.round((pct / 100) * barCells);
    const miniBar = `${paint.ok((ascii ? '#' : '█').repeat(fillCount))}${paint.dim((ascii ? '-' : '░').repeat(Math.max(0, barCells - fillCount)))}`;
    const statusGlyph = failedSteps > 0 ? paint.bad(glyphs.bad) : pausedWf ? paint.warn(ascii ? '=' : '⏸') : (doneSteps === totalSteps ? paint.ok(glyphs.ok) : paint.accent(glyphs.dot));
    const statusLabel = pausedWf ? `Paused ${glyphs.sep} ${doneSteps}/${totalSteps}` : `${doneSteps}/${totalSteps} (${pct}%)`;
    const statusPrefix = `${statusGlyph} ${miniBar} `;
    contentRows.push(statusPrefix + clip(statusLabel, Math.max(1, innerWidth - visibleWidth(statusPrefix))));
    // Window 2 steps around the current active/pending step instead of locking to steps 1-2.
    const focus = nextIdx >= 0 ? nextIdx : Math.max(0, totalSteps - 1);
    const winStart = totalSteps <= 2 ? 0 : Math.min(Math.max(0, focus - 1), totalSteps - 2);
    for (const step of wf.steps.slice(winStart, winStart + 2)) {
      const sTitle = cleanText(step && step.title);
      if (!sTitle) continue;
      const st = String((step && step.status) || 'pending').toLowerCase();
      const g = (st === 'done' || st === 'completed' || st === 'verified') ? paint.ok(glyphs.ok)
        : (st === 'failed' || st === 'error') ? paint.bad(glyphs.bad)
        : (st === 'active' || st === 'running') ? paint.accent(glyphs.dot)
        : st === 'skipped' ? paint.dim(glyphs.skip)
        : paint.dim(glyphs.pending);
      contentRows.push(`${g} ${clip(sTitle, Math.max(1, innerWidth - 2))}`);
    }
    workflowEndIdx = contentRows.length - 1;
    contentRows.push('');
  }

  const modFiles = Array.isArray(options.modifiedFiles) ? options.modifiedFiles : [];
  const lastToolMs = Number.isFinite(Number(options.lastToolLatencyMs)) ? `${Math.round(Number(options.lastToolLatencyMs))}ms` : glyphs.dash;
  const lastToolName = cleanText(options.lastToolName || '');
  const lastToolDisplay = lastToolName ? `${lastToolName} ${glyphs.sep} ${lastToolMs}` : lastToolMs;
  contentRows.push(buildSectionHeader('ACTIVE TOOLS & FILES', innerWidth, borderSet));
  contentRows.push(buildFieldRow(glyphs.tri, paint.accent, 'Modified', modFiles.length ? `${modFiles.length} file(s)` : '0 files', paint.fg, innerWidth));
  const shownFiles = modFiles.length > 4 ? 3 : 4;
  for (const mf of modFiles.slice(0, shownFiles)) {
    contentRows.push(paint.dim(`  ${glyphs.bullet} ${clip(cleanText(path.basename(String(mf))), Math.max(1, innerWidth - 4))}`));
  }
  if (modFiles.length > 4) {
    contentRows.push(paint.dim(clip(`  ${glyphs.bullet} +${modFiles.length - shownFiles} more`, innerWidth)));
  }
  contentRows.push(buildFieldRow(glyphs.tri, lastToolName ? paint.ok : paint.dim, 'Last tool', lastToolDisplay, lastToolName ? paint.fg : paint.dim, innerWidth));
  contentRows.push('');

  // 5. WORKSPACE & SYSTEM (strictly single-width glyphs — zero 2-cell emojis)
  const git = options.git && typeof options.git === 'object' ? options.git : null;
  const branch = git && git.isRepo ? (git.branch || 'HEAD') : 'no-git';
  const dirtyText = git && git.isRepo ? (git.dirty ? `${git.totalChanged} dirty` : 'clean') : glyphs.dash;
  const aheadBehind = git && git.isRepo && (git.ahead || git.behind) ? ` +${git.ahead || 0}/-${git.behind || 0}` : '';
  const cwdLabel = formatShortCwd(options.cwd || process.cwd());
  const hhrVer = cleanText(options.hhrVersion || '3.5.4');
  const memUsage = process.memoryUsage();
  const fmtMb = (bytes) => Math.round(bytes / (1024 * 1024)).toLocaleString('en-US');
  const rssMb = fmtMb(memUsage.rss);
  const heapUsedMb = fmtMb(memUsage.heapUsed);
  const thinkingLevel = cleanText(options.thinkingLevel || 'hyper');

  contentRows.push(buildSectionHeader('WORKSPACE & SYSTEM', innerWidth, borderSet));
  const gitContentIndex = contentRows.length;
  contentRows.push(buildFieldRow(glyphs.tri, paint.accent, 'Git', `${branch}${aheadBehind} (${dirtyText})`, git && git.dirty ? paint.warn : paint.ok, innerWidth));
  contentRows.push(buildFieldRow(glyphs.tri, paint.dim, 'Cwd', cwdLabel, paint.dim, innerWidth));
  contentRows.push(buildFieldRow(glyphs.dot, paint.ok, 'HHR', `v${hhrVer} ${glyphs.sep} Node ${process.version}`, paint.fg, innerWidth));
  contentRows.push(buildFieldRow(glyphs.horizon, paint.accent, 'Horizon', `${thinkingLevel} reasoning`, paint.fg, innerWidth));
  contentRows.push(buildFieldRow(glyphs.tri, paint.dim, 'Memory', `${rssMb} MB RSS (${heapUsedMb}M heap)`, paint.dim, innerWidth));

  // clamp scrollOffset against available viewport height
  const contentHeight = contentRows.length;
  const targetH = Number.isFinite(Number(options.height)) && Number(options.height) > 0
    ? Math.max(4, Math.floor(Number(options.height)))
    : contentHeight + 2;
  const viewportRows = Math.max(1, targetH - 2);
  const maxScroll = Math.max(0, contentHeight - viewportRows);
  const scrollOffset = Math.max(0, Math.min(maxScroll, Math.floor(Number(options.scrollOffset) || 0)));

  // compute proportional scrollbar thumb geometry when content overflows viewport
  const scrollable = maxScroll > 0;
  const thumbSize = scrollable ? Math.min(viewportRows - 1, Math.max(1, Math.round((viewportRows / contentHeight) * viewportRows))) : 0;
  const thumbStart = scrollable ? Math.round((scrollOffset / maxScroll) * Math.max(0, viewportRows - thumbSize)) : 0;

  const lines = [];
  lines.push(buildTopBorder(outer, borderSet, scrollOffset > 0));
  for (let i = 0; i < viewportRows; i++) {
    const rowText = (scrollOffset + i < contentRows.length) ? contentRows[scrollOffset + i] : '';
    const inThumb = scrollable && i >= thumbStart && i < thumbStart + thumbSize;
    const rightWall = inThumb ? borderSet.thumb : borderSet.v;
    lines.push(frameBoxRow(rowText, outer, borderSet, rightWall));
  }
  lines.push(buildBottomBorder(outer, borderSet, scrollOffset < maxScroll));

  // attach metadata properties directly onto returned array so both array and destructuring callers work
  lines.lines = lines;
  lines.maxScroll = maxScroll;
  lines.contentHeight = contentHeight;
  lines.scrollOffset = scrollOffset;
  lines.gitViewportRow = (gitContentIndex >= scrollOffset && gitContentIndex < scrollOffset + viewportRows)
    ? (gitContentIndex - scrollOffset + 1)
    : null;
  lines.workflowViewportRange = (workflowStartIdx != null && workflowEndIdx != null
    && workflowEndIdx >= scrollOffset && workflowStartIdx < scrollOffset + viewportRows)
    ? {
        start: Math.max(1, workflowStartIdx - scrollOffset + 1),
        end: Math.min(viewportRows, workflowEndIdx - scrollOffset + 1),
      }
    : null;
  return lines;
}

module.exports = {
  BORDER_SETS,
  cleanText,
  formatCompactTokens,
  wrapPlainLines,
  formatRelAge,
  formatTokenBarRow,
  formatShortCwd,
  frameBoxRow,
  buildSectionHeader,
  buildFieldRow,
  buildTopBorder,
  buildBottomBorder,
  renderSidebar,
};
