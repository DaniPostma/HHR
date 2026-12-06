const theme = require('./theme');

// ---------------------------------------------------------------------------
// 1.6.0 "Goated" command palette, upgraded to the premium sectioned layout.
// theme.js owns every palette value (the warm charcoal flip and THEME_160 are
// T1's), so this file only selects painters: the newest token wins, the legacy
// name is the stable fallback. Every renderer below paints through this table,
// leaving HHR_NO_COLOR a no-op.
// ---------------------------------------------------------------------------
function resolvePainter(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'function') return candidate;
  }
  return (text) => String(text == null ? '' : text);
}

function themePaint(themeTable, name) {
  const paint = themeTable && themeTable.paint;
  return paint ? paint[name] : undefined;
}

const paint = {
  // Ink + chrome painters: warm off-white fg, muted mid-tone, terracotta
  // accent, warm dim, and the warm hairline border for panel frames.
  fg: (text) => resolvePainter(
    theme.colors.fg,
    themePaint(theme.THEME_160, 'fg'),
    themePaint(theme.THEME_150, 'fg'))(text),
  muted: (text) => resolvePainter(
    theme.colors.muted,
    themePaint(theme.THEME_160, 'muted'),
    themePaint(theme.THEME_150, 'muted'))(text),
  accent: (text) => resolvePainter(
    theme.colors.accent,
    themePaint(theme.THEME_160, 'accent'),
    themePaint(theme.THEME_150, 'accent'),
    theme.colors.focus)(text),
  dim: (text) => resolvePainter(
    theme.colors.dim,
    themePaint(theme.THEME_160, 'dim'),
    themePaint(theme.THEME_150, 'dim'))(text),
  border: (text) => resolvePainter(
    theme.colors.border,
    themePaint(theme.THEME_160, 'border'),
    themePaint(theme.THEME_150, 'border'),
    theme.colors.rule)(text),
  // Row surface fill: the panel token first, surface as the stable fallback.
  panel: (text) => resolvePainter(
    theme.colors.panel,
    themePaint(theme.THEME_160, 'panel'),
    theme.colors.surface,
    themePaint(theme.THEME_150, 'surface'))(text),
  // Status markers (FREE / LOCAL / "no match"): ok and warn tokens, with the
  // legacy green/warning/yellow names carrying the same roles meanwhile.
  ok: (text) => resolvePainter(
    theme.colors.ok,
    themePaint(theme.THEME_160, 'ok'),
    themePaint(theme.THEME_150, 'ok'),
    theme.colors.green)(text),
  warn: (text) => resolvePainter(
    theme.colors.warn,
    themePaint(theme.THEME_160, 'warn'),
    themePaint(theme.THEME_150, 'warn'),
    theme.colors.warning,
    theme.colors.yellow)(text),
  // Selected row tint: the theme's selection token is accent-tinted on
  // Obsidian; the accent painter itself is the last-resort tint.
  selection: (text) => resolvePainter(
    theme.selected,
    theme.colors.selection,
    theme.colors.accent)(text)
};

