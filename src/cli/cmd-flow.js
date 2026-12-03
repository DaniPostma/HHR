'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const { formatCliError } = require('./format-output');
const { flowUsage } = require('./help');
const {
  VALID_TABS,
  buildDagMetrics,
  exportWorkflowMermaid,
  renderOrchestratorTui,
  buildOrchestratorGuiHtml,
} = require('../ui/orchestrator-view');
const { exportWorkflowMarkdown } = require('../ui/workflow-view');

const presetsMod = require('../workflows/presets');
const schedulerMod = require('../workflows/scheduler');
const { PipelineRunner } = require('../workflows/pipeline-runner');
const { WorkflowGateRunner } = require('../workflows/hooks-runner');

const FLOW_TOKENS = new Set(['--flow', 'flow', '--workflow-cli']);

function parseFlowArgs(argv = []) {
  const opts = {
    goal: '',
    preset: 'auto',
    compose: '',
    stepsFile: '',
    workers: 2,
    gates: [],
    live: false,
    dryRun: false,
    gui: false,
    tui: false,
    snapshot: false,
    noColor: false,
    width: 0,
    height: 0,
    exportPath: '',
    mermaid: false,
    json: false,
    selftest: false,
    cwd: process.cwd(),
    provider: '',
    model: '',
    timeoutMs: 0,
    help: false,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (FLOW_TOKENS.has(arg)) continue;
    if (arg.startsWith('--flow=')) { positional.push(arg.slice(7)); continue; }
    if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '--live' || arg === '--execute') opts.live = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--gui') opts.gui = true;
    else if (arg === '--tui') opts.tui = true;
    else if (arg === '--snapshot') opts.snapshot = true;
    else if (arg === '--no-color') opts.noColor = true;
    else if (arg === '--mermaid') opts.mermaid = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--selftest' || arg === '--self-test') opts.selftest = true;
    else if (arg === '--goal' && argv[i + 1]) positional.push(argv[++i]);
    else if (arg.startsWith('--goal=')) positional.push(arg.slice(7));
    else if (arg === '--preset' && argv[i + 1]) opts.preset = String(argv[++i]);
    else if (arg.startsWith('--preset=')) opts.preset = arg.slice(9);
    else if (arg === '--compose' && argv[i + 1]) opts.compose = String(argv[++i]);
    else if (arg.startsWith('--compose=')) opts.compose = arg.slice(10);
    else if (arg === '--steps-file' && argv[i + 1]) opts.stepsFile = String(argv[++i]);
    else if (arg.startsWith('--steps-file=')) opts.stepsFile = arg.slice(13);
    else if ((arg === '--workers' || arg === '--concurrency') && argv[i + 1]) opts.workers = Math.max(1, Math.min(8, Number(argv[++i]) || 2));
    else if (arg.startsWith('--workers=')) opts.workers = Math.max(1, Math.min(8, Number(arg.slice(10)) || 2));
    else if (arg.startsWith('--concurrency=')) opts.workers = Math.max(1, Math.min(8, Number(arg.slice(14)) || 2));
    else if (arg === '--gates' && argv[i + 1]) opts.gates = String(argv[++i]).split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg.startsWith('--gates=')) opts.gates = arg.slice(8).split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--width' && argv[i + 1]) opts.width = Math.max(48, Math.min(140, Number(argv[++i]) || 96));
    else if (arg.startsWith('--width=')) opts.width = Math.max(48, Math.min(140, Number(arg.slice(8)) || 96));
    else if (arg === '--height' && argv[i + 1]) opts.height = Math.max(18, Math.min(46, Number(argv[++i]) || 26));
    else if (arg.startsWith('--height=')) opts.height = Math.max(18, Math.min(46, Number(arg.slice(9)) || 26));
    else if (arg === '--export' && argv[i + 1]) opts.exportPath = String(argv[++i]);
    else if (arg.startsWith('--export=')) opts.exportPath = arg.slice(9);
    else if (arg === '--cwd' && argv[i + 1]) opts.cwd = path.resolve(argv[++i]);
    else if (arg.startsWith('--cwd=')) opts.cwd = path.resolve(arg.slice(6));
    else if (arg === '--provider' && argv[i + 1]) opts.provider = String(argv[++i]);
    else if (arg.startsWith('--provider=')) opts.provider = arg.slice(11);
    else if (arg === '--model' && argv[i + 1]) opts.model = String(argv[++i]);
    else if (arg.startsWith('--model=')) opts.model = arg.slice(8);
    else if (arg === '--timeout-ms' && argv[i + 1]) opts.timeoutMs = Number(argv[++i]) || 0;
    else if (arg.startsWith('--timeout-ms=')) opts.timeoutMs = Number(arg.slice(13)) || 0;
    else if (!arg.startsWith('-')) positional.push(arg);
    else throw new Error(`unknown option "${arg}"`);
  }
  opts.goal = positional.join(' ').trim();
  return opts;
}

