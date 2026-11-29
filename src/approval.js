const { stripAnsi, visibleWidth } = require('./ansi');
// ---------------------------------------------------------------------------
// approval.js — 1.6.0 "GOATED" Claude Code parity approval card.
//
// Claude Code's approval dialog (research: docs/research/claude-code-ui.md
// §5 interaction model + §7.4 recommendation), rebuilt for HHR:
//
//   ╭──────────────────────────────────────────────────────────╮
//   │ Edit file                        ← title in paint.permission (#B1B9F9)
//   │ permission mode: default                                 │
//   │                                                          │
//   │ ⏺ Edit                                                   │
//   │   + const x = 1                ← preview, diff-tinted    │
//   │   - const x = 2                                          │
//   │                                                          │
//   │ Do you want to proceed?                                  │
//   │ ❯ 1. Yes                                                 │
//   │   2. Yes, and don't ask again for Edit in /repo          │
//   │   3. Yes, and switch to accept-edits mode                │
//   │   4. No, and tell hhr what to do differently (Esc)       │
//   │                                                          │
//   │ Esc to cancel · Tab to amend                             │
//   ╰──────────────────────────────────────────────────────────╯
//
// handleKey(key) → { action: 'allow'|'always'|'auto'|'deny', comment } —
// number keys 1-4, y/n aliases, Enter = 1, Esc = deny (option 4 semantics),
// Tab = amend mode (comment capture delivered with the resolution).
// Option 2 persists a rule via saveRule() → settings.rules[] (settings.js
// read/write, guarded require; raw-merge fallback keeps the roundtrip working
// with the current settings.js that still strips unknown keys).
//
// House style: CJS, zero deps, guarded requires, never throws — every export
// is failure-safe and renders plain text when theme/chalk/settings are absent.
// ---------------------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');

let chalk = null;
try {
  const chalkModule = require('chalk');
  chalk = chalkModule.default || chalkModule;
} catch (_) {
  chalk = null;
}

let theme = null;
try {
  theme = require('./theme');
} catch (_) {
  theme = null;
}

let settingsMod = null;
try {
  settingsMod = require('./settings');
} catch (_) {
  settingsMod = null;
}

// Word-level diff tints for edit previews (GOAT-2 wordiff.js, guarded like the
// theme/settings requires above). Absence degrades to the plain painter rows.
let wordiff = null;
try {
  wordiff = require('./wordiff');
} catch (_) {
  wordiff = null;
}

// ---------------------------------------------------------------------------
// Painters. The CC `permission` token (#B1B9F9) paints the dialog border and
// title; theme.js gains `paint.permission` in this wave, so resolve through
// it first and fall back to a local painter with the exact CC hex so the card
// is correct regardless of theme build order (or with colors off entirely).
// ---------------------------------------------------------------------------
const PERMISSION_HEX = '#b1b9f9';
const identity = (value) => (value == null ? '' : String(value));

function themePainter(pathNames, fallback) {
  try {
    let node = theme;
    for (const name of pathNames) {
      if (node == null) return fallback;
      node = node[name];
    }
    if (typeof node === 'function') return node;
  } catch (_) { /* fall through */ }
  return fallback;
}

function hexFallback(hex) {
  if (chalk && typeof chalk.hex === 'function') return chalk.hex(hex);
  return identity;
}

const paintPermission = themePainter(['paint', 'permission'], hexFallback(PERMISSION_HEX));
const paintInk = themePainter(['paint', 'ink'], themePainter(['colors', 'fg'], hexFallback('#e8e4de')));
const paintMuted = themePainter(['paint', 'muted'], themePainter(['colors', 'muted'], hexFallback('#9d9a94')));
const paintDim = themePainter(['paint', 'dim'], themePainter(['colors', 'dim'], hexFallback('#6e6b65')));
const paintFaint = themePainter(['paint', 'faint'], hexFallback('#4a4843'));
const paintOk = themePainter(['paint', 'ok'], themePainter(['colors', 'green'], hexFallback('#6cbf8a')));
const paintBad = themePainter(['paint', 'bad'], themePainter(['colors', 'red'], hexFallback('#d4615c')));
const paintBorder = themePainter(['paint', 'border'], themePainter(['colors', 'border'], hexFallback('#3a3a38')));
const paintSelection = themePainter(['colors', 'selection'], null); // bg painter, optional
const themeBold = themePainter([], (chalk && typeof chalk.bold === 'function' ? chalk.bold : identity));

