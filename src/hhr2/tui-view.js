'use strict';

const {
  DoubleBufferCompositor,
  drawProgressGauge,
  paintCockpitHeader,
  paintKeyhintFooter,
} = require('../compositor');
const { clip } = require('../ansi');
const { formatSpecMermaid } = require('./spec-compiler');

const TABS = ['inspector', 'events', 'blackboard', 'mermaid'];

function statusGlyph(status, ascii) {
  if (ascii) {
    if (status === 'done') return '[+]';
    if (status === 'running') return '[>]';
    if (status === 'failed') return '[!]';
    if (status === 'blocked') return '[x]';
    return '[ ]';
  }
  if (status === 'done') return '✓';
  if (status === 'running') return '▶';
  if (status === 'failed') return '✗';
  if (status === 'blocked') return '⊘';
  return '○';
}

function statusStyle(status, selected) {
  if (selected) return { fg: [15, 23, 42], bg: [56, 189, 248], attrs: 1 };
  if (status === 'done') return { fg: [74, 222, 128] };
  if (status === 'running') return { fg: [56, 189, 248], attrs: 1 };
  if (status === 'failed') return { fg: [248, 113, 113], attrs: 1 };
  if (status === 'blocked') return { fg: [148, 163, 184], attrs: 2 };
  return { fg: [226, 232, 240] };
}

function wrapTextLines(text, width) {
  const w = Math.max(8, Math.floor(width));
  const rawLines = String(text == null ? '' : text).split(/\r?\n/);
  const out = [];
  for (const line of rawLines) {
    if (line.length <= w) {
      out.push(line);
      continue;
    }
    let rest = line;
    while (rest.length > w) {
      let cut = rest.lastIndexOf(' ', w);
      if (cut < Math.floor(w * 0.4)) cut = w;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut).trimStart();
    }
    if (rest) out.push(rest);
  }
  return out;
}

function buildRightPaneLines(snapshot, selectedTask, activeTab, maxWidth) {
  const lines = [];
  const metaById = new Map((snapshot.steps || []).map((s) => [s.id, s]));
  const bb = snapshot.blackboard || {};

  if (activeTab === 'events') {
    const events = Array.isArray(snapshot.events) ? snapshot.events.slice(-24).reverse() : [];
    if (!events.length) return ['(no orchestrator events recorded yet)'];
    for (const ev of events) {
      const time = new Date(ev.ts || Date.now()).toISOString().slice(11, 19);
      const target = ev.nodeId || ev.originalId || '';
      const detail = ev.error || ev.summary || ev.toolName || ev.title || '';
      const raw = `${time} [${ev.type}] ${target}${detail ? ` — ${detail}` : ''}`;
      lines.push(...wrapTextLines(raw, maxWidth));
    }
    return lines;
  }

  if (activeTab === 'blackboard') {
    const entries = Object.entries(bb);
    if (!entries.length) return ['(blackboard empty — outputs populate as nodes complete)'];
    for (const [nodeId, out] of entries) {
      lines.push(`* ${nodeId}:`);
      lines.push(...wrapTextLines(`  ${(out && out.summary) || 'completed'}`, maxWidth));
      if (Array.isArray(out && out.changedFiles) && out.changedFiles.length) {
        lines.push(...wrapTextLines(`  files: ${out.changedFiles.join(', ')}`, maxWidth));
      }
    }
    return lines;
  }

  if (activeTab === 'mermaid') {
    const statusMap = {};
    for (const t of (snapshot.graph && snapshot.graph.tasks) || []) statusMap[t.id] = t.status;
    return formatSpecMermaid({ steps: snapshot.steps || [], waves: snapshot.waves || [] }, statusMap)
      .split('\n')
      .flatMap((l) => wrapTextLines(l, maxWidth));
  }

  // Default: 'inspector'
  if (!selectedTask) {
    return [
      `Goal: ${snapshot.goal || '(none)'}`,
      `Status: ${snapshot.status || 'created'}`,
      `Waves: ${(snapshot.waves || []).length}`,
    ].flatMap((l) => wrapTextLines(l, maxWidth));
  }

  const meta = metaById.get(selectedTask.id) || {};
  const out = bb[selectedTask.id];
  lines.push(`ID: ${selectedTask.id} (${meta.role || selectedTask.kind}) [${selectedTask.status.toUpperCase()}]`);
  if (meta.wave != null) lines.push(`Wave: ${meta.wave + 1}${meta.critical ? ' · CRITICAL PATH' : ''}`);
  if (selectedTask.deps && selectedTask.deps.length) lines.push(`Deps: ${selectedTask.deps.join(', ')}`);
  if (meta.checkpointBefore) lines.push('Gate: Breakpoint before execution');
  if (selectedTask.error) {
    lines.push('', 'Error:');
    lines.push(...wrapTextLines(selectedTask.error, maxWidth));
  }
  lines.push('', 'Instructions:');
  lines.push(...wrapTextLines(selectedTask.instructions || selectedTask.title || '', maxWidth));
  if (selectedTask.files && selectedTask.files.length) {
    lines.push('', `Files: ${selectedTask.files.join(', ')}`);
  }
  if (out) {
    lines.push('', `Output (${out.durationMs || 0}ms):`);
    lines.push(...wrapTextLines(out.summary || out.answer || '', maxWidth));
    if (Array.isArray(out.changedFiles) && out.changedFiles.length) {
      lines.push(...wrapTextLines(`Changed: ${out.changedFiles.join(', ')}`, maxWidth));
    }
  }
  return lines;
}

