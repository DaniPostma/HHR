const theme = require('./theme');

// ---------------------------------------------------------------------------
// 1.6.0 "GOATED" warm-palette painters. Every color role in the approval card
// resolves through a theme painter — no hardcoded hex anywhere — so the card
// picks up the warm Obsidian palette (warm border frame, warm-fg action
// summary, terracotta key-hint brackets, warm-muted mode descriptions) from
// theme.js directly. Fallback chains keep non-Obsidian themes rendering.
// ---------------------------------------------------------------------------
const paintAccent = (...args) => (theme.colors.accent || theme.colors.fg)(...args);
const paintTerracottaDeep = (...args) =>
  (theme.colors.accentDeep || theme.colors.accent || theme.colors.fg)(...args);
const paintWarmFg = (...args) => (theme.colors.fg || theme.colors.dim)(...args);
const paintWarmMuted = (...args) => (theme.colors.muted || theme.colors.dim)(...args);

const PERMISSION_MODES = [
  {
    id: 'auto',
    label: 'Auto send',
    description: 'Send every prompt to the model right away, with no confirmation step.',
  },
  {
    id: 'confirm-before-send',
    label: 'Confirm before send',
    description: 'Review each prompt before it leaves this terminal.',
  },
  {
    id: 'full-access',
    label: 'Full access (this run)',
    description: 'Run file edits and shell commands without approval until this HHR run ends.',
  },
];

const DISCLAIMER = 'Full access skips edit and command approvals until this HHR run ends. Choose another mode to restore approval prompts.';

// 1.5.2 "Obsidian" presentation copy for the Claude-style approval card.
// 1.6.0 "GOATED": same copy, repainted through the warm-palette painters above.
const KICKER = 'approval required';
const TITLE = 'Prompt permissions';
const SUBTITLE = 'Choose how prompts are sent and when tools ask for approval.';

// ---------------------------------------------------------------------------
// 1.5.3 "Foundry" granular capability layer (SPEC-153 A11).
//
// Per-capability toggles layered on top of the three permission modes. The
// modes keep their ids and meaning; the toggles refine what each mode
// auto-allows at the tool level:
//   - read        always allowed (locked; reads never prompt)
//   - write       create/edit files
//   - shell       run shell commands
//   - network     fetch URLs, package installs
//   - destructive deletes, force ops, rollbacks (default OFF — SPEC rule:
//                 destructive ops stay approval-gated unless explicitly
//                 enabled by the operator)
//
// Decision model (resolveCapability):
//   - granular off (default) → exact 1.5.2 behavior, toggles ignored.
//   - granular on, auto / confirm-before-send → base auto-allow set {read}
//     extended by any toggled-on capability.
//   - granular on, full-access → all capabilities narrowed down to the
//     toggled-on set (a toggle turned OFF downgrades that capability to
//     "confirm", never silently denies).
// Pure logic only: no timers, no I/O, no new deps.
// ---------------------------------------------------------------------------
const CAPABILITIES = [
  { id: 'read', label: 'read', description: 'View files, search, read context', locked: true },
  { id: 'write', label: 'write', description: 'Create and edit files' },
  { id: 'shell', label: 'shell', description: 'Run shell commands' },
  { id: 'network', label: 'network', description: 'Fetch URLs, install packages' },
  { id: 'destructive', label: 'destructive', description: 'Deletes, force ops, rollbacks' },
];

const CAPABILITY_IDS = CAPABILITIES.map((capability) => capability.id);

// Read is always allowed; every other capability defaults to "confirm".
const DEFAULT_GRANTS = { read: true, write: false, shell: false, network: false, destructive: false };

const GRANULAR_NOTE =
  'Granular toggles refine what the active mode auto-allows. Reads stay allowed; destructive ops keep their approval gate unless explicitly enabled.';

// Capabilities a mode auto-allows before granular refinement. Reads are
// always allowed in every mode; full access covers everything until the run
// ends (its description and DISCLAIMER stay true).
function baseAutoAllow(modeId) {
  if (modeId === 'full-access') return new Set(CAPABILITY_IDS);
  return new Set(['read']);
}

