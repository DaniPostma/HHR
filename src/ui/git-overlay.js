'use strict';

// interactive /git floating overlay — live dirty/staged files, syntax-highlighted diffs,
// one-key staging (Space), commit input (c), and branch checkout (b)
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { visibleWidth, clip } = require('../ansi');
const { annotateDiffLines, formatDiffRow, langFromTitle } = require('./transcript');

function paint(open, close, text) {
  if (process.env.NO_COLOR) return String(text == null ? '' : text);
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
  const ascii = process.env.HHR_ASCII === '1';
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };

  const bgWrap = (txt) => (process.env.NO_COLOR ? txt : `\x1b[48;5;235m${txt}\x1b[49m`);
  const border = (s) => paint('\x1b[38;5;141m', '\x1b[39m', s);
  const fillRow = (content, rowBg = null) => {
    const body = visibleWidth(content) > inner ? clip(content, inner) : `${content}${' '.repeat(Math.max(0, inner - visibleWidth(content)))}`;
    if (rowBg && !process.env.NO_COLOR) return `${border(b.v)} ${rowBg}${body}\x1b[39;48;5;235m ${border(b.v)}`;
    return bgWrap(`${border(b.v)} ${body} ${border(b.v)}`);
  };

  const mode = state.mode || 'files';
  const branch = String(state.branch || 'HEAD');
  const items = Array.isArray(state.items) ? state.items : [];
  const branches = Array.isArray(state.branches) ? state.branches : [];
  const sel = mode === 'branch'
    ? (branches.length ? Math.max(0, Math.min(branches.length - 1, Number(state.branchSel) || 0)) : 0)
    : (items.length ? Math.max(0, Math.min(items.length - 1, Number(state.selection) || 0)) : 0);

  const title = ` Git · ${branch} (${items.length} change${items.length === 1 ? '' : 's'}) `;
  const topDashes = Math.max(1, boxW - 2 - visibleWidth(title));
  const lines = [
    bgWrap(border(`${b.tl}${b.h}`) + paint('\x1b[1;38;5;255m', '\x1b[22;39m', clip(title, boxW - 4)) + border(`${b.h.repeat(Math.max(0, topDashes - 1))}${b.tr}`)),
  ];
  const rowOffsets = [];

  if (!state.isRepo) {
    lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', 'Not inside a Git repository.')));
  } else if (mode === 'branch') {
    lines.push(fillRow(paint('\x1b[38;5;209m', '\x1b[39m', 'Switch branch (Enter checkout · Esc back):')));
    const slice = branches.slice(0, Math.max(4, h - 10));
    for (let i = 0; i < slice.length; i += 1) {
      const br = slice[i];
      const mark = br === branch ? '● ' : '  ';
      const prefix = i === sel ? '› ' : '  ';
      rowOffsets.push({ kind: 'branch', index: i, rowOffset: lines.length });
      lines.push(fillRow(paint(i === sel ? '\x1b[1;38;5;255m' : '\x1b[38;5;252m', '\x1b[22;39m', `${prefix}${mark}${br}`), i === sel ? '\x1b[48;5;238m' : null));
    }
  } else {
    const fileCap = Math.max(3, Math.min(6, items.length || 1));
    if (!items.length) {
      lines.push(fillRow(paint('\x1b[38;5;114m', '\x1b[39m', '✓ Working tree clean')));
    } else {
      const startF = items.length > fileCap ? Math.min(Math.max(0, sel - Math.floor(fileCap / 2)), items.length - fileCap) : 0;
      for (let i = startF; i < Math.min(items.length, startF + fileCap); i += 1) {
        const it = items[i];
        const tag = it.staged && !it.unstaged ? paint('\x1b[38;5;114m', '\x1b[39m', '✓ staged')
          : it.staged ? paint('\x1b[38;5;221m', '\x1b[39m', '◐ partial')
            : it.untracked ? paint('\x1b[38;5;75m', '\x1b[39m', '? untracked')
              : paint('\x1b[38;5;209m', '\x1b[39m', '● modified');
        const label = `${i === sel ? '› ' : '  '}${clip(it.path, Math.max(12, inner - 16))}`;
        const gap = ' '.repeat(Math.max(1, inner - visibleWidth(label) - visibleWidth(tag)));
        rowOffsets.push({ kind: 'file', index: i, rowOffset: lines.length });
        lines.push(fillRow(paint(i === sel ? '\x1b[1;38;5;255m' : '\x1b[38;5;252m', '\x1b[22;39m', label) + gap + tag, i === sel ? '\x1b[48;5;238m' : null));
      }
      const curItem = items[sel];
      const diffRows = annotateDiffLines(Array.isArray(state.diffLines) ? state.diffLines : []).filter((d) => d.kind !== 'meta');
      const diffBudget = Math.max(3, Math.min(7, h - lines.length - 7));
      lines.push(fillRow(paint('\x1b[38;5;240m', '\x1b[39m', `── ${clip(curItem ? curItem.path : 'Diff', Math.max(8, inner - 4))} `.padEnd(inner, ascii ? '-' : '─'))));
      const lang = langFromTitle(curItem ? curItem.path : '');
      for (const dr of diffRows.slice(0, diffBudget)) {
        lines.push(fillRow(formatDiffRow(dr, inner, lang)));
      }
    }
    if (mode === 'commit') {
      lines.push(fillRow(`${paint('\x1b[38;5;209m', '\x1b[39m', 'Commit msg: ')}${paint('\x1b[38;5;255m', '\x1b[39m', state.commitMsg || '')}${paint('\x1b[7m', '\x1b[27m', ' ')}`));
    }
  }

  if (state.notice) lines.push(fillRow(paint('\x1b[38;5;221m', '\x1b[39m', clip(state.notice, inner))));
  const foot = mode === 'commit'
    ? 'Enter commit · Esc back'
    : mode === 'branch'
      ? '↑/↓ choose · Enter checkout · Esc back'
      : 'Space stage/unstage · c commit · b branch · ↑/↓/Click · Esc close';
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
