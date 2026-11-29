const { fit, visibleLength } = require('./ansi');
const theme = require('./theme');
const { colors, bold } = theme;

// Obsidian token painters with legacy fallbacks, so this file renders
// correctly before and after T1's THEME_160 flip (accent2/ok/warn/bad).
const obsidianPaint = theme.THEME_160 && theme.THEME_160.paint;
const silkPaint = theme.THEME_150 && theme.THEME_150.paint;
function painterOf(...names) {
  for (const table of [colors, obsidianPaint, silkPaint]) {
    for (const name of names) {
      if (table && typeof table[name] === 'function') return table[name];
    }
  }
  return (text) => String(text == null ? '' : text);
}
const paintAccent = painterOf('accent', 'accentDeep');
const paintAccentSoft = painterOf('accentSoft', 'accent');
const paintViolet = painterOf('accent2', 'purple');
const paintOk = painterOf('ok', 'green');
const paintWarn = painterOf('warn', 'yellow');
const paintBad = painterOf('bad', 'red');

const ANSI_CONTROL = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;
const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function clean(value) {
  return String(value == null ? '' : value)
    .replace(ANSI_CONTROL, '')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function graphemes(value) {
  const text = String(value);
  return segmenter
    ? Array.from(segmenter.segment(text), (part) => part.segment)
    : Array.from(text);
}

function graphemeWidth(value) {
  const points = Array.from(value, (char) => char.codePointAt(0));
  if (!points.length || points.every((point) =>
    /\p{Mark}/u.test(String.fromCodePoint(point)) || point === 0x200d ||
    (point >= 0xfe00 && point <= 0xfe0f) || (point >= 0x1f3fb && point <= 0x1f3ff))) return 0;
  const point = points[0];
  return point >= 0x1100 && (
    point <= 0x115f || point === 0x2329 || point === 0x232a ||
    (point >= 0x2e80 && point <= 0xa4cf) ||
    (point >= 0xac00 && point <= 0xd7a3) ||
    (point >= 0xf900 && point <= 0xfaff) ||
    (point >= 0xfe10 && point <= 0xfe6f) ||
    (point >= 0xff00 && point <= 0xff60) ||
    (point >= 0x1f000 && point <= 0x1faff) ||
    (point >= 0x20000 && point <= 0x3fffd)
  ) ? 2 : 1;
}

function wrap(value, width) {
  const max = Math.max(1, width);
  const words = String(value == null ? '' : value).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  let lineWidth = 0;
  for (const word of words) {
    const clusters = graphemes(word);
    const wordWidth = clusters.reduce((sum, cluster) => sum + graphemeWidth(cluster), 0);
    if (line && lineWidth + 1 + wordWidth <= max) {
      line += ' ' + word;
      lineWidth += 1 + wordWidth;
      continue;
    }
    if (line) {
      lines.push(line);
      line = '';
      lineWidth = 0;
    }
    for (const cluster of clusters) {
      const cells = graphemeWidth(cluster);
      if (line && lineWidth + cells > max) {
        lines.push(line);
        line = '';
        lineWidth = 0;
      }
      if (cells <= max) {
        line += cluster;
        lineWidth += cells;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

function formatTimestamp(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().replace('T', ' ').replace(/:\d{2}\.\d{3}Z$/, 'Z');
}

function relativeTime(value, nowMs) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const seconds = Math.max(0, Math.floor(((nowMs || Date.now()) - date.getTime()) / 1000));
  if (seconds < 60) return 'now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function sparkline(values, width) {
  const ramp = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
  const nums = (Array.isArray(values) ? values : []).map((v) => Number(v)).filter((v) => Number.isFinite(v) && v >= 0);
  if (!nums.length || !width) return '';
  const max = Math.max(...nums, 1);
  const out = [];
  for (let i = 0; i < width; i += 1) {
    const v = nums[Math.min(nums.length - 1, Math.floor((i / width) * nums.length))];
    out.push(ramp[Math.min(ramp.length - 1, Math.floor((v / max) * (ramp.length - 1)))]);
  }
  return out.join('');
}

function lazyFrame() {
  try {
    const anim = require('./anim');
    return typeof anim.frame === 'function' ? anim.frame() : 0;
  } catch {
    return 0;
  }
}

function stepGlyph(status, frame) {
  if (status === 'done') return paintOk('✓');
  if (status === 'failed') return paintBad('✗');
  // Skipped is terminal-but-bypassed: dim ⊘ (circled slash) reads as "passed
  // over" and stays distinct from both pending ○ and view-taskgraph.js's ◌
  // unknown-state glyph.
  if (status === 'skipped') return colors.dim('⊘');
  // A frozen mid-step shows the static ‖ — matches the workflow-level
  // `‖ paused` chip, never the animated spinner (paused ≠ running).
  if (status === 'paused') return paintWarn('‖');
  if (status === 'warn' || status === 'warning' || status === 'blocked') {
    return paintWarn('■');
  }
  if (status === 'active') {
    const spin = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    return paintAccent(spin[(frame || 0) % spin.length]);
  }
  return colors.dim('○');
}

/**
 * Render the content of the active-session sidebar. `width` excludes the
 * divider and the single separating space so the caller can compose columns.
 * The returned lines are padded to exactly that width.
 *
 * Silk 1.5.0: subtle per-frame animation, session preview + relative time,
 * usage sparkline, workflow step block, and a collapsed rail mode. Unknown
 * options are ignored; every old call site renders as before.
 *
 * Obsidian 1.5.2: labeled `── SECTION ──` dividers with a slow shimmer sweep,
 * sparkline painted in the accent2 violet token, workflow step glyphs on
 * ok/warn/bad semantics (warn/blocked as ■, paused steps frozen to ‖,
 * skipped as dim ⊘), and collapse chevrons (▸ in the collapsed rail, ◂ on
 * the expanded panel edge). Painters resolve Obsidian tokens first and fall
 * back to legacy Silk tokens, so the dark flip in theme.js applies
 * automatically.
 *
 * Goated 1.6.0 warm-palette polish (X5): section headers lead with a `▌` bar
 * in the terracotta accent token, the active session block is highlighted
 * with a subtle accentSoft left border (`▎`), session titles stay bold fg,
 * the collapse rail initials and chevrons speak in accent, and every color
 * resolves through theme painters so T1's warm flip in theme.js lands here
 * with zero edits in this file.
 */
function renderSidebar(width, {
  sessionTitle = 'New session',
  lastMessage = '',
  startedAt,
  gateways = ['Kilo Code'],
  provider,
  model,
  permissionMode,
  messageCount = 0,
  usage = {},
  workflowStage = null,
  workflow = null,
  workflowPaused = false,
  thinking = false,
  collapsed = false,
  sparkHistory = null,
  frame,
} = {}) {
  const w = Math.max(1, Math.floor(Number(width) || 1));
  const nowMs = Date.now();
  const animOn = (() => {
    try {
      const settings = require('./settings');
      const read = typeof settings.readSettings === 'function' ? settings.readSettings() : null;
      return !read || read.animations !== 'off';
    } catch {
      return true;
    }
  })();
  const f = Number.isFinite(Number(frame)) ? Math.floor(Number(frame)) : (animOn ? lazyFrame() : 0);
  const tokenUsage = usage && typeof usage === 'object' ? usage : {};
  const gatewayList = Array.isArray(gateways)
    ? gateways
    : (gateways == null || gateways === '' ? [] : [gateways]);
  const pad = '  ';
  const textWidth = Math.max(1, w - pad.length);
  const content = [];
  // Obsidian 1.6.0 section header: `▌ LABEL ──────` — the block bar speaks in
  // the terracotta accent token, the rule stays dim with the same single
  // muted dash sweeping along it while animations are on (one subtle animated
  // element per frame, preserved from 1.5.2).
  const divider = (label, emphasis) => {
    const title = clean(label).toUpperCase();
    const fill = Math.max(0, w - pad.length - visibleLength(`▌ ${title} `));
    let rule = '';
    if (fill > 0) {
      if (animOn && fill > 2) {
        const sweep = (((f || 0) % fill) + fill) % fill;
        rule = colors.dim('─'.repeat(sweep))
          + colors.muted('─')
          + colors.dim('─'.repeat(fill - sweep - 1));
      } else {
        rule = colors.dim('─'.repeat(fill));
      }
    }
    const labelPaint = emphasis ? (text) => bold(colors.fg(text)) : colors.dim;
    content.push(fit(`${pad}${paintAccent('▌')} ${labelPaint(title)} ${rule}`, w));
  };
  const section = (label) => divider(label, false);

  const field = (marker, label, value, valueColor = colors.fg) => {
    const safeValue = clean(value);
    const prefix = `${pad}${marker} ${label}: `;
    const valueWidth = Math.max(0, w - visibleLength(prefix));
    const markerColor = label === 'Model'
      ? paintViolet
      : label === 'Speed'
        ? paintOk
        : label === 'Permissions' && permissionMode === 'auto'
          ? paintOk
          : paintWarn;
    if (valueWidth === 0) {
      content.push(fit(`${pad}${markerColor(marker)} ${colors.dim(label)}: `, w));
      return;
    }
    const valueLines = wrap(safeValue, valueWidth);
    content.push(`${pad}${markerColor(marker)} ${colors.dim(label)}: ${bold(valueColor(fit(valueLines.shift() || '', valueWidth)))}`);
    for (const line of valueLines) content.push(colors.fg(fit(`${pad}  ${line}`, w)));
  };

  // Collapsed rail: minimal column, still alive.
  if (collapsed) {
    // Grapheme-aware initial: a title opening on an emoji or any astral
    // character must not split a surrogate pair (charAt(0) would).
    const initial = (graphemes(clean(sessionTitle))[0] || '').toUpperCase() || '·';
    content.push(fit(colors.border('║'), w));
    // Collapse affordance: ▸ points out of the collapsed rail (expand); the
    // session initial sits in the accent token.
    content.push(fit(paintAccent('▸'), w));
    content.push(fit(paintAccent(initial), w));
    if (thinking) content.push(colors.dim(fit('◌', w)));
    if (workflow && typeof workflow === 'object' && Array.isArray(workflow.steps)) {
      // A paused workflow shows the static ‖ in the rail — never a spinning
      // glyph, so a frozen run cannot read as active.
      const railPaused = Boolean(workflowPaused) || workflow.status === 'paused' || workflow.paused === true;
      if (railPaused) content.push(fit(paintWarn('‖'), w));
      else {
        const activeStep = workflow.steps.find((s) => s && s.status === 'active');
        if (activeStep) content.push(fit(stepGlyph('active', f), w));
      }
    }
    content.push(fit(colors.border('║'), w));
    return content.map((line) => fit(line, w));
  }

  // Top border carries the ◂ collapse affordance near the right edge.
  const innerWidth = Math.max(1, w - 2);
  if (innerWidth >= 6) {
    const left = innerWidth - 4;
    content.push(fit(
      colors.border(`╭${'─'.repeat(left)} `) + paintAccent('◂') + colors.border('──╮'),
      w
    ));
  } else {
    content.push(fit(colors.border(`╭${'─'.repeat(innerWidth)}╮`), w));
  }
  divider('SESSION', true);

  const titlePrefixWidth = visibleLength('▎ ');
  const titleLines = wrap(clean(sessionTitle), Math.max(1, w - titlePrefixWidth));
  // Active-session highlight: thin accentSoft bar at the left edge of the
  // title block; the title itself stays bold warm fg.
  content.push(...titleLines.map((line, index) => paintAccentSoft('▎') + ' ' + bold(colors.fg(fit(line, Math.max(1, w - titlePrefixWidth))))));

  const preview = clean(lastMessage);
  if (preview) {
    const previewLines = wrap(preview, Math.max(1, w - pad.length));
    content.push(...previewLines.slice(0, 2).map((line) => colors.dim(fit(`${pad}${line}`, w))));
  }

  const stamp = formatTimestamp(startedAt);
  const rel = relativeTime(startedAt, nowMs);
  const stampLine = [rel, stamp].filter(Boolean).join(' · ');
  if (stampLine) content.push(...wrap(stampLine, textWidth).map((line) => colors.dim(pad + line)));

  let duration = '';
  if (startedAt) {
    const date = startedAt instanceof Date ? startedAt : new Date(startedAt);
    if (!Number.isNaN(date.getTime())) {
      const ms = nowMs - date.getTime();
      const mins = Math.max(0, Math.floor(ms / 60000));
      const hrs = Math.floor(mins / 60);
      duration = hrs ? `${hrs}h ${mins % 60}m` : `${mins}m`;
    }
  }
  const count = Number.isFinite(Number(messageCount)) ? Math.max(0, Math.floor(Number(messageCount))) : 0;
  content.push(colors.muted(fit(`${pad}⏱ ${duration || '—'} · ${count} msgs`, w)));

  const stageName = clean(workflowStage);
  if (stageName) {
    content.push(fit(`${pad}${paintAccent('⏱')} ${bold(colors.fg(stageName))}`, w));
  }
  if (thinking) {
    const thinkSpin = animOn ? ['◌', '◐', '◍', '●'][(f || 0) % 4] : '◌';
    content.push(colors.dim(fit(`${pad}${thinkSpin} thinking…`, w)));
  }

  const modelName = clean(model);
  const providerName = clean(provider || gatewayList[0] || 'Kilo Code');
  const tpsValid = Number.isFinite(Number(tokenUsage.tokensPerSec)) && Number(tokenUsage.tokensPerSec) > 0;
  const tpsText = tpsValid ? `${Number(tokenUsage.tokensPerSec).toFixed(1)} t/s` : '—';
  if (modelName || providerName || permissionMode) {
    section('MODEL');
    if (providerName) field('●', 'Provider', providerName);
    if (modelName) field('◆', 'Model', modelName, paintViolet);
    if (modelName) field('▸', 'Speed', tpsText, tpsValid ? paintOk : colors.dim);
    if (permissionMode) {
      const displayPermission = permissionMode === 'full-access' ? 'Full access'
        : permissionMode === 'confirm-before-send' ? 'Confirm before send'
          : permissionMode === 'auto' ? 'Auto send' : permissionMode;
      const permissionColor = permissionMode === 'full-access' ? paintBad
        : permissionMode === 'auto' ? paintOk : paintWarn;
      field('●', 'Access', displayPermission, permissionColor);
    }
  }

  const validCount = (value) => (typeof value === 'number' || typeof value === 'string' && value.trim() !== '')
    && Number.isFinite(Number(value)) && Number(value) >= 0;
  const tokenCount = (value) => validCount(value)
    ? Math.floor(Number(value)).toLocaleString()
    : '—';
  section('TOKEN USAGE');
  content.push(fit(`${pad}In ${tokenCount(tokenUsage.inputTokens)}  Out ${tokenCount(tokenUsage.outputTokens)}`, w));
  const cachePct = validCount(tokenUsage.cacheReadTokens) && validCount(tokenUsage.inputTokens) && Number(tokenUsage.inputTokens) > 0
    ? ` (${Math.min(100, Math.round((Number(tokenUsage.cacheReadTokens) / Number(tokenUsage.inputTokens)) * 100))}%)`
    : '';
  content.push(fit(`${pad}Cache read ${tokenCount(tokenUsage.cacheReadTokens)}${cachePct}`, w));
  const spark = sparkline(sparkHistory, Math.max(6, textWidth));
  if (spark) content.push(paintViolet(fit(`${pad}${spark}`, w)));

  // Workflow block: title + per-step glyphs (spinner on active). Paused is
  // derived from the workflow snapshot itself (status/paused flag) on top of
  // the shell hold flag, so an engine-paused task shows the `‖ paused` chip
  // and freezes its mid-step spinner even when the caller forgets the flag.
  const wf = workflow && typeof workflow === 'object' ? workflow : null;
  const wfPaused = Boolean(workflowPaused)
    || (wf && (wf.status === 'paused' || wf.paused === true));
  if (wf && Array.isArray(wf.steps) && wf.steps.length) {
    section('WORKFLOW');
    const wfTitle = clean(wf.title);
    if (wfTitle) content.push(bold(colors.fg(fit(`${pad}${wfTitle}`, w))));
    if (wfPaused) content.push(paintWarn(fit(`${pad}‖ paused`, w)));
    for (const step of wf.steps.slice(0, 8)) {
      const title = clean(step && step.title);
      if (!title) continue;
      const status = wfPaused && step.status === 'active' ? 'paused' : step.status;
      content.push(fit(`${pad}${stepGlyph(status, f)} ${colors.fg(title)}`, w));
    }
  }

  content.push(fit(colors.border('╰' + '─'.repeat(Math.max(1, w - 2)) + '╯'), w));
  return content.map((line) => fit(line, w));
}

const { renderSidebar: renderUiSidebar } = require('./ui/sidebar');

module.exports = { renderSidebar: renderUiSidebar, fit, visibleLength, clean, wrap, painterOf };