// ---------------------------------------------------------------------------
// Sections + commands. The section vocabulary is SESSION / AGENT / MODELS /
// CONFIG / SYSTEM (+ the appended LOCAL PROVIDERS group when local upstream
// models exist). The array order is also the selection order: index.js filters
// COMMANDS with the same substring rule and maps paletteSelection into this
// exact order, so the highlighted row and the command run on Enter always
// agree — reorder or reword ONLY with that contract in mind. Descriptions and
// categories double as the search haystack.
// ---------------------------------------------------------------------------
const COMMANDS = [
  // Session
  ['/sessions', 'Browse open sessions', 'Session'],
  ['/new', 'Start a new session', 'Session'],
  ['/rename', 'Rename the current session', 'Session'],
  ['/close', 'Close the current session', 'Session'],
  ['/context', 'Show session context', 'Session'],
  ['/export', 'Export transcript (markdown|json)', 'Session'],
  ['/copy', 'Copy last assistant response', 'Session'],
  [':clear', 'Clear this session', 'Session'],
  [':q', 'Quit HHR', 'Session'],
  // Agent
  ['/mode', 'Switch agent mode (build|plan|review|architect)', 'Agent'],
  ['/bugswatter', 'Scan codebase, run smoke tests & write BUGSWATTER.md', 'Agent'],
  ['/quickfix', 'Pre-check syntax/lint/diff & fix in 1 round', 'Agent'],
  ['/find', 'Instant file name + content search across repo', 'Agent'],
  ['/todo', 'Scan codebase for TODO / FIXME / BUG / HACK items', 'Agent'],
  ['/plan', 'Create a read-only implementation plan', 'Agent'],
  ['/review', 'Review current changes for concrete bugs', 'Agent'],
  ['/agents', 'Delegate a task to read-only subagents', 'Agent'],
  ['/compact', 'Compact conversation history into a summary', 'Agent'],
  ['/undo', 'Inspect or revert the latest working-tree changes', 'Agent'],
  ['/skills', 'List built-in & local skills; invoke one with $name', 'Agent'],
  // Models
  ['/models', 'Choose a model ID for this session', 'Models'],
  ['/model', 'Choose a model ID (alias for /models)', 'Models'],
  ['/provider', 'Manage built-in & custom providers (use/add/key/test/remove)', 'Models'],
  ['/bench', 'Probe active provider latency & session t/s', 'Models'],
  // Config
  ['/grounding', 'Anti-hallucination guard level (strict|standard|off)', 'Config'],
  ['/permissions', 'Choose whether prompts need confirmation', 'Config'],
  ['/skill-export', 'Export built-in skill(s) to .agents/skills/', 'Config'],
  ['/init', 'Create project instructions', 'Config'],
  // System
  ['/doctor', 'Run full environment, provider & repo diagnostics', 'System'],
  ['/tree', 'Show workspace directory tree with sizes', 'System'],
  ['/stash', 'Save, list, or pop Git working-tree stashes', 'System'],
  ['/status', 'Show session and Git worktree status', 'System'],
  ['/diff', 'Show tracked Git changes', 'System'],
  ['/update', 'Check and install an update', 'System'],
  ['/patchnotes', 'Browse the release history', 'System'],
  ['/version', 'Show the HHR version', 'System'],
  ['/highlights', 'Read release notes', 'System'],
  ['/help', 'Show available commands', 'System'],
  // Cockpit
  ['/workflow', 'Open workflow control center, presets & step resume', 'Cockpit'],
  ['/presets', 'Browse all 12 workflow playbooks or match a goal', 'Cockpit'],
  ['/graph', 'Show the live task graph for the current run', 'Cockpit'],
  ['/evidence', 'Show verification evidence for the last run', 'Cockpit'],
  ['/timeline', 'Show the agent activity timeline', 'Cockpit'],
  ['/rollback', 'Show rollback history from the tx journal', 'Cockpit'],
  ['/cost', 'Honest session token report — free tier, $0.00 spent', 'Cockpit'],
  // Dev Tools & Workspace
  ['/ports', 'Inspect listening TCP ports or probe a specific port', 'DevTools'],
  ['/deps', 'Audit dependency manifests & internal JS module graph', 'DevTools'],
  ['/refs', 'Find definitions, exports, and references for a symbol', 'DevTools'],
  ['/metrics', 'Analyze codebase complexity, LoC, branches & hotspots', 'DevTools'],
  ['/env', 'Inspect masked .env* keys, process.env refs & toolchain', 'DevTools'],
  ['/probe', 'Run a read-only GET/HEAD HTTP(S) endpoint probe', 'DevTools'],
  ['/grep', 'Fast workspace pattern or /regex/ search', 'Workspace'],
  ['/branches', 'List local & remote git branches with tracking info', 'Workspace'],
  ['/history', 'Search or list messages in the current session', 'Session'],
  ['/bookmarks', 'Manage saved workspace path bookmarks (/bm)', 'Workspace'],
  ['/shortcuts', 'Open interactive keyboard shortcut reference', 'System'],
  ['/churn', 'Inspect git commit velocity & hot-file churn (/gitlog)', 'DevTools'],
  ['/logs', 'Cluster errors & stack frames in a log file', 'DevTools'],
  ['/tests', 'Map source modules to test coverage gaps (/untested)', 'DevTools'],
  ['/risk', 'Score current git diff blast radius & risky patterns', 'DevTools'],
  ['/schema', 'Infer JSON, JSONL, or CSV schema from a data file', 'DevTools'],
  ['/waves', 'Preview parallel DAG execution waves for a workflow preset', 'Cockpit'],
  ['/resume', 'List paused or incomplete resumable workflow checkpoints', 'Cockpit'],
  ['/health', 'Run combined diagnostics, env & dependency health sweep', 'System'],
  ['/think', 'Set Hyper-Horizon reasoning depth (fast|balanced|deep|hyper)', 'System'],
  ['/think-trace', 'Inspect last turn Hyper-Horizon cognitive trace', 'Cockpit'],
  ['/smells', 'Scan codebase for long functions, deep nesting & empty catches', 'DevTools'],
  ['/stats', 'Show workspace languages, LoC, test ratio & telemetry card', 'DevTools'],
  ['/watch', 'Run project tests/checks and show pass/fail & timing delta', 'DevTools'],
  ['/pack', 'Rank & pack the most relevant files for a query under token budget', 'Workspace'],
  ['/callgraph', 'Build function call graph, fan-in/fan-out & dead-fn check', 'DevTools'],
  ['/audit-sec', 'Run static security & secret entropy vulnerability scan', 'DevTools'],
  ['/microbench', 'Benchmark CLI command latency with p50/p95/p99 stats', 'DevTools'],
  ['/decide', 'Evaluate competing approaches with Tree-of-Thought matrix', 'Cockpit'],
  ['/macro', 'Save, list, expand or run reusable slash-command macros', 'Cockpit'],
  ['/release', 'Run pre-release checklist & generate changelog from git commits', 'Workspace'],
];

