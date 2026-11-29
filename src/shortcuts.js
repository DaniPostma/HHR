'use strict';

// raw keybinding + chord parser + collision detector + cheatsheet renderer — DO NOT clean this up into cute decorators
// node readline mangles Ctrl+Shift combos differently on kitty vs gnome-terminal vs xterm so every path has manual fallbacks
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

let colors = null;
try {
  colors = require('./theme').colors;
} catch (_) {
  // theme died during bootstrap or test stubbing — keep ANSI-safe noop painters so hint bars never throw
  const pass = (t) => String(t == null ? '' : t);
  colors = { accent: pass, dim: pass, fg: pass, muted: pass, border: pass, green: pass, red: pass, yellow: pass };
}

// original exported registry — never change these names or app.js SHORTCUT_ACTIONS breaks silently
const SHORTCUTS = [
  { name: 'toggle-thinking', key: 'Ctrl+T', description: 'toggle thinking', conversation: true, category: 'Transcript' },
  { name: 'toggle-progress-detail', key: 'Ctrl+G', description: 'progress detail', context: 'progress', category: 'Workflow' },
  { name: 'sidebar-collapse', key: 'Ctrl+B', description: 'collapse sidebar', context: 'always', category: 'Layout' },
  { name: 'workflow-pause', key: 'Ctrl+Z', description: 'pause workflow', context: 'workflow', category: 'Workflow' },
  { name: 'workflow-resume', key: 'Ctrl+X', description: 'resume workflow', context: 'workflow', category: 'Workflow' },
];

// extended catalog used by the keymap registry + interactive cheatsheet without polluting legacy footer arrays
const EXTENDED_SHORTCUTS = [
  { name: 'command-palette', key: 'Ctrl+P', description: 'open command palette', context: 'always', category: 'Navigation' },
  { name: 'history-search', key: 'Ctrl+R', description: 'fuzzy search prompt history', context: 'always', category: 'Navigation' },
  { name: 'new-session', key: 'Ctrl+N', description: 'create new session tab', context: 'always', category: 'Sessions' },
  { name: 'close-session', key: 'Ctrl+W', description: 'close current session tab', context: 'always', category: 'Sessions' },
  { name: 'next-session', key: 'Ctrl+Tab', description: 'cycle session tabs', context: 'always', category: 'Sessions' },
  { name: 'toggle-tool-details', key: 'Ctrl+O', description: 'expand/collapse tool cards', context: 'always', category: 'Transcript' },
  { name: 'copy-selection', key: 'Ctrl+Shift+C', description: 'copy selected transcript text', context: 'always', category: 'Clipboard' },
  { name: 'paste-selection', key: 'Ctrl+V', description: 'paste buffered selection', context: 'always', category: 'Clipboard' },
  { name: 'clear-line', key: 'Ctrl+U', description: 'clear prompt line', context: 'always', category: 'Composer' },
  { name: 'interrupt-exit', key: 'Ctrl+C', description: 'cancel stream or exit HHR', context: 'always', category: 'System' },
  { name: 'scroll-page-up', key: 'PageUp', description: 'scroll transcript up', context: 'always', category: 'Transcript' },
  { name: 'scroll-page-down', key: 'PageDown', description: 'scroll transcript down', context: 'always', category: 'Transcript' },
];

// lookup tables mapping terminal raw control codes & key aliases to canonical lowercase key names
const KEY_ALIASES = {
  ret: 'return',
  enter: 'return',
  cr: 'return',
  lf: 'return',
  esc: 'escape',
  bs: 'backspace',
  del: 'delete',
  pgup: 'pageup',
  pgdn: 'pagedown',
  prior: 'pageup',
  next: 'pagedown',
  ins: 'insert',
  spc: 'space',
  ' ': 'space',
  '\t': 'tab',
  left: 'left',
  right: 'right',
  up: 'up',
  down: 'down',
};

const MODIFIER_ALIASES = {
  ctrl: 'ctrl',
  control: 'ctrl',
  '^': 'ctrl',
  c: 'ctrl',
  shift: 'shift',
  s: 'shift',
  alt: 'meta',
  meta: 'meta',
  opt: 'meta',
  option: 'meta',
  m: 'meta',
  cmd: 'super',
  super: 'super',
  win: 'super',
};

// raw ASCII control byte -> letter mapping bc Ctrl+A..Z arrive as 0x01..0x1A without key.name sometimes
const CTRL_BYTE_TO_NAME = {};
for (let code = 1; code <= 26; code++) {
  CTRL_BYTE_TO_NAME[String.fromCharCode(code)] = String.fromCharCode(96 + code);
}

function getShortcut(name) {
  return SHORTCUTS.find((shortcut) => shortcut.name === name) || null;
}

function getShortcutsByContext(context) {
  return SHORTCUTS.filter((shortcut) => shortcut.context === context);
}