// Fill in missing keys from DEFAULT_GRANTS and ignore unknown keys, so a
// partial or legacy grants object can never turn a capability on by accident.
// `read` is locked to true — reads are always allowed in every state.
function normalizeGrants(grants) {
  const state = {};
  for (const id of CAPABILITY_IDS) {
    if (id === 'read') {
      state[id] = true;
      continue;
    }
    state[id] = grants && grants[id] !== undefined ? Boolean(grants[id]) : DEFAULT_GRANTS[id];
  }
  return state;
}

// Sensible toggle presets when granular mode is switched on while a given
// mode is active: full access keeps granting write/shell/network (so turning
// granular on never silently narrows it) while destructive still requires
// explicit opt-in per the SPEC destructive-gate rule.
function defaultGrantsForMode(modeId) {
  if (modeId === 'full-access') {
    return { read: true, write: true, shell: true, network: true, destructive: false };
  }
  return { ...DEFAULT_GRANTS };
}

// Pure toggle: returns a NEW state object, never mutates the input. `read` is
// locked (always allowed) and unknown ids are ignored.
function toggleCapability(grants, capabilityId) {
  const state = normalizeGrants(grants);
  if (!CAPABILITY_IDS.includes(capabilityId)) return state;
  if (capabilityId === 'read') return state; // locked: reads are always allowed
  state[capabilityId] = !state[capabilityId];
  return state;
}

// The single decision helper other modules (agent.js approval loop, tool
// contracts, index.js bindings) should call. Returns 'allow' | 'confirm'.
// Fail-safe: unknown mode or capability → 'confirm'; reads → 'allow'.
function resolveCapability(modeId, grants, capability, options = {}) {
  if (capability === 'read') return 'allow';
  if (!CAPABILITY_IDS.includes(capability)) return 'confirm';
  const base = baseAutoAllow(modeId);
  if (!options || !options.granular) {
    return base.has(capability) ? 'allow' : 'confirm'; // 1.5.2 behavior, untouched
  }
  const state = normalizeGrants(grants);
  if (modeId === 'full-access') {
    // Refinement narrows full access: OFF means "confirm", never silent deny.
    return state[capability] ? 'allow' : 'confirm';
  }
  // auto / confirm-before-send: toggles extend the base auto-allow set.
  if (state[capability]) return 'allow';
  return base.has(capability) ? 'allow' : 'confirm';
}

// One-line human summary for status bars / logs: which capabilities the
// granular layer would auto-allow right now.
function describeGrants(grants, options = {}) {
  if (!options || !options.granular) return 'granular off (mode defaults)';
  const state = normalizeGrants(grants);
  const on = CAPABILITY_IDS.filter((id) => id !== 'read' && state[id]);
  return on.length ? `granular auto-allow: ${on.join(', ')}` : 'granular: reads only';
}

// ---------------------------------------------------------------------------
// Compact capability matrix renderer. Returns bare lines (no card border) so
// it can be embedded in the approval card below or reused by other cards
// (e.g. the tool-confirm view). No selection cursor unless selectedCapability
// names a row.
// ---------------------------------------------------------------------------
function capabilityStateText(state, id) {
  if (id === 'read') return 'always';
  return state[id] ? '[x] allow' : '[ ] confirm';
}

