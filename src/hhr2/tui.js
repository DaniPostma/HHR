'use strict';

// Interactive multi-pane HHR-2 Orchestrator TUI cockpit + non-TTY formatter.
// Honors NO_COLOR / HHR_NO_COLOR=1 and HHR_ASCII=1, and brackets full screen
// repaints in DEC 2026 synchronized output frames.

const { stripAnsi, visibleWidth, fit, clip } = require('../ansi');

function isNoColor() {
  return Boolean(process.env.NO_COLOR || process.env.HHR_NO_COLOR === '1' || process.env.TERM === 'dumb');
}

function isAscii() {
  return process.env.HHR_ASCII === '1';
}

function palette() {
  if (isNoColor()) {
    const id = (s) => String(s == null ? '' : s);
    return {
      brand: id, accent: id, ok: id, warn: id, err: id, muted: id, white: id, violet: id, bold: id, bgBar: id,
    };
  }
  const c = (code, s) => `\x1b[${code}m${String(s == null ? '' : s)}\x1b[39m`;
  return {
    brand: (s) => `\x1b[1;38;2;56;189;248m${s}\x1b[0m`,
    accent: (s) => c('38;2;212;119;92', s),
    ok: (s) => c('38;2;52;211;153', s),
    warn: (s) => c('38;2;251;191;36', s),
    err: (s) => c('38;2;248;113;113', s),
    muted: (s) => c('38;2;148;163;184', s),
    white: (s) => `\x1b[1;38;2;248;250;252m${s}\x1b[39;22m`,
    violet: (s) => c('38;2;167;139;250', s),
    bold: (s) => `\x1b[1m${s}\x1b[22m`,
    bgBar: (s) => `\x1b[48;2;24;24;28m\x1b[38;2;226;232;240m${s}\x1b[0m`,
  };
}

function boxGlyphs() {
  return isAscii()
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', sep: '|', check: '+', fail: 'x', run: '*', wait: 'o', block: '!', arrow: '->', dot: '*' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', sep: '│', check: '✓', fail: '✗', run: '●', wait: '○', block: '⏸', arrow: '→', dot: '◆' };
}

function statusBadge(status, p, g) {
  switch (status) {
    case 'done': return p.ok(g.check);
    case 'failed': return p.err(g.fail);
    case 'running': return p.brand(g.run);
    case 'blocked': return p.warn(g.block);
    default: return p.muted(g.wait);
  }
}

function roleColor(role, badge, p) {
  const tag = `[${badge}]`;
  if (role === 'coordinator') return p.violet(tag);
  if (role === 'researcher') return p.brand(tag);
  if (role === 'reviewer') return p.warn(tag);
  if (role === 'verifier') return p.ok(tag);
  return p.accent(tag);
}

function framePanel(title, contentLines, width, height, p, g) {
  const w = Math.max(20, Math.floor(width));
  const h = Math.max(4, Math.floor(height));
  const innerW = w - 2;
  const hdrText = title ? ` ${clip(title, Math.max(4, innerW - 4))} ` : '';
  const hdrVis = visibleWidth(hdrText);
  const rightDash = Math.max(0, innerW - 1 - hdrVis);
  const top = `${p.muted(g.tl + g.h)}${p.white(hdrText)}${p.muted(g.h.repeat(rightDash) + g.tr)}`;
  const rows = [top];
  const bodyRows = h - 2;
  for (let i = 0; i < bodyRows; i += 1) {
    const raw = i < contentLines.length ? contentLines[i] : '';
    const line = fit(String(raw || ''), innerW);
    rows.push(`${p.muted(g.v)}${line}${p.muted(g.v)}`);
  }
  rows.push(`${p.muted(g.bl + g.h.repeat(innerW) + g.br)}`);
  return rows;
}