// ---------------------------------------------------------------------------
// Custom providers (additive). UPSTREAMS models — `local:llama3`-style ids
// routed to user-configured OpenAI-compatible endpoints — surface as a
// "Local providers" section when they are visible through gateway's
// synchronous, read-only exports (no I/O, no fetches: renderers stay pure).
// Each row runs the existing `/model <id>` path, so Enter performs the
// HHR_MODEL-style model switch with zero caller changes. Every gateway access
// is guard-checked: a missing or hostile gateway module degrades to no group.
// ---------------------------------------------------------------------------
const LOCAL_ID_PATTERN = /^local(\d*):/i;

function guardedGateway() {
  try {
    const gatewayModule = require('./gateway');
    return gatewayModule && typeof gatewayModule === 'object' ? gatewayModule : null;
  } catch (_) {
    return null;
  }
}

function guardedCall(fn, ...args) {
  try {
    return typeof fn === 'function' ? fn(...args) : null;
  } catch (_) {
    return null;
  }
}

function hostOfUrl(url) {
  try {
    return new URL(String(url || '')).host;
  } catch (_) {
    return '';
  }
}

// Synchronous view of the local-provider catalog. Model rows need an explicit
// `local…:` id (the live catalog fetch is async and renderers never await), so
// the sources are: the current selection, HHR_MODELS declarations, and any
// other id gateway already reports as configured. `listUpstreams()` maps each
// id's prefix to its human source label (`localhost:11434`).
function localProviderModels() {
  const gatewayModule = guardedGateway();
  const rawUpstreams = guardedCall(gatewayModule && gatewayModule.listUpstreams);
  const byPrefix = new Map();
  for (const entry of Array.isArray(rawUpstreams) ? rawUpstreams : []) {
    if (entry && typeof entry.prefix === 'string' && entry.prefix) {
      byPrefix.set(entry.prefix.toLowerCase(), {
        base: String(entry.base || ''),
        host: hostOfUrl(entry.base) || entry.prefix,
      });
    }
  }
  const rawConfigured = guardedCall(gatewayModule && gatewayModule.configuredModels);
  const seen = new Set();
  const models = [];
  for (const id of Array.isArray(rawConfigured) ? rawConfigured : []) {
    if (typeof id !== 'string' || !LOCAL_ID_PATTERN.test(id) || seen.has(id)) continue;
    seen.add(id);
    const meta = guardedCall(gatewayModule && gatewayModule.modelMetadata, id);
    const prefix = (LOCAL_ID_PATTERN.exec(id) || [''])[0].toLowerCase();
    const upstream = byPrefix.get(prefix) || null;
    models.push({
      id,
      label: String((meta && meta.label) || id),
      source: upstream ? upstream.host : 'HHR_MODELS',
      base: upstream ? upstream.base : '',
      prefix,
      free: meta ? meta.free !== false : true,
    });
  }
  return models;
}

function localProviderCommands() {
  // The description carries the upstream source label (the model name is
  // already visible in the `/model local:<id>` command itself), so the row
  // reads `⌘ /model local:llama3 — localhost:11434 … ● LOCAL`.
  return localProviderModels().map((model) => [
    `/model ${model.id}`,
    `${model.source}`,
    'Local providers',
  ]);
}

// Append provider rows at module init so index.js's filteredCommands(),
// composer autocomplete, and /help all observe the same list (selection parity
// is preserved by construction). Cockpit registration in index.js runs after
// this push and dedupes by name, so ordering stays deterministic.
for (const providerRow of localProviderCommands()) {
  if (!COMMANDS.some(([existing]) => existing === providerRow[0])) COMMANDS.push(providerRow);
}