function attachPresetDependencies(rawSteps, extraGates = []) {
  const steps = Array.isArray(rawSteps) ? rawSteps : [];
  const gates = Array.isArray(extraGates) ? extraGates : [];
  return steps.map((s, idx) => {
    const existingDeps = Array.isArray(s.deps) && s.deps.length ? s.deps.map(String) : null;
    let deps = existingDeps;
    if (!deps) {
      const parallelFirstTwo = steps.length >= 3 && steps[0].kind === 'research' && steps[1].kind === 'research' && !/diagnose|design|inspect/i.test(String(steps[1].id || ''));
      if (idx === 0) deps = [];
      else if (idx === 1 && parallelFirstTwo) deps = [];
      else if (idx === 2 && parallelFirstTwo) deps = [steps[0].id, steps[1].id];
      else deps = [steps[idx - 1].id];
    }
    const mergedGates = Array.isArray(s.gates) && s.gates.length
      ? [...new Set([...s.gates, ...gates])]
      : (s.kind === 'verify' ? gates : []);
    return { ...s, deps, gates: mergedGates };
  });
}

function buildFlowWorkflowSpec(opts) {
  if (opts.stepsFile) {
    const abs = path.resolve(opts.cwd || process.cwd(), opts.stepsFile);
    const parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
    const rawSteps = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.steps) ? parsed.steps : []);
    if (!rawSteps.length) throw new Error(`steps file "${opts.stepsFile}" contains no steps`);
    return {
      preset: 'custom',
      label: (parsed && parsed.label) || 'Custom DAG',
      title: (parsed && parsed.title) || opts.goal || path.basename(abs),
      autoReason: `loaded from ${opts.stepsFile}`,
      steps: attachPresetDependencies(rawSteps, opts.gates),
    };
  }

  if (opts.compose) {
    const names = opts.compose.split(',').map((s) => s.trim()).filter(Boolean);
    if (!names.length) throw new Error('--compose requires comma-separated preset names');
    const stages = names.map((name) => {
      const built = presetsMod.buildWorkflowPlanFromPreset(name, opts.goal);
      if (!built) throw new Error(`unknown preset in --compose: "${name}"`);
      return { ...built, steps: attachPresetDependencies(built.steps, []) };
    });
    const composed = schedulerMod.composeWorkflows(stages, {
      title: opts.goal ? `${stages.map((s) => s.label).join(' -> ')}: ${opts.goal.slice(0, 48)}` : stages.map((s) => s.label).join(' -> '),
    });
    return {
      preset: names.join('+'),
      label: names.join(' + '),
      title: composed.title,
      autoReason: `composed ${stages.length} workflow stages`,
      steps: attachPresetDependencies(composed.steps, opts.gates),
    };
  }

  const built = presetsMod.buildWorkflowPlanFromPreset(opts.preset || 'auto', opts.goal);
  if (!built) throw new Error(`unknown preset "${opts.preset}"`);
  return {
    preset: built.preset,
    label: built.label,
    title: built.title,
    autoReason: built.autoReason || `preset ${built.preset}`,
    steps: attachPresetDependencies(built.steps, opts.gates),
  };
}

