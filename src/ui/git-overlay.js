'use strict';

// interactive /git floating overlay — live dirty/staged files, syntax-highlighted diffs,
// one-key staging (Space), commit input (c), and branch checkout (b)
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { visibleWidth, clip } = require('../ansi');
const { annotateDiffLines, formatDiffRow, langFromTitle, countDiffStats } = require('./transcript');
const {
  isNoColor,
  isAsciiMode,
  renderModalTopBorder,
  formatScrolledInputValue,
  createSurfaceRowFormatter,
  computeScrollbarThumb,
  renderDiffStatPill,
} = require('./rich-widgets');

function paint(open, close, text) {
  if (isNoColor()) return String(text == null ? '' : text);
  return `${open}${String(text == null ? '' : text)}${close}`;
}

function runGit(cwd, args) {
  return execFileSync('git', args, { cwd: cwd || process.cwd(), encoding: 'utf8', timeout: 3000, maxBuffer: 512 * 1024 });
}

// query current branch and staged/unstaged/untracked paths cleanly
function probeGitChanges(cwd = process.cwd()) {
  try {
    const branch = runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).trim() || 'HEAD';
    const raw = runGit(cwd, ['status', '--porcelain=v1', '-uall']);
    const items = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line || line.length < 4) continue;
      const xy = line.slice(0, 2);
      const rawPath = line.slice(3).trim();
      const filePath = rawPath.includes(' -> ') ? rawPath.split(' -> ').pop().trim() : rawPath;
      const x = xy[0];
      const y = xy[1];
      const untracked = xy === '??';
      const staged = !untracked && x !== ' ' && x !== '?';
      const unstaged = untracked || (y !== ' ' && y !== '?');
      items.push({ path: filePath, xy, staged, unstaged, untracked });
    }
    return { isRepo: true, branch, items };
  } catch (_) {
    return { isRepo: false, branch: 'no-git', items: [] };
  }
}

// load unified diff (staged, unstaged, or synthetic added diff for untracked files)
function loadGitFileDiff(cwd, item) {
  if (!item || !item.path) return [];
  try {
    if (item.untracked) {
      const full = path.resolve(cwd || process.cwd(), item.path);
      const text = fs.readFileSync(full, 'utf8');
      return ['@@ -0,0 +1,1 @@', ...text.split(/\r?\n/).slice(0, 60).map((l) => `+${l}`)];
    }
    let diffText = '';
    if (item.unstaged) diffText = runGit(cwd, ['diff', '--', item.path]);
    if (!diffText.trim() && item.staged) diffText = runGit(cwd, ['diff', '--cached', '--', item.path]);
    return diffText ? diffText.replace(/\r?\n$/, '').split('\n') : [];
  } catch (_) {
    return [];
  }
}