function buildDagPaneLines(snapshot, uiState, innerW, bodyRows, p, g) {
  const tasks = snapshot.tasks || [];
  const selectedIdx = Math.max(0, Math.min(tasks.length - 1, uiState.selectedIndex || 0));
  const lines = [];
  let lastWave = -1;
  let selectedLine = 0;

  for (let i = 0; i < tasks.length; i += 1) {
    const t = tasks[i];
    if (t.wave !== lastWave) {
      lastWave = t.wave;
      const waveHdr = p.brand(`Wave ${t.wave}`) + p.muted(` (${t.critical ? 'critical lane' : 'parallel'})`);
      lines.push(clip(waveHdr, innerW));
    }
    const sel = i === selectedIdx;
    if (sel) selectedLine = lines.length;
    const pointer = sel ? p.accent('>') : ' ';
    const icon = statusBadge(t.status, p, g);
    const rTag = roleColor(t.role, t.roleBadge, p);
    const crit = t.critical ? p.warn('*') : ' ';
    const dur = t.durationMs !== null && t.durationMs !== undefined ? p.muted(` ${t.durationMs}ms`) : '';
    const fileTag = t.files && t.files.length ? p.muted(` [${t.files.length}f]`) : '';
    const rowText = `${pointer}${icon}${crit} ${rTag} ${sel ? p.white(t.title) : t.title}${fileTag}${dur}`;
    lines.push(clip(rowText, innerW));
  }

  if (!lines.length) return ['No workflow tasks compiled.'];
  const start = Math.max(0, Math.min(Math.max(0, lines.length - bodyRows), selectedLine - Math.floor(bodyRows / 2)));
  return lines.slice(start, start + bodyRows);
}

function buildRightPaneLines(snapshot, uiState, innerW, p, g) {
  const tab = uiState.rightTab || 'inspector';
  const tasks = snapshot.tasks || [];
  const selected = tasks[Math.max(0, Math.min(tasks.length - 1, uiState.selectedIndex || 0))];

  if (tab === 'repomap') {
    const out = [p.brand('PageRank Repository Map & Build Systems')];
    const sys = (snapshot.buildSystems || []).map((b) => b.type).join(', ') || 'none';
    out.push(p.muted(`Build systems: ${sys} · Lock conflicts: ${(snapshot.lockConflicts || []).length}`));
    out.push('');
    for (const hs of (snapshot.hotspots || []).slice(0, 12)) {
      out.push(clip(`${p.ok(hs.score.toFixed(4))} ${p.white(hs.file)} ${p.muted(`(${hs.lines}L, ${hs.symbols} sym)`)}`, innerW));
    }
    if ((snapshot.lockConflicts || []).length) {
      out.push('');
      out.push(p.warn('Exclusive write lock warnings:'));
      for (const c of snapshot.lockConflicts) {
        out.push(clip(`  ${c.file}: ${c.owners.join(', ')}`, innerW));
      }
    }
    return out;
  }

  if (tab === 'events') {
    const out = [p.brand('Orchestration Event Feed (latest first)')];
    const events = (snapshot.events || []).slice().reverse();
    for (const ev of events) {
      const tag = ev.kind === 'failed' ? p.err('ERR') : ev.kind === 'done' ? p.ok('OK ') : p.muted(String(ev.kind || 'LOG').slice(0, 4).toUpperCase().padEnd(3));
      out.push(clip(`${tag} ${ev.message}`, innerW));
    }
    return out;
  }

  // Inspector default
  if (!selected) return ['Select a task to inspect details.'];
  const out = [
    clip(`${statusBadge(selected.status, p, g)} ${p.white(selected.id)} ${roleColor(selected.role, selected.roleLabel, p)}`, innerW),
    clip(`${p.muted('Title:')} ${selected.title}`, innerW),
    clip(`${p.muted('Status:')} ${selected.status} · Wave ${selected.wave} · Deps: ${(selected.deps || []).join(', ') || 'none'}`, innerW),
    clip(`${p.muted('Mode:')} ${selected.readOnly ? 'Read-Only Specialist' : 'Write-Capable Worker'}${selected.critical ? ' · Critical Path' : ''}`, innerW),
    clip(`${p.muted('Owned Files:')} ${(selected.files || []).join(', ') || '(repo-wide read)'}`, innerW),
  ];
  if (selected.verify && selected.verify.command) {
    out.push(clip(`${p.muted('Verify Gate:')} ${p.ok(selected.verify.command)}`, innerW));
  }
  if (selected.evidence) {
    out.push(clip(`${p.ok('Evidence:')} ${selected.evidence}`, innerW));
  }
  if (selected.error) {
    out.push(clip(`${p.err('Error:')} ${selected.error}`, innerW));
  }
  out.push('');
  out.push(p.muted('Instructions:'));
  for (const l of String(selected.instructions || '').split('\n')) {
    out.push(clip(`  ${l}`, innerW));
  }
  return out;
}