function createFlowExecutor(opts, spec) {
  if (!opts.live) {
    return async (step, blackboard) => ({
      mode: 'dry-run',
      stepId: step.id,
      kind: step.kind,
      toolHint: step.toolHint || null,
      upstreamKeys: Object.keys(blackboard || {}),
      ok: true,
    });
  }

  const headless = require('../headless');
  if (!headless || typeof headless.runHeadless !== 'function') {
    throw new Error('headless runner unavailable for --live mode');
  }
  return async (step, blackboard) => {
    const prior = (step.deps || [])
      .map((d) => (blackboard[d] && blackboard[d].answer ? `${d}: ${String(blackboard[d].answer).slice(0, 320)}` : ''))
      .filter(Boolean)
      .join('\n');
    const task = [
      `HHR Flow Step [${step.id}] (${step.kind || 'build'})`,
      `Goal: ${spec.title}`,
      `Step Instruction: ${step.title}`,
      step.toolHint ? `Suggested Tool: ${step.toolHint}` : '',
      prior ? `Upstream Outputs:\n${prior}` : '',
    ].filter(Boolean).join('\n');

    const res = await headless.runHeadless({
      task,
      cwd: opts.cwd,
      provider: opts.provider || undefined,
      model: opts.model || undefined,
      mode: step.kind === 'review' ? 'review' : step.kind === 'research' ? 'plan' : 'build',
      approval: 'auto',
      timeoutMs: opts.timeoutMs || undefined,
    });
    if (!res || !res.ok) {
      throw new Error((res && res.error) || `Step ${step.id} did not complete with verified evidence`);
    }
    return {
      mode: 'live',
      verified: Boolean(res.verified),
      answer: String(res.answer || '').slice(0, 600),
      durationMs: res.durationMs || 0,
    };
  };
}