function renderTuiToGrid(grid, snapshot, viewState = {}, options = {}) {
  const width = grid.width;
  const height = grid.height;
  const ascii = Boolean(options.ascii || process.env.HHR_ASCII === '1');
  const boxStyle = ascii ? 'ascii' : 'rounded';
  const tasks = (snapshot.graph && snapshot.graph.tasks) || [];
  const metaById = new Map((snapshot.steps || []).map((s) => [s.id, s]));
  const selectedIndex = Math.max(0, Math.min(Math.max(0, tasks.length - 1), Number(viewState.selectedIndex) || 0));
  const selectedTask = tasks[selectedIndex] || null;
  const activeTab = TABS.includes(viewState.activeTab) ? viewState.activeTab : 'inspector';

  paintCockpitHeader(grid, {
    version: `2.0 · ${snapshot.preset || 'auto'}`,
    model: options.model || 'auto',
    branch: options.branch || '',
    status: snapshot.pausedAtNode ? `GATE:${snapshot.pausedAtNode}` : String(snapshot.status || 'ready').toUpperCase(),
  });

  const bodyTop = 2;
  const footerHeight = 2;
  const bodyHeight = Math.max(6, height - bodyTop - footerHeight);
  const leftW = Math.max(30, Math.floor(width * 0.45));
  const rightX = leftW;
  const rightW = Math.max(28, width - leftW);

  // Left Pane: DAG Graph
  grid.drawBox(0, bodyTop, leftW, bodyHeight, 'HHR-2 DAG Graph', boxStyle, { fg: [56, 189, 248] }, { fg: [248, 250, 252], attrs: 1 });
  const listMaxRows = Math.max(1, bodyHeight - 4);
  const scrollStart = selectedIndex >= listMaxRows ? selectedIndex - listMaxRows + 1 : 0;
  for (let row = 0; row < listMaxRows && scrollStart + row < tasks.length; row += 1) {
    const idx = scrollStart + row;
    const task = tasks[idx];
    const meta = metaById.get(task.id) || {};
    const isSel = idx === selectedIndex;
    const isPausedGate = snapshot.pausedAtNode === task.id;
    const glyph = isPausedGate ? (ascii ? '[P]' : '⏸') : statusGlyph(task.status, ascii);
    const waveTag = meta.wave != null ? `W${meta.wave + 1}` : 'W1';
    const star = meta.critical ? (ascii ? '*' : '★') : ' ';
    const label = `${glyph} ${waveTag}${star} ${task.title || task.id}`;
    const style = statusStyle(task.status, isSel);
    if (isSel) grid.fillRect(1, bodyTop + 1 + row, leftW - 2, 1, ' ', style);
    grid.writeText(2, bodyTop + 1 + row, clip(label, leftW - 4), style, leftW - 4);
  }

  const summary = snapshot.summary || { done: 0, total: tasks.length || 1, failed: 0 };
  const ratio = summary.total > 0 ? summary.done / summary.total : 0;
  drawProgressGauge(
    grid,
    2,
    bodyTop + bodyHeight - 2,
    Math.max(10, leftW - 4),
    ratio,
    'DAG',
    `${summary.done}/${summary.total}`
  );

  // Right Pane: Tabbed Inspector
  const tabHeader = TABS.map((t) => (t === activeTab ? `[${t.toUpperCase()}]` : t)).join(' ');
  grid.drawBox(rightX, bodyTop, rightW, bodyHeight, tabHeader, boxStyle, { fg: [168, 85, 247] }, { fg: [226, 232, 240], attrs: 1 });
  const innerRightW = Math.max(10, rightW - 4);
  const contentLines = buildRightPaneLines(snapshot, selectedTask, activeTab, innerRightW);
  const maxContentRows = Math.max(1, bodyHeight - 2);
  for (let row = 0; row < maxContentRows && row < contentLines.length; row += 1) {
    grid.writeText(rightX + 2, bodyTop + 1 + row, contentLines[row], { fg: [226, 232, 240] }, innerRightW);
  }

  // Status + Keyhints
  const statusY = height - 2;
  const metrics = snapshot.metrics || {};
  const statusLine = `id:${snapshot.id} | rounds:${metrics.rounds || 0} | tok:${metrics.tokens || 0} | repairs:${metrics.repairedCount || 0} | ${(metrics.elapsedMs || 0)}ms`;
  grid.fillRect(0, statusY, width, 1, ' ', { bg: [15, 23, 42] });
  grid.writeText(1, statusY, clip(statusLine, width - 2), { fg: [148, 163, 184], bg: [15, 23, 42] }, width - 2);

  paintKeyhintFooter(grid, [
    { key: '↑/↓', label: 'Node' },
    { key: 'Tab', label: 'Pane' },
    { key: 'p', label: 'Pause' },
    { key: 'a', label: 'Approve' },
    { key: 'r', label: 'Retry' },
    { key: 'g', label: 'GUI' },
    { key: 'q', label: 'Quit' },
  ]);
}