// ---------------------------------------------------------------------------
// Text metrics (ANSI-safe, matching the permissions.js clip discipline).
// ---------------------------------------------------------------------------
const ANSI_PATTERN = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;

function clipLine(value, width) {
  const text = String(value == null ? '' : value);
  if (width <= 0) return '';
  if (visibleWidth(text) <= width) return text;
  let result = '';
  let used = 0;
  for (let index = 0; index < text.length && used < width - 1;) {
    if (text[index] === '\x1b') {
      const match = text.slice(index).match(/^\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/);
      if (match) {
        result += match[0];
        index += match[0].length;
        continue;
      }
    }
    const char = String.fromCodePoint(text.codePointAt(index));
    result += char;
    index += char.length;
    used += 1;
  }
  result += '…';
  return result;
}

// Word-wrap plain text (labels are pre-paint, so no ANSI here).
function wrapText(text, width) {
  const words = String(text == null ? '' : text).split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let current = '';
  for (const word of words) {
    if (current && current.length + word.length + 1 > width) {
      lines.push(current);
      current = '';
    }
    current += `${current ? ' ' : ''}${word}`;
  }
  if (current) lines.push(current);
  return lines;
}

// ---------------------------------------------------------------------------
// Dialog state. One approval at a time (matches the TUI's single tool-confirm
// view); renderApproval() refreshes the context without disturbing the
// selection cursor or amend buffer, so per-frame re-renders are stable.
// ---------------------------------------------------------------------------
const OPTIONS_COUNT = 4;
const ACTIONS = ['allow', 'always', 'auto', 'deny'];
const FOOTER = 'Esc to cancel · Tab to amend';

const state = {
  title: 'Approval required',
  tool: '',
  dir: '',
  preview: '',
  mode: '',
  selection: 0,      // 0-based cursor over the four options
  amend: false,      // Tab-comment capture mode
  amendOption: 0,    // option the comment will be delivered with
  comment: '',
  lastRule: null
};

function applyContext(options) {
  const opts = options && typeof options === 'object' ? options : {};
  if ('title' in opts && opts.title != null) state.title = String(opts.title);
  if ('tool' in opts && opts.tool != null) state.tool = String(opts.tool);
  if ('dir' in opts && opts.dir != null) state.dir = String(opts.dir);
  if ('preview' in opts && opts.preview != null) state.preview = String(opts.preview);
  if ('mode' in opts && opts.mode != null) state.mode = String(opts.mode);
}

function reset() {
  state.selection = 0;
  state.amend = false;
  state.amendOption = 0;
  state.comment = '';
  state.lastRule = null;
}

function beginApproval(options) {
  applyContext(options);
  reset();
  return {
    title: state.title,
    tool: state.tool,
    dir: state.dir,
    mode: state.mode
  };
}

// ---------------------------------------------------------------------------
// Rendering.
// ---------------------------------------------------------------------------
function isEditTool(toolName) {
  return /edit|write|patch|replace|apply/i.test(String(toolName || ''));
}

// describeToolCall emits '−' (U+2212) for old-text rows; git diffs emit '-'.
// Both count as the remove marker; '---'/'+++' file headers do not.
const REMOVE_MARKER_RE = /^[-\u2212]/;
const ANY_MARKER_RE = /^[+\u2212-]/;
const FILE_HEADER_RE = /^(?:---|\+\+\+)/;

function isHunkMarkerLine(line) {
  return ANY_MARKER_RE.test(line) && !FILE_HEADER_RE.test(line);
}

// Word-level tinted pair (CC inline diff look) for adjacent -/+ preview rows.
// Returns null when wordiff.js is absent, misbehaves, or colors are off — in
// every fallback case the painter rows below keep the plain card correct.
function hunkPairLines(minusLine, plusLine) {
  if (!wordiff || typeof wordiff.renderHunkPair !== 'function') return null;
  try {
    const out = wordiff.renderHunkPair(minusLine, plusLine);
    if (Array.isArray(out) && out.length && out.every((line) => typeof line === 'string')) return out;
  } catch (_) { /* fall through to the painter path */ }
  return null;
}