function renderCapabilityMatrix(width, grants = DEFAULT_GRANTS, selectedCapability = null, options = {}) {
  const terminalWidth = Math.max(1, Math.floor(Number(width) || 80));
  const innerWidth = Math.max(1, Math.min(terminalWidth - 4, 68));
  const state = normalizeGrants(grants);
  const labelWidth = 12; // 'destructive' + breathing room
  const stateWidth = 12; // '[ ] confirm' + breathing room
  const descWidth = innerWidth - 3 - labelWidth - stateWidth;
  const lines = [];
  const headerText = options.header === undefined ? 'capabilities' : String(options.header);
  if (headerText) lines.push(theme.colors.dim(`${headerText} · granular`));
  for (const capability of CAPABILITIES) {
    const selected = capability.id === selectedCapability;
    const marker = selected ? paintAccent('›') : ' ';
    const stateText = capabilityStateText(state, capability.id);
    const stateColor = state[capability.id] || capability.id === 'read' ? theme.colors.green : theme.colors.yellow;
    let row = ` ${marker} ${capability.label.padEnd(labelWidth)}${stateColor(stateText.padEnd(stateWidth))}`;
    if (descWidth >= 8) row += paintWarmMuted(capability.description.slice(0, descWidth));
    lines.push(row.replace(/ +$/, ''));
  }
  return lines;
}