function renderHhr2Frame(snapshot, uiState = {}, cols = 100, rows = 30) {
  const p = palette();
  const g = boxGlyphs();
  const width = Math.max(60, Math.floor(cols || 100));
  const height = Math.max(20, Math.floor(rows || 30));

  const s = snapshot.summary || { total: 0, done: 0, failed: 0, running: 0, pending: 0 };
  const modeStr = snapshot.paused ? p.warn('PAUSED') : snapshot.live ? p.err('LIVE') : p.ok('SIM');
  const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
  const headerLine = fit(
    `${p.brand(' HHR-2 ')} ${p.muted('Orchestrator')} ${g.sep} ${p.violet(snapshot.blueprintLabel || snapshot.blueprintId)} ${g.sep} ${modeStr} ${g.sep} W${snapshot.currentWave}/${snapshot.totalWaves} ${g.sep} ${p.ok(`${s.done}/${s.total}`)} (${pct}%) ${g.sep} x${snapshot.concurrency} ${g.sep} ${p.muted(snapshot.cwd)}`,
    width
  );
  const goalLine = fit(` ${p.muted('Goal:')} ${p.white(snapshot.goal)}`, width);

  const bodyHeight = Math.max(10, height - 5);
  const leftW = Math.max(30, Math.floor(width * 0.48));
  const rightW = width - leftW - 1;
  const rightTopH = Math.max(6, Math.floor(bodyHeight * 0.6));
  const rightBotH = bodyHeight - rightTopH;

  const dagLines = buildDagPaneLines(snapshot, uiState, leftW - 2, bodyHeight - 2, p, g);
  const leftPane = framePanel('DAG Waves & Agents', dagLines, leftW, bodyHeight, p, g);

  const tabName = uiState.rightTab === 'repomap' ? 'Repo Map' : uiState.rightTab === 'events' ? 'Events' : 'Inspector';
  const rightTopLines = buildRightPaneLines(snapshot, uiState, rightW - 2, p, g);
  const rightTopPane = framePanel(`Details [${tabName}]`, rightTopLines, rightW, rightTopH, p, g);

  const recentEvents = (snapshot.events || []).slice(-(rightBotH - 2)).map((ev) => {
    const badge = ev.kind === 'failed' ? p.err('!') : ev.kind === 'done' ? p.ok(g.check) : p.muted(g.dot);
    return clip(`${badge} ${ev.message}`, rightW - 2);
  });
  const rightBotPane = framePanel('Live Orchestration Log', recentEvents, rightW, rightBotH, p, g);

  const mergedRight = rightTopPane.concat(rightBotPane);
  const middle = [];
  for (let r = 0; r < bodyHeight; r += 1) {
    middle.push(`${leftPane[r] || fit('', leftW)} ${mergedRight[r] || fit('', rightW)}`);
  }

  const promptLine = uiState.commandActive
    ? fit(` ${p.accent(':')} ${uiState.commandBuffer || ''}_`, width)
    : fit(` ${p.muted('Hint:')} [Space] Run  [s] Step Wave  [1-4] Blueprint  [Tab] View  [+/-] Workers  [l] Live/Sim  [r] Repair  [g] GUI  [e] Export  [/] Goal/Cmd  [q] Quit`, width);
  const statusFooter = uiState.notice
    ? fit(` ${p.ok(g.dot)} ${uiState.notice}`, width)
    : fit(` ${p.muted('Critical path:')} ${(snapshot.criticalPathIds || []).join(` ${g.arrow} `)}`, width);

  return [headerLine, goalLine, ...middle, promptLine, statusFooter].join('\n');
}