function previewKind(line, diffMode) {
  if (/^\+/.test(line)) return 'add';
  if (REMOVE_MARKER_RE.test(line)) return 'remove';
  if (/^(@@|diff --git |index )/.test(line)) return 'meta';
  if (diffMode && line.trim()) return 'add'; // edit previews tint like CC patch view
  return 'fg';
}

function previewPainter(kind) {
  if (kind === 'raw') return identity; // pre-painted wordiff rows pass through
  if (kind === 'add') return paintOk;
  if (kind === 'remove') return paintBad;
  if (kind === 'meta') return paintFaint;
  if (kind === 'dim') return paintDim;
  if (kind === 'tool') return paintMuted;
  return paintInk;
}

// Preview block: ⏺ tool header + diff-tinted lines (research §2/§7.4).
// Edit previews pair the run of -/− rows with the + run that follows it
// (describeToolCall old/new blocks and git modification blocks) index-wise
// through wordiff.renderHunkPair so changed words carry the CC word-level
// tints; every other row keeps the whole-line painter treatment.
function buildPreviewLines() {
  const lines = [];
  if (state.tool) lines.push({ kind: 'tool', text: `⏺ ${state.tool}` });
  const raw = String(state.preview == null ? '' : state.preview);
  const all = raw ? raw.split(/\r?\n/) : [];
  const editTool = isEditTool(state.tool);
  const diffMode = editTool && !all.some((line) => ANY_MARKER_RE.test(line));
  const shown = all.slice(0, 8);
  let index = 0;
  while (index < shown.length) {
    const line = shown[index];
    if (editTool && REMOVE_MARKER_RE.test(line) && isHunkMarkerLine(line)) {
      let minusEnd = index;
      while (minusEnd < shown.length && REMOVE_MARKER_RE.test(shown[minusEnd]) && isHunkMarkerLine(shown[minusEnd])) minusEnd += 1;
      let plusEnd = minusEnd;
      while (plusEnd < shown.length && /^\+/.test(shown[plusEnd]) && isHunkMarkerLine(shown[plusEnd])) plusEnd += 1;
      const minusCount = minusEnd - index;
      const plusCount = plusEnd - minusEnd;
      if (minusCount > 0 && plusCount > 0) {
        const pairCount = Math.min(minusCount, plusCount);
        let tinted = 0;
        for (let offset = 0; offset < pairCount; offset += 1) {
          const pair = hunkPairLines(shown[index + offset], shown[minusEnd + offset]);
          if (!pair) break;
          for (const pairLine of pair) lines.push({ kind: 'raw', text: `  ${pairLine}` });
          tinted += 1;
        }
        if (tinted > 0) {
          // Rows the pairs did not consume: leftover minus rows, then leftover
          // plus rows — both back through the painter path.
          for (let rest = index + tinted; rest < minusEnd; rest += 1) {
            lines.push({ kind: previewKind(shown[rest], diffMode), text: `  ${shown[rest]}` });
          }
          for (let rest = minusEnd + tinted; rest < plusEnd; rest += 1) {
            lines.push({ kind: previewKind(shown[rest], diffMode), text: `  ${shown[rest]}` });
          }
          index = plusEnd;
          continue;
        }
      }
      // No pair: fall through to the painter path for the whole minus run.
      lines.push({ kind: previewKind(line, diffMode), text: `  ${line}` });
      index = Math.max(index + 1, minusEnd);
      continue;
    }
    lines.push({ kind: previewKind(line, diffMode), text: `  ${line}` });
    index += 1;
  }
  if (all.length > 8) lines.push({ kind: 'dim', text: `  ⋯ ${all.length - 8} more` });
  return lines;
}

function optionLabels() {
  const tool = state.tool || 'this tool';
  const dir = state.dir || process.cwd();
  return [
    'Yes',
    `Yes, and don't ask again for ${tool} in ${dir}`,
    'Yes, and switch to accept-edits mode',
    'No, and tell hhr what to do differently (Esc)'
  ];
}

