'use strict';

// Interactive Workflow Control Center & structured workflow presets (/workflow).
// Pure renderer + preset helpers — no timers, no stdout writes, no direct I/O.
const { fit, clip, stripAnsi, stripTerminalControls, visibleWidth } = require('../ansi');
const { isNoColor, isAsciiMode, clipPreserveSurface } = require('./rich-widgets');

let theme = null;
try { theme = require('../theme'); } catch (_) { theme = null; }

let presetsMod = null;
try { presetsMod = require('../workflows/presets'); } catch (_) { presetsMod = null; }

let checkpointMgr = null;
try { checkpointMgr = require('../workflows/checkpoint-manager'); } catch (_) { checkpointMgr = null; }

const colors = (theme && theme.colors) || {};
function wrapPainter(fn) {
  return (t) => {
    const s = String(t == null ? '' : t);
    if (isNoColor()) return stripAnsi(s);
    return typeof fn === 'function' ? fn(s) : s;
  };
}
const paint = {
  fg: wrapPainter(colors.fg),
  muted: wrapPainter(colors.muted),
  dim: wrapPainter(colors.dim || colors.muted),
  faint: wrapPainter(colors.faint || colors.dim),
  accent: wrapPainter(colors.accent),
  focus: wrapPainter(colors.focus || colors.accent),
  ok: wrapPainter(colors.green),
  warn: wrapPainter(colors.yellow || colors.accent),
  bad: wrapPainter(colors.red),
  purple: wrapPainter(colors.purple || colors.accent),
  border: wrapPainter(colors.border),
  surface: wrapPainter(colors.surface || colors.panel),
  selection: wrapPainter(colors.selection || colors.accent),
};

