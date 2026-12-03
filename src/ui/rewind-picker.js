'use strict';

// per-turn file checkpoint store & floating /rewind overlay for one-keystroke restore
const fs = require('node:fs');
const path = require('node:path');
const { visibleWidth, clip } = require('../ansi');
const { isNoColor, isAsciiMode, renderModalTopBorder, createSurfaceRowFormatter } = require('./rich-widgets');

function paint(open, close, text) {
  if (isNoColor()) return String(text == null ? '' : text);
  return `${open}${String(text == null ? '' : text)}${close}`;
}

// manage pre-edit file byte snapshots per turn so /rewind restores exact state
function createCheckpointStore(maxItems = 20) {
  const cap = Math.max(1, Math.floor(Number(maxItems) || 20));
  const checkpoints = [];
  let active = null;
  let seq = 0;

  function beginTurn(label = '') {
    seq += 1;
    active = {
      id: `cp-${seq}`,
      label: String(label || 'Turn edit').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Turn edit',
      ts: Date.now(),
      files: new Map(),
      recorded: false,
    };
    return active.id;
  }

  // capture original bytes once per file per turn before mutation overwrites them
  function snapshotFile(targetPath) {
    if (!active || !targetPath) return;
    const abs = path.resolve(String(targetPath));
    if (active.files.has(abs)) return;
    let entry;
    try {
      const content = fs.readFileSync(abs);
      entry = { path: abs, existed: true, content };
    } catch (_) {
      entry = { path: abs, existed: false, content: null };
    }
    active.files.set(abs, entry);
    if (!active.recorded) {
      active.recorded = true;
      checkpoints.unshift(active);
      if (checkpoints.length > cap) checkpoints.length = cap;
    }
  }

  function snapshotAction(action, cwd = process.cwd()) {
    if (!action || typeof action !== 'object') return;
    const name = String(action.name || '');
    if (!['write_file', 'edit_file', 'apply_patch', 'apply_multi'].includes(name)) return;
    const root = path.resolve(cwd || process.cwd());
    const args = action.args && typeof action.args === 'object' ? action.args : {};
    const rawPaths = [];
    if (args.path) rawPaths.push(args.path);
    if (action.target) rawPaths.push(action.target);
    if (name === 'apply_patch' && typeof args.patch === 'string') {
      for (const m of args.patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) {
        if (m && m[1]) rawPaths.push(m[1].trim());
      }
    }
    if (Array.isArray(args.edits)) {
      for (const e of args.edits) if (e && e.path) rawPaths.push(e.path);
    }
    for (const raw of rawPaths) {
      const abs = path.isAbsolute(String(raw)) ? path.resolve(String(raw)) : path.resolve(root, String(raw));
      snapshotFile(abs);
    }
  }

  function list() {
    return checkpoints.map((cp) => ({
      id: cp.id,
      label: cp.label,
      ts: cp.ts,
      files: Array.from(cp.files.keys()),
    }));
  }

  function restore(id, cwd = process.cwd()) {
    const idx = checkpoints.findIndex((cp) => cp.id === id);
    if (idx === -1) return { ok: false, restored: [], removed: [], errors: ['Checkpoint not found'] };
    const toUnwind = checkpoints.slice(0, idx + 1);
    const restored = [];
    const removed = [];
    const errors = [];
    const targetStates = new Map();
    for (let c = 0; c < toUnwind.length; c += 1) {
      for (const [abs, snap] of toUnwind[c].files.entries()) {
        targetStates.set(abs, snap);
      }
    }
    const root = path.resolve(cwd || process.cwd());
    for (const [abs, snap] of targetStates.entries()) {
      const rel = path.relative(root, abs) || path.basename(abs);
      try {
        if (snap.existed) {
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, snap.content);
          restored.push(rel);
        } else {
          if (fs.existsSync(abs)) fs.unlinkSync(abs);
          removed.push(rel);
        }
      } catch (err) {
        errors.push(`${rel}: ${err && err.message ? err.message : err}`);
      }
    }
    checkpoints.splice(0, idx + 1);
    return { ok: errors.length === 0, restored, removed, errors };
  }

  return { beginTurn, snapshotFile, snapshotAction, list, restore };
}