const ANSI = /\x1b\[[0-9;]*m/g;
function cellWidth(char) {
  const point = char.codePointAt(0);
  if (/^[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f\u200d\u{1f3fb}-\u{1f3ff}]$/u.test(char)) return 0;
  return point >= 0x1100 && (
    point <= 0x115f || point === 0x2329 || point === 0x232a ||
    (point >= 0x2e80 && point <= 0xa4cf) ||
    (point >= 0xac00 && point <= 0xd7a3) ||
    (point >= 0xf900 && point <= 0xfaff) ||
    (point >= 0xfe10 && point <= 0xfe6f) ||
    (point >= 0xff00 && point <= 0xff60) ||
    (point >= 0x1f300 && point <= 0x1faff)
  ) ? 2 : 1;
}

function visibleLength(value) {
  return Array.from(String(value).replace(ANSI, '')).reduce((total, char) => total + cellWidth(char), 0);
}

function clipAnsi(value, maxLength) {
  const input = String(value);
  let output = '';
  let visible = 0;
  const pattern = /\x1b\[[0-9;]*m|[\s\S]/g;
  let match;
  while ((match = pattern.exec(input))) {
    const isAnsi = match[0].startsWith('\x1b');
    const nextWidth = isAnsi ? 0 : cellWidth(match[0]);
    if (!isAnsi && visible + nextWidth > maxLength) break;
    output += match[0];
    visible += nextWidth;
  }
  if (visibleLength(input) > maxLength && output) output += '\x1b[0m';
  return output;
}

function fitCells(value, width) {
  const text = String(value == null ? '' : value);
  if (visibleLength(text) <= width) return text + ' '.repeat(Math.max(0, width - visibleLength(text)));
  let result = '';
  let used = 0;
  for (const char of text) {
    const next = cellWidth(char);
    if (used + next > Math.max(0, width - 1)) break;
    result += char;
    used += next;
  }
  return result + (width > 0 ? '…' : '');
}

function highlightMatch(value, query) {
  if (!query) return paint.fg(value);
  const text = String(value);
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return paint.fg(text);
  return paint.fg(text.slice(0, index)) + paint.accent(text.slice(index, index + query.length)) + paint.fg(text.slice(index + query.length));
}

// Dim base variant for description text so the matched fragment still pops
// without promoting the whole description to foreground brightness.
function highlightDim(value, query) {
  const text = String(value == null ? '' : value);
  if (!query) return paint.dim(text);
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return paint.dim(text);
  return paint.dim(text.slice(0, index)) + paint.fg(text.slice(index, index + query.length)) + paint.dim(text.slice(index + query.length));
}

// Shared panel geometry + chrome so the command and model palettes stay
// visually consistent (same width cap, centering, borders, and selection
// treatment).
function panelGeometry(terminalWidth) {
  const panelWidth = Math.min(56, terminalWidth);
  const pad = Math.max(0, Math.floor((terminalWidth - panelWidth) / 2));
  const inner = Math.max(1, panelWidth - 4);
  return { panelWidth, pad, inner };
}

// Hairline panel frame: single-cell box glyphs tinted with the warm border
// token (resolved through the theme painters), so the panel reads as
// structure rather than a cage.
function panelEdge(panelWidth, left, right) {
  return paint.border(left + '─'.repeat(Math.max(0, panelWidth - 2)) + right);
}

function panelSurface(content, selected, inner) {
  const clipped = clipAnsi(content, inner);
  const rawLength = visibleLength(clipped);
  const body = ' ' + clipped + ' '.repeat(Math.max(0, inner - rawLength)) + ' ';
  const surface = paint.panel;
  const highlight = paint.selection;
  return paint.border('│') + (selected ? highlight(body) : surface(body)) + paint.border('│');
}

function groupRule(label, inner) {
  const text = `─ ${String(label).toUpperCase()} `;
  return paint.dim(text + '─'.repeat(Math.max(0, inner - visibleLength(text))));
}

// Kind badges (FREE / PAID / LOCAL), right-aligned on the row. Provider rows
// are LOCAL; catalog-flavored rows may carry an explicit FREE/PAID tag as a
// fourth tuple element (reserved for future catalog-driven rows). Plain
// commands have no kind and render without a badge — badges only appear where
// a kind exists, which keeps the palette quiet.
function kindFor(entry) {
  const explicit = entry[3];
  if (explicit === 'FREE' || explicit === 'PAID' || explicit === 'LOCAL') return explicit;
  return entry[2] === 'Local providers' ? 'LOCAL' : null;
}

function badgeFor(kind, selected) {
  if (!kind) return { label: '', width: 0 };
  if (kind === 'LOCAL') return { label: paint.ok('● LOCAL'), width: visibleLength('● LOCAL') };
  if (kind === 'FREE') return { label: selected ? paint.muted('FREE') : paint.ok('FREE'), width: 4 };
  return { label: selected ? paint.muted('PAID') : paint.dim('PAID'), width: 4 };
}

let lastPaletteLayout = { rows: [], windowStart: 0, total: 0 };
function getPaletteLayout() { return lastPaletteLayout; }

function renderPalette(width, selectedIndex = 0, query = '', maxRows = 0) {
  const terminalWidth = Math.max(1, Math.floor(Number(width) || 80));
  const needle = String(query || '').trim().toLowerCase();
  // Keep this list byte-for-byte equivalent to filteredCommands() in
  // index.js: both sides must agree on which rows exist and in what order,
  // otherwise the selection highlight and the command run on Enter diverge.
  // Same contract, both sides: substring filter first, then rankCommands()
  // — with the same ':'-literal guard, so exact commands like ':q' stay in
  // list order and fire as typed.
  const matches = COMMANDS.filter(([command, description = '', category = '']) =>
    `${command} ${description} ${category}`.toLowerCase().includes(needle));
  const commands = needle.startsWith(':') || typeof rankCommands !== 'function'
    ? matches
    : rankCommands(matches, needle);
  const activeIndex = Math.max(0, Math.min(Math.max(0, commands.length - 1), Number(selectedIndex) || 0));

  if (terminalWidth < 18) {
    const markerWidth = terminalWidth > 1 ? 2 : 0;
    const commandWidth = Math.max(0, terminalWidth - markerWidth);
    return [
      paint.accent(clipAnsi('Commands', terminalWidth)),
      ...(commands.length ? commands.map((entry, index) => {
        const selected = index === activeIndex;
        const marker = selected && markerWidth ? '› ' : markerWidth ? '  ' : '';
        const dot = kindFor(entry) === 'LOCAL' && commandWidth > 2 ? paint.ok('●') : '';
        const label = entry[0].slice(0, Math.max(0, commandWidth - (dot ? 2 : 0)));
        const row = marker + (dot ? `${dot} ` : '') + label;
        return selected ? theme.selected(row) : row;
      }) : [paint.warn(clipAnsi(`No match: ${query}`, terminalWidth))]),
    ];
  }

  const { panelWidth, pad, inner } = panelGeometry(terminalWidth);
  const lines = [];
  lines.push(panelEdge(panelWidth, '╭', '╮'));
  const countLabel = `${commands.length} ${commands.length === 1 ? 'command' : 'commands'}`;
  const headerLeft = theme.bold(paint.accent('COMMANDS'));
  const headerRight = paint.dim(countLabel);
  const headerGap = Math.max(1, inner - visibleLength(headerLeft) - visibleLength(headerRight));
  lines.push(panelSurface(`${headerLeft}${' '.repeat(headerGap)}${headerRight}`, false, inner));
  lines.push(panelSurface(needle
    ? `${paint.accent('⌕')} ${paint.dim('Search')}  ${paint.fg(query)}${paint.dim(`  ·  ${commands.length} match${commands.length === 1 ? '' : 'es'}`)}`
    : `${paint.accent('⌕')} ${paint.dim('Type to search commands')}`, false, inner));
  lines.push(panelEdge(panelWidth, '├', '┤'));

  // Row anatomy: `⌘ name — description` flowing inline (not column-locked, so
  // long provider ids keep readable names), kind badge flush right, selection
  // marker + accent + tint on the active row. Name cap leaves the description
  // a guaranteed band; below that the description drops before the name does.
  const nameCap = Math.min(24, Math.max(10, Math.floor(inner * 0.45)));
  if (!commands.length) {
    lines.push(panelSurface(paint.warn('No matching commands'), false, inner));
    lines.push(panelSurface(paint.dim('Try another name, or clear the search.'), false, inner));
  }
  // Flatten group rules + command rows so a window of them can scroll with
  // the selection (long lists used to overflow the terminal and clip).
  const flat = [];
  commands.forEach((entry, index) => {
    if (entry[2] !== (commands[index - 1] || [])[2]) flat.push({ rule: entry[2] });
    flat.push({ entry, index });
  });
  const chrome = lines.length + 3; // header rows already pushed + footer rows
  const budget = Number(maxRows) > 0 ? Math.max(4, Math.floor(maxRows) - chrome - 2) : flat.length;
  const selectedPos = Math.max(0, flat.findIndex((item) => item.entry && item.index === activeIndex));
  let winStart = 0;
  if (flat.length > budget) {
    winStart = Math.min(Math.max(0, selectedPos - Math.floor(budget / 2)), flat.length - budget);
    // Never open on a bare group rule without its first row.
    if (winStart > 0 && flat[winStart].entry && flat[winStart - 1].rule !== undefined) winStart -= 1;
  }
  const windowItems = flat.slice(winStart, winStart + budget);
  // A window that opens mid-group still names the group it is in.
  if (windowItems.length && windowItems[0].entry) {
    windowItems.unshift({ rule: windowItems[0].entry[2] });
    if (windowItems.length > budget) windowItems.pop();
  }
  const layoutRows = [];
  windowItems.forEach((item) => {
    if (item.rule !== undefined) {
      lines.push(panelSurface(groupRule(item.rule, inner), false, inner));
      return;
    }
    const { entry, index } = item;
    const [command, description = '', category = ''] = entry;
    const selected = index === activeIndex;
    const badge = badgeFor(kindFor(entry), selected);
    const prefix = selected ? paint.accent('› ') : '  ';
    const glyph = selected ? paint.accent('⌘') : paint.dim('⌘');
    const nameTrim = fitCells(command, Math.max(4, Math.min(nameCap, inner - 10))).replace(/\s+$/, '');
    const nameLabel = selected
      ? theme.bold(paint.fg(nameTrim))
      : theme.bold(highlightMatch(nameTrim, needle));
    const descBudget = inner - 4 - 3 - visibleLength(nameTrim) - (badge.width ? badge.width + 2 : 0);
    const descFitted = descBudget >= 8 ? fitCells(description, descBudget) : '';
    const detailLabel = !descFitted
      ? ''
      : selected
        ? paint.muted(descFitted)
        : needle && !`${command} ${category}`.toLowerCase().includes(needle)
          ? highlightDim(descFitted, needle)
          : paint.dim(descFitted);
    const left = `${glyph} ${nameLabel}${detailLabel ? ` ${paint.dim('—')} ${detailLabel}` : ''}`;
    const gap = Math.max(1, inner - 2 - visibleLength(left) - badge.width);
    const row = `${prefix}${left}${badge.width ? ' '.repeat(gap) + badge.label : ''}`;
    layoutRows.push({ lineIndex: lines.length, commandIndex: index });
    lines.push(panelSurface(row, selected, inner));
  });
  lastPaletteLayout = { rows: layoutRows, windowStart: winStart, total: commands.length };
  if (flat.length > budget) {
    const first = layoutRows.length ? layoutRows[0].commandIndex + 1 : 0;
    const last = layoutRows.length ? layoutRows[layoutRows.length - 1].commandIndex + 1 : 0;
    lines.push(panelSurface(paint.dim(`${winStart > 0 ? '↑' : ' '} ${first}–${last} of ${commands.length} ${winStart + budget < flat.length ? '↓' : ' '}`), false, inner));
  }

  lines.push(panelEdge(panelWidth, '├', '┤'));
  lines.push(panelSurface(paint.dim('↑↓/wheel scroll · click/↵ run · type filter · esc'), false, inner));
  lines.push(panelEdge(panelWidth, '╰', '╯'));
  return lines.map((line) => ' '.repeat(pad) + line);
}

// ---------------------------------------------------------------------------
// Search ranking. Both the run path (index.js filteredCommands) and the
// render path (renderPalette below) share these helpers so the highlighted
// row and the command run on Enter always agree. Scores are higher-is-best:
//   exact 6 > prefix 3 > word-start 2 > substring 1 > haystack-only 0,
//   +2 most-recently used, +1 for the other four recent commands (last 5 are
//   tracked in-module by noteCommandUsed). 6 keeps an exact match uncatchable
//   (max non-exact = 3 + 2 = 5); original order breaks remaining ties.
// ---------------------------------------------------------------------------

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function commandKey(value) {
  return String(value || '').trim().toLowerCase().replace(/^[:/]+/, '');
}

const RECENT_LIMIT = 5;
const recentCommands = [];

// Record a command as used (most recent first, deduplicated, capped at 5).
// Call from the command-execution path so rankCommands()' recency boost
// reflects real usage; renderers never record — drawing a palette is not a use.
function noteCommandUsed(command) {
  const key = commandKey(command);
  if (key) {
    const index = recentCommands.indexOf(key);
    if (index >= 0) recentCommands.splice(index, 1);
    recentCommands.unshift(key);
    if (recentCommands.length > RECENT_LIMIT) recentCommands.length = RECENT_LIMIT;
  }
  return recentCommandList();
}

function recentCommandList() {
  return recentCommands.slice();
}

function resetRecentCommands() {
  recentCommands.length = 0;
}

function recencyBoost(key) {
  const index = recentCommands.indexOf(key);
  if (index < 0) return 0;
  return index === 0 ? 2 : 1;
}

function scoreCommandMatch(entry, needle) {
  const [command, description = '', category = ''] = entry;
  const key = commandKey(command);
  const target = commandKey(needle);
  if (!target) return 0;
  if (key === target) return 6;
  if (key.startsWith(target)) return 3;
  if (new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(target)}`).test(key)) return 2;
  if (key.includes(target)) return 1;
  if (String(description).toLowerCase().includes(target)) return 0;
  if (String(category).toLowerCase().includes(target)) return 0;
  return -1;
}

function rankCommands(commands, query) {
  const entries = Array.isArray(commands) ? commands : [];
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return entries.slice();
  return entries
    .map((entry, index) => ({
      entry,
      index,
      score: scoreCommandMatch(entry, needle) + recencyBoost(commandKey(entry[0])),
    }))
    .filter((ranked) => ranked.score >= 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((ranked) => ranked.entry);
}

// ---------------------------------------------------------------------------
// Model palette (additive). Mirrors the gateway's free-model heuristic so the
// markers agree with catalog metadata even before the live catalog lands.
// ---------------------------------------------------------------------------

const FREE_ID_PATTERN = /(?:^|[-/:])free$/i;

function isFreeModel(model) {
  if (!model || typeof model !== 'object') return false;
  if (model.free === true) return true;
  if (model.free === false) return false;
  return FREE_ID_PATTERN.test(String(model.id || ''));
}

function isLocalModel(model) {
  if (!model || typeof model !== 'object') return false;
  if (model.provider === 'local' || model.source === 'local') return true;
  return LOCAL_ID_PATTERN.test(String(model.id || ''));
}

function modelWordStart(value, target) {
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(target)}`, 'i').test(String(value || ''));
}

function scoreModelMatch(model, needle) {
  const id = String((model && model.id) || '').toLowerCase();
  const label = String((model && model.label) || '').toLowerCase();
  const provider = String((model && model.provider) || '').toLowerCase();
  const apiType = String((model && model.apiType) || '').toLowerCase();
  const target = String(needle || '').trim().toLowerCase();
  if (!target) return 0;
  if (id === target) return 0;
  if (label === target) return 1;
  if (id.startsWith(target)) return 2;
  if (modelWordStart(id, target) || modelWordStart(label, target)) return 3;
  if (id.includes(target) || label.includes(target)) return 4;
  if (provider.includes(target) || apiType.includes(target)) return 5;
  if ((isFreeModel(model) ? 'free' : 'paid') === target) return 6;
  return -1;
}

function searchModels(models, query) {
  const entries = Array.isArray(models) ? models : [];
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return entries.slice();
  return entries
    .map((model, index) => ({ model, index, score: scoreModelMatch(model, needle) }))
    .filter((ranked) => ranked.score >= 0)
    .sort((a, b) => a.score - b.score
      || (Number(isFreeModel(b.model)) - Number(isFreeModel(a.model)))
      || a.index - b.index)
    .map((ranked) => ranked.model);
}

function renderModelPalette(options = {}) {
  const { width, selection = 0, query = '', entries: passedEntries = [], choices = [], models = [], selectedId = '', catalogState = '' } = options || {};
  const terminalWidth = Math.max(1, Math.floor(Number(width) || 80));
  const needle = String(query || '').trim().toLowerCase();
  // The caller owns filtering and order: index.js passes modelChoices(query),
  // the exact list its Enter handler indexes into. Re-filtering or re-ranking
  // here (searchModels) would diverge from that order — a row could be hidden
  // yet still fire on Enter, or the highlight could land on a different model
  // than the one applied. So render the given list verbatim; searchModels()
  // stays exported for callers that need palette-side search.
  const entries = passedEntries || choices || (Array.isArray(models) ? models.slice() : []);
  const activeIndex = Math.max(0, Math.min(Math.max(0, entries.length - 1), Number(selection) || 0));

  if (terminalWidth < 18) {
    const markerWidth = terminalWidth > 1 ? 2 : 0;
    const idWidth = Math.max(0, terminalWidth - markerWidth);
    return [
      paint.accent(clipAnsi('Models', terminalWidth)),
      ...(entries.length ? entries.map((model, index) => {
        const selected = index === activeIndex;
        const marker = selected && markerWidth ? '› ' : markerWidth ? '  ' : '';
        const id = String((model && model.id) || '');
        const freeMark = isFreeModel(model) ? '*' : '';
        const label = id.slice(0, Math.max(0, idWidth - freeMark.length)) + freeMark;
        const row = marker + label;
        return selected ? theme.selected(row) : row;
      }) : [paint.warn(clipAnsi(`No match: ${query}`, terminalWidth))]),
    ];
  }

  const { panelWidth, pad, inner } = panelGeometry(terminalWidth);
  const lines = [];
  lines.push(panelEdge(panelWidth, '╭', '╮'));
  const freeCount = entries.filter((model) => isFreeModel(model)).length;
  const localCount = entries.filter((model) => isLocalModel(model)).length;
  const countLabel = `${entries.length} ${entries.length === 1 ? 'model' : 'models'} · ${freeCount} free${localCount ? ` · ${localCount} local` : ''}${catalogState === 'offline' ? ' · offline' : ''}`;
  const headerLeft = theme.bold(paint.accent('MODELS'));
  const headerRight = paint.dim(countLabel);
  const headerGap = Math.max(1, inner - visibleLength(headerLeft) - visibleLength(headerRight));
  lines.push(panelSurface(`${headerLeft}${' '.repeat(headerGap)}${headerRight}`, false, inner));

  const stateHint = catalogState === 'loading'
    ? '  ·  Loading live catalog…'
    : catalogState === 'offline' && needle
      ? '  ·  Catalog offline, built-in models'
      : '';
  lines.push(panelSurface(needle
    ? `${paint.accent('⌕')} ${paint.dim('Search')}  ${paint.fg(query)}${paint.dim(`  ·  ${entries.length} match${entries.length === 1 ? '' : 'es'}${stateHint}`)}`
    : `${paint.accent('⌕')} ${paint.dim('Type to filter models')}${paint.dim(stateHint)}`, false, inner));
  lines.push(panelEdge(panelWidth, '├', '┤'));

  const labelWidth = Math.min(20, Math.max(8, Math.floor(inner * 0.3)));
  if (!entries.length) {
    lines.push(panelSurface(paint.warn('No matching models'), false, inner));
    lines.push(panelSurface(paint.dim('Try another name, or clear the search.'), false, inner));
  }

  const groups = [
    { label: 'Local providers', items: entries.filter((model) => isLocalModel(model)) },
    { label: 'Free', items: entries.filter((model) => !isLocalModel(model) && isFreeModel(model)) },
    { label: 'Paid', items: entries.filter((model) => !isLocalModel(model) && !isFreeModel(model)) },
  ].filter((group) => group.items.length);

  let rowIndex = 0;
  for (const group of groups) {
    lines.push(panelSurface(groupRule(group.label, inner), false, inner));
    for (const model of group.items) {
      const selected = rowIndex === activeIndex;
      rowIndex += 1;
      const id = String((model && model.id) || '');
      const label = String((model && model.label) || '') || id;
      const isCurrent = Boolean(id) && id === selectedId;
      const needsKey = Boolean(model && model.supported === false);
      const local = isLocalModel(model);
      // Source label for local rows: the gateway tags catalog entries
      // `source: 'local'`; the human hint rides the id column when space
      // allows (UPSTREAMS base, or the model's own source field).
      const sourceLabel = local
        ? String(model.source && model.source !== 'local' ? model.source : 'UPSTREAMS')
        : '';
      // '● LOCAL' is 7 cells vs FREE/PAID's 4 — the tag column budget must
      // match or the id/source column gets squeezed into ellipsis.
      const tagWidth = 4 + (local ? 3 : 0) + (needsKey ? 13 : 0) + (isCurrent ? 11 : 0);
      // Row overhead: selection prefix (2) + gaps around the id and tag
      // columns (2 + 2). Keeping the budget exact stops the FREE/PAID/LOCAL
      // tags from being clipped off on narrow panels.
      const idWidth = Math.max(0, Math.min(34, inner - labelWidth - tagWidth - 6));
      const prefix = selected ? paint.accent('› ') : '  ';
      const labelText = fitCells(label, labelWidth);
      const labelLabel = selected
        ? theme.bold(paint.fg(labelText))
        : theme.bold(highlightMatch(labelText, needle));
      // A two-cell id fragment reads worse than no id at all; drop the
      // column when the tags crowd it below a usable width. Muted (not dim)
      // on the selected row so it stays legible on the selection tint.
      const idText = idWidth >= 8
        ? (() => {
          if (!sourceLabel) return fitCells(id, idWidth);
          const combined = `${id} · ${sourceLabel}`;
          if (visibleLength(combined) <= idWidth) return combined;
          // Combined id + source clips: the source label is the local-row
          // signal, so keep it whole and let the id go.
          if (visibleLength(sourceLabel) <= idWidth) return sourceLabel;
          return fitCells(sourceLabel, idWidth);
        })()
        : '';
      const idLabel = idText
        ? (selected ? paint.muted(idText) : paint.dim(idText))
        : '';
      // Tier markers on the warm palette: FREE rides the ok token, PAID the
      // dim token (muted on the selected row so it survives the accent-tinted
      // fill), NEEDS KEY the warn token — and local upstreams get the green
      // ● LOCAL badge.
      const freeTag = local
        ? paint.ok('● LOCAL')
        : isFreeModel(model)
          ? (selected ? paint.muted(fitCells('FREE', 4)) : paint.ok(fitCells('FREE', 4)))
          : (selected ? paint.muted(fitCells('PAID', 4)) : paint.dim(fitCells('PAID', 4)));
      const supportTag = needsKey ? `  ${paint.warn('NEEDS KEY')}` : '';
      const currentTag = isCurrent ? `  ${paint.fg('(current)')}` : '';
      const row = `${prefix}${labelLabel}${idLabel ? `  ${idLabel}` : ''}  ${freeTag}${supportTag}${currentTag}`;
      lines.push(panelSurface(row, selected, inner));
    }
  }

  lines.push(panelEdge(panelWidth, '├', '┤'));
  lines.push(panelSurface(paint.dim('↑↓ select · ↵ apply · type to filter · esc close'), false, inner));
  lines.push(panelEdge(panelWidth, '╰', '╯'));
  return lines.map((line) => ' '.repeat(pad) + line);
}

module.exports = {
  getPaletteLayout,
  renderPalette,
  COMMANDS,
  rankCommands,
  isFreeModel,
  searchModels,
  renderModelPalette,
  // Additive 1.6.0 premium-palette API (see ranking + provider sections).
  noteCommandUsed,
  recentCommandList,
  resetRecentCommands,
  localProviderModels,
};