function buildBody(innerWidth) {
  const lines = [];
  lines.push('');
  lines.push(` ${themeBold(paintPermission(clipLine(state.title || 'Approval required', innerWidth - 1)))}`);
  if (state.mode) lines.push(` ${paintDim(clipLine(`permission mode: ${state.mode}`, innerWidth - 1))}`);
  lines.push('');
  for (const entry of buildPreviewLines()) {
    lines.push(` ${previewPainter(entry.kind)(clipLine(entry.text, innerWidth - 1))}`);
  }
  lines.push('');
  lines.push(` ${paintInk(clipLine('Do you want to proceed?', innerWidth - 1))}`);
  lines.push('');

  const labels = optionLabels();
  labels.forEach((label, index) => {
    const selected = index === state.selection && !state.amend;
    const cursor = selected ? paintPermission('❯') : ' ';
    const prefix = ` ${cursor} ${index + 1}. `;
    const wrapWidth = Math.max(12, innerWidth - 6);
    const segments = wrapText(label, wrapWidth);
    segments.forEach((segment, segmentIndex) => {
      const row = segmentIndex === 0 ? prefix + segment : `      ${segment}`;
      const clipped = clipLine(row, innerWidth);
      if (selected && typeof paintSelection === 'function') {
        lines.push(paintSelection(clipped));
      } else if (selected) {
        lines.push(themeBold(paintInk(clipped)));
      } else {
        lines.push(paintInk(clipped));
      }
    });
  });

  if (state.amend) {
    const label = state.amendOption === 3
      ? 'tell hhr what to do differently:'
      : 'note for hhr (sent with your answer):';
    lines.push('');
    lines.push(` ${paintMuted(clipLine(label, innerWidth - 1))}`);
    lines.push(` ${paintPermission('❯')}${paintInk(clipLine(state.comment, innerWidth - 3))}${paintPermission('▏')}`);
    lines.push(` ${paintDim('Enter resolves · Esc back')}`);
  }

  lines.push('');
  lines.push(` ${paintDim(FOOTER)}`);
  return lines;
}

function frame(contentLines, innerWidth) {
  const top = paintBorder(`╭${'─'.repeat(innerWidth)}╮`);
  const bottom = paintBorder(`╰${'─'.repeat(innerWidth)}╯`);
  const out = [top];
  for (const line of contentLines) {
    const pad = Math.max(0, innerWidth - visibleWidth(line));
    out.push(paintBorder('│') + line + ' '.repeat(pad) + paintBorder('│'));
  }
  out.push(bottom);
  return out;
}

function renderApproval(options) {
  try {
    applyContext(options);
    const opts = options && typeof options === 'object' ? options : {};
    // Pick a wrap width from the longest raw line (labels included), clamped.
    let widest = 44;
    const probe = [state.title, state.preview, ...optionLabels(), FOOTER];
    for (const text of probe) widest = Math.max(widest, visibleWidth(text));
    const requested = Number(opts.width);
    const innerWidth = Number.isFinite(requested) && requested > 8
      ? Math.max(24, Math.min(96, Math.floor(requested) - 2))
      : Math.max(44, Math.min(96, widest + 2));
    return frame(buildBody(innerWidth), innerWidth);
  } catch (_) {
    // Never throw: degrade to a plain-text card any terminal can show.
    return [
      String((options && options.title) || 'Approval required'),
      'Do you want to proceed?',
      '1. Yes   2. Yes, and don\'t ask again   3. Yes, and switch to accept-edits mode',
      '4. No, and tell hhr what to do differently (Esc)',
      FOOTER
    ];
  }
}