function toggleStageFile(cwd, item) {
  if (!item || !item.path) return { ok: false, error: 'No file selected' };
  try {
    if (item.staged && !item.unstaged) {
      runGit(cwd, ['reset', 'HEAD', '--', item.path]);
      return { ok: true, action: 'unstaged', path: item.path };
    }
    runGit(cwd, ['add', '--', item.path]);
    return { ok: true, action: 'staged', path: item.path };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

function runGitCommit(cwd, message) {
  const msg = String(message || '').trim();
  if (!msg) return { ok: false, error: 'Commit message cannot be empty' };
  try {
    const out = runGit(cwd, ['commit', '-m', msg]).trim();
    return { ok: true, output: out };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

function listGitBranches(cwd = process.cwd()) {
  try {
    return runGit(cwd, ['branch', '--format=%(refname:short)'])
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  } catch (_) {
    return [];
  }
}

function checkoutGitBranch(cwd, branch) {
  const target = String(branch || '').trim();
  if (!target) return { ok: false, error: 'No branch selected' };
  try {
    runGit(cwd, ['checkout', target]);
    return { ok: true, branch: target };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

// build centered floating /git modal (files + diff preview, commit input, or branch list)
function renderGitOverlay(termW, termH, state = {}) {
  const w = Math.max(48, Math.floor(Number(termW) || 80));
  const h = Math.max(16, Math.floor(Number(termH) || 24));
  const boxW = Math.min(92, Math.max(48, w - 6));
  const inner = boxW - 4;
  const ascii = isAsciiMode();
  const noColor = isNoColor();
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };

  const border = (s) => paint('\x1b[38;5;141m', '\x1b[39m', s);
  const { wrapBg: bgWrap, fillRow } = createSurfaceRowFormatter({
    inner,
    borderChar: b.v,
    borderPaint: border,
    surfaceBg: '\x1b[48;5;235m',
    noColor,
  });

  const sep = ascii ? '|' : '·';
  const chev = ascii ? '> ' : '› ';
  const mode = state.mode || 'files';
  const branch = String(state.branch || 'HEAD');
  const items = Array.isArray(state.items) ? state.items : [];
  const branches = Array.isArray(state.branches) ? state.branches : [];
  const sel = mode === 'branch'
    ? (branches.length ? Math.max(0, Math.min(branches.length - 1, Number(state.branchSel) || 0)) : 0)
    : (items.length ? Math.max(0, Math.min(items.length - 1, Number(state.selection) || 0)) : 0);

  const title = ` Git ${sep} ${branch} (${items.length} change${items.length === 1 ? '' : 's'}) `;
  const lines = [
    bgWrap(renderModalTopBorder(boxW, b, title, border, (t) => paint('\x1b[1;38;5;255m', '\x1b[22;39m', t))),
  ];
  const rowOffsets = [];

  const thumbChar = ascii ? '#' : '┃';
  if (!state.isRepo) {
    lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', 'Not inside a Git repository.')));
  } else if (mode === 'branch') {
    const brCap = Math.max(4, h - 10);
    const startB = branches.length > brCap
      ? Math.min(Math.max(0, sel - Math.floor(brCap / 2)), branches.length - brCap)
      : 0;
    const slice = branches.slice(startB, startB + brCap);
    const sbB = computeScrollbarThumb(branches.length, slice.length, startB, slice.length);
    const brRange = branches.length > brCap ? ` (${startB + 1}-${startB + slice.length}/${branches.length})` : '';
    lines.push(fillRow(paint('\x1b[38;5;209m', '\x1b[39m', `Switch branch${brRange} (Enter checkout ${sep} Esc back):`)));
    for (let i = 0; i < slice.length; i += 1) {
      const idx = startB + i;
      const br = slice[i];
      const mark = br === branch ? (ascii ? '* ' : '● ') : '  ';
      const prefix = idx === sel ? chev : '  ';
      const inThumb = sbB.scrollable && i >= sbB.thumbStart && i < sbB.thumbStart + sbB.thumbSize;
      rowOffsets.push({ kind: 'branch', index: idx, rowOffset: lines.length });
      lines.push(fillRow(paint(idx === sel ? '\x1b[1;38;5;255m' : '\x1b[38;5;252m', '\x1b[22;39m', `${prefix}${mark}${br}`), idx === sel ? '\x1b[48;5;238m' : null, inThumb ? thumbChar : null));
    }
  } else {
    const fileCap = Math.max(3, Math.min(6, items.length || 1));
    if (!items.length) {
      lines.push(fillRow(paint('\x1b[38;5;114m', '\x1b[39m', `${ascii ? '+' : '✓'} Working tree clean`)));
    } else {
      const startF = items.length > fileCap ? Math.min(Math.max(0, sel - Math.floor(fileCap / 2)), items.length - fileCap) : 0;
      const endF = Math.min(items.length, startF + fileCap);
      const sbF = computeScrollbarThumb(items.length, endF - startF, startF, endF - startF);
      for (let i = startF; i < endF; i += 1) {
        const it = items[i];
        const tag = it.staged && !it.unstaged ? paint('\x1b[38;5;114m', '\x1b[39m', `${ascii ? '+' : '✓'} staged`)
          : it.staged ? paint('\x1b[38;5;221m', '\x1b[39m', `${ascii ? '~' : '◐'} partial`)
            : it.untracked ? paint('\x1b[38;5;75m', '\x1b[39m', '? untracked')
              : paint('\x1b[38;5;209m', '\x1b[39m', `${ascii ? '*' : '●'} modified`);
        const label = `${i === sel ? chev : '  '}${clip(it.path, Math.max(12, inner - 16))}`;
        const gap = ' '.repeat(Math.max(1, inner - visibleWidth(label) - visibleWidth(tag)));
        const rowRel = i - startF;
        const inThumb = sbF.scrollable && rowRel >= sbF.thumbStart && rowRel < sbF.thumbStart + sbF.thumbSize;
        rowOffsets.push({ kind: 'file', index: i, rowOffset: lines.length });
        lines.push(fillRow(paint(i === sel ? '\x1b[1;38;5;255m' : '\x1b[38;5;252m', '\x1b[22;39m', label) + gap + tag, i === sel ? '\x1b[48;5;238m' : null, inThumb ? thumbChar : null));
      }
      const curItem = items[sel];
      const rawDiff = Array.isArray(state.diffLines) ? state.diffLines : [];
      const diffRows = annotateDiffLines(rawDiff).filter((d) => d.kind !== 'meta');
      const dStats = countDiffStats(rawDiff);
      const statPill = (dStats.added + dStats.removed) > 0 ? ` ${renderDiffStatPill(dStats.added, dStats.removed, 5)} ` : '';
      const diffBudget = Math.max(3, Math.min(7, h - lines.length - 7));
      const divBudget = Math.max(8, inner - 5 - visibleWidth(statPill));
      const divLabel = `${b.h}${b.h} ${clip(curItem ? curItem.path : 'Diff', divBudget)} `;
      const trailDashes = Math.max(0, inner - visibleWidth(divLabel) - visibleWidth(statPill));
      const divRow = paint('\x1b[38;5;240m', '\x1b[39m', divLabel) + statPill + paint('\x1b[38;5;240m', '\x1b[39m', b.h.repeat(trailDashes));
      lines.push(fillRow(divRow));
      const lang = langFromTitle(curItem ? curItem.path : '');
      for (const dr of diffRows.slice(0, diffBudget)) {
        lines.push(fillRow(formatDiffRow(dr, inner, lang)));
      }
    }
    if (mode === 'commit') {
      const shownMsg = formatScrolledInputValue(state.commitMsg || '', Math.max(4, inner - 13));
      lines.push(fillRow(`${paint('\x1b[38;5;209m', '\x1b[39m', 'Commit msg: ')}${paint('\x1b[38;5;255m', '\x1b[39m', shownMsg)}${paint('\x1b[7m', '\x1b[27m', ' ')}`));
    }
  }

  if (state.notice) lines.push(fillRow(paint('\x1b[38;5;221m', '\x1b[39m', clip(state.notice, inner))));
  const arrows = ascii ? '^/v' : '↑/↓';
  const foot = mode === 'commit'
    ? `Enter commit ${sep} Esc back`
    : mode === 'branch'
      ? `${arrows} choose ${sep} Enter checkout ${sep} Esc back`
      : `Space stage/unstage ${sep} c commit ${sep} b branch ${sep} ${arrows}/Click ${sep} Esc close`;
  lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', foot)));
  lines.push(bgWrap(border(`${b.bl}${b.h.repeat(Math.max(1, boxW - 2))}${b.br}`)));

  const startY = Math.max(1, Math.min(Math.max(1, h - lines.length - 1), Math.floor((h - lines.length) / 2)));
  const startX = Math.max(0, Math.floor((w - boxW) / 2));
  const regions = rowOffsets.map((r) => ({
    kind: r.kind,
    index: r.index,
    y: startY + r.rowOffset + 1,
    x1: startX + 1,
    x2: startX + boxW,
  }));
  return { startX, startY, width: boxW, lines, regions };
}

module.exports = {
  probeGitChanges,
  loadGitFileDiff,
  toggleStageFile,
  runGitCommit,
  listGitBranches,
  checkoutGitBranch,
  renderGitOverlay,
};