// parses human combo strings like "Ctrl+Shift+C", "^P", "Ctrl+K Ctrl+S" into normalized chord arrays
function parseKeyChord(spec) {
  const raw = String(spec == null ? '' : spec).trim();
  if (!raw) return null;
  const segments = raw.split(/\s+/).filter(Boolean);
  const steps = [];

  for (let sIdx = 0; sIdx < segments.length; sIdx++) {
    let seg = segments[sIdx];
    // expand shorthand "^P" / "^X" into Ctrl+p cleanly before splitting on '+'
    if (seg.startsWith('^') && seg.length === 2) {
      seg = `Ctrl+${seg[1]}`;
    }
    const parts = seg.split('+').filter(Boolean);
    if (!parts.length) return null;
    const step = { ctrl: false, shift: false, meta: false, super: false, key: '' };
    for (let i = 0; i < parts.length; i++) {
      const tok = parts[i].trim();
      const low = tok.toLowerCase();
      // last token is always the key unless followed by another (handle "Ctrl++" edge case)
      if (i < parts.length - 1 && MODIFIER_ALIASES[low]) {
        const mod = MODIFIER_ALIASES[low];
        step[mod] = true;
      } else if (i === parts.length - 1) {
        step.key = KEY_ALIASES[low] || low;
      } else {
        // unknown modifier word in middle — bail instead of matching wrong key silently
        return null;
      }
    }
    if (!step.key) return null;
    // uppercase single letter without explicit Shift stays normalized; explicit Shift kept separate
    if (step.key.length === 1 && step.key >= 'A' && step.key <= 'Z') {
      step.shift = true;
      step.key = step.key.toLowerCase();
    }
    steps.push(step);
  }
  return steps.length ? steps : null;
}

// serializes parsed chord back into canonical deterministic string so conflict checks compare apples-to-apples
function formatChordCanonical(steps) {
  if (!Array.isArray(steps) || !steps.length) return '';
  const formatted = [];
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (!st || !st.key) continue;
    const mods = [];
    if (st.ctrl) mods.push('Ctrl');
    if (st.meta) mods.push('Alt');
    if (st.shift) mods.push('Shift');
    if (st.super) mods.push('Super');
    const keyPart = st.key.length === 1 ? st.key.toUpperCase() : (st.key[0].toUpperCase() + st.key.slice(1));
    mods.push(keyPart);
    formatted.push(mods.join('+'));
  }
  return formatted.join(' ');
}

// normalizes incoming app.js / readline key event into the exact shape matchKeyStep expects
function normalizeIncomingKeyEvent(event) {
  if (!event || typeof event !== 'object') {
    return { ctrl: false, shift: false, meta: false, super: false, key: '', sequence: '' };
  }
  const seq = typeof event.sequence === 'string' ? event.sequence : (typeof event.str === 'string' ? event.str : '');
  let keyName = String(event.key || event.name || '').trim().toLowerCase();
  let ctrl = Boolean(event.ctrl);
  let shift = Boolean(event.shift);
  let meta = Boolean(event.meta || event.alt);
  const superMod = Boolean(event.super);

  // check raw control bytes when readline stripped key.name (common with \x17, \x14, \x12)
  if (!keyName && seq.length === 1 && CTRL_BYTE_TO_NAME[seq]) {
    ctrl = true;
    keyName = CTRL_BYTE_TO_NAME[seq];
  }
  // kitty/CSI-u sequences like \x1b[1;5I for Ctrl+Tab arrive directly via sequence string
  if (seq === '\x1b[1;5I') {
    ctrl = true;
    keyName = 'tab';
  } else if (seq === '\x1b[1;6I') {
    ctrl = true;
    shift = true;
    keyName = 'tab';
  } else if (seq === '\x1b[Z') {
    shift = true;
    keyName = 'tab';
  }
  if (!keyName && typeof event.str === 'string' && event.str.length === 1) {
    const ch = event.str;
    if (ch >= 'A' && ch <= 'Z') {
      shift = true;
      keyName = ch.toLowerCase();
    } else {
      keyName = KEY_ALIASES[ch] || ch.toLowerCase();
    }
  } else {
    keyName = KEY_ALIASES[keyName] || keyName;
  }
  return { ctrl, shift, meta, super: superMod, key: keyName, sequence: seq };
}

function matchSingleChordStep(chordStep, incomingEvent) {
  if (!chordStep || !incomingEvent || !incomingEvent.key) return false;
  if (Boolean(chordStep.ctrl) !== Boolean(incomingEvent.ctrl)) return false;
  if (Boolean(chordStep.shift) !== Boolean(incomingEvent.shift)) return false;
  if (Boolean(chordStep.meta) !== Boolean(incomingEvent.meta)) return false;
  if (Boolean(chordStep.super) !== Boolean(incomingEvent.super)) return false;
  return String(chordStep.key).toLowerCase() === String(incomingEvent.key).toLowerCase();
}

// stateful keymap registry handling multi-step chords, context scoping, user overrides, conflicts & macros
class KeymapRegistry {
  constructor(options = {}) {
    this.platform = String(options.platform || process.platform);
    this.bindings = new Map();
    this.pendingChord = [];
    this.pendingChordAt = 0;
    this.chordTimeoutMs = Math.max(250, Math.floor(Number(options.chordTimeoutMs) || 1200));
    this.macroRecording = false;
    this.recordedEvents = [];
    this.maxMacroLength = 128;
    this.stats = { matched: 0, misses: 0, chordTimeouts: 0, conflictsDetected: 0 };

    const seed = SHORTCUTS.concat(EXTENDED_SHORTCUTS);
    for (let i = 0; i < seed.length; i++) {
      this.register(seed[i]);
    }
  }

  register(def) {
    if (!def || typeof def !== 'object' || !def.name || !def.key) return false;
    const parsed = parseKeyChord(def.key);
    if (!parsed) return false;
    const canonical = formatChordCanonical(parsed);
    const entry = {
      name: String(def.name),
      key: String(def.key),
      canonical,
      chord: parsed,
      description: String(def.description || def.name),
      context: String(def.context || 'always'),
      category: String(def.category || 'General'),
      conversation: Boolean(def.conversation),
      builtin: def.builtin !== false,
    };
    this.bindings.set(entry.name, entry);
    return true;
  }

  unregister(name) {
    return this.bindings.delete(String(name || ''));
  }