function exportFlowArtifact(outPath, spec, steps, events) {
  const abs = path.resolve(process.cwd(), outPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const ext = path.extname(abs).toLowerCase();
  const metrics = buildDagMetrics(steps);
  let body;
  let format;
  if (ext === '.mmd' || ext === '.mermaid') {
    format = 'mermaid';
    body = exportWorkflowMermaid({ title: spec.title, steps });
  } else if (ext === '.md' || ext === '.markdown') {
    format = 'markdown';
    body = `${exportWorkflowMarkdown({ id: spec.preset, title: spec.title, preset: spec.preset, steps })}\n## Mermaid Graph\n\n\`\`\`mermaid\n${exportWorkflowMermaid({ title: spec.title, steps })}\`\`\`\n`;
  } else {
    format = 'html';
    body = buildOrchestratorGuiHtml({
      title: spec.title,
      goal: spec.title,
      preset: spec.preset,
      concurrency: Math.max(1, metrics.waves.reduce((m, w) => Math.max(m, w.length), 1)),
      steps,
      waves: metrics.waves,
      criticalPathIds: metrics.criticalPathIds,
      events,
      standalone: true,
    });
  }
  fs.writeFileSync(abs, body, 'utf8');
  return { path: abs, format, bytes: Buffer.byteLength(body, 'utf8') };
}

function runInteractiveFlowTui(opts, initialSpec) {
  return new Promise((resolve) => {
    let spec = initialSpec;
    const presetCycle = ['auto', ...presetsMod.PRESETS.map((p) => p.id)];
    let presetIdx = Math.max(0, presetCycle.indexOf(spec.preset));
    let tabIdx = 0;
    let selectedIndex = 0;
    let toast = `Ready (${spec.label}) · Press [R] to run DAG or [Tab] to switch panels`;
    let toastTone = 'info';
    let lastRegions = [];

    const makeRunner = () => new PipelineRunner(
      { id: `flow_${spec.preset}`, title: spec.title, steps: spec.steps },
      { concurrency: opts.workers, gateRunner: new WorkflowGateRunner({ cwd: opts.cwd }) },
    );
    let runner = makeRunner();
    let running = false;

    const getSnapshot = () => ({
      title: spec.title,
      preset: spec.preset,
      presetLabel: spec.label,
      concurrency: opts.workers,
      live: opts.live,
      paused: runner.paused,
      tab: VALID_TABS[tabIdx],
      selectedIndex,
      steps: runner.steps,
      events: runner.events,
      toast,
      toastTone,
    });

    const renderScreen = () => {
      const cols = Math.max(48, Math.min(140, (process.stdout.columns || opts.width || 96) - 1));
      const rows = Math.max(18, Math.min(46, (process.stdout.rows || opts.height || 26) - 1));
      const lines = renderOrchestratorTui(getSnapshot(), { width: cols, height: rows, noColor: opts.noColor });
      lastRegions = lines.regions || [];
      process.stdout.write(`\x1b[?2026h\x1b[H\x1b[2J${lines.join('\n')}\n\x1b[?2026l`);
    };

    const cleanupAndExit = (code = 0) => {
      try { runner.cancel(); } catch (_) {}
      try { if (process.stdin.isTTY) process.stdin.setRawMode(false); } catch (_) {}
      process.stdin.removeListener('keypress', onKeypress);
      process.stdin.removeListener('data', onRawMouse);
      process.stdout.removeListener('resize', renderScreen);
      process.stdout.write('\x1b[?1006l\x1b[?1000l\x1b[?25h\x1b[?1049l');
      resolve(code);
    };

    const triggerAction = async (act) => {
      if (act === 'quit') { cleanupAndExit(0); return; }
      if (act === 'tab') { tabIdx = (tabIdx + 1) % VALID_TABS.length; renderScreen(); return; }
      if (act === 'pause') {
        if (runner.paused) runner.resume();
        else runner.pause();
        toast = runner.paused ? 'Pipeline paused' : 'Pipeline resumed';
        toastTone = 'warn';
        renderScreen();
        return;
      }
      if (act === 'skip') {
        const s = runner.steps[selectedIndex];
        if (s && s.status === 'pending') {
          s.status = 'skipped';
          toast = `Skipped step "${s.id}"`;
          toastTone = 'info';
          renderScreen();
        }
        return;
      }
      if (act === 'preset' && !running) {
        presetIdx = (presetIdx + 1) % presetCycle.length;
        spec = buildFlowWorkflowSpec({ ...opts, compose: '', preset: presetCycle[presetIdx] });
        runner = makeRunner();
        selectedIndex = 0;
        toast = `Switched workflow preset -> ${spec.label}`;
        toastTone = 'info';
        renderScreen();
        return;
      }
      if (act === 'export') {
        const dest = opts.exportPath || 'hhr-flow-report.html';
        const res = exportFlowArtifact(dest, spec, runner.steps, runner.events);
        toast = `Exported ${res.format.toUpperCase()} -> ${path.relative(process.cwd(), res.path) || res.path}`;
        toastTone = 'ok';
        renderScreen();
        return;
      }
      if (act === 'run' && !running) {
        running = true;
        runner = makeRunner();
        runner.onEvent = () => renderScreen();
        toast = `Executing ${runner.steps.length} step(s) across ${opts.workers} worker(s)…`;
        toastTone = 'info';
        renderScreen();
        try {
          const sum = await runner.run(createFlowExecutor(opts, spec), { concurrency: opts.workers });
          toast = sum.ok ? `Completed ${sum.done}/${sum.total} steps cleanly` : `Finished with ${sum.failed} failure(s)`;
          toastTone = sum.ok ? 'ok' : 'err';
        } catch (err) {
          toast = err && err.message ? err.message : String(err);
          toastTone = 'err';
        } finally {
          running = false;
          renderScreen();
        }
      }
    };

    const onRawMouse = (buf) => {
      const m = buf.toString('utf8').match(/\x1b\[<0;(\d+);(\d+)M/);
      if (!m) return;
      const mx = Number(m[1]) - 1;
      const my = Number(m[2]) - 1;
      const hit = lastRegions.find((r) => r.row === my && mx >= r.x1 && mx <= r.x2);
      if (!hit) return;
      if (hit.kind === 'tab') { tabIdx = Math.max(0, VALID_TABS.indexOf(hit.tab)); renderScreen(); }
      else if (hit.kind === 'step') { selectedIndex = hit.index; renderScreen(); }
      else if (hit.kind === 'action') triggerAction(hit.action);
    };

    const onKeypress = (_str, key = {}) => {
      if (key.ctrl && key.name === 'c') { cleanupAndExit(130); return; }
      const name = String(key.name || '').toLowerCase();
      if (name === 'q' || name === 'escape') { triggerAction('quit'); return; }
      if (name === 'up' || name === 'k') { selectedIndex = Math.max(0, selectedIndex - 1); renderScreen(); return; }
      if (name === 'down' || name === 'j') { selectedIndex = Math.min(Math.max(0, runner.steps.length - 1), selectedIndex + 1); renderScreen(); return; }
      if (name === '1' || name === '2' || name === '3') { tabIdx = Number(name) - 1; renderScreen(); return; }
      if (name === 'tab' || name === 'right') { triggerAction('tab'); return; }
      if (name === 'left') { tabIdx = (tabIdx - 1 + VALID_TABS.length) % VALID_TABS.length; renderScreen(); return; }
      if (name === 'return' || name === 'r') { triggerAction('run'); return; }
      if (name === 'space' || name === 'p') { triggerAction('pause'); return; }
      if (name === 's') { triggerAction('skip'); return; }
      if (name === 'g') { triggerAction('preset'); return; }
      if (name === 'e') { triggerAction('export'); }
    };

    readline.emitKeypressEvents(process.stdin);
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('keypress', onKeypress);
    process.stdin.on('data', onRawMouse);
    process.stdout.on('resize', renderScreen);
    process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h');
    renderScreen();
  });
}

async function runFlowGui(opts, spec) {
  const metrics = buildDagMetrics(spec.steps);
  const presets = presetsMod.PRESETS.map((p) => p.id);
  const bootHtml = buildOrchestratorGuiHtml({
    title: spec.title,
    goal: opts.goal,
    preset: spec.preset,
    compose: opts.compose,
    concurrency: opts.workers,
    live: opts.live,
    presets: ['auto', ...presets],
    steps: spec.steps,
    waves: metrics.waves,
    criticalPathIds: metrics.criticalPathIds,
  });

  if (opts.selftest) {
    const ok = bootHtml.includes('id="wavesRow"')
      && bootHtml.includes('id="dagSvg"')
      && bootHtml.includes('__hhr2Receive');
    console.log(JSON.stringify({
      ok,
      mode: 'flow-gui',
      preset: spec.preset,
      waves: metrics.waveCount,
      steps: spec.steps.length,
      workers: opts.workers,
    }));
    process.exitCode = ok ? 0 : 1;
    return;
  }

  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    console.error('hhr --flow --gui: no DISPLAY or WAYLAND_DISPLAY found; run inside a desktop session or use --export report.html.');
    process.exitCode = 1;
    return;
  }

  const nativeHost = require('../../gui/native/native-host');
  const addon = nativeHost.loadAddon();
  const probe = addon.probe();
  if (!probe || !probe.ok) {
    console.error(`hhr --flow --gui: ${probe && probe.error ? probe.error : 'GTK4/WebKitGTK6 unavailable'}`);
    process.exitCode = 1;
    return;
  }

  const keepAlive = setInterval(() => {}, 60000);
  let activeRunner = null;

  const pushState = (extra = {}) => {
    const curSteps = activeRunner ? activeRunner.steps : spec.steps;
    const m = buildDagMetrics(curSteps);
    const payload = JSON.stringify({
      steps: curSteps,
      waves: m.waves,
      criticalPathIds: m.criticalPathIds,
      concurrency: opts.workers,
      ...extra,
    }).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    addon.evalJs(`window.__hhr2Receive && window.__hhr2Receive(${payload});`);
  };

  addon.launch({
    title: `HHR Flow — ${spec.title.slice(0, 48)}`,
    theme: 'dark',
    width: 1320,
    height: 860,
    html: bootHtml,
    onClose: () => {
      if (activeRunner) activeRunner.cancel();
      clearInterval(keepAlive);
      process.exit(0);
    },
    onMessage: async (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.op === 'hhr2_ready' && !opts.live) {
        pushState({ statusText: `Planned ${metrics.waveCount} wave(s) · Critical path: ${metrics.criticalPathIds.join(' -> ')}` });
        return;
      }
      if (msg.op === 'hhr2_plan' || msg.op === 'hhr2_run' || (msg.op === 'hhr2_ready' && opts.live)) {
        const nextOpts = {
          ...opts,
          preset: String(msg.preset || opts.preset || 'auto'),
          compose: String(msg.compose ?? opts.compose),
          goal: String(msg.goal ?? opts.goal),
          workers: Math.max(1, Math.min(8, Number(msg.concurrency) || opts.workers)),
          live: Boolean(msg.live),
        };
        try {
          spec = buildFlowWorkflowSpec(nextOpts);
        } catch (err) {
          pushState({ statusText: `Plan error: ${err.message}` });
          return;
        }
        if (msg.op === 'hhr2_plan') {
          activeRunner = null;
          pushState({ statusText: `Updated plan: ${spec.steps.length} steps`, events: [] });
          return;
        }
        if (activeRunner) activeRunner.cancel();
        activeRunner = new PipelineRunner(
          { id: `flow_gui_${spec.preset}`, title: spec.title, steps: spec.steps },
          {
            concurrency: nextOpts.workers,
            gateRunner: new WorkflowGateRunner({ cwd: opts.cwd }),
            onEvent: (ev) => pushState({ event: ev, statusText: `Running (${ev.type}${ev.stepId ? `: ${ev.stepId}` : ''})…` }),
          },
        );
        const sum = await activeRunner.run(createFlowExecutor(nextOpts, spec), { concurrency: nextOpts.workers });
        pushState({ statusText: sum.ok ? `Completed ${sum.done}/${sum.total} steps` : `Failed (${sum.failed} failed)` });
      }
    },
  });
}