// ---------------------------------------------------------------------------
// Key handling. `key` accepts the TUI's key objects ({name, ch/str/sequence})
// or plain strings ('1', 'y', 'return', 'escape', 'tab', …).
// ---------------------------------------------------------------------------
function normalizeKey(input) {
  if (input == null) return { name: '', ch: '' };
  if (typeof input === 'string') {
    return { name: input, ch: input.length === 1 ? input : '' };
  }
  if (typeof input === 'object') {
    const name = typeof input.name === 'string' ? input.name : '';
    let ch = '';
    if (typeof input.ch === 'string' && input.ch.length === 1) ch = input.ch;
    else if (typeof input.str === 'string' && input.str.length === 1) ch = input.str;
    else if (typeof input.sequence === 'string' && input.sequence.length === 1
      && input.sequence !== '\r' && input.sequence !== '\n' && input.sequence !== '\t') ch = input.sequence;
    if (!ch && name.length === 1) ch = name;
    return { name, ch };
  }
  return { name: String(input), ch: '' };
}

function isEscape(norm) { return norm.name === 'escape' || norm.name === 'esc' || norm.ch === '\x1b'; }
function isEnter(norm) { return norm.name === 'return' || norm.name === 'enter' || norm.ch === '\r' || norm.ch === '\n'; }
function isTab(norm) { return norm.name === 'tab' || norm.ch === '\t'; }
function isBackspace(norm) {
  return norm.name === 'backspace' || norm.name === 'delete' || norm.ch === '\x7f' || norm.ch === '\b';
}
function isPrintable(norm) {
  if (norm.ch.length !== 1) return false;
  const code = norm.ch.codePointAt(0);
  return code >= 0x20 && code !== 0x7f;
}

function resolveSelection(index, comment) {
  const action = ACTIONS[index] || 'deny';
  const text = String(comment == null ? '' : comment);
  state.amend = false;
  const result = { action, comment: text, selection: index + 1 };
  if (action === 'always') {
    // Option 2 persists the don't-ask-again rule (research §5: rule written to
    // settings so matching tools in this dir stop prompting).
    const saved = saveRule(state.tool, state.dir, 'allow');
    result.rule = saved && saved.rule ? saved.rule : null;
    state.lastRule = result.rule;
  } else {
    state.lastRule = null;
  }
  return result;
}

function handleKey(key) {
  try {
    const norm = normalizeKey(key);

    if (state.amend) {
      if (isEscape(norm)) {
        state.amend = false;
        return { action: null, amend: false, comment: state.comment };
      }
      if (isEnter(norm)) return resolveSelection(state.amendOption, state.comment);
      if (isBackspace(norm)) {
        state.comment = Array.from(state.comment).slice(0, -1).join('');
        return { action: null, amend: true, comment: state.comment };
      }
      if (isPrintable(norm)) {
        state.comment += norm.ch;
        return { action: null, amend: true, comment: state.comment };
      }
      return { action: null, amend: true, comment: state.comment };
    }

    if (isEscape(norm)) return resolveSelection(3, ''); // Esc = deny (option 4)
    if (isTab(norm)) {
      state.amend = true;
      state.amendOption = state.selection;
      return { action: null, amend: true, option: state.amendOption + 1, comment: state.comment };
    }
    if (norm.name === 'up' || norm.name === 'down') {
      const delta = norm.name === 'down' ? 1 : OPTIONS_COUNT - 1;
      state.selection = (state.selection + delta) % OPTIONS_COUNT;
      return { action: null, selection: state.selection + 1 };
    }
    if (isEnter(norm)) return resolveSelection(0, ''); // Enter = 1
    if (/^[1-4]$/.test(norm.ch) || /^option?[1-4]$/.test(norm.name)) {
      const digit = /^[1-4]$/.test(norm.ch) ? Number(norm.ch) : Number(norm.name.slice(-1));
      state.selection = digit - 1;
      return resolveSelection(digit - 1, '');
    }
    if (/^[ynYN]$/.test(norm.ch) || /^[yn]$/.test(norm.name)) {
      return norm.ch.toLowerCase() === 'y' || norm.name === 'y'
        ? resolveSelection(0, '')
        : resolveSelection(3, '');
    }
    return { action: null, selection: state.selection + 1 };
  } catch (_) {
    return { action: null };
  }
}

// ---------------------------------------------------------------------------
// Rule persistence — settings.rules[] via settings.js read/write (guarded
// require). The current settings.js strips unknown keys on write, so when the
// module is not yet rules-aware we do a guarded raw read/merge/atomic write
// that preserves every other key; once DEFAULTS carries `rules` the
// settings-aware path takes over automatically.
// ---------------------------------------------------------------------------
function settingsFilePath() {
  if (process.env.HHR_CONFIG_PATH) return process.env.HHR_CONFIG_PATH; // test isolation hook
  return path.join(os.homedir(), '.hhr', 'config.json');
}