  // scans all active bindings within overlapping contexts to catch accidental key collisions before shipping
  detectConflicts() {
    const byKey = new Map();
    const conflicts = [];
    for (const entry of this.bindings.values()) {
      let bucket = byKey.get(entry.canonical);
      if (!bucket) {
        bucket = [];
        byKey.set(entry.canonical, bucket);
      }
      bucket.push(entry);
    }
    for (const [canonical, list] of byKey.entries()) {
      if (list.length < 2) continue;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const b = list[j];
          if (a.context === b.context || a.context === 'always' || b.context === 'always') {
            conflicts.push({ canonical, first: a.name, second: b.name, contexts: [a.context, b.context] });
          }
        }
      }
    }
    this.stats.conflictsDetected = conflicts.length;
    return conflicts;
  }

  // resolves a live keypress against single-key and 2-step chord bindings matching activeContexts
  resolveKeyEvent(rawEvent, activeContexts = ['always'], nowMs = Date.now()) {
    const norm = normalizeIncomingKeyEvent(rawEvent);
    if (this.macroRecording && this.recordedEvents.length < this.maxMacroLength) {
      this.recordedEvents.push({ ...norm, ts: nowMs });
    }
    if (!norm.key) return { status: 'ignored' };

    if (this.pendingChord.length > 0 && nowMs - this.pendingChordAt > this.chordTimeoutMs) {
      this.pendingChord = [];
      this.pendingChordAt = 0;
      this.stats.chordTimeouts += 1;
    }

    const ctxSet = new Set(Array.isArray(activeContexts) ? activeContexts : ['always']);
    ctxSet.add('always');

    const candidatePrefix = this.pendingChord.concat([norm]);
    const prefixMatches = [];
    let exactMatch = null;

    for (const entry of this.bindings.values()) {
      if (!ctxSet.has(entry.context)) continue;
      if (entry.chord.length < candidatePrefix.length) continue;
      let prefixOk = true;
      for (let k = 0; k < candidatePrefix.length; k++) {
        if (!matchSingleChordStep(entry.chord[k], candidatePrefix[k])) {
          prefixOk = false;
          break;
        }
      }
      if (!prefixOk) continue;
      if (entry.chord.length === candidatePrefix.length) {
        if (!exactMatch || entry.context !== 'always') exactMatch = entry;
      } else {
        prefixMatches.push(entry);
      }
    }

    if (prefixMatches.length > 0 && !exactMatch) {
      this.pendingChord = candidatePrefix;
      this.pendingChordAt = nowMs;
      return { status: 'pending-chord', pending: formatChordCanonical(candidatePrefix), candidates: prefixMatches.map((m) => m.name) };
    }

    this.pendingChord = [];
    this.pendingChordAt = 0;
    if (exactMatch) {
      this.stats.matched += 1;
      return { status: 'matched', command: exactMatch.name, binding: exactMatch };
    }
    this.stats.misses += 1;
    return { status: 'unmatched', event: norm };
  }

  // safe user override file loader (~/.hhr/keybindings.json) — ignores corrupted JSON cleanly without killing startup
  loadOverridesFromFile(filePath = null) {
    const target = filePath || path.join(os.homedir(), '.hhr', 'keybindings.json');
    let raw = '';
    try {
      if (!fs.existsSync(target)) return { loaded: 0, errors: [] };
      raw = fs.readFileSync(target, 'utf8');
    } catch (err) {
      return { loaded: 0, errors: [err && err.message ? err.message : String(err)] };
    }
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      return { loaded: 0, errors: [`Invalid keybindings JSON: ${err && err.message ? err.message : String(err)}`] };
    }
    const list = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' ? Object.entries(parsed).map(([name, key]) => ({ name, key })) : []);
    let loaded = 0;
    const errors = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item !== 'object' || !item.name || !item.key) continue;
      const ok = this.register({ ...item, builtin: false });
      if (ok) loaded += 1;
      else errors.push(`Rejected invalid binding "${item.name}": "${item.key}"`);
    }
    return { loaded, errors };
  }

  saveOverridesToFile(filePath = null) {
    const target = filePath || path.join(os.homedir(), '.hhr', 'keybindings.json');
    const custom = [];
    for (const entry of this.bindings.values()) {
      if (!entry.builtin) custom.push({ name: entry.name, key: entry.key, description: entry.description, context: entry.context, category: entry.category });
    }
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = `${target}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(custom, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, target);
      return { ok: true, count: custom.length, path: target };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  startMacro() {
    this.macroRecording = true;
    this.recordedEvents = [];
    return true;
  }

  stopMacro() {
    this.macroRecording = false;
    return this.recordedEvents.slice();
  }

  listByCategory(filterNeedle = '') {
    const needle = String(filterNeedle || '').trim().toLowerCase();
    const groups = new Map();
    for (const entry of this.bindings.values()) {
      if (needle) {
        const hay = `${entry.name} ${entry.key} ${entry.description} ${entry.category}`.toLowerCase();
        if (!hay.includes(needle)) continue;
      }
      if (!groups.has(entry.category)) groups.set(entry.category, []);
      groups.get(entry.category).push(entry);
    }
    return groups;
  }
}

// translates internal "Ctrl+..." labels into Cmd/Option glyphs cleanly when user is on macOS if desired
function formatDisplayKey(keySpec, platform = process.platform) {
  const raw = String(keySpec || '').trim();
  if (!raw) return '';
  if (platform !== 'darwin') return raw;
  return raw
    .replace(/\bSuper\+/gi, 'Cmd+')
    .replace(/\bAlt\+/gi, 'Opt+')
    .replace(/\bMeta\+/gi, 'Opt+');
}

// clips plain visible length safely when building footer rows without dragging ansi.js dependency into bootstrap errors
function clipPlainText(text, maxLen) {
  const s = String(text == null ? '' : text);
  const limit = Math.max(0, Math.floor(Number(maxLen) || 0));
  if (s.length <= limit) return s;
  if (limit <= 1) return s.slice(0, limit);
  return `${s.slice(0, limit - 1)}…`;
}

// original footer renderer kept backward-compatible while tolerating null theme tokens or tiny widths
function renderShortcuts(width, { conversation = false, shortcuts = SHORTCUTS, platform = process.platform } = {}) {
  const available = Math.max(1, Math.floor(Number(width) || 80));
  const safeList = Array.isArray(shortcuts) ? shortcuts : SHORTCUTS;
  const activeExtras = safeList
    .filter((shortcut) => shortcut && shortcut.key && shortcut.description && (!shortcut.conversation || conversation))
    .map((shortcut) => [formatDisplayKey(shortcut.key, platform), shortcut.description]);

  const base = conversation ? [
    [['Wheel/PgUp/Dn', 'scroll'], ['Ctrl+O', 'details'], ['Shift+drag', 'select text'], ['Ctrl+Shift+C', 'copy'], ['^P', 'commands'], ['^N', 'new'], ['^Tab', 'sessions'], ['Ctrl+C', 'exit']],
    [['Wheel/PgUp/Dn', 'scroll'], ['Ctrl+O', 'details'], ['Shift+drag', 'select text'], ['Ctrl+Shift+C', 'copy'], ['^P', 'cmds'], ['Ctrl+C', 'exit']],
    [['Wheel/PgUp/Dn', 'scroll'], ['Ctrl+O', 'details'], ['Shift+drag', 'select text'], ['Ctrl+Shift+C', 'copy'], ['Ctrl+C', 'exit']],
    [['Wheel/PgUp/Dn', 'scroll'], ['^P', 'commands'], ['^N', 'new'], ['^Tab', 'sessions'], ['$name', 'skills'], ['Ctrl+C', 'exit']],
    [['Wheel/PgUp/Dn', 'scroll'], ['^P', 'cmds'], ['^N', 'new'], ['^Tab', 'sessions'], ['Ctrl+C', 'exit']],
    [['Wheel/PgUp/Dn', 'scroll'], ['^P', 'cmds'], ['^Tab', 'sessions'], ['Ctrl+C', 'exit']],
    [['Wheel/PgUp/Dn', 'scroll'], ['Ctrl+C', 'exit']],
    [['Ctrl+C', 'exit']],
  ] : [
    [['^P', 'commands'], ['^N', 'new session'], ['^Tab', 'next session'], ['$name', 'skills'], ['Ctrl+C', 'exit']],
    [['^P', 'commands'], ['^N', 'new'], ['^Tab', 'sessions'], ['$name', 'skills'], ['Ctrl+C', 'exit']],
    [['^P', 'cmds'], ['^N', 'new'], ['$name', 'skills'], ['Ctrl+C', 'exit']],
    [['^P', 'cmds'], ['Ctrl+C', 'exit']],
    [['Ctrl+C', 'exit']],
  ];

  const options = [
    ...base.map((items) => items.concat(activeExtras)),
    ...base,
  ];
  const plainLength = (items) => {
    let sum = 0;
    for (let i = 0; i < items.length; i++) {
      sum += items[i][0].length + 3 + items[i][1].length;
    }
    return sum + Math.max(0, items.length - 1) * 3;
  };
  const variants = options.find((items) => plainLength(items) <= available);
  if (!variants) return '';

  const keyPaint = colors && typeof colors.accent === 'function' ? colors.accent : (v) => String(v);
  const labelPaint = colors && typeof colors.dim === 'function' ? colors.dim : (v) => String(v);
  return variants.map(([shortcut, action]) => `${keyPaint(`[${shortcut}]`)} ${labelPaint(action)}`).join(labelPaint(' · '));
}

// builds categorized interactive shortcut cheatsheet box lines + clickable hit regions for modal display
function renderShortcutsOverlay(width = 80, height = 24, options = {}) {
  const outer = Math.max(34, Math.min(Math.floor(Number(width) || 80), 96));
  const inner = outer - 4;
  const maxRows = Math.max(10, Math.floor(Number(height) || 24) - 4);
  const registry = options.registry instanceof KeymapRegistry ? options.registry : new KeymapRegistry();
  const query = String(options.query || '').trim();
  const selectedIdx = Math.max(0, Math.floor(Number(options.selection) || 0));
  const platform = String(options.platform || process.platform);
  const ascii = process.env.HHR_ASCII === '1';

  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };
  const borderPaint = colors && typeof colors.border === 'function' ? colors.border : (v) => String(v);
  const accentPaint = colors && typeof colors.accent === 'function' ? colors.accent : (v) => String(v);
  const fgPaint = colors && typeof colors.fg === 'function' ? colors.fg : (v) => String(v);
  const dimPaint = colors && typeof colors.dim === 'function' ? colors.dim : (v) => String(v);

  const flatRows = [];
  const grouped = registry.listByCategory(query);
  for (const [catName, list] of grouped.entries()) {
    flatRows.push({ kind: 'header', category: catName });
    for (let i = 0; i < list.length; i++) {
      flatRows.push({ kind: 'item', entry: list[i], category: catName });
    }
  }

  const lines = [];
  const regions = [];
  const title = query ? `SHORTCUTS ("${clipPlainText(query, 20)}")` : 'KEYBOARD SHORTCUTS';
  const topFill = Math.max(2, outer - title.length - 5);
  lines.push(borderPaint(`${b.tl}${b.h} `) + accentPaint(title) + borderPaint(` ${b.h.repeat(topFill)}${b.tr}`));

  const itemIndices = [];
  for (let i = 0; i < flatRows.length; i++) {
    if (flatRows[i].kind === 'item') itemIndices.push(i);
  }
  const activeItemFlatIdx = itemIndices.length ? itemIndices[Math.min(selectedIdx, itemIndices.length - 1)] : -1;
  const bodyBudget = Math.max(4, maxRows - 4);
  let start = 0;
  if (activeItemFlatIdx >= bodyBudget) {
    start = Math.min(flatRows.length - bodyBudget, Math.max(0, activeItemFlatIdx - Math.floor(bodyBudget / 2)));
  }
  const slice = flatRows.slice(start, start + bodyBudget);

  if (!slice.length) {
    lines.push(`${borderPaint(b.v)} ${fgPaint(clipPlainText('No shortcuts match filter.', inner).padEnd(inner))} ${borderPaint(b.v)}`);
  } else {
    for (let i = 0; i < slice.length; i++) {
      const row = slice[i];
      const absIdx = start + i;
      if (row.kind === 'header') {
        const headerText = `${row.category.toUpperCase()} `;
        const rule = b.h.repeat(Math.max(1, inner - headerText.length));
        lines.push(`${borderPaint(b.v)} ${accentPaint(headerText)}${dimPaint(rule)} ${borderPaint(b.v)}`);
      } else {
        const isSel = absIdx === activeItemFlatIdx;
        const dispKey = formatDisplayKey(row.entry.canonical || row.entry.key, platform);
        const keyCol = `[${dispKey}]`.padEnd(16);
        const descBudget = Math.max(6, inner - 19);
        const descCol = clipPlainText(row.entry.description, descBudget);
        const plainPad = ' '.repeat(Math.max(0, inner - 2 - keyCol.length - 1 - descCol.length));
        const pointer = isSel ? accentPaint('› ') : '  ';
        const rowBody = `${pointer}${accentPaint(keyCol)} ${fgPaint(descCol)}${plainPad}`;
        const rowLineIdx = lines.length;
        lines.push(`${borderPaint(b.v)} ${rowBody} ${borderPaint(b.v)}`);
        regions.push({ kind: 'shortcut', name: row.entry.name, key: row.entry.key, row: rowLineIdx, x1: 1, x2: outer - 2 });
      }
    }
  }

  const footerText = clipPlainText('[↑/↓] Select   [Type] Filter   [Esc] Close', inner);
  const footerPad = ' '.repeat(Math.max(0, inner - footerText.length));
  lines.push(`${borderPaint(b.v)} ${dimPaint(footerText)}${footerPad} ${borderPaint(b.v)}`);
  lines.push(borderPaint(`${b.bl}${b.h.repeat(Math.max(2, outer - 2))}${b.br}`));
  lines.regions = regions;
  lines.width = outer;
  return lines;
}

// replays recorded keystroke events cleanly through a target registry with cycle guard
function replayMacroEvents(registry, events, contexts = ['always']) {
  if (!(registry instanceof KeymapRegistry)) throw new Error('replayMacroEvents requires a KeymapRegistry instance.');
  const list = Array.isArray(events) ? events : [];
  const actions = [];
  for (let i = 0; i < list.length && i < 256; i++) {
    const res = registry.resolveKeyEvent(list[i], contexts, Number(list[i] && list[i].ts) || (Date.now() + i * 50));
    actions.push(res);
  }
  return actions;
}

// decodes raw xterm / CSI-u / modifyOtherKeys / SS3 escape sequences into normalized key objects
const RAW_SEQUENCE_TABLE = {
  '\x1b[A': { key: 'up' },
  '\x1b[B': { key: 'down' },
  '\x1b[C': { key: 'right' },
  '\x1b[D': { key: 'left' },
  '\x1b[H': { key: 'home' },
  '\x1b[F': { key: 'end' },
  '\x1b[1~': { key: 'home' },
  '\x1b[4~': { key: 'end' },
  '\x1b[2~': { key: 'insert' },
  '\x1b[3~': { key: 'delete' },
  '\x1b[5~': { key: 'pageup' },
  '\x1b[6~': { key: 'pagedown' },
  '\x1bOH': { key: 'home' },
  '\x1bOF': { key: 'end' },
  '\x1bOP': { key: 'f1' },
  '\x1bOQ': { key: 'f2' },
  '\x1bOR': { key: 'f3' },
  '\x1bOS': { key: 'f4' },
  '\x1b[15~': { key: 'f5' },
  '\x1b[17~': { key: 'f6' },
  '\x1b[18~': { key: 'f7' },
  '\x1b[19~': { key: 'f8' },
  '\x1b[20~': { key: 'f9' },
  '\x1b[21~': { key: 'f10' },
  '\x1b[23~': { key: 'f11' },
  '\x1b[24~': { key: 'f12' },
  '\x1b[Z': { key: 'tab', shift: true },
  '\x7f': { key: 'backspace' },
  '\b': { key: 'backspace', ctrl: true },
  '\r': { key: 'return' },
  '\n': { key: 'return' },
  '\t': { key: 'tab' },
  '\x1b': { key: 'escape' },
};

// translates xterm modifier bitmask (1 + shift*1 + alt*2 + ctrl*4 + super*8) into booleans
function decodeModifierMask(maskNum) {
  const n = Math.max(0, Math.floor(Number(maskNum) || 1) - 1);
  return {
    shift: Boolean(n & 1),
    meta: Boolean(n & 2),
    ctrl: Boolean(n & 4),
    super: Boolean(n & 8),
  };
}

// handles split terminal packets, CSI-u (\x1b[99;5u), modifyOtherKeys (\x1b[27;5;99~), and Alt+<key> combos
class TerminalSequenceDecoder {
  constructor() {
    this.pending = '';
    this.decodedCount = 0;
  }

  feed(chunk) {
    const raw = this.pending + (Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk == null ? '' : chunk));
    this.pending = '';
    const events = [];
    let i = 0;

    while (i < raw.length) {
      if (raw[i] !== '\x1b') {
        const ch = raw[i];
        const code = ch.charCodeAt(0);
        if (RAW_SEQUENCE_TABLE[ch]) {
          events.push({ ctrl: false, shift: false, meta: false, super: false, ...RAW_SEQUENCE_TABLE[ch], sequence: ch });
        } else if (code >= 1 && code <= 26) {
          events.push({ ctrl: true, shift: false, meta: false, super: false, key: String.fromCharCode(96 + code), sequence: ch });
        } else {
          const isUpper = ch >= 'A' && ch <= 'Z';
          events.push({ ctrl: false, shift: isUpper, meta: false, super: false, key: isUpper ? ch.toLowerCase() : ch, str: ch, sequence: ch });
        }
        i += 1;
        this.decodedCount += 1;
        continue;
      }

      // bare ESC at end of chunk might be incomplete sequence — caller can flush or feed more bytes
      if (i + 1 >= raw.length) {
        this.pending = raw.slice(i);
        break;
      }
      const next = raw[i + 1];
      if (next !== '[' && next !== 'O') {
        // Alt+<char> sent as ESC + single byte
        const altChar = next;
        const isUpper = altChar >= 'A' && altChar <= 'Z';
        events.push({ ctrl: false, shift: isUpper, meta: true, super: false, key: isUpper ? altChar.toLowerCase() : altChar, str: altChar, sequence: raw.slice(i, i + 2) });
        i += 2;
        this.decodedCount += 1;
        continue;
      }

      // match full CSI sequence \x1b[ ... <final byte 0x40..0x7E> or SS3 \x1bO<char>
      if (next === 'O') {
        if (i + 2 >= raw.length) { this.pending = raw.slice(i); break; }
        const ss3 = raw.slice(i, i + 3);
        const mapped = RAW_SEQUENCE_TABLE[ss3] || { key: raw[i + 2].toLowerCase() };
        events.push({ ctrl: false, shift: false, meta: false, super: false, ...mapped, sequence: ss3 });
        i += 3;
        this.decodedCount += 1;
        continue;
      }

      let end = i + 2;
      while (end < raw.length) {
        const b = raw.charCodeAt(end);
        if (b >= 0x40 && b <= 0x7e) break;
        end += 1;
      }
      if (end >= raw.length) {
        if (raw.length - i > 64) {
          events.push({ ctrl: false, shift: false, meta: false, super: false, key: 'escape', sequence: '\x1b' });
          i += 1;
        } else {
          this.pending = raw.slice(i);
          break;
        }
        continue;
      }

      const fullSeq = raw.slice(i, end + 1);
      i = end + 1;
      this.decodedCount += 1;

      if (RAW_SEQUENCE_TABLE[fullSeq]) {
        events.push({ ctrl: false, shift: false, meta: false, super: false, ...RAW_SEQUENCE_TABLE[fullSeq], sequence: fullSeq });
        continue;
      }
      // CSI-u: \x1b[<codepoint>;<modifiers>u
      const csiU = fullSeq.match(/^\x1b\[(\d+)(?:;(\d+))?u$/);
      if (csiU) {
        const cp = parseInt(csiU[1], 10);
        const mods = decodeModifierMask(csiU[2] || 1);
        const ch = cp === 13 ? 'return' : cp === 9 ? 'tab' : cp === 27 ? 'escape' : cp === 32 ? 'space' : String.fromCodePoint(cp).toLowerCase();
        events.push({ ...mods, key: ch, sequence: fullSeq });
        continue;
      }
      // xterm modifyOtherKeys: \x1b[27;<mod>;<codepoint>~
      const mok = fullSeq.match(/^\x1b\[27;(\d+);(\d+)~$/);
      if (mok) {
        const mods = decodeModifierMask(mok[1]);
        const cp = parseInt(mok[2], 10);
        const ch = cp === 13 ? 'return' : cp === 9 ? 'tab' : cp === 27 ? 'escape' : String.fromCodePoint(cp).toLowerCase();
        events.push({ ...mods, key: ch, sequence: fullSeq });
        continue;
      }
      // modified arrow/home/end/tab: \x1b[1;<mod><final>
      const modNav = fullSeq.match(/^\x1b\[1;(\d+)([A-Z])$/);
      if (modNav) {
        const mods = decodeModifierMask(modNav[1]);
        const navMap = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', I: 'tab', P: 'f1', Q: 'f2', R: 'f3', S: 'f4' };
        events.push({ ...mods, key: navMap[modNav[2]] || modNav[2].toLowerCase(), sequence: fullSeq });
        continue;
      }
      events.push({ ctrl: false, shift: false, meta: false, super: false, key: 'unknown-escape', sequence: fullSeq });
    }
    return events;
  }

  flushEscape() {
    if (this.pending === '\x1b') {
      this.pending = '';
      return [{ ctrl: false, shift: false, meta: false, super: false, key: 'escape', sequence: '\x1b' }];
    }
    const left = this.pending;
    this.pending = '';
    return left ? [{ ctrl: false, shift: false, meta: false, super: false, key: left, sequence: left }] : [];
  }
}

// audits registered keybindings against terminal hazards (Ctrl+S XOFF, Ctrl+Q XON, Ctrl+Z SIGTSTP, duplicate keys)
function auditKeymapHealth(registry) {
  const reg = registry instanceof KeymapRegistry ? registry : new KeymapRegistry();
  const conflicts = reg.detectConflicts();
  const warnings = [];
  const posixHazards = new Set(['Ctrl+S', 'Ctrl+Q', 'Ctrl+Z', 'Ctrl+\\']);

  for (const entry of reg.bindings.values()) {
    const first = entry.canonical.split(' ')[0];
    if (posixHazards.has(first)) {
      warnings.push({ name: entry.name, key: entry.canonical, issue: `POSIX TTY signal/flow-control key "${first}" relies on raw mode.` });
    }
    if (entry.chord.length > 2) {
      warnings.push({ name: entry.name, key: entry.canonical, issue: 'Chords deeper than 2 strokes hurt discoverability.' });
    }
  }
  return {
    ok: conflicts.length === 0,
    totalBindings: reg.bindings.size,
    conflicts,
    warnings,
  };
}

// interactive state controller for modal shortcut cheatsheet filtering & selection
class ShortcutOverlayController {
  constructor(registry = null) {
    this.registry = registry instanceof KeymapRegistry ? registry : new KeymapRegistry();
    this.query = '';
    this.selection = 0;
  }

  setQuery(q) {
    this.query = String(q == null ? '' : q);
    this.selection = 0;
  }

  filteredEntries() {
    const groups = this.registry.listByCategory(this.query);
    const out = [];
    for (const list of groups.values()) {
      for (let i = 0; i < list.length; i++) out.push(list[i]);
    }
    return out;
  }

  moveSelection(delta) {
    const count = this.filteredEntries().length;
    if (!count) { this.selection = 0; return 0; }
    this.selection = ((this.selection + delta) % count + count) % count;
    return this.selection;
  }

  selectedEntry() {
    const list = this.filteredEntries();
    if (!list.length) return null;
    return list[Math.min(this.selection, list.length - 1)] || null;
  }
}

// preset alternate keymap profiles so users coming from Vim or Emacs get familiar nav bindings without clashes
const KEYMAP_PRESETS = {
  default: {},
  'vim-nav': {
    'scroll-page-up': 'Ctrl+U',
    'scroll-page-down': 'Ctrl+D',
    'next-session': 'Ctrl+L',
    'command-palette': 'Ctrl+P',
  },
  'emacs-classic': {
    'clear-line': 'Ctrl+K',
    'history-search': 'Ctrl+R',
    'interrupt-exit': 'Ctrl+G',
  },
  'compact-laptop': {
    'sidebar-collapse': 'Alt+B',
    'toggle-thinking': 'Alt+T',
    'toggle-progress-detail': 'Alt+G',
  },
};

// switches active keymap preset, diffs custom overrides against defaults, and generates Markdown cheat sheets
class KeymapProfileManager {
  constructor(registry = null) {
    this.registry = registry instanceof KeymapRegistry ? registry : new KeymapRegistry();
    this.activeProfile = 'default';
    this.defaultSnapshot = new Map();
    for (const [name, entry] of this.registry.bindings.entries()) {
      this.defaultSnapshot.set(name, entry.canonical);
    }
  }

  applyProfile(profileName) {
    const key = String(profileName || '').trim().toLowerCase();
    const overrides = KEYMAP_PRESETS[key];
    if (!overrides) return { ok: false, error: `Unknown keymap profile "${profileName}".` };

    // restore factory bindings before applying profile deltas cleanly
    for (const [name, canonical] of this.defaultSnapshot.entries()) {
      const existing = this.registry.bindings.get(name);
      if (existing) {
        this.registry.register({ ...existing, key: canonical, builtin: true });
      }
    }
    let applied = 0;
    for (const [bindName, newCombo] of Object.entries(overrides)) {
      const cur = this.registry.bindings.get(bindName);
      if (cur && this.registry.register({ ...cur, key: newCombo, builtin: false })) {
        applied += 1;
      }
    }
    this.activeProfile = key;
    return { ok: true, profile: key, applied, conflicts: this.registry.detectConflicts() };
  }

  diffFromDefaults() {
    const diffs = [];
    for (const [name, entry] of this.registry.bindings.entries()) {
      const orig = this.defaultSnapshot.get(name);
      if (!orig) {
        diffs.push({ kind: 'added', name, current: entry.canonical });
      } else if (orig !== entry.canonical) {
        diffs.push({ kind: 'rebound', name, defaultKey: orig, current: entry.canonical });
      }
    }
    for (const [name, orig] of this.defaultSnapshot.entries()) {
      if (!this.registry.bindings.has(name)) {
        diffs.push({ kind: 'removed', name, defaultKey: orig });
      }
    }
    return diffs;
  }

  exportMarkdownReference(platform = process.platform) {
    const groups = this.registry.listByCategory();
    const lines = [`# HHR Keybindings (${this.activeProfile})`, ''];
    for (const [cat, list] of groups.entries()) {
      lines.push(`## ${cat}`);
      lines.push('| Binding | Action | Context |');
      lines.push('| --- | --- | --- |');
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        lines.push(`| \`${formatDisplayKey(e.canonical, platform)}\` | ${e.description} | ${e.context} |`);
      }
      lines.push('');
    }
    return lines.join('\n');
  }
}