async function runFlowCli(argv = []) {
  let opts;
  try {
    opts = parseFlowArgs(argv);
  } catch (err) {
    process.stderr.write(`${formatCliError(`flow: ${err.message}`, { hints: ['Run `hhr --flow --help` for options.'] })}\n`);
    process.exitCode = 1;
    return;
  }

  if (opts.help) {
    console.log(flowUsage());
    process.exitCode = 0;
    return;
  }

  let spec;
  try {
    spec = buildFlowWorkflowSpec(opts);
  } catch (err) {
    process.stderr.write(`${formatCliError(`flow: ${err.message}`, { hints: ['Check --preset, --compose, or --steps-file.'] })}\n`);
    process.exitCode = 1;
    return;
  }

  if (opts.gui) {
    await runFlowGui(opts, spec);
    return;
  }

  if (!opts.snapshot && !opts.json && !opts.mermaid && !opts.dryRun && !opts.live && !opts.exportPath && process.stdin.isTTY && process.stdout.isTTY) {
    const code = await runInteractiveFlowTui(opts, spec);
    process.exitCode = code;
    return;
  }

  const runner = new PipelineRunner(
    { id: `flow_${spec.preset}`, title: spec.title, steps: spec.steps },
    { concurrency: opts.workers, gateRunner: new WorkflowGateRunner({ cwd: opts.cwd }) },
  );

  const summary = await runner.run(createFlowExecutor(opts, spec), {
    dryRun: false,
    concurrency: opts.workers,
  });

  const exported = opts.exportPath ? exportFlowArtifact(opts.exportPath, spec, runner.steps, runner.events) : null;
  const metrics = buildDagMetrics(runner.steps);

  if (opts.mermaid && !opts.json) {
    process.stdout.write(exportWorkflowMermaid({ title: spec.title, steps: runner.steps }));
    process.exitCode = summary.ok ? 0 : 1;
    return;
  }

  if (opts.json) {
    console.log(JSON.stringify({
      ok: summary.ok,
      command: 'flow',
      preset: spec.preset,
      label: spec.label,
      title: spec.title,
      autoReason: spec.autoReason,
      live: opts.live,
      workers: opts.workers,
      waveCount: metrics.waveCount,
      criticalPathIds: metrics.criticalPathIds,
      theoreticalSpeedup: metrics.theoreticalSpeedup,
      summary,
      steps: runner.steps.map((s) => ({
        id: s.id,
        title: s.title,
        kind: s.kind,
        toolHint: s.toolHint,
        deps: s.deps,
        gates: s.gates,
        status: s.status,
        attempts: s.attempts,
        durationMs: s.durationMs,
        error: s.error,
        output: s.output,
        receipt: s.receipt,
      })),
      events: runner.events,
      mermaid: exportWorkflowMermaid({ title: spec.title, steps: runner.steps }),
      exported,
    }, null, 2));
    process.exitCode = summary.ok ? 0 : 1;
    return;
  }

  const frame = renderOrchestratorTui({
    title: spec.title,
    preset: spec.preset,
    presetLabel: spec.label,
    concurrency: opts.workers,
    live: opts.live,
    steps: runner.steps,
    events: runner.events,
    tab: 'waves',
    toast: exported ? `Exported ${exported.format.toUpperCase()} -> ${path.relative(process.cwd(), exported.path) || exported.path}` : '',
    toastTone: 'ok',
  }, {
    width: opts.width || 92,
    height: opts.height || 26,
    noColor: opts.noColor,
  });
  console.log(frame.join('\n'));
  process.exitCode = summary.ok ? 0 : 1;
}

module.exports = {
  FLOW_TOKENS,
  parseFlowArgs,
  attachPresetDependencies,
  buildFlowWorkflowSpec,
  exportFlowArtifact,
  runFlowCli,
  runFlowGui,
};