// build centered floating /rewind modal box + clickable row hitRegions
function renderRewindPickerOverlay(termW, termH, state = {}) {
  const w = Math.max(40, Math.floor(Number(termW) || 80));
  const h = Math.max(14, Math.floor(Number(termH) || 24));
  const boxW = Math.min(72, Math.max(44, w - 8));
  const inner = boxW - 4;
  const ascii = isAsciiMode();
  const noColor = isNoColor();
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };
  const allItems = Array.isArray(state.checkpoints) ? state.checkpoints.slice(0, 9) : [];
  const maxVisible = Math.max(3, Math.min(9, h - 5));
  const sel = allItems.length ? Math.max(0, Math.min(allItems.length - 1, Math.floor(Number(state.selection) || 0))) : 0;
  const start = allItems.length > maxVisible
    ? Math.min(Math.max(0, sel - Math.floor(maxVisible / 2)), allItems.length - maxVisible)
    : 0;
  const items = allItems.slice(start, start + maxVisible);
  const border = (s) => paint('\x1b[38;5;209m', '\x1b[39m', s);
  const { wrapBg: bgWrap, fillRow } = createSurfaceRowFormatter({
    inner,
    borderChar: b.v,
    borderPaint: border,
    surfaceBg: '\x1b[48;5;235m',
    noColor,
  });

  const title = allItems.length > maxVisible
    ? ` Rewind Workspace Checkpoints (${start + 1}-${start + items.length}/${allItems.length}) `
    : ' Rewind Workspace Checkpoints ';
  const lines = [
    bgWrap(renderModalTopBorder(boxW, b, title, border, (t) => paint('\x1b[1;38;5;255m', '\x1b[22;39m', t))),
  ];
  const rowOffsets = [];
  if (!items.length) {
    lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', 'No file edit checkpoints recorded yet in this run.')));
  } else {
    const chev = ascii ? '> ' : '› ';
    for (let i = 0; i < items.length; i += 1) {
      const idx = start + i;
      const cp = items[i];
      const names = (cp.files || []).map((f) => path.basename(f)).slice(0, 2).join(', ');
      const rawInfo = `${(cp.files || []).length}f${names ? `: ${names}` : ''}`;
      const fileInfo = clip(rawInfo, Math.max(6, Math.floor(inner * 0.45)));
      const isActive = idx === sel;
      const labelBudget = Math.max(8, inner - visibleWidth(fileInfo) - 9);
      const lineStr = `${isActive ? chev : '  '}${idx + 1}. ${clip(cp.label || 'Edit', labelBudget)} (${fileInfo})`;
      rowOffsets.push({ index: idx, id: cp.id, rowOffset: lines.length });
      lines.push(fillRow(paint(isActive ? '\x1b[1;38;5;209m' : '\x1b[38;5;252m', '\x1b[22;39m', lineStr), isActive ? '\x1b[48;5;238m' : null));
    }
  }
  const sep = ascii ? '|' : '·';
  const arrows = ascii ? '^/v' : '↑/↓';
  lines.push(fillRow(paint('\x1b[2m', '\x1b[22m', `1-9 ${sep} ${arrows} ${sep} Enter/Click restore ${sep} Esc cancel`)));
  lines.push(bgWrap(border(`${b.bl}${b.h.repeat(Math.max(1, boxW - 2))}${b.br}`)));

  const startY = Math.max(1, Math.min(Math.max(1, h - lines.length - 1), Math.floor((h - lines.length) / 2)));
  const startX = Math.max(0, Math.floor((w - boxW) / 2));
  const regions = rowOffsets.map((r) => ({
    index: r.index,
    id: r.id,
    y: startY + r.rowOffset + 1,
    x1: startX + 1,
    x2: startX + boxW,
  }));
  return { startX, startY, width: boxW, lines, regions };
}

module.exports = {
  createCheckpointStore,
  renderRewindPickerOverlay,
};