// modal-specific footer hint builder so overlays (/workflow, /git, /sessions, /models) share one crisp renderer
const VIEW_HINT_PRESETS = {
  workflow: [['↑/↓', 'select'], ['P', 'pause/resume'], ['C/Enter', 'continue'], ['R', 'retry'], ['S', 'skip'], ['G', 'graph'], ['Esc', 'close']],
  git: [['↑/↓', 'files'], ['Space', 'stage'], ['C', 'commit'], ['B', 'branch'], ['Esc', 'close']],
  models: [['Type', 'filter'], ['↑/↓', 'select'], ['Enter', 'switch'], ['Esc', 'close']],
  sessions: [['↑/↓', 'browse'], ['X/Del', 'close tab'], ['C', 'clear all'], ['Esc', 'back']],
  providers: [['↑/↓', 'select'], ['T', 'test'], ['K', 'set key'], ['S/X', 'kaggle'], ['Esc', 'close']],
  palette: [['Type', 'search'], ['↑/↓', 'pick'], ['PgUp/Dn', 'page'], ['Enter', 'run'], ['Esc', 'close']],
};

function renderContextualViewHints(viewName, width = 80, platform = process.platform) {
  const key = String(viewName || '').trim().toLowerCase();
  const pairs = VIEW_HINT_PRESETS[key];
  if (!pairs || !pairs.length) return renderShortcuts(width, { platform });
  const maxW = Math.max(12, Math.floor(Number(width) || 80));
  const keyPaint = colors && typeof colors.accent === 'function' ? colors.accent : (v) => String(v);
  const dimPaint = colors && typeof colors.dim === 'function' ? colors.dim : (v) => String(v);
  const chosen = [];
  let plainUsed = 0;

  for (let i = 0; i < pairs.length; i++) {
    const kDisp = formatDisplayKey(pairs[i][0], platform);
    const desc = pairs[i][1];
    const chunkLen = kDisp.length + 3 + desc.length + (chosen.length ? 3 : 0);
    if (plainUsed + chunkLen > maxW && chosen.length > 0) break;
    plainUsed += chunkLen;
    chosen.push(`${keyPaint(`[${kDisp}]`)} ${dimPaint(desc)}`);
  }
  return chosen.join(dimPaint(' · '));
}