function renderPermissions(width, selectedMode = 'auto', options = {}) {
  const granular = Boolean(options && (options.granular || options.grants || options.selectedCapability));
  const grants = normalizeGrants(options && options.grants ? options.grants : DEFAULT_GRANTS);
  const selectedCapability = (options && options.selectedCapability) || null;
  const terminalWidth = Math.max(1, Math.floor(Number(width) || 80));
  const innerWidth = Math.max(1, Math.min(terminalWidth - 4, 68));
  const ansiPattern = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;
  const visibleLength = (value) => Array.from(String(value).replace(ansiPattern, '')).length;
  const clip = (value) => {
    const text = String(value);
    let result = '';
    let used = 0;
    const totalWidth = visibleLength(text);
    const targetWidth = totalWidth > innerWidth ? Math.max(0, innerWidth - 1) : innerWidth;
    for (let index = 0; index < text.length && used < targetWidth;) {
      if (text[index] === '\x1b') {
        const match = text.slice(index).match(/^\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/);
        if (match) {
          result += match[0];
          index += match[0].length;
          continue;
        }
      }
      const point = text.codePointAt(index);
      const char = String.fromCodePoint(point);
      result += char;
      index += char.length;
      used += 1;
    }
    if (totalWidth > innerWidth) result += '…';
    if (ansiPattern.test(text)) result += '\x1b[0m';
    ansiPattern.lastIndex = 0;
    return result;
  };
  const pad = (value) => {
    const text = clip(value);
    return ` ${text}${' '.repeat(Math.max(0, innerWidth - visibleLength(text)))} `;
  };
  const border = (value) => theme.colors.border(value);
  const lines = [];
  const wrap = (value, limit) => {
    const result = [];
    let current = '';
    for (const word of String(value).split(/\s+/)) {
      if (current && current.length + word.length + 1 > limit) {
        result.push(current);
        current = '';
      }
      current += `${current ? ' ' : ''}${word}`;
    }
    if (current) result.push(current);
    return result.length ? result : [''];
  };
  // Accent-bracketed key hint: `[Y]` in terracotta, action word on warm muted.
  const keyHint = (key, action) =>
    theme.bold(paintAccent(`[${key}]`)) + paintWarmMuted(` ${action}`);
  const keyHints = [keyHint('Y', 'allow'), keyHint('N', 'deny'), keyHint('E', 'edit')]
    .join(theme.colors.dim(' · '));

  // Granular matrix rows fit even small cards; below this they would wrap.
  const showMatrix = granular && innerWidth >= 24;

  if (terminalWidth < 40) {
    if (innerWidth >= KICKER.length) lines.push(paintTerracottaDeep(clip(KICKER)));
    lines.push(theme.bold(theme.colors.fg(clip(TITLE))));
    PERMISSION_MODES.forEach((mode) => {
      const selected = mode.id === selectedMode;
      const marker = selected ? '› ' : '  ';
      const color = mode.id === 'auto' ? theme.colors.green : mode.id === 'full-access' ? theme.colors.red : theme.colors.yellow;
      lines.push(selected ? theme.colors.selection(clip(marker + mode.label)) : color(clip(marker + mode.label)));
    });
    if (showMatrix) {
      lines.push('');
      for (const row of renderCapabilityMatrix(terminalWidth, grants, selectedCapability, { header: '' })) {
        lines.push(clip(row));
      }
    }
    if (innerWidth >= 33) {
      lines.push(clip(keyHints));
    } else {
      // Stack the key hints so tiny terminals never see a truncated hint row.
      lines.push(clip(keyHint('Y', 'allow')));
      lines.push(clip(keyHint('N', 'deny')));
      lines.push(clip(keyHint('E', 'edit')));
    }
    const navHint = innerWidth >= 36 ? '↑/↓ select · enter apply · esc close' : '↑/↓ · enter · esc';
    lines.push(paintWarmFg(clip(navHint)));
    for (const line of wrap(DISCLAIMER, innerWidth)) {
      lines.push(theme.colors.warning(clip(line)));
    }
    return lines;
  }

  const widthOf = innerWidth + 2;
  const rule = (left, fill, right) => border(left + fill.repeat(widthOf) + right);
  const frame = (value, selected = false) => border('│') +
    (selected ? (theme.colors.selection || theme.colors.accent)(pad(value)) : (theme.colors.panel || theme.colors.surface)(pad(value))) +
    border('│');
  // Kicker sits in the top border like a backdrop label: ╭── approval required ──╮
  const legend = ` ${KICKER} `;
  const legendFill = widthOf - 2 - legend.length;
  if (legendFill >= 1) {
    lines.push(border('╭──') + paintTerracottaDeep(legend) + border('─'.repeat(legendFill)) + border('╮'));
  } else {
    lines.push(rule('╭', '─', '╮'));
  }
  lines.push(frame(''));
  lines.push(frame(theme.bold(theme.colors.fg(TITLE))));
  for (const sub of wrap(SUBTITLE, Math.max(1, innerWidth - 2))) {
    lines.push(frame(theme.colors.dim(`  ${sub}`)));
  }
  lines.push(frame(''));
  PERMISSION_MODES.forEach((mode, index) => {
    const selected = mode.id === selectedMode;
    const marker = selected ? theme.colors.accent('›') : ' ';
    const labelColor = mode.id === 'auto' ? theme.colors.green : mode.id === 'full-access' ? theme.colors.red : theme.colors.yellow;
    lines.push(frame(`${marker}  ${theme.bold(labelColor(mode.label))}`, selected));
    for (const description of wrap(mode.description, Math.max(1, innerWidth - 6))) {
      lines.push(frame(paintWarmMuted(`    ${description}`)));
    }
    if (index < PERMISSION_MODES.length - 1) lines.push(frame(''));
  });
  if (showMatrix) {
    lines.push(frame(''));
    for (const row of renderCapabilityMatrix(terminalWidth, grants, selectedCapability)) {
      lines.push(frame(row));
    }
    lines.push(frame(paintWarmFg(`  ${describeGrants(grants, { granular: true })}`)));
    lines.push(frame(theme.colors.dim('  space toggles the highlighted capability')));
  }
  lines.push(frame(''));
  for (const line of wrap(DISCLAIMER, innerWidth)) {
    lines.push(frame(theme.colors.warning(line)));
  }
  lines.push(frame(''));
  lines.push(frame(keyHints));
  lines.push(frame(paintWarmFg('↑/↓ select · enter apply · esc close')));
  lines.push(frame(''));
  lines.push(rule('╰', '─', '╯'));
  return lines;
}

module.exports = {
  PERMISSION_MODES,
  renderPermissions,
  // 1.5.3 granular capability layer (additive; legacy exports untouched).
  CAPABILITIES,
  CAPABILITY_IDS,
  DEFAULT_GRANTS,
  GRANULAR_NOTE,
  baseAutoAllow,
  normalizeGrants,
  defaultGrantsForMode,
  toggleCapability,
  resolveCapability,
  describeGrants,
  renderCapabilityMatrix,
};

function isGodMode() { return process.env.HHR_GOD === "1" || process.argv.includes("--god"); }
module.exports.isGodMode = isGodMode;