function rulesAwareSettings() {
  return Boolean(
    settingsMod
    && typeof settingsMod.readSettings === 'function'
    && typeof settingsMod.writeSettings === 'function'
    && settingsMod.DEFAULTS
    && Object.prototype.hasOwnProperty.call(settingsMod.DEFAULTS, 'rules')
  );
}

function readRawConfig() {
  try {
    return JSON.parse(fs.readFileSync(settingsFilePath(), 'utf8'));
  } catch (_) {
    return {};
  }
}

function isRuleLike(rule) {
  return Boolean(rule) && typeof rule === 'object'
    && typeof rule.tool === 'string' && rule.tool.trim()
    && typeof rule.dir === 'string' && rule.dir.trim();
}

function normalizeDir(dir) {
  const raw = String(dir == null ? '' : dir).trim() || process.cwd();
  try {
    return path.resolve(raw);
  } catch (_) {
    return raw;
  }
}

function loadRules() {
  try {
    if (rulesAwareSettings() && !process.env.HHR_CONFIG_PATH) {
      const current = settingsMod.readSettings();
      const rules = current && Array.isArray(current.rules) ? current.rules : [];
      return rules.filter(isRuleLike).map((rule) => ({ ...rule }));
    }
  } catch (_) { /* fall through to raw read */ }
  const raw = readRawConfig();
  const rules = Array.isArray(raw.rules) ? raw.rules : [];
  return rules.filter(isRuleLike).map((rule) => ({ ...rule }));
}

function persistRules(rules) {
  // Prefer the settings.js path when it preserves rules; otherwise merge into
  // the raw config so nothing (ours or another module's) is dropped.
  if (rulesAwareSettings() && !process.env.HHR_CONFIG_PATH) {
    try {
      const current = settingsMod.readSettings();
      const written = settingsMod.writeSettings({ ...current, rules });
      if (written && Array.isArray(written.rules) && written.rules.length === rules.length) return true;
    } catch (_) { /* fall through to raw merge */ }
  }
  try {
    const raw = readRawConfig();
    const next = { ...raw, rules };
    const target = settingsFilePath();
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    const temp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temp, target);
    return true;
  } catch (_) {
    return false;
  }
}

// saveRule(tool, dir, mode) → { ok, rule, rules }. Dedupes on tool+dir+mode
// (refreshing `at`), caps the list at 100 entries, never throws.
function saveRule(tool, dir, mode) {
  try {
    const toolName = String(tool == null ? '' : tool).trim() || 'tool';
    const dirPath = normalizeDir(dir);
    const ruleMode = String(mode == null ? 'allow' : mode).trim() || 'allow';
    const rules = loadRules();
    const at = new Date().toISOString();
    const existing = rules.findIndex((rule) => isRuleLike(rule)
      && rule.tool === toolName
      && normalizeDir(rule.dir) === dirPath
      && (rule.mode || 'allow') === ruleMode);
    let next;
    let rule;
    if (existing >= 0) {
      rule = { ...rules[existing], at };
      next = rules.map((entry, index) => (index === existing ? rule : entry));
    } else {
      rule = { tool: toolName, dir: dirPath, mode: ruleMode, at };
      next = rules.concat(rule);
      if (next.length > 100) next = next.slice(next.length - 100);
    }
    const ok = persistRules(next);
    return { ok, rule: ok ? rule : null, rules: next };
  } catch (_) {
    return { ok: false, rule: null, rules: [] };
  }
}

// matchRule(tool, dir) → the persisted allow rule for this tool+dir, or null.
// Agent.js calls this before raising the approval card (research §7.4.4).
function matchRule(tool, dir, rules) {
  try {
    const list = Array.isArray(rules) ? rules.filter(isRuleLike) : loadRules();
    const toolName = String(tool == null ? '' : tool).trim();
    if (!toolName) return null;
    const dirPath = normalizeDir(dir);
    return list.find((rule) => (rule.mode || 'allow') !== 'deny'
      && rule.tool === toolName
      && normalizeDir(rule.dir) === dirPath) || null;
  } catch (_) {
    return null;
  }
}

module.exports = {
  renderApproval,
  handleKey,
  saveRule,
  loadRules,
  matchRule,
  beginApproval,
  reset,
  FOOTER
};

// ---------------------------------------------------------------------------
// Self-test: APPROVAL_SELFTEST=1 node src/approval.js
// Renders the card, walks every key path (1-4, y/n, Enter, Esc, Tab amend
// flow) and exercises the saveRule roundtrip against an isolated config file
// (HHR_CONFIG_PATH is pointed at a temp dir for the duration). Exit code 1 on
// any failure.
// ---------------------------------------------------------------------------
function _selfTest() {
  const failures = [];
  const check = (name, pass, extra) => {
    console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${pass || !extra ? '' : ` — ${extra}`}`);
    if (!pass) failures.push(name);
  };

  console.log('APPROVAL 1.6.0 self-test (Claude Code parity card)');
  console.log('');

  // 1. Render snapshot -------------------------------------------------------
  reset();
  const lines = renderApproval({ title: 'Edit file', tool: 'Edit', dir: '/repo', preview: '+ const x = 1\n- const x = 2', mode: 'default' });
  const plain = lines.map((line) => stripAnsi(line)).join('\n');
  const flat = plain.replace(/[│╭╮╰╯]/g, ' ').replace(/\s+/g, ' '); // wrap-tolerant view (frame glyphs stripped)
  console.log(lines.join('\n'));
  console.log('');
  check('rounded panel corners', /^╭/.test(plain.trim().split('\n')[0]) && /╯$/.test(lines[lines.length - 1].replace(/\x1b\[0?m/g, '').trim()));
  check('title rendered', plain.includes('Edit file'));
  check('mode line rendered', plain.includes('permission mode: default'));
  check('preview diff-tint markers kept', plain.includes('+ const x = 1') && plain.includes('- const x = 2'));
  check('question line (CC copy)', plain.includes('Do you want to proceed?'));
  check('option 1', /1\. Yes/.test(plain));
  check('option 2 with tool+dir', flat.includes("2. Yes, and don't ask again for Edit in /repo"));
  check('option 3', plain.includes('3. Yes, and switch to accept-edits mode'));
  check('option 4', flat.includes('4. No, and tell hhr what to do differently (Esc)'));
  check('footer', plain.includes('Esc to cancel · Tab to amend'));
  check('selection cursor on option 1', stripAnsi(lines.find((line) => stripAnsi(line).includes('1. Yes'))).includes('❯'));

  // 2. Key paths -------------------------------------------------------------
  console.log('');
  console.log('key handling');
  const ctx = { title: 'Bash command', tool: 'Bash', dir: '/repo', preview: '$ npm test', mode: 'default' };
  reset(); renderApproval(ctx);
  check('key 1 → allow', handleKey('1').action === 'allow');
  reset(); renderApproval(ctx);
  check("key y → allow", handleKey('y').action === 'allow');
  reset(); renderApproval(ctx);
  check('key n → deny', handleKey('n').action === 'deny');
  reset(); renderApproval(ctx);
  check('key 3 → auto', handleKey('3').action === 'auto');
  reset(); renderApproval(ctx);
  check('key 4 → deny', handleKey('4').action === 'deny');
  reset(); renderApproval(ctx);
  check('Enter → allow (alias of 1)', handleKey({ name: 'return' }).action === 'allow');
  reset(); renderApproval(ctx);
  check('Escape → deny', handleKey('escape').action === 'deny');
  reset(); renderApproval(ctx);
  check('up/down moves cursor', (() => {
    handleKey({ name: 'down' });
    const moved = state.selection === 1;
    handleKey({ name: 'up' });
    return moved && state.selection === 0;
  })());

  // Tab amend flow: capture comment, deliver with the resolution.
  reset(); renderApproval(ctx);
  const amendEntry = handleKey('tab');
  check('Tab enters amend mode', amendEntry.amend === true && amendEntry.action === null);
  handleKey('u'); handleKey('s'); handleKey('e'); handleKey(' '); handleKey('j'); handleKey('q');
  check('amend captures typing', state.comment === 'use jq');
  handleKey({ name: 'backspace' });
  check('backspace edits comment', state.comment === 'use j');
  const amended = handleKey({ name: 'return' });
  check('amend Enter resolves with comment', amended.action === 'allow' && amended.comment === 'use j');

  reset(); renderApproval(ctx);
  handleKey({ name: 'down' }); handleKey({ name: 'down' }); handleKey({ name: 'down' });
  handleKey('tab');
  handleKey('n'); handleKey('o'); handleKey(' ');
  const deniedWithReason = handleKey({ name: 'return' });
  check('amend on option 4 → deny + reason', deniedWithReason.action === 'deny' && deniedWithReason.comment === 'no ');

  reset(); renderApproval(ctx);
  handleKey('tab'); handleKey('h'); handleKey('i');
  const amendEsc = handleKey('escape');
  check('Esc inside amend exits without resolving', amendEsc.action === null && amendEsc.amend === false && state.amend === false);

  // 3. Rule persistence roundtrip (isolated config) --------------------------
  console.log('');
  console.log('rule persistence');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-approval-selftest-'));
  const previousConfigPath = process.env.HHR_CONFIG_PATH;
  process.env.HHR_CONFIG_PATH = path.join(tmpRoot, 'config.json');
  try {
    // Pre-seed an unrelated key to prove the raw merge preserves it.
    fs.writeFileSync(process.env.HHR_CONFIG_PATH, `${JSON.stringify({ model: 'kilo-auto/free', animations: 'on' }, null, 2)}\n`);
    const first = saveRule('Bash', '/repo', 'allow');
    check('saveRule ok', first.ok === true && first.rule && first.rule.tool === 'Bash');
    const loaded = loadRules();
    check('roundtrip: loadRules sees the rule', loaded.length === 1 && loaded[0].tool === 'Bash' && loaded[0].dir === path.resolve('/repo'));
    check('matchRule hits same tool+dir', Boolean(matchRule('Bash', '/repo')));
    check('matchRule misses other dir', matchRule('Bash', '/other') === null);
    const again = saveRule('Bash', '/repo', 'allow');
    check('dedupe: same tool+dir+mode updates, not duplicates', again.rules.length === 1);
    const other = saveRule('Edit', '/repo', 'allow');
    check('second tool appends', other.rules.length === 2);
    const onDisk = JSON.parse(fs.readFileSync(process.env.HHR_CONFIG_PATH, 'utf8'));
    check('other settings keys preserved', onDisk.model === 'kilo-auto/free' && onDisk.animations === 'on');
    check('rules persisted on disk', Array.isArray(onDisk.rules) && onDisk.rules.length === 2);
    // Option 2 wiring: handleKey('2') must persist the rule itself.
    reset(); renderApproval(ctx);
    const always = handleKey('2');
    check("handleKey('2') → always + persists rule", always.action === 'always' && always.rule && always.rule.tool === 'Bash' && matchRule('Bash', '/repo') !== null);
  } finally {
    if (previousConfigPath === undefined) delete process.env.HHR_CONFIG_PATH;
    else process.env.HHR_CONFIG_PATH = previousConfigPath;
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { /* best effort */ }
    reset();
  }

  // 4. Never-throws probe ----------------------------------------------------
  console.log('');
  console.log('failure-safety');
  let threw = false;
  try {
    renderApproval(null);
    handleKey(null);
    handleKey({ name: undefined, ch: undefined });
    saveRule(null, null, null);
    matchRule(null, null);
  } catch (_) {
    threw = true;
  }
  check('null inputs never throw', threw === false);

  console.log('');
  if (failures.length) {
    console.log(`SELFTEST RESULT: FAIL (${failures.length} check(s): ${failures.join(', ')})`);
    process.exitCode = 1;
  } else {
    console.log('SELFTEST RESULT: PASS — render, key map, Tab amend flow and rule roundtrip all green');
  }
}

if (process.env.APPROVAL_SELFTEST) {
  _selfTest();
}