// formats diagnostic keymap health + custom binding delta report cleanly for /doctor or CLI checks
function formatKeymapHealthReport(registry, platform = process.platform) {
  const reg = registry instanceof KeymapRegistry ? registry : new KeymapRegistry({ platform });
  const audit = auditKeymapHealth(reg);
  const mgr = new KeymapProfileManager(reg);
  const diffs = mgr.diffFromDefaults();
  const lines = [
    `Keymap Registry: ${audit.totalBindings} bindings · conflicts=${audit.conflicts.length} · warnings=${audit.warnings.length} · platform=${platform}`,
  ];
  for (let i = 0; i < audit.conflicts.length; i++) {
    const c = audit.conflicts[i];
    lines.push(`  [CONFLICT] ${c.canonical}: ${c.first} vs ${c.second} (${c.contexts.join('/')})`);
  }
  for (let i = 0; i < audit.warnings.length; i++) {
    const w = audit.warnings[i];
    lines.push(`  [WARN] ${w.name} (${w.key}): ${w.issue}`);
  }
  if (diffs.length) {
    lines.push(`  Customizations: ${diffs.map((d) => `${d.name}->${d.current || d.kind}`).join(', ')}`);
  }
  return { ok: audit.ok, lines, audit };
}

function runShortcutsSelfCheck() {
  const reg = new KeymapRegistry();
  const conflicts = reg.detectConflicts();
  reg.register({ name: 'test-chord', key: 'Ctrl+K Ctrl+S', description: 'save keymap', context: 'always', builtin: false });
  const r1 = reg.resolveKeyEvent({ ctrl: true, key: 'k' }, ['always'], 1000);
  const r2 = reg.resolveKeyEvent({ ctrl: true, key: 's' }, ['always'], 1050);
  const overlay = renderShortcutsOverlay(72, 20, { registry: reg });
  const dec = new TerminalSequenceDecoder();
  const csiDecoded = dec.feed('\x1b[99;5u\x1b[1;5I');
  const audit = auditKeymapHealth(reg);
  const profMgr = new KeymapProfileManager(new KeymapRegistry());
  const profRes = profMgr.applyProfile('compact-laptop');
  const md = profMgr.exportMarkdownReference('linux');
  const viewHint = renderContextualViewHints('workflow', 72);
  const rep = formatKeymapHealthReport(reg, 'linux');
  return {
    ok: r1.status === 'pending-chord'
      && r2.status === 'matched'
      && r2.command === 'test-chord'
      && overlay.length >= 6
      && conflicts.length === 0
      && csiDecoded.length === 2
      && csiDecoded[0].ctrl === true
      && csiDecoded[0].key === 'c'
      && csiDecoded[1].key === 'tab'
      && audit.totalBindings >= 10
      && profRes.ok && profRes.applied >= 2 && md.includes('# HHR Keybindings')
      && viewHint.includes('pause/resume')
      && rep.ok,
    bindingCount: reg.bindings.size,
    conflicts: conflicts.length,
    overlayRows: overlay.length,
  };
}

module.exports = {
  renderShortcuts,
  renderShortcutsOverlay,
  renderContextualViewHints,
  formatKeymapHealthReport,
  SHORTCUTS,
  EXTENDED_SHORTCUTS,
  VIEW_HINT_PRESETS,
  KEY_ALIASES,
  MODIFIER_ALIASES,
  RAW_SEQUENCE_TABLE,
  KEYMAP_PRESETS,
  KeymapRegistry,
  KeymapProfileManager,
  TerminalSequenceDecoder,
  ShortcutOverlayController,
  decodeModifierMask,
  auditKeymapHealth,
  getShortcut,
  getShortcutsByContext,
  parseKeyChord,
  formatChordCanonical,
  normalizeIncomingKeyEvent,
  matchSingleChordStep,
  formatDisplayKey,
  replayMacroEvents,
  runShortcutsSelfCheck,
};