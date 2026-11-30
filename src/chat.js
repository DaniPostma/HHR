const chalkModule = require('chalk');
const chalk = chalkModule.default || chalkModule;

let theme;
try {
  theme = require('./theme');
} catch (e) {
  theme = {
    colors: {
      bg: chalk, fg: chalk, muted: chalk.dim, accent: chalk.cyan,
      green: chalk.green, purple: chalk.magenta, yellow: chalk.yellow,
      red: chalk.red, dim: chalk.dim, border: chalk.gray,
    },
    bold: (t) => chalk.bold(t),
    dim: (t) => chalk.dim(t),
  };
}

const colors = theme.colors;
const bold = theme.bold || ((t) => chalk.bold(t));
const dim = theme.dim || ((t) => chalk.dim(t));
const accent = colors.accent || ((t) => t);
const surface = colors.card || colors.surface || ((t) => t);
// 1.4.0 (spec §6): theme.thinking styles reasoning output (dim italic). Fall
// back to plain dim + italic when the loaded theme build lacks the export.
const thinkingStyle = typeof theme.thinking === 'function'
  ? theme.thinking
  : (text) => {
    const value = text == null ? '' : String(text);
    return typeof chalk.italic === 'function' ? dim(chalk.italic(value)) : dim(value);
  };
// GOAT-2 (Claude Code parity wave): the CC theme tokens live on theme.paint
// under their CC token names — claude (brand accent), userMsgBg (the
// user-message wash) and briefLabelYou/briefLabelClaude (the You/Claude label
// pair). CC1 owns the hex values (#D97757 / #373737 / #7AB4E8 / #D97757); this
// file only calls painter NAMES, so the moment that theme build lands these
// call sites flip automatically. Guarded reads keep rendering correct against
// the current build (warm accent / accent2 / panel fallbacks).
const paint = theme.paint || {};
const claudePaint = paint.claude || colors.accent || colors.purple || ((value) => value);
const youPaint = paint.briefLabelYou || colors.accent2 || colors.accent || ((value) => value);
const userWashPaint = paint.userMsgBg || colors.panel || surface;
const { renderMarkdown } = require('./markdown');
// 1.5.0 "Silk" (spec directive 2): the working-activity card renders through
// the shared progress engine (progress.js). Animation frames come from the
// shared anim.js scheduler via progress.start()/render() — this file creates
// no animation timers and keeps no local frame tables.
const { createProgress } = require('./progress');
// SPEC-160 "Obsidian": tool outputs that carry a unified diff (apply_patch /
// edit_file echoes starting with --- or +++) render through diffview.js.
// Guarded require — T13 ships the module in this same wave; when it is absent
// (or the entry point changed shape) tool bodies fall back to plain wrapped
// rendering. Evaluated once at load, so no render-path cost.
let diffview = null;
try {
  diffview = require('./diffview');
} catch (e) {
  diffview = null;
}
const renderDiff = diffview && typeof diffview.renderDiff === 'function'
  ? diffview.renderDiff
  : null;

const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function graphemes(text) {
  const value = String(text);
  return segmenter
    ? Array.from(segmenter.segment(value), (part) => part.segment)
    : Array.from(value);
}

function graphemeWidth(grapheme) {
  const points = Array.from(grapheme, (char) => char.codePointAt(0));
  if (points.every((point) => /\p{Mark}/u.test(String.fromCodePoint(point)) || point === 0x200d || (point >= 0xfe00 && point <= 0xfe0f))) return 0;
  const point = points[0];
  if (
    point >= 0x1100 && (
      point <= 0x115f || point === 0x2329 || point === 0x232a ||
      (point >= 0x2e80 && point <= 0xa4cf) ||
      (point >= 0xac00 && point <= 0xd7a3) ||
      (point >= 0xf900 && point <= 0xfaff) ||
      (point >= 0xfe10 && point <= 0xfe6f) ||
      (point >= 0xff00 && point <= 0xff60) ||
      (point >= 0x1f000 && point <= 0x1faff) ||
      (point >= 0x20000 && point <= 0x3fffd)
    )
  ) return 2;
  return 1;
}

function stripTerminalControls(text) {
  return String(text)
    // CSI sequences (colors, cursor movement, erase, etc.).
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    // OSC sequences (titles and hyperlinks), terminated by BEL or ST.
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\|$)/g, '')
    // Remaining escape sequences and non-printing C0/C1 controls.
    .replace(/\x1b(?:[@-_]|\[[^\x40-\x7e]*[\x40-\x7e]?)/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
}

function displayWidth(text) {
  return graphemes(stripTerminalControls(text)).reduce((sum, part) => sum + graphemeWidth(part), 0);
}

function wrap(text, width) {
  const w = Math.max(1, width);
  const lines = [];
  const paragraphs = stripTerminalControls(text == null ? '' : text).split('\n');
  for (const para of paragraphs) {
    if (para === '') { lines.push(''); continue; }
    let cur = '';
    let curWidth = 0;
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      const wordWidth = displayWidth(word);
      if (cur && curWidth + 1 + wordWidth <= w) {
        cur += ' ' + word;
        // 1.4.0 fix: curWidth must track appended words or every later word
        // "fits" and the paragraph collapses into one clipped line, which
        // made expanded thinking blocks (spec §4) unreadable.
        curWidth += 1 + wordWidth;
        continue;
      }
      if (cur) lines.push(cur);
      cur = '';
      curWidth = 0;
      for (const part of graphemes(word)) {
        const partWidth = graphemeWidth(part);
        if (curWidth && curWidth + partWidth > w) {
          lines.push(cur);
          cur = '';
          curWidth = 0;
        }
        cur += part;
        curWidth += partWidth;
      }
    }
    if (cur !== '') lines.push(cur);
  }
  if (lines.length === 0) lines.push('');
  return lines;
}

function visibleLength(text) {
  return displayWidth(text);
}

function padRight(text, width) {
  return text + ' '.repeat(Math.max(0, width - visibleLength(text)));
}

// 1.4.0 (spec §4): tool cards show their wall-clock duration as (1.2s) / 340ms.
function formatDuration(ms) {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

// GOAT-2 (Claude Code parity): message glyphs, guarded behind a capability
// check. `wide` is the exact Claude Code codepoint (U+23FA record marker,
// U+23BF tool-result connector, U+276F prompt, U+00B7 separator); a render
// width below 80 columns or NO_COLOR drops to the monochrome fallbacks Claude
// Code itself ships (U+25CF / U+2514); HHR_NO_GLYPHS=1 forces plain ASCII.
const GLYPHS = {
  marker: { wide: '\u23FA', mid: '\u25CF', ascii: '*' },
  connector: { wide: '\u23BF', mid: '\u2514', ascii: '`' },
  prompt: { wide: '\u276F', mid: '\u276F', ascii: '>' },
  dot: { wide: '\u00B7', mid: '\u00B7', ascii: '|' }
};

function glyphTier(width) {
  if (process.env.HHR_NO_GLYPHS === '1') return 'ascii';
  const noColor = process.env.HHR_NO_COLOR === '1'
    || (process.env.NO_COLOR != null && process.env.NO_COLOR !== '');
  if (noColor || (Number(width) || 0) < 80) return 'mid';
  return 'wide';
}

function glyph(name, tier) {
  const entry = GLYPHS[name];
  return entry ? (entry[tier] || entry.wide) : '';
}

function clipCells(value, width) {
  const text = String(value == null ? '' : value);
  const max = Math.max(0, Math.floor(Number(width) || 0));
  if (visibleLength(text) <= max) return text;
  const budget = Math.max(0, max - 1);
  let out = '';
  let used = 0;
  let cursor = 0;
  let clipped = false;
  const appendPlain = (plain) => {
    for (const part of graphemes(plain)) {
      const cells = graphemeWidth(part);
      if (used + cells > budget) return false;
      out += part;
      used += cells;
    }
    return true;
  };
  // Segment each plain-text run once. Calling graphemes(text.slice(index)) for
  // every character repeatedly segmented the entire remaining suffix, making
  // clipping long lines quadratic during redraws.
  const escapes = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;
  let escape;
  while ((escape = escapes.exec(text))) {
    if (!appendPlain(text.slice(cursor, escape.index))) { clipped = true; break; }
    out += escape[0];
    cursor = escapes.lastIndex;
  }
  if (!clipped && !appendPlain(text.slice(cursor))) clipped = true;
  // S23 fix: the reset is a hardcoded ANSI byte and used to leak into every
  // clipped line even under HHR_NO_COLOR=1 (AGENTS.md color gate: stripped
  // runs must carry zero escape bytes). Emit it only when color is active;
  // the `…` marker stays in both modes.
  return `${out}${max ? '…' : ''}${colorActive() ? '\x1b[0m' : ''}`;
}

// S23: single NO_COLOR probe shared by the clip reset above. Painters gate
// themselves in theme.js; this only governs the escape byte clipCells adds.
function colorActive() {
  return !(process.env.HHR_NO_COLOR === '1'
    || (process.env.NO_COLOR != null && process.env.NO_COLOR !== ''));
}

// S23 fix: a clipped run ends with the reset above, and padRight spaces added
// AFTER it sit outside the wash/panel bg painter — the card background stops
// one cell short on exactly the lines that clipped. Painted padded lines
// (panelLine / user wash) strip the trailing reset so the layer painter's own
// close carries the background through the pad.
const TRAILING_RESET = /\x1b\[0m$/;

function renderAssistantMarkdown(text, width, opts) {
  const safeText = stripTerminalControls(text).replace(/\r\n?/g, '\n');
  const fenceCount = safeText.split('\n').reduce((count, line) =>
    count + (/^\s*```([^`]*)\s*$/.test(line) ? 1 : 0), 0);
  // While a response is streaming, markdown may end inside an open code
  // fence. Close it for rendering so the text already received stays visible.
  const closeFence = safeText.endsWith('\n') ? '```' : '\n```';
  const renderable = fenceCount % 2 ? `${safeText}${closeFence}` : safeText;
  // 1.6.1: noCache for the live streaming message (LRU would pin ~128MB of
  // intermediate snapshots — R5 finding).
  return renderMarkdown(renderable, width, opts);
}

const messageTimes = new WeakMap();
const markdownCache = new WeakMap();

const { renderThinkingBlock, renderRichMarkdownLines, renderDiffCard, isDiffPayload } = require('./ui/transcript');

function assistantLines(message, text, width, isStreaming) {
  if (isStreaming) return renderRichMarkdownLines(text, width);
  const cached = markdownCache.get(message);
  if (cached && cached.text === text && cached.width === width) return cached.lines;
  const lines = renderRichMarkdownLines(text, width);
  markdownCache.set(message, { text, width, lines });
  return lines;
}

function contentRenderOptions(options = {}) {
  const { rows, scrollOffset, renderedLines, ...renderOptions } = options;
  return renderOptions;
}

// R5 fix #3 (perf baseline §1): the layout memo. `_layout` used to walk every
// message on every frame (~15.8 ms idle @3000 msgs) even when nothing changed.
// The memo keys the whole computed layout on (messagesVersion, width, options
// fingerprint, last-message identity) and `_messagesVersion` is bumped by
// every mutation path — including in-place writes to message objects from the
// shell (tool completion, collapse toggles), which land in the per-field
// accessors installed by _watchMessage. Frames that carry per-frame dynamics
// (a live streaming turn, running tool cards with spinner glyph + duration
// badge) never consult the memo: they keep the exact pre-memo path, and the
// dynamic glyphs stay render-time data, never cached layout.
const LAYOUT_WATCHED_FIELDS = ['text', 'thinking', 'output', 'summary', 'collapsed', 'status', 'durationMs', 'label', 'toolName', 'diffLines', 'diffScrollOffset', 'tailPreview', 'streamingWrite'];
const watchedLayoutMessages = new WeakSet();
// Never part of the static fingerprint: `streaming` gates memo eligibility
// itself; activityFrame/activityTick only affect frames the memo is skipped
// for (they change every frame); activityLines is shell-side progress data
// chat.js never reads.
const LAYOUT_UNKEYED_OPTIONS = { streaming: true, activityFrame: true, activityTick: true, activityLines: true };

function layoutOptionsFingerprint(options) {
  const renderOptions = contentRenderOptions(options);
  const keys = Object.keys(renderOptions).sort();
  let fingerprint = '';
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    if (LAYOUT_UNKEYED_OPTIONS[key]) continue;
    const value = renderOptions[key];
    const encoded = value === null || typeof value !== 'object'
      ? `${typeof value}:${String(value)}`
      : `json:${JSON.stringify(value)}`;
    fingerprint += `${index === 0 ? '' : '|'}${key}=${encoded}`;
  }
  return fingerprint;
}

// entry.height can be corrected after a memo was stored (renderWindow
// reconciles estimated heights against painted blocks). The aggregates are
// cheap to re-sum (plain adds, no state compares), so every memo hit
// refreshes them.
function refreshLayoutTotals(layout) {
  const entries = layout.entries;
  let messageLines = 0;
  for (let index = 0; index < entries.length; index += 1) messageLines += entries[index].height;
  const trimsFinalBlank = !layout.activityLines && entries.length > 0;
  layout.messageLines = messageLines;
  layout.trimsFinalBlank = trimsFinalBlank;
  layout.totalLines = Math.max(0, messageLines + layout.activityLines - (trimsFinalBlank ? 1 : 0));
  return layout;
}

function hasToolFailure(message) {
  if (['denied', 'failed'].includes(message && message.status)) return true;
  const details = `${message && message.summary || ''}\n${message && message.text || ''}\n${message && message.output || ''}`;
  return /(?:^|\n)\s*(?:Denied:|Tool failed:|Invalid arguments:|This tool is unavailable|Not a file:|File does not exist:|Could not start command:|Command timed out after|Command canceled before|Exit code: [1-9]\d*\.)/i.test(details);
}

// SPEC-160: a tool output is diff-shaped when it begins with a unified diff
// header (apply_patch / edit_file echoes). Only true headers count so plain
// prose never routes through the diff renderer.
function looksLikeDiffText(value) {
  return /^(?:---|\+\+\+)/.test(String(value == null ? '' : value).trimStart());
}

// Single source of truth for the collapsed state, shared by the height
// estimate (_messageLayout) and the renderer so card heights never drift.
function isToolCollapsed(message) {
  return Boolean(message && message.collapsed)
    && message.status !== 'running'
    && !hasToolFailure(message);
}

// Body text of a tool call: the summary hint (when it adds information) plus
// the output. The request line moved up into the `⏺ tool args` header
// (SPEC-160 P0 inline tool display), except when the request itself is the
// diff content.
function toolBodySource(message, includeRequest) {
  const summary = String(message && message.summary || '').trim();
  const output = String(message && message.output || '').trim();
  const request = includeRequest ? String(message && message.text || '').trim() : '';
  return [summary && summary !== output ? summary : '', request, output].filter(Boolean).join('\n');
}

// SPEC-160 P0: diff lines in tool output tint ONLY the +/- prefix character —
// `+` in the ok painter, `-`/`−` in the bad painter — leaving the line body on
// the default foreground so diffs stay quiet in the warm palette.
function tintDiffPrefix(line) {
  const okPaint = colors.ok || colors.green || ((value) => value);
  const badPaint = colors.bad || colors.red || ((value) => value);
  if (line.startsWith('+')) return okPaint('+') + line.slice(1);
  if (line.startsWith('-') || line.startsWith('−')) {
    const prefix = line.startsWith('−') ? '−' : '-';
    return badPaint(prefix) + line.slice(prefix.length);
  }
  return line;
}

// Body lines of an inline tool call. Diff-shaped outputs still render through
// diffview.js (renderDiff from T13) with the summary kept as wrapped preamble;
// without the module the text falls back to plain wrapping with the prefix
// tint above. The collapsed preview truncates to TOOL_PREVIEW_LINES lines
// behind a dim `⋯ N more` marker. Pure and width-driven so _messageLayout can
// count lines with the exact function the renderer uses.
const TOOL_PREVIEW_LINES = 5;

// SPEC-160 P0: renderDiff paints whole +/- rows; the transcript contract is a
// prefix-character tint only, so add/del rows are rebuilt as plain rows where
// just the leading +/- carries the ok/bad painter (rules, hunks and context
// rows keep the diffview treatment).
function retintDiffRow(line) {
  const bare = stripTerminalControls(line);
  const okPaint = colors.ok || colors.green || ((value) => value);
  const badPaint = colors.bad || colors.red || ((value) => value);
  if (bare.startsWith('+')) return okPaint('+') + bare.slice(1);
  if (bare.startsWith('-') || bare.startsWith('−')) {
    const prefix = bare.startsWith('−') ? '−' : '-';
    return badPaint(prefix) + bare.slice(prefix.length);
  }
  return String(line == null ? '' : line);
}

const DIFF_TOOL_NAMES = new Set(['write_file', 'edit_file', 'apply_patch', 'apply_multi', 'patch_file', 'multiapply']);

function toolBodyLines(message, displayCollapsed, width) {
  const request = String(message && message.text || '').trim();
  const summary = String(message && message.summary || '').trim();
  const output = String(message && message.output || '').trim();
  const toolName = String(message && message.toolName || '');
  // only file-edit tools render diff cards; Bash/run_command stdout (- bullets) stays verbatim
  const hasDiffArr = Array.isArray(message && message.diffLines) && message.diffLines.length > 0;
  const allowTextDiff = !toolName || DIFF_TOOL_NAMES.has(toolName);
  const diffSource = hasDiffArr ? message.diffLines : (allowTextDiff && isDiffPayload(output) ? output : allowTextDiff && isDiffPayload(request) ? request : '');
  if (hasDiffArr || diffSource) {
    const preamble = summary && summary !== output ? summary : '';
    const card = renderDiffCard({
      title: message && message.label ? message.label : 'diff',
      diffLines: hasDiffArr ? message.diffLines : diffSource.split('\n'),
      width,
      collapsed: displayCollapsed,
      scrollOffset: (message && message.diffScrollOffset) || 0,
      maxVisibleRows: 12,
      tailPreview: Boolean(message && message.tailPreview),
      streamingWrite: Boolean(message && message.streamingWrite),
    });
    if (message && typeof message === 'object') message._diffMaxScroll = card.maxScroll;
    return [...(preamble ? wrap(preamble, width) : []), ...card.lines];
  }
  const source = toolBodySource(message, diffSource === request && Boolean(request));
  const lines = source ? wrap(source, width).map((l) => (allowTextDiff ? tintDiffPrefix(l) : l)) : [];
  if (!displayCollapsed || lines.length <= TOOL_PREVIEW_LINES) return lines;
  return [
    ...lines.slice(0, TOOL_PREVIEW_LINES),
    dim(`⋯ ${lines.length - TOOL_PREVIEW_LINES} more`),
  ];
}

class Chat {
  constructor() {
    this.messages = [];
    this.activity = null;
    this.toolRegions = [];
    this._lineLayoutCache = new WeakMap();
    this._visibleBlockEntries = [];
    // R5 fix #3: layout memo state. `_messagesVersion` bumps on every
    // message/tool/thinking/activity mutation (see _mutate); `_runningCards`
    // counts status:'running' tool cards, whose per-frame spinner + duration
    // badge keep frames dynamic; `_layoutMemo` holds the memoized layout.
    this._messagesVersion = 1;
    this._runningCards = 0;
    this._layoutMemo = null;
    this._regionsLayout = null;
    this._adoptedLength = -1;
    this._adoptedLast = undefined;
    // 1.4.0: per-message thinking expansion state, keyed by message object so
    // restored sessions start collapsed without persisting extra fields.
    this._thinkingOpen = new WeakMap();
    this._defaultThinkingOpen = false;
    // 1.5.0 "Silk": shared progress widget behind the activity card (see
    // _ensureProgress). Keyed by label|state so a carried activity keeps its
    // elapsed time; cols cached so resizes rebuild the bar at the right width.
    this._progress = null;
    this._progressKey = null;
    this._progressCols = null;
  }

  add({ role, text, thinking, label, toolId, toolName, status, summary, output, collapsed, startedAt, durationMs, diffLines }) {
    const message = { role: role || 'system', text: text == null ? '' : String(text), label };
    if (thinking != null) message.thinking = String(thinking);
    if (output != null) message.output = String(output);
    if (toolName) message.toolName = String(toolName);
    if (Array.isArray(diffLines) && diffLines.length) message.diffLines = diffLines.slice();
    if (toolId) message.toolId = String(toolId);
    if (status) message.status = String(status);
    if (summary != null) message.summary = String(summary);
    if (collapsed != null) message.collapsed = Boolean(collapsed);
    if (Number.isFinite(startedAt)) message.startedAt = Math.max(0, Number(startedAt));
    if (Number.isFinite(durationMs)) message.durationMs = Math.max(0, Number(durationMs));
    if (message.role === 'tool' && !Number.isFinite(message.startedAt)) message.startedAt = Date.now();
    this._watchMessage(message);
    if (message.status === 'running') this._runningCards += 1;
    this.messages.push(message);
    this._mutate();
  }

  streamAppend(text) {
    if (!text) return;
    const last = this.messages[this.messages.length - 1];
    if (last && last.role === 'assistant') last.text += text;
    else this.messages.push({ role: 'assistant', text: String(text) });
    this._mutate();
  }

  beginAssistantTurn() {
    const message = { role: 'assistant', text: '' };
    this._watchMessage(message);
    this.messages.push(message);
    this._mutate();
  }

  removeEmptyAssistantTurn() {
    for (let index = this.messages.length - 1; index >= 0; index -= 1) {
      if (this.messages[index].role !== 'assistant') continue;
      // 1.4.0: keep an empty turn that carries streamed thinking so partial
      // reasoning survives a canceled turn that never produced an answer.
      if (!this.messages[index].text && !this.messages[index].thinking) {
        this.messages.splice(index, 1);
        this._mutate();
      }
      return;
    }
  }

  // 1.4.0: collapsible thinking blocks (spec §4). Expansion state lives on the
  // Chat instance in a WeakMap keyed by message object; restored sessions and
  // old sessions start collapsed. Accepts a message object or its index so the
  // shell can bind either form.
  isThinkingExpanded(message) {
    const target = typeof message === 'number' ? this.messages[message] : message;
    if (!target || typeof target !== 'object') return false;
    if (this._thinkingOpen.has(target)) return this._thinkingOpen.get(target) === true;
    return Boolean(this._defaultThinkingOpen);
  }

  toggleThinking(message) {
    const target = typeof message === 'number' ? this.messages[message] : message;
    if (!target || typeof target !== 'object') return false;
    const next = !this.isThinkingExpanded(target);
    this._thinkingOpen.set(target, next);
    this._mutate();
    return next;
  }

  toggleAllThinking() {
    const next = !this._defaultThinkingOpen;
    this._defaultThinkingOpen = next;
    for (let i = 0; i < this.messages.length; i += 1) {
      const m = this.messages[i];
      if (m && typeof m === 'object' && typeof m.thinking === 'string' && m.thinking) {
        this._thinkingOpen.set(m, next);
      }
    }
    this._mutate();
    return next;
  }

  // R5 fix #3: O(1) layout invalidation. Called by every mutation path here
  // and by the per-field watchers installed on message objects (so shell-side
  // in-place writes — tool completion, collapse toggles — bump too).
  _mutate() {
    this._messagesVersion += 1;
  }

  // Install bump-on-write accessors for the fields that drive layout or
  // painted lines. Messages created through add()/beginAssistantTurn() are
  // watched immediately; messages restored from a session are adopted when a
  // static layout memo is built (see _layout), so idle-time in-place writes
  // are always caught before a memo that could go stale is reused. Accessors
  // stay enumerable so JSON session persistence serializes plain values.
  _watchMessage(message) {
    if (!message || typeof message !== 'object' || watchedLayoutMessages.has(message)) return;
    watchedLayoutMessages.add(message);
    const chat = this;
    for (let index = 0; index < LAYOUT_WATCHED_FIELDS.length; index += 1) {
      const field = LAYOUT_WATCHED_FIELDS[index];
      let value = message[field];
      Object.defineProperty(message, field, {
        configurable: true,
        enumerable: true,
        get() { return value; },
        set(next) {
          if (next === value) return;
          const wasRunning = field === 'status' && value === 'running';
          value = next;
          chat._mutate();
          if (field === 'status') {
            if (wasRunning) chat._runningCards -= 1;
            if (next === 'running') chat._runningCards += 1;
          }
        },
      });
    }
  }

  _adoptMessageWatchers() {
    const messages = this.messages;
    for (let index = 0; index < messages.length; index += 1) this._watchMessage(messages[index]);
  }

  _countRunningCards() {
    const messages = this.messages;
    let count = 0;
    for (let index = 0; index < messages.length; index += 1) {
      if (messages[index] && messages[index].status === 'running') count += 1;
    }
    return count;
  }

  // Line count of the thinking block for a message: 0 when absent, 1 when
  // collapsed, 1 + wrapped body when expanded. Mirrors the render() block.
  _thinkingLineCount(message, inner) {
    const thinkingText = message && typeof message.thinking === 'string' ? message.thinking : '';
    if (!thinkingText.trim()) return 0;
    return this.isThinkingExpanded(message)
      ? 1 + wrap(thinkingText, Math.max(1, inner - 2)).length
      : 1;
  }

  // A transient status line for work in progress. It is rendered after the
  // transcript and is replaced by the next call; it is never saved as a turn.
  // 1.5.0 "Silk": the card renders via progress.js. Alongside the classic
  // { label, state } options it accepts progress enrichment — pct (0..1 or
  // null for indeterminate), tokensPerSec, detail and phase — all optional,
  // so existing callers keep their exact behavior.
  setActivity(text, options = {}) {
    if (text == null || text === '') {
      this.activity = null;
      this._releaseProgress();
      this._mutate();
      return;
    }
    const label = options.label == null ? 'working' : String(options.label);
    const state = options.state === 'waiting' ? 'waiting' : 'working';
    const carried = Boolean(this.activity)
      && this.activity.label === label
      && this.activity.state === state;
    this.activity = {
      text: String(text),
      label,
      state,
      startedAt: carried ? this.activity.startedAt : Date.now(),
      pct: null,
      tokensPerSec: null,
      detail: '',
      phase: '',
    };
    if (!carried) {
      // A fresh activity restarts the progress widget so its elapsed time and
      // frames begin together with the new startedAt (same carry rule as the
      // pre-Silk startedAt logic above).
      this._releaseProgress();
    }
    if (options.pct !== undefined) {
      const pct = options.pct == null ? null : Number(options.pct);
      this.activity.pct = pct == null || !Number.isFinite(pct)
        ? null
        : Math.max(0, Math.min(1, pct));
    }
    if (options.tokensPerSec !== undefined) {
      const tokensPerSec = Number(options.tokensPerSec);
      this.activity.tokensPerSec = Number.isFinite(tokensPerSec) && tokensPerSec >= 0
        ? tokensPerSec
        : null;
    }
    if (options.detail != null) this.activity.detail = String(options.detail);
    if (options.phase != null) this.activity.phase = String(options.phase);
    // Activity card height (wrapped text, card structure) participates in the
    // layout totals — invalidate the memo with it.
    this._mutate();
  }

  clearActivity() {
    this.activity = null;
    this._releaseProgress();
    this._mutate();
  }

  // Detach the shared progress widget (unsubscribes it from the anim.js frame
  // scheduler). Called whenever the activity region goes away or restarts so
  // the one shared timer carries no dead subscribers.
  _releaseProgress() {
    if (this._progress) {
      this._progress.stop();
      this._progress = null;
    }
    this._progressKey = null;
    this._progressCols = null;
  }

  // The phase header the activity card has always shown (HHR IS THINKING,
  // HHR IS DELEGATING, ...). Both the approval card and the progress widget
  // label share this mapping so copy stays identical.
  _activityHeader(activity) {
    const activityKind = String(activity && activity.label || '').toLowerCase();
    if (activity && activity.state === 'waiting') return 'HHR NEEDS YOUR APPROVAL';
    return activityKind === 'subagents' ? 'HHR IS DELEGATING'
      : activityKind === 'health' ? 'CHECKING GATEWAYS'
        : activityKind === 'hhr' || !activityKind ? 'HHR IS THINKING'
          : `RUNNING ${activityKind.toUpperCase()}`;
  }

  // Lazily create/refresh the shared progress widget for the working card.
  // cols follows the live render width so the gradient bar always fits; the
  // label|state key preserves a carried activity's elapsed time. Activity
  // state is mirrored on every call so render() stays pure progress.render()
  // output — no local frame tables, no timers.
  _ensureProgress(inner) {
    const activity = this.activity;
    if (!activity || activity.state === 'waiting') return null;
    const key = `${activity.label}|${activity.state}`;
    const cols = Math.max(16, inner);
    if (!this._progress || this._progressKey !== key || this._progressCols !== cols) {
      this._releaseProgress();
      this._progress = createProgress({ cols, label: this._activityHeader(activity) });
      this._progress.start(); // subscribes on the ONE shared anim.js scheduler
      this._progressKey = key;
      this._progressCols = cols;
    }
    this._progress.update({
      phase: activity.phase || '',
      label: this._activityHeader(activity),
      pct: activity.pct === undefined ? null : activity.pct,
      tokensPerSec: activity.tokensPerSec,
      detail: activity.detail || '',
    });
    return this._progress;
  }

  clear() {
    this.messages = [];
    this.activity = null;
    this.toolRegions = [];
    this._lineLayoutCache = new WeakMap();
    this._visibleBlockEntries = [];
    this._thinkingOpen = new WeakMap();
    this._defaultThinkingOpen = false;
    this._runningCards = 0;
    this._layoutMemo = null;
    this._regionsLayout = null;
    this._mutate();
    this._releaseProgress();
  }

  _messageLayout(message, index, width, options = {}) {
    const inner = Math.max(1, width - 4);
    const liveAssistant = options.streaming === true && index === this.messages.length - 1 && message.role === 'assistant';
    const durationBucket = message.status === 'running' && message.startedAt
      ? Math.floor((Date.now() - message.startedAt) / 100)
      : Number(message.durationMs) || 0;
    const state = {
      width,
      role: message.role,
      text: message.text,
      output: message.output,
      label: message.label,
      status: message.status,
      summary: message.summary,
      collapsed: message.collapsed,
      thinking: typeof message.thinking === 'string' ? message.thinking : '',
      thinkingExpanded: this.isThinkingExpanded(message),
      durationBucket,
      theme: theme.currentTheme ? theme.currentTheme() : '',
      streaming: liveAssistant,
      activityFrame: liveAssistant || message.status === 'running' ? options.activityFrame || '' : '',
      activityTick: liveAssistant ? Number(options.activityTick) || 0 : 0,
    };
    let entry = this._lineLayoutCache.get(message);
    if (entry && Object.keys(state).every((key) => entry.state[key] === state[key])) return entry;

    let height;
    if (message.role === 'user') height = 3 + wrap(message.text, Math.max(1, width - 5)).length;
    else if (message.role === 'tool') {
      // SPEC-160 P0 inline tool display: `⏺ name` header row + ⎿-indented
      // body lines + one trailing blank. Body lines come from the same helper
      // the renderer uses (diff-aware, preview-truncated) so heights never
      // drift between the estimate and the painted block.
      const collapsed = isToolCollapsed(message);
      const renderedBody = toolBodyLines(message, collapsed, Math.max(1, width - 4));
      height = 2 + renderedBody.length;
    } else height = 3 + this._thinkingLineCount(message, inner) + wrap(message.text || '', inner).length;

    entry = { state, height, lines: null, regions: null, index };
    this._lineLayoutCache.set(message, entry);
    return entry;
  }

  _renderMessageBlock(index, width, options = {}) {
    const savedRegions = this.toolRegions;
    const messageOptions = { ...contentRenderOptions(options), onlyMessageIndex: index, includeActivity: false, preserveTrailingBlank: true };
    const lines = this.render(width, messageOptions);
    const regions = this.toolRegions.map((region) => ({ ...region, start: region.start, end: region.end }));
    this.toolRegions = savedRegions;
    return { lines, regions };
  }

  // R5 fix #3: memoized layout. Idle frames (no message/tool/thinking change,
  // no live streaming turn, no running tool cards) reuse the memoized layout
  // instead of re-walking every message. Dynamic frames — streaming:true from
  // the shell, or any status:'running' card (spinner glyph + duration badge
  // change per frame) — never touch the memo and keep the original path, so
  // per-frame glyphs stay render-time data. The key carries (messagesVersion,
  // width, static options fingerprint, theme, messages.length, last message
  // identity): the length/last pair is an O(1) structural probe that also
  // catches direct `chat.messages` array swaps and raw pushes from the shell.
  _layout(width, options = {}) {
    const w = Math.max(4, width || 80);
    const dynamic = options.streaming === true || this._runningCards > 0;
    const fingerprint = dynamic ? null : layoutOptionsFingerprint(options);
    const themeKey = dynamic ? null : (theme.currentTheme ? theme.currentTheme() : '');
    const memo = this._layoutMemo;
    if (!dynamic && memo
      && memo.width === w
      && memo.version === this._messagesVersion
      && memo.themeKey === themeKey
      && memo.fingerprint === fingerprint
      && memo.length === this.messages.length
      && memo.lastMessage === (this.messages.length
        ? this.messages[this.messages.length - 1]
        : undefined)) {
      return refreshLayoutTotals(memo.layout);
    }

    const layout = this._buildLayout(w, options);
    // Re-sync the running-card counter and adopt watchers only when the
    // message structure actually changed (session swaps and raw pushes carry
    // cards the counter never saw and messages the watchers never met).
    // Steady mutation frames (streamAppend, field writes) keep the count
    // incrementally and skip both O(n) sweeps.
    const length = this.messages.length;
    const lastMessage = length ? this.messages[length - 1] : undefined;
    if (this._adoptedLength !== length || this._adoptedLast !== lastMessage) {
      this._runningCards = this._countRunningCards();
      this._adoptMessageWatchers();
      this._adoptedLength = length;
      this._adoptedLast = lastMessage;
    }
    if (!dynamic && this._runningCards === 0) {
      this._layoutMemo = {
        width: w,
        version: this._messagesVersion,
        themeKey,
        fingerprint,
        length,
        lastMessage,
        layout,
      };
    }
    return layout;
  }

  _buildLayout(width, options = {}) {
    const w = Math.max(4, width || 80);
    const entries = this.messages.map((message, index) => this._messageLayout(message, index, w, options));
    const activityLines = this.activity
      ? this.render(w, { ...contentRenderOptions(options), onlyMessageIndex: -1, preserveTrailingBlank: true }).length
      : 0;
    const messageLines = entries.reduce((sum, entry) => sum + entry.height, 0);
    const trimsFinalBlank = !activityLines && entries.length > 0;
    return { width: w, entries, messageLines, activityLines, totalLines: Math.max(0, messageLines + activityLines - (trimsFinalBlank ? 1 : 0)), trimsFinalBlank };
  }

  lineCount(width, options = {}) {
    return this._layout(width, options).totalLines;
  }

  renderWindow(width, options = {}) {
    const rows = Math.max(0, Math.floor(Number(options.rows) || 0));
    let requestedOffset = Math.max(0, Math.floor(Number(options.scrollOffset) || 0));
    let layout;
    let start;
    let end;
    // R5 fix #3: idle-frame fast path bookkeeping. `rebuiltBlocks` tracks
    // whether this call painted any new block (which can move toolRegions);
    // `passTotals` remembers the stabilized total from the reconcile passes
    // so the final pass can prove no new block will appear. When the memoized
    // layout object comes back unchanged and nothing was rebuilt, the
    // toolRegions computed by the previous frame are byte-identical — reuse
    // them instead of re-spreading every tool card's region.
    let rebuiltBlocks = false;
    let passTotals = -1;

    // Render newly visible blocks exactly. Off-screen assistant blocks keep a
    // cheap wrapped-height estimate until they enter the viewport.
    for (let pass = 0; pass < Math.max(2, Math.min(30, this.messages.length + 1)); pass += 1) {
      layout = this._layout(width, options);
      const maxOffset = Math.max(0, layout.totalLines - rows);
      const offset = Math.max(0, Math.min(maxOffset, requestedOffset));
      end = Math.max(0, layout.totalLines - offset);
      start = Math.max(0, end - rows);
      passTotals = layout.totalLines;
      const nextVisible = [];
      let cursor = 0;
      for (let index = 0; index < layout.entries.length; index += 1) {
        const entry = layout.entries[index];
        const blockEnd = cursor + entry.height;
        if (cursor < end && blockEnd > start) nextVisible.push(index);
        cursor = blockEnd;
      }

      let changed = false;
      for (const index of nextVisible) {
        const entry = layout.entries[index];
        if (!entry.lines) {
          const block = this._renderMessageBlock(index, layout.width, options);
          entry.lines = block.lines;
          entry.regions = block.regions;
          rebuiltBlocks = true;
          if (entry.height !== block.lines.length) {
            entry.height = block.lines.length;
            changed = true;
          }
        }
      }
      // Tool cards remain indexed even when their lines are outside the screen;
      // their blocks are small and do not pass through markdown rendering.
      // (entry.regions is checked first: on warm frames every tool card already
      // carries regions, so the per-message role read stays off the hot path.)
      for (let index = 0; index < layout.entries.length; index += 1) {
        const entry = layout.entries[index];
        if (entry.regions) continue;
        const message = this.messages[index];
        if (!message || message.role !== 'tool') continue;
        const block = this._renderMessageBlock(index, layout.width, options);
        entry.regions = block.regions;
        rebuiltBlocks = true;
        if (entry.height !== block.lines.length) { entry.height = block.lines.length; changed = true; }
        if (!nextVisible.includes(index)) entry.lines = null;
      }
      if (!changed) break;
    }

    layout = this._layout(width, options);
    const maxOffset = Math.max(0, layout.totalLines - rows);
    const scrollOffset = Math.max(0, Math.min(maxOffset, requestedOffset));
    end = Math.max(0, layout.totalLines - scrollOffset);
    start = Math.max(0, end - rows);
    const reuseRegions = !rebuiltBlocks && passTotals === layout.totalLines && this._regionsLayout === layout;
    if (!reuseRegions) {
      this.toolRegions = [];
      this._regionsLayout = layout;
    }
    const lines = [];
    let cursor = 0;
    const visibleSet = new Set();
    let renderedMissingBlock = false;
    for (let index = 0; index < layout.entries.length; index += 1) {
      const entry = layout.entries[index];
      const blockEnd = cursor + entry.height;
      if (!reuseRegions) {
        for (const region of entry.regions || []) {
          this.toolRegions.push({ ...region, start: cursor + region.start, end: cursor + region.end });
        }
      }
      if (cursor < end && blockEnd > start) {
        visibleSet.add(entry);
        if (!entry.lines) {
          const block = this._renderMessageBlock(index, layout.width, options);
          entry.lines = block.lines;
          entry.regions = block.regions;
          if (entry.height !== block.lines.length) entry.height = block.lines.length;
          // Unreachable when reuseRegions held (identical totals since the
          // passes imply the visible blocks were already painted), but kept
          // as a correctness fallback: force a full region rebuild below.
          renderedMissingBlock = true;
        }
        const from = Math.max(0, start - cursor);
        const to = Math.min(entry.lines.length, end - cursor);
        lines.push(...entry.lines.slice(from, to));
      }
      cursor = blockEnd;
    }
    if (reuseRegions && renderedMissingBlock) {
      this.toolRegions = [];
      let regionCursor = 0;
      for (const entry of layout.entries) {
        for (const region of entry.regions || []) {
          this.toolRegions.push({ ...region, start: regionCursor + region.start, end: regionCursor + region.end });
        }
        regionCursor += entry.height;
      }
    }
    if (layout.activityLines && end > layout.messageLines && start < layout.messageLines + layout.activityLines) {
      const activity = this.render(layout.width, { ...contentRenderOptions(options), onlyMessageIndex: -1, preserveTrailingBlank: true });
      const from = Math.max(0, start - layout.messageLines);
      const to = Math.min(activity.length, end - layout.messageLines);
      lines.push(...activity.slice(from, to));
    }
    for (const entry of this._visibleBlockEntries) if (!visibleSet.has(entry)) entry.lines = null;
    const visibleEntries = Array.from(visibleSet);
    const cacheLineBudget = Math.max(200, rows * 6);
    let cachedLines = 0;
    for (let index = visibleEntries.length - 1; index >= 0; index -= 1) {
      const entry = visibleEntries[index];
      const count = entry.lines ? entry.lines.length : 0;
      if (cachedLines + count > cacheLineBudget) entry.lines = null;
      else cachedLines += count;
    }
    this._visibleBlockEntries = visibleEntries.filter((entry) => entry.lines);
    return { lines, totalLines: layout.totalLines, start, end, scrollOffset };
  }

  scrollMetrics(width, rows, scrollOffset = 0) {
    const suppliedTotal = arguments.length > 3 ? Number(arguments[3]) : NaN;
    const totalLines = Number.isFinite(suppliedTotal) ? Math.max(0, suppliedTotal) : this.lineCount(width);
    const viewportRows = Math.max(0, Math.floor(Number(rows) || 0));
    const maxOffset = Math.max(0, totalLines - viewportRows);
    const offset = Math.max(0, Math.min(maxOffset, Math.floor(Number(scrollOffset) || 0)));
    const end = Math.max(0, totalLines - offset);
    const start = Math.max(0, end - viewportRows);
    return {
      totalLines,
      viewportRows,
      maxOffset,
      scrollOffset: offset,
      start,
      end,
      hasEarlier: start > 0,
      hasLater: end < totalLines,
      atBottom: offset === 0,
    };
  }

  render(width, options = {}) {
    if (Array.isArray(options.renderedLines)) {
      const lines = options.renderedLines;
      const viewportRows = Math.max(0, Math.floor(Number(options.rows) || 0));
      const maxOffset = Math.max(0, lines.length - viewportRows);
      const offset = Math.max(0, Math.min(maxOffset, Math.floor(Number(options.scrollOffset) || 0)));
      const end = Math.max(0, lines.length - offset);
      return lines.slice(Math.max(0, end - viewportRows), end);
    }
    const w = Math.max(4, width || 80);
    const inner = w - 4;
    // GOAT-2: one glyph tier per render pass — every U+23FA/U+23BF-class
    // marker below reads through glyph(name, tier) so width<80, NO_COLOR and
    // HHR_NO_GLYPHS=1 all fall back without per-line env probes.
    const tier = glyphTier(w);
    const connectorGlyph = glyph('connector', tier);
    const out = [];
    this.toolRegions = [];
    const streaming = options.streaming === true;
    const panelLine = (rail, text, layer = surface) => {
      const body = clipCells(`  ${text}`, w - 2).replace(TRAILING_RESET, '');
      return rail + layer(padRight(body, w - 1));
    };
    const messageTime = (m) => {
      if (!messageTimes.has(m)) messageTimes.set(m, Date.now());
      const d = new Date(messageTimes.get(m));
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${hh}:${mm}`;
    };
    for (let messageIndex = 0; messageIndex < this.messages.length; messageIndex += 1) {
      if (options.onlyMessageIndex != null && messageIndex !== options.onlyMessageIndex) continue;
      const m = this.messages[messageIndex];
      let label, color;
      if (m.role === 'user') {
        // GOAT-2 (Claude Code parity): user turns sit on the userMessageBackground
        // wash — every line of the block is padded to full width INSIDE the wash
        // painter so the bg color runs edge to edge — with the `❯ you` label in
        // the briefLabelYou token (CC #7AB4E8; values live in theme.js). Meta
        // fields join on the `·` separator.
        const wrapped = wrap(m.text, Math.max(1, w - 5));
        const userLabel = `${youPaint(glyph('prompt', tier))} ${youPaint('you')}`;
        const time = dim(messageTime(m));
        const washLine = (text) => userWashPaint(padRight(`  ${clipCells(text, w - 2).replace(TRAILING_RESET, '')}`, w));
        out.push(washLine(`${userLabel} ${dim(glyph('dot', tier))} ${time}`));
        for (const line of wrapped) out.push(washLine(line));
        out.push('');
        out.push('');
        continue;
      }
      // GOAT-2 (Claude Code parity): the assistant label is the CC transcript
      // brand mark — lowercase `hhr` next to the ⏺ record marker, both in the
      // claude token (was `◆ hhr` in the accent token).
      if (m.role === 'assistant') { label = 'hhr'; color = claudePaint; }
      else if (m.role === 'tool' || m.role === 'activity') {
        label = stripTerminalControls(m.label || (m.role === 'tool' ? 'tool' : 'activity'));
        if (/error|failed|denied|cancel/i.test(label)) color = colors.red || colors.yellow || accent;
        else if (m.role === 'tool' && /result|complete|success/i.test(label)) color = colors.green || colors.accent || accent;
        else color = colors.yellow || accent;
      } else { label = `✱ ${stripTerminalControls(m.label || 'note')}`; color = colors.accent; }

      // Keep a consistent message card, while the role marker and label carry
      // enough color to distinguish assistant, tools, and system notes at a glance.
      // GOAT-2: assistant answers render Claude Code style — plain text on the
      // canvas, no rail, no boxed panel (the label row carries the only color).
      // Tools draw their own rounded boxes; activity keeps its marker color.
      const rail = m.role === 'tool' || m.role === 'activity'
        ? color('▏')
        : (colors.border || colors.accent)('▏');
      const toolStatus = m.role === 'tool'
        ? ['denied', 'failed'].includes(m.status) || /error|failed|denied|cancel/i.test(label) ? '✗' : m.status === 'success' || /result|complete|success/i.test(label) ? '✓' : m.status === 'stopped' ? '■' : '⚙'
        : '';
      // The brand label stays lowercase (`⏺ hhr`); everything else keeps its
      // uppercase role treatment. Meta fields join on the CC `·` separator.
      const labelText = m.role === 'assistant' ? label : label.toUpperCase();
      const assistantMarker = m.role === 'assistant' ? `${color(glyph('marker', tier))} ` : '';
      const roleLabel = color(`${toolStatus ? `${toolStatus} ` : ''}${labelText}`);
      const metaSep = dim(glyph('dot', tier));
      const time = dim(messageTime(m));
      if (m.role === 'tool') {
        // SPEC-160 P0 "inline tool display" — Claude Code's signature: a dim
        // `⏺ tool_name first-request-line` header with the wall-clock duration
        // badge `(1.2s)` right-aligned, output indented under a ⎿ rail below,
        // collapsed preview truncated to five lines behind `⋯ N more`. Status
        // glyphs: ✗ failed (bad), ■ stopped (muted), the live activity frame
        // while running (accent), ⏺ done (dim). Collapse/expand state, failure
        // detection and toolRegions are unchanged.
        const failedTool = ['denied', 'failed'].includes(m.status) || /error|failed|denied|cancel/i.test(label);
        const runningCard = m.status === 'running';
        const displayCollapsed = isToolCollapsed(m);
        const regionStart = out.length;
        // An explicit durationMs (1.4.0 tool steps) renders as formatted wall
        // time; a live running card keeps counting from startedAt.
        const explicitDuration = Number(m.durationMs);
        const duration = explicitDuration > 0
          ? explicitDuration
          : (runningCard && m.startedAt ? Date.now() - m.startedAt : 0);
        const durationText = explicitDuration > 0
          ? formatDuration(explicitDuration)
          : duration > 0 ? formatDuration(duration) : '';
        // GOAT-2: the done/failed header marker is the guarded ⏺ glyph
        // (● below 80 cols / NO_COLOR, * with HHR_NO_GLYPHS=1); a live
        // running card keeps the K3 activity frame.
        const headerGlyph = failedTool ? '✗'
          : m.status === 'stopped' ? '■'
            : runningCard ? (options.activityFrame || glyph('marker', tier)) : glyph('marker', tier);
        const glyphPaint = failedTool ? (colors.bad || colors.red || color)
          : m.status === 'stopped' ? (colors.muted || dim)
            : runningCard ? accent : dim;
        const mutedPaint = colors.muted || dim;
        // Header geometry: `⏺ name` + first request line, duration badge
        // pinned to the right edge. Multiline requests collapse to their
        // first line plus an ellipsis; the full request stays available by
        // expanding (diff-shaped requests keep their body, see toolBodyLines).
        const badgeText = durationText ? mutedPaint(`(${durationText})`) : '';
        const badgeCells = badgeText ? displayWidth(badgeText) : 0;
        // S23 fixes (narrow-width clipping + badge alignment): the header is a
        // single layout line, so it must total exactly w cells — a longer line
        // wraps in the terminal and desyncs the counted layout. The label
        // clips first; at pathological widths the badge itself yields. When it
        // fits, the gap below pins the badge to the true right edge (column
        // w), matching the panel cards and the user wash (the old `w - 1`
        // arithmetic stopped one cell short).
        const labelBudget = Math.max(1, w - 4 - badgeCells);
        const headerLabel = displayWidth(label) > labelBudget ? clipCells(label, labelBudget) : label;
        const labelCells = displayWidth(headerLabel);
        const requestLines = String(m.text || '').trim().split('\n').filter((line) => line.trim());
        const showEllipsis = requestLines.length > 1 && !(Array.isArray(m.diffLines) && m.diffLines.length);
        const argText = (requestLines[0] || '') + (showEllipsis ? ' …' : '');
        const argBudget = Math.max(0, w - 5 - labelCells - badgeCells);
        const argPart = argText && argBudget > 0 ? ` ${clipCells(argText, argBudget)}` : '';
        let usedCells = 2 + labelCells + displayWidth(argPart) + badgeCells;
        let headerBadge = badgeText;
        if (badgeCells && usedCells + 1 > w) {
          headerBadge = '';
          usedCells -= badgeCells;
        }
        const gap = ' '.repeat(Math.max(1, w - usedCells));
        out.push(`${glyphPaint(headerGlyph)} ${dim(`${headerLabel}${argPart}`)}${gap}${headerBadge}`);
        // Body: indented under the 2-cell ⎿ + 2-space prefix (total 4 cells), so
        // w - 4 spans edge-to-edge cleanly right up to the sidebar divider.
        const bodyLines = toolBodyLines(m, displayCollapsed, Math.max(1, w - 4));
        bodyLines.forEach((line, index) => {
          const marker = index === 0 ? dim(`${connectorGlyph} `) : '  ';
          out.push(`  ${marker}${line}`);
        });
        if (m.toolId) this.toolRegions.push({ id: m.toolId, start: regionStart, end: out.length, message: m });
        out.push('');
        continue;
      }
      if (m.role === 'assistant') {
        // GOAT-2: `⏺ hhr · HH:MM` in the claude token at plain weight, open on
        // the canvas — Claude Code's unboxed assistant turn.
        out.push(`${assistantMarker}${roleLabel} ${metaSep} ${time}`);
      } else {
        out.push(panelLine(rail, `${colors.bold ? colors.bold(roleLabel) : bold(roleLabel)} ${metaSep} ${time}`));
      }
      // GOAT-2: reasoning stays the labeled `── thinking ──` block, dim italic
      // via the theme's thinking painter. Expansion state lives in chat's
      // thinking mirror (toggleThinking / Ctrl+T). Assistant rows render plain
      // (no panel); system notes keep their boxed panel treatment.
      const thinkingText = typeof m.thinking === 'string' ? m.thinking : '';
      if (thinkingText.trim()) {
        const thinkStart = out.length;
        const thinkLines = renderThinkingBlock({
          thinking: thinkingText,
          expanded: this.isThinkingExpanded(m),
          durationMs: m.durationMs || 0,
          width: inner,
        });
        for (const tLine of thinkLines) {
          if (m.role === 'assistant') out.push(tLine);
          else out.push(panelLine(rail, tLine));
        }
        this.toolRegions.push({ type: 'thinking', message: m, start: thinkStart, end: out.length });
      }
      const bodyLines = m.role === 'assistant'
        ? (m.text ? assistantLines(m, m.text, inner, streaming && m === this.messages[this.messages.length - 1]).slice() : [dim('…')])
        : wrap(m.text, inner).map((line) => m.role === 'tool' && /error|failed|denied|cancel/i.test(label) ? color(line) : line);
      // While streaming, the live turn ends with a pulsing caret so it is
      // obvious the answer is still arriving.
      const isLastMessage = messageIndex === this.messages.length - 1;
      if (streaming && isLastMessage && m.role === 'assistant' && m.text) {
        const caretFrames = ['▉', '▊', '▋', '▌', '▋', '▊'];
        const tick = Math.abs(Number(options.activityTick) || 0);
        const caret = caretFrames[Math.floor(tick / 3) % caretFrames.length];
        const lastLine = bodyLines[bodyLines.length - 1] || '';
        bodyLines[bodyLines.length - 1] = lastLine + dim(caret);
      }
      // GOAT-2: assistant body lines go out bare (markdown already fits the
      // inner width); other roles keep the padded panel card.
      for (const line of bodyLines) {
        if (m.role === 'assistant') out.push(line);
        else out.push(panelLine(rail, line));
      }
      out.push('');
      out.push('');
    }
    if (this.activity && options.includeActivity !== false) {
      const waitingApproval = this.activity.state === 'waiting';
      const marker = waitingApproval ? (colors.warning || colors.yellow || accent) : (colors.yellow || accent);
      const activityText = this.activity.text || 'Working…';
      if (waitingApproval) {
        // 1.5.0: approval keeps its exact pre-Silk card — static '!' marker,
        // right-aligned elapsed and the Y/N hint. Deliberately not animated.
        const header = this._activityHeader(this.activity);
        const elapsedSeconds = this.activity.startedAt
          ? Math.max(0, Math.floor((Date.now() - this.activity.startedAt) / 1000))
          : 0;
        const elapsed = elapsedSeconds ? `${elapsedSeconds}s` : 'now';
        const headerLeft = `${marker('!')} ${colors.bold ? colors.bold(header) : bold(header)}`;
        const headerRight = colors.muted ? colors.muted(elapsed) : dim(elapsed);
        const headerGap = ' '.repeat(Math.max(2, inner - displayWidth(headerLeft) - displayWidth(headerRight)));
        out.push(panelLine(marker('▏'), `${headerLeft}${headerGap}${headerRight}`, colors.panel || surface));
        for (const line of wrap(activityText, Math.max(1, inner - 2))) {
          out.push(panelLine(marker('│'), `${dim(`${connectorGlyph} `)}${line}`, colors.panel || surface));
        }
        out.push(panelLine(marker('│'), `${dim('  ')}${marker('Review the action above, then choose Y or N.')}`, colors.panel || surface));
        out.push('');
      } else {
        // 1.5.0 "Silk" (spec directive 2): the working card is progress.js
        // output — crisp spinner + phase header, gradient bar, then elapsed,
        // live tok/s (when known) and detail — replacing the braille spinner
        // and marquee bar. Frames come from the shared anim.js scheduler via
        // progress.render(); this file keeps no timers or frame tables.
        const progress = this._ensureProgress(inner);
        const progressLines = progress ? progress.render() : [];
        out.push(panelLine(marker('▏'), progressLines[0] || '', colors.panel || surface));
        for (const line of wrap(activityText, Math.max(1, inner - 2))) {
          out.push(panelLine(marker('│'), `${dim(`${connectorGlyph} `)}${line}`, colors.panel || surface));
        }
        for (const line of progressLines.slice(1)) {
          out.push(panelLine(marker('│'), `${dim('  ')}${line}`, colors.panel || surface));
        }
        out.push('');
      }
    }
    if (!options.preserveTrailingBlank && out.length && out[out.length - 1] === '') out.pop();
    if (!options || !Number.isFinite(Number(options.rows))) return out;

    const viewportRows = Math.max(0, Math.floor(Number(options.rows) || 0));
    const maxOffset = Math.max(0, out.length - viewportRows);
    const offset = Math.max(0, Math.min(maxOffset, Math.floor(Number(options.scrollOffset) || 0)));
    const end = Math.max(0, out.length - offset);
    const start = Math.max(0, end - viewportRows);
    return out.slice(start, end);
  }
}

function colorize(style, text) {
  return typeof style === 'function' ? style(text) : text;
}

module.exports = { Chat };