function executeSlashCommand(session, rawCmd, exportFn, launchGuiFn, state) {
  const input = String(rawCmd || '').trim();
  if (!input) return;
  const cleaned = input.startsWith('/') || input.startsWith(':') ? input.slice(1).trim() : input;
  const parts = cleaned.split(/\s+/);
  const head = (parts[0] || '').toLowerCase();
  const rest = parts.slice(1).join(' ');

  if (head === 'q' || head === 'quit' || head === 'exit') {
    state.shouldQuit = true;
    return;
  }
  if (head === 'run') {
    state.notice = 'Running DAG orchestration...';
    session.runAll().catch((err) => { state.notice = String(err.message || err); });
    return;
  }
  if (head === 'step') {
    session.stepNextWave().catch((err) => { state.notice = String(err.message || err); });
    state.notice = 'Stepped one wave.';
    return;
  }
  if (head === 'live') {
    session.setLive(true);
    state.notice = 'LIVE mode active (will execute real agent turns/commands).';
    return;
  }
  if (head === 'sim') {
    session.setLive(false);
    state.notice = 'SIM mode active.';
    return;
  }
  if (head === 'concurrency' && parts[1]) {
    const n = session.setConcurrency(Number(parts[1]));
    state.notice = `Concurrency set to ${n}.`;
    return;
  }
  if (head === 'preset' || head === 'blueprint') {
    const bp = parts[1] || 'auto';
    const goal = parts.slice(2).join(' ') || undefined;
    session.loadGoal({ blueprint: bp, goal });
    state.notice = `Loaded blueprint "${bp}".`;
    return;
  }
  if (head === 'repair' || head === 'retry') {
    const count = session.retryFailed();
    state.notice = count ? `Queued ${count} repair task(s).` : 'No failed tasks need repair.';
    return;
  }
  if (head === 'export') {
    const out = exportFn(rest || 'hhr2-dashboard.html');
    state.notice = `Exported HTML dashboard -> ${out.displayPath}`;
    return;
  }
  if (head === 'gui') {
    launchGuiFn();
    state.notice = 'Launched HHR-2 GUI dashboard.';
    return;
  }
  // Treat plain text as a new goal
  session.loadGoal({ goal: input, blueprint: 'auto' });
  state.selectedIndex = 0;
  state.notice = `Compiled DAG for new goal: "${input.slice(0, 48)}"`;
}