const FALLBACK_PRESETS = [
  {
    id: 'bugfix',
    aliases: ['fix', 'debug'],
    label: 'Bugfix',
    category: 'Engineering',
    summary: 'Investigate -> Reproduce -> Fix -> Verify',
    steps: [
      { id: 'investigate', title: 'Investigate symptom & locate call sites', toolHint: 'search_files', kind: 'research' },
      { id: 'diagnose', title: 'Inspect root cause & failure path', toolHint: 'read_file', kind: 'research' },
      { id: 'fix', title: 'Implement surgical fix cleanly', toolHint: 'edit_file', kind: 'build' },
      { id: 'verify', title: 'Run tests, lint & regression check', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'feature',
    aliases: ['feat', 'build', 'implement'],
    label: 'Feature',
    category: 'Engineering',
    summary: 'Explore -> Design -> Implement -> Verify',
    steps: [
      { id: 'explore', title: 'Explore codebase structure & conventions', toolHint: 'find_files', kind: 'research' },
      { id: 'design', title: 'Inspect target modules & contracts', toolHint: 'read_file', kind: 'research' },
      { id: 'implement', title: 'Implement feature cleanly', toolHint: 'edit_file', kind: 'build' },
      { id: 'verify', title: 'Add tests & verify build/lint', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'refactor',
    aliases: ['clean', 'cleanup'],
    label: 'Refactor',
    category: 'Architecture',
    summary: 'Map usages -> Inspect -> Refactor -> Verify',
    steps: [
      { id: 'map', title: 'Map all usages & module boundaries', toolHint: 'search_files', kind: 'research' },
      { id: 'inspect', title: 'Inspect contracts & edge-case guards', toolHint: 'read_file', kind: 'research' },
      { id: 'refactor', title: 'Extract shared helpers & simplify flow', toolHint: 'edit_file', kind: 'build' },
      { id: 'verify', title: 'Run full tests & lint checks', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'review',
    aliases: ['audit', 'check'],
    label: 'Review',
    category: 'Quality',
    summary: 'Inspect diff -> Audit bugs -> Run checks -> Report',
    steps: [
      { id: 'diff', title: 'Inspect git diff & changed files', toolHint: 'run_command', kind: 'research' },
      { id: 'audit', title: 'Audit changed modules for bugs & regressions', toolHint: 'read_file', kind: 'review' },
      { id: 'checks', title: 'Run project tests & lint checks', toolHint: 'run_command', kind: 'verify' },
      { id: 'report', title: 'Summarize concrete findings with file:line citations', toolHint: '', kind: 'review' },
    ],
  },
];

const WORKFLOW_PRESETS = presetsMod && Array.isArray(presetsMod.PRESETS) && presetsMod.PRESETS.length
  ? presetsMod.PRESETS
  : FALLBACK_PRESETS;

/** Look up a built-in workflow preset by id or alias. */
function findPreset(name) {
  if (presetsMod && typeof presetsMod.findPreset === 'function') {
    return presetsMod.findPreset(name);
  }
  const key = String(name || '').trim().toLowerCase();
  if (!key) return null;
  return WORKFLOW_PRESETS.find((p) => p.id === key || p.aliases.includes(key)) || null;
}

/** Match a natural-language goal to the best preset playbook. */
function suggestPresetForGoal(goalText) {
  if (presetsMod && typeof presetsMod.suggestPresetForGoal === 'function') {
    return presetsMod.suggestPresetForGoal(goalText);
  }
  return { preset: WORKFLOW_PRESETS[1] || WORKFLOW_PRESETS[0], score: 0, matchedWords: [], reason: 'default feature playbook' };
}

/** Build a launchable structured workflow + agent prompt from a preset (or 'auto') and goal. */
function buildPresetWorkflow(presetName, goal) {
  if (presetsMod && typeof presetsMod.buildWorkflowPlanFromPreset === 'function') {
    return presetsMod.buildWorkflowPlanFromPreset(presetName, goal);
  }
  const preset = findPreset(presetName);
  if (!preset) return null;
  const cleanGoal = String(goal || '').trim();
  const title = cleanGoal ? `${preset.label}: ${cleanGoal.slice(0, 56)}` : `${preset.label} workflow`;
  const steps = preset.steps.map((s) => ({
    id: s.id,
    title: s.title,
    toolHint: s.toolHint,
    kind: s.kind,
    status: 'pending',
  }));
  const stepLines = steps.map((s, idx) => `${idx + 1}. ${s.title}${s.toolHint ? ` (${s.toolHint})` : ''}`);
  const goalBlock = cleanGoal || `Perform a disciplined ${preset.label.toLowerCase()} pass on the current project.`;
  const prompt = [
    `Execute this ${preset.label} workflow step by step:`,
    ...stepLines,
    '',
    `Goal: ${goalBlock}`,
    'Complete each phase in order, verify concrete tool/test outputs before finishing, and report results concisely.',
  ].join('\n');
  return {
    preset: preset.id,
    label: preset.label,
    category: preset.category || 'Engineering',
    title,
    summary: preset.summary,
    steps,
    prompt,
  };
}

/** Export any workflow snapshot as structured Markdown via checkpoint-manager. */
function exportWorkflowMarkdown(workflow) {
  if (checkpointMgr && typeof checkpointMgr.exportWorkflowMarkdown === 'function') {
    return checkpointMgr.exportWorkflowMarkdown(workflow);
  }
  if (!workflow || !Array.isArray(workflow.steps)) return '# Workflow Report\n\n(No workflow data available.)\n';
  const lines = [`# Workflow: ${workflow.title || workflow.id || 'Workflow'}`, ''];
  workflow.steps.forEach((s, idx) => {
    lines.push(`- [${s.status === 'done' ? 'x' : ' '}] **${idx + 1}. ${s.title}** (${s.status || 'pending'})`);
  });
  return `${lines.join('\n')}\n`;
}

/** Compute normalized step progress metrics for any workflow snapshot. */
function computeWorkflowProgress(workflow) {
  const steps = workflow && Array.isArray(workflow.steps) ? workflow.steps : [];
  const total = steps.length;
  let done = 0;
  let failed = 0;
  let skipped = 0;
  let active = 0;
  let totalDurationMs = 0;
  let currentIndex = -1;
  for (let i = 0; i < steps.length; i += 1) {
    const st = String((steps[i] && steps[i].status) || 'pending').toLowerCase();
    const dur = Number(steps[i] && steps[i].durationMs);
    if (Number.isFinite(dur) && dur > 0) totalDurationMs += dur;
    if (st === 'done' || st === 'completed' || st === 'verified') done += 1;
    else if (st === 'failed' || st === 'error') { failed += 1; if (currentIndex === -1) currentIndex = i; }
    else if (st === 'skipped') skipped += 1;
    else if (st === 'active' || st === 'running') { active += 1; currentIndex = i; }
  }
  if (currentIndex === -1) {
    currentIndex = steps.findIndex((s) => !['done', 'completed', 'verified', 'skipped'].includes(String((s && s.status) || 'pending').toLowerCase()));
  }
  const finished = done + failed + skipped;
  const pct = total > 0 ? Math.round((finished / total) * 100) : 0;
  return {
    total,
    done,
    failed,
    skipped,
    active,
    pending: Math.max(0, total - finished - active),
    pct,
    totalDurationMs,
    complete: total > 0 && finished === total,
    currentIndex,
    currentStep: currentIndex >= 0 ? steps[currentIndex] : null,
  };
}

/** Build a continuation prompt from remaining pending/failed steps of a workflow. */
function buildContinuationPrompt(workflow, focusStepIndex = -1) {
  if (!workflow || !Array.isArray(workflow.steps) || !workflow.steps.length) return '';
  const steps = workflow.steps;
  const doneSteps = steps.filter((s) => s && s.status === 'done').map((s) => `- [done] ${s.title}`);
  const remaining = [];
  if (focusStepIndex >= 0 && steps[focusStepIndex]) {
    const focus = steps[focusStepIndex];
    remaining.push(`- Focus step (${focusStepIndex + 1}/${steps.length}): ${focus.title}${focus.note ? ` — previous note: ${focus.note}` : ''}`);
  } else {
    steps.forEach((s, idx) => {
      const st = String((s && s.status) || 'pending');
      if (st !== 'done' && st !== 'skipped') {
        remaining.push(`- Step ${idx + 1}: ${s.title} (${st})${s.note ? ` — note: ${s.note}` : ''}`);
      }
    });
  }
  if (!remaining.length) return '';
  return [
    `Continue workflow "${stripTerminalControls(workflow.title || 'Workflow')}" from its saved progress:`,
    ...(doneSteps.length ? ['Completed so far:', ...doneSteps, ''] : []),
    'Remaining work:',
    ...remaining,
    'Pick up from the current workspace state without redoing finished steps, and verify before wrapping up.',
  ].join('\n');
}

function formatProgressBar(pct, barWidth, isFailed, isDone, isPaused) {
  const width = Math.max(6, Math.floor(Number(barWidth) || 12));
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const filled = Math.round((clamped / 100) * width);
  const ascii = isAsciiMode();
  const fillChar = ascii ? '#' : '█';
  const emptyChar = ascii ? '-' : '░';
  const fillPainter = isFailed ? paint.bad : isDone ? paint.ok : isPaused ? paint.warn : paint.accent;
  return fillPainter(fillChar.repeat(filled)) + paint.faint(emptyChar.repeat(Math.max(0, width - filled)));
}

function statusMeta(status, paused) {
  const ascii = isAsciiMode();
  const s = paused ? 'paused' : String(status || 'active').toLowerCase();
  if (s === 'paused' || s === 'interrupted') return { glyph: ascii ? '||' : '⏸', label: s.toUpperCase(), color: paint.warn };
  if (s === 'done' || s === 'completed') return { glyph: ascii ? '+' : '✓', label: 'DONE', color: paint.ok };
  if (s === 'failed' || s === 'error') return { glyph: ascii ? 'x' : '✗', label: 'FAILED', color: paint.bad };
  return { glyph: ascii ? '*' : '●', label: 'ACTIVE', color: paint.accent };
}

function stepMeta(status) {
  const ascii = isAsciiMode();
  const s = String(status || 'pending').toLowerCase();
  if (s === 'active' || s === 'running') return { glyph: ascii ? '*' : '●', color: paint.accent };
  if (s === 'done' || s === 'completed' || s === 'verified') return { glyph: ascii ? '+' : '✓', color: paint.ok };
  if (s === 'failed' || stIsError(s)) return { glyph: ascii ? 'x' : '✗', color: paint.bad };
  if (s === 'skipped') return { glyph: ascii ? '>' : '↷', color: paint.dim };
  return { glyph: ascii ? 'o' : '○', color: paint.dim };
}

function stIsError(s) {
  return s === 'error';
}

function boxSet() {
  return isAsciiMode()
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };
}

/** Render the interactive /workflow Control Center overlay. Returns string[] with .regions metadata. */
function renderWorkflowView(options = {}) {
  const width = Math.max(36, Math.min(Number(options.width) || 88, 108));
  const height = Math.max(14, Number(options.height) || 26);
  const inner = Math.max(20, width - 4);
  const workflows = Array.isArray(options.workflows) ? options.workflows : [];
  const activeIdx = workflows.length ? Math.max(0, Math.min(workflows.length - 1, Number(options.activeIndex) || 0)) : 0;
  const wf = workflows[activeIdx] || null;
  const paused = Boolean(options.paused || (wf && wf.paused));
  const ascii = isAsciiMode();
  const b = boxSet();
  const regions = [];
  const rows = [];

  const pushBoxLine = (content = '') => {
    const lineIdx = rows.length;
    const clipped = clipPreserveSurface(content, inner);
    rows.push(`${paint.border(b.v)} ${fit(clipped, inner)} ${paint.border(b.v)}`);
    return lineIdx;
  };

  const rawTitleTag = wf && workflows.length > 1
    ? `WORKFLOWS (${activeIdx + 1}/${workflows.length})`
    : `WORKFLOW CONTROL (${WORKFLOW_PRESETS.length} presets)`;
  const titleTag = clip(rawTitleTag, Math.max(1, inner - 4));
  const topFill = Math.max(1, width - visibleWidth(titleTag) - 5);
  rows.push(paint.border(`${b.tl}${b.h} `) + paint.accent(titleTag) + paint.border(` ${b.h.repeat(topFill)}${b.tr}`));

  if (!wf) {
    const presetSel = Math.max(0, Math.min(WORKFLOW_PRESETS.length - 1, Number(options.presetSelection) || 0));
    const maxPresetRows = Math.max(4, Math.min(WORKFLOW_PRESETS.length, height - 10));
    const presetStart = Math.max(0, Math.min(presetSel - Math.floor(maxPresetRows / 2), Math.max(0, WORKFLOW_PRESETS.length - maxPresetRows)));
    const visiblePresets = WORKFLOW_PRESETS.slice(presetStart, presetStart + maxPresetRows);

    pushBoxLine(paint.fg('No active or saved workflow in this session yet.'));
    pushBoxLine(paint.dim('Pick a playbook or run `/workflow auto <goal>` / `/workflow <preset> <goal>`:'));
    pushBoxLine('');
    if (presetStart > 0) pushBoxLine(paint.dim(`  ${ascii ? '^' : '↑'} ${presetStart} earlier preset(s)`));
    visiblePresets.forEach((preset, offset) => {
      const idx = presetStart + offset;
      const isSelected = idx === presetSel;
      const marker = isSelected ? paint.accent(ascii ? '>' : '›') : ' ';
      const num = paint.accent(`[${idx < 9 ? idx + 1 : '*'}]`);
      const name = (isSelected ? paint.selection : paint.fg)(preset.label.padEnd(15));
      const desc = paint.muted(clip(preset.summary, Math.max(12, inner - 26)));
      const rowIdx = pushBoxLine(`${marker} ${num} ${name} ${desc}`);
      regions.push({ kind: 'preset', preset: preset.id, index: idx, row: rowIdx, x1: 2, x2: width - 3 });
    });
    const presetAfter = Math.max(0, WORKFLOW_PRESETS.length - (presetStart + visiblePresets.length));
    if (presetAfter > 0) pushBoxLine(paint.dim(`  ${ascii ? 'v' : '↓'} ${presetAfter} more preset(s)`));
    pushBoxLine('');
    pushBoxLine(paint.dim('Tip: Use `/workflow auto <goal>` to pick the best preset automatically.'));
    pushBoxLine(paint.muted('[Up/Down/1-9] Pick preset   [Enter] Insert   [G] Graph   [T] Timeline   [Esc] Close'));
    rows.push(paint.border(`${b.bl}${b.h.repeat(Math.max(2, width - 2))}${b.br}`));
    rows.regions = regions;
    rows.width = width;
    return rows;
  }

  const prog = computeWorkflowProgress(wf);
  const stMeta = statusMeta(wf.status, paused);
  const navHint = workflows.length > 1 ? paint.dim(ascii ? '  [< / > switch]' : '  [◀ / ▶ switch]') : '';
  const wfTitle = stripTerminalControls(wf.title || wf.id || 'Workflow');
  pushBoxLine(`${stMeta.color(`${stMeta.glyph} ${stMeta.label}`)}  ${paint.fg(clip(wfTitle, Math.max(12, inner - 28)))}${navHint}`);

  const sep = ascii ? '|' : '·';
  const bar = formatProgressBar(prog.pct, Math.min(24, Math.max(10, Math.floor(inner * 0.35))), prog.failed > 0, prog.complete && !prog.failed, paused);
  const durTag = prog.totalDurationMs > 0 ? ` ${sep} ${Math.round(prog.totalDurationMs)}ms` : '';
  const stats = `${prog.pct}% ${sep} ${prog.done}/${prog.total} done`
    + (prog.failed ? ` ${sep} ${prog.failed} failed` : '')
    + (prog.skipped ? ` ${sep} ${prog.skipped} skipped` : '')
    + durTag;
  pushBoxLine(`${bar}  ${paint.muted(stats)}`);
  pushBoxLine(paint.border(b.h.repeat(inner)));

  const steps = Array.isArray(wf.steps) ? wf.steps : [];
  const sel = steps.length ? Math.max(0, Math.min(steps.length - 1, Number(options.stepSelection) || 0)) : 0;
  const maxStepRows = Math.max(4, height - 13);
  const startIdx = Math.max(0, Math.min(sel - Math.floor(maxStepRows / 2), Math.max(0, steps.length - maxStepRows)));
  const visibleSteps = steps.slice(startIdx, startIdx + maxStepRows);

  if (startIdx > 0) pushBoxLine(paint.dim(`  ${ascii ? '^' : '↑'} ${startIdx} earlier step(s)`));
  visibleSteps.forEach((step, offset) => {
    const idx = startIdx + offset;
    const isSelected = idx === sel;
    const sm = stepMeta(step.status);
    const num = String(idx + 1).padStart(2, ' ');
    const hintTag = step.toolHint ? paint.dim(`[${stripTerminalControls(step.toolHint)}]`) : '';
    const hintLen = hintTag ? visibleWidth(hintTag) + 1 : 0;
    const titleBudget = Math.max(10, inner - 10 - hintLen);
    const rawTitle = stripTerminalControls(step.title || step.id || `Step ${idx + 1}`);
    const titleText = clip(rawTitle, titleBudget);
    const prefix = isSelected ? paint.accent(ascii ? '>' : '›') : ' ';
    const content = `${prefix} ${sm.color(sm.glyph)} ${paint.dim(`${num}.`)} ${isSelected ? paint.selection(titleText) : paint.fg(titleText)}`
      + (hintTag ? `  ${hintTag}` : '');
    const rowIdx = pushBoxLine(content);
    regions.push({ kind: 'step', index: idx, row: rowIdx, x1: 2, x2: width - 3 });
  });
  const afterCount = Math.max(0, steps.length - (startIdx + visibleSteps.length));
  if (afterCount > 0) pushBoxLine(paint.dim(`  ${ascii ? 'v' : '↓'} ${afterCount} more step(s)`));

  const selectedStep = steps[sel] || null;
  pushBoxLine(paint.border(b.h.repeat(inner)));
  if (selectedStep) {
    const statusLine = `Selected #${sel + 1}: ${selectedStep.status || 'pending'}`
      + (selectedStep.note ? ` ${ascii ? '-' : '—'} ${stripTerminalControls(selectedStep.note)}` : ' (no note yet)');
    pushBoxLine(paint.muted(clip(statusLine, inner)));
  }

  const pauseLabel = paused ? '[P] Resume' : '[P] Pause';
  const actionParts = [
    { id: 'pause', label: pauseLabel },
    { id: 'continue', label: '[C] Continue' },
    { id: 'retry', label: '[R] Retry' },
    { id: 'skip', label: '[S] Skip' },
    { id: 'export', label: '[X] Export' },
    { id: 'graph', label: '[G] Graph' },
    { id: 'timeline', label: '[T] Timeline' },
    { id: 'close', label: '[Esc] Close' },
  ];
  // wrap action buttons across lines when inner width < total action bar width so zero buttons clip off-screen
  const actionRows = [];
  let currentLine = [];
  let usedCols = 0;
  for (const part of actionParts) {
    const wPart = visibleWidth(part.label);
    const addCols = currentLine.length > 0 ? wPart + 2 : wPart;
    if (currentLine.length > 0 && usedCols + addCols > inner) {
      actionRows.push(currentLine);
      currentLine = [part];
      usedCols = wPart;
    } else {
      currentLine.push(part);
      usedCols += addCols;
    }
  }
  if (currentLine.length > 0) actionRows.push(currentLine);
  for (const rowParts of actionRows) {
    const rowLine = rowParts.map((a) => paint.accent(a.label)).join('  ');
    const actionRow = pushBoxLine(rowLine);
    let cursorX = 2;
    for (const part of rowParts) {
      const wPart = visibleWidth(part.label);
      regions.push({ kind: 'action', action: part.id, row: actionRow, x1: cursorX, x2: cursorX + wPart - 1 });
      cursorX += wPart + 2;
    }
  }

  rows.push(paint.border(`${b.bl}${b.h.repeat(Math.max(2, width - 2))}${b.br}`));
  rows.regions = regions;
  rows.width = width;
  return rows;
}

module.exports = {
  WORKFLOW_PRESETS,
  findPreset,
  suggestPresetForGoal,
  buildPresetWorkflow,
  exportWorkflowMarkdown,
  computeWorkflowProgress,
  buildContinuationPrompt,
  formatProgressBar,
  renderWorkflowView,
};