function renderTuiSnapshot(snapshot, options = {}) {
  const width = Math.max(60, Math.floor(Number(options.cols) || process.stdout.columns || 100));
  const height = Math.max(18, Math.floor(Number(options.rows) || process.stdout.rows || 28));
  const comp = new DoubleBufferCompositor(width, height, null);
  const grid = comp.beginFrame();
  renderTuiToGrid(grid, snapshot, options.viewState || {}, options);
  const ansi = comp.flush({
    dryRun: true,
    noColor: Boolean(options.noColor || process.env.NO_COLOR),
  });
  return { lines: grid.toLines(), ansi, width, height };
}

async function runInteractiveHhr2Tui({ orchestrator, model, branch, noColor, onLaunchGui }) {
  const isTty = Boolean(process.stdin && process.stdin.isTTY && process.stdout && process.stdout.isTTY);
  if (!isTty) {
    const res = await orchestrator.run();
    const snap = renderTuiSnapshot(res.state, {
      cols: Number(process.env.COLUMNS) || 100,
      rows: 26,
      model,
      branch,
      noColor: true,
      ascii: process.env.HHR_ASCII === '1',
    });
    process.stdout.write(`${snap.lines.join('\n')}\n`);
    return res;
  }

  const viewState = { selectedIndex: 0, activeTab: 'inspector' };
  const cols = Math.max(80, Number(process.stdout.columns) || 100);
  const rows = Math.max(22, Number(process.stdout.rows) || 28);
  const comp = new DoubleBufferCompositor(cols, rows, process.stdout);

  const paint = () => {
    const snap = orchestrator.getSnapshot();
    const grid = comp.beginFrame();
    renderTuiToGrid(grid, snap, viewState, { model, branch, noColor });
    comp.flush({ noColor: Boolean(noColor || process.env.NO_COLOR) });
  };

  let runningPromise = null;
  let userQuit = false;
  let settleWait = null;
  const finishSignal = new Promise((resolve) => { settleWait = resolve; });

  const startOrResume = () => {
    if (runningPromise) return;
    runningPromise = orchestrator.run().then((res) => {
      runningPromise = null;
      paint();
      if (!userQuit && res && !res.paused && settleWait) {
        settleWait(res);
      }
      return res;
    });
  };

  process.stdout.write('\x1b[?1049h\x1b[?25l');
  const prevRaw = process.stdin.isRaw;
  if (typeof process.stdin.setRawMode === 'function') process.stdin.setRawMode(true);
  process.stdin.resume();

  const onData = (buf) => {
    const key = buf.toString('utf8');
    const tasks = orchestrator.getSnapshot().graph.tasks || [];
    if (key === 'q' || key === '\x03') {
      userQuit = true;
      orchestrator.cancel();
      if (settleWait) settleWait(orchestrator.getSnapshot());
      return;
    }
    if (key === 'j' || key === '\x1b[B') {
      if (tasks.length) viewState.selectedIndex = Math.min(tasks.length - 1, viewState.selectedIndex + 1);
      paint();
    } else if (key === 'k' || key === '\x1b[A') {
      viewState.selectedIndex = Math.max(0, viewState.selectedIndex - 1);
      paint();
    } else if (key === '\t') {
      const idx = TABS.indexOf(viewState.activeTab);
      viewState.activeTab = TABS[(idx + 1) % TABS.length];
      paint();
    } else if (key === 'm') {
      viewState.activeTab = 'mermaid';
      paint();
    } else if (key === 'p') {
      orchestrator.pause('Paused from HHR-2 TUI');
      paint();
    } else if (key === 'a' || key === '\r') {
      orchestrator.approveGate();
      startOrResume();
      paint();
    } else if (key === 'r') {
      const added = orchestrator.retryFailed();
      if (added.length) startOrResume();
      paint();
    } else if (key === 'g' && typeof onLaunchGui === 'function') {
      onLaunchGui(orchestrator.getSnapshot());
    }
  };

  process.stdin.on('data', onData);
  const unsub = typeof orchestrator.subscribe === 'function' ? orchestrator.subscribe(() => paint()) : () => {};
  const interval = setInterval(paint, 120);
  if (typeof interval.unref === 'function') interval.unref();

  try {
    paint();
    startOrResume();
    await finishSignal;
    paint();
  } finally {
    unsub();
    clearInterval(interval);
    process.stdin.off('data', onData);
    try { if (typeof process.stdin.setRawMode === 'function') process.stdin.setRawMode(Boolean(prevRaw)); } catch (_) {}
    process.stdin.pause();
    process.stdout.write('\x1b[?25h\x1b[?1049l');
  }

  const finalSnap = orchestrator.getSnapshot();
  return {
    ok: finalSnap.status === 'completed',
    status: finalSnap.status,
    paused: finalSnap.status === 'paused',
    pausedAtNode: finalSnap.pausedAtNode,
    canceled: finalSnap.status === 'canceled',
    runId: finalSnap.id,
    state: finalSnap,
  };
}

module.exports = {
  TABS,
  renderTuiToGrid,
  renderTuiSnapshot,
  runInteractiveHhr2Tui,
};