async function startHhr2Tui({ session, exportHtml, launchGui }) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.log(renderHhr2Frame(session.getSnapshot(), {}, 100, 28));
    return;
  }

  const uiState = {
    selectedIndex: 0,
    rightTab: 'inspector',
    commandActive: false,
    commandBuffer: '',
    notice: '',
    shouldQuit: false,
  };

  let closed = false;
  const enterSeq = '\x1b[?1049h\x1b[?25l';
  const exitSeq = '\x1b[0m\x1b[?25h\x1b[?1049l';

  const draw = () => {
    if (closed) return;
    const cols = process.stdout.columns || 100;
    const rows = process.stdout.rows || 30;
    const frame = renderHhr2Frame(session.getSnapshot(), uiState, cols, rows);
    process.stdout.write(`\x1b[?2026h\x1b[H\x1b[2J${frame}\x1b[?2026l`);
  };

  const unsubscribe = session.subscribe(() => draw());

  await new Promise((resolve) => {
    const cleanup = () => {
      if (closed) return;
      closed = true;
      unsubscribe();
      process.stdout.removeListener('resize', draw);
      process.stdin.removeListener('data', onData);
      try { if (process.stdin.isTTY) process.stdin.setRawMode(false); } catch (_) {}
      try { process.stdin.pause(); } catch (_) {}
      process.stdout.write(exitSeq);
      resolve();
    };

    const onData = (buf) => {
      const key = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf);
      if (key === '\x03') { cleanup(); return; }

      const snap = session.getSnapshot();
      const tasksLen = (snap.tasks || []).length;

      if (uiState.commandActive) {
        if (key === '\r' || key === '\n') {
          const cmd = uiState.commandBuffer;
          uiState.commandActive = false;
          uiState.commandBuffer = '';
          executeSlashCommand(session, cmd, exportHtml, launchGui, uiState);
          if (uiState.shouldQuit) { cleanup(); return; }
          draw();
          return;
        }
        if (key === '\x1b') {
          uiState.commandActive = false;
          uiState.commandBuffer = '';
          draw();
          return;
        }
        if (key === '\x7f' || key === '\b') {
          uiState.commandBuffer = uiState.commandBuffer.slice(0, -1);
          draw();
          return;
        }
        if (!key.startsWith('\x1b')) {
          uiState.commandBuffer += key.replace(/[\x00-\x1f\x7f]/g, '');
          draw();
        }
        return;
      }

      if (key === 'q' || key === 'Q') { cleanup(); return; }
      if (key === '\x1b[A' || key === 'k') {
        uiState.selectedIndex = Math.max(0, uiState.selectedIndex - 1);
      } else if (key === '\x1b[B' || key === 'j') {
        uiState.selectedIndex = Math.min(Math.max(0, tasksLen - 1), uiState.selectedIndex + 1);
      } else if (key === '\t') {
        const tabs = ['inspector', 'repomap', 'events'];
        uiState.rightTab = tabs[(tabs.indexOf(uiState.rightTab) + 1) % tabs.length];
      } else if (key === ' ' || key === '\r' || key === '\n') {
        uiState.notice = 'Running DAG orchestration...';
        session.runAll().catch((e) => { uiState.notice = String(e.message || e); draw(); });
      } else if (key === 's' || key === 'S') {
        session.stepNextWave().catch((e) => { uiState.notice = String(e.message || e); draw(); });
      } else if (key === 'p' || key === 'P') {
        const paused = session.togglePause();
        uiState.notice = paused ? 'Paused.' : 'Resumed.';
      } else if (key === 'l' || key === 'L') {
        const live = session.setLive(!snap.live);
        uiState.notice = live ? 'Switched to LIVE mode.' : 'Switched to SIM mode.';
      } else if (key === 'r' || key === 'R') {
        const n = session.retryFailed();
        uiState.notice = n ? `Added ${n} repair task(s).` : 'No repairable failures.';
      } else if (key === '+' || key === '=') {
        session.setConcurrency(snap.concurrency + 1);
      } else if (key === '-') {
        session.setConcurrency(snap.concurrency - 1);
      } else if (key >= '1' && key <= '4') {
        const bps = snap.availableBlueprints || [];
        const pick = bps[Number(key) - 1];
        if (pick) {
          session.loadGoal({ blueprint: pick.id });
          uiState.selectedIndex = 0;
          uiState.notice = `Switched blueprint -> ${pick.label}`;
        }
      } else if (key === 'e' || key === 'E') {
        const out = exportHtml('hhr2-dashboard.html');
        uiState.notice = `Exported ${out.displayPath}`;
      } else if (key === 'g' || key === 'G') {
        launchGui();
        uiState.notice = 'Opened HHR-2 GUI window.';
      } else if (key === '/' || key === ':') {
        uiState.commandActive = true;
        uiState.commandBuffer = '';
      }
      draw();
    };

    process.stdout.write(enterSeq);
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', onData);
    process.stdout.on('resize', draw);
    process.once('SIGINT', cleanup);
    process.once('SIGTERM', cleanup);
    draw();
  });
}

module.exports = {
  renderHhr2Frame,
  startHhr2Tui,
};
