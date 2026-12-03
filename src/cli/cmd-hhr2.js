'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createHhr2Session } = require('../hhr2/engine');
const { renderHhr2Frame, startHhr2Tui } = require('../hhr2/tui');
const { buildHhr2GuiHtml } = require('../hhr2/gui-html');
const { exportWorkflowMermaid } = require('../ui/orchestrator-view');
const { hhr2Usage } = require('./help');
const { formatCliError } = require('./format-output');

const HHR2_TOKENS = new Set(['--hhr-2', '--hhr2', 'hhr-2', 'hhr2', '--orchestrate', 'orchestrate']);

function parseHhr2Args(argv = []) {
  const opts = {
    goal: '',
    blueprint: 'auto',
    concurrency: 2,
    live: false,
    gui: false,
    tui: false,
    headless: false,
    dryRun: false,
    json: false,
    mermaid: false,
    selftest: false,
    help: false,
    out: './hhr2-dashboard.html',
    explicitOut: false,
    cwd: process.cwd(),
    provider: '',
    model: '',
  };
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (HHR2_TOKENS.has(arg)) continue;
    if (arg.startsWith('--hhr-2=')) { positional.push(arg.slice(8)); continue; }
    if (arg.startsWith('--hhr2=')) { positional.push(arg.slice(7)); continue; }
    if (arg.startsWith('--orchestrate=')) { positional.push(arg.slice(14)); continue; }
    if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '--gui') opts.gui = true;
    else if (arg === '--tui') opts.tui = true;
    else if (arg === '--headless') { opts.headless = true; opts.tui = true; }
    else if (arg === '--live') opts.live = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--mermaid') opts.mermaid = true;
    else if (arg === '--selftest' || arg === '--self-test') opts.selftest = true;
    else if ((arg === '--blueprint' || arg === '--preset') && argv[i + 1]) opts.blueprint = String(argv[++i]);
    else if (arg.startsWith('--blueprint=')) opts.blueprint = arg.slice('--blueprint='.length);
    else if (arg.startsWith('--preset=')) opts.blueprint = arg.slice('--preset='.length);
    else if ((arg === '--concurrency' || arg === '--workers') && argv[i + 1]) {
      opts.concurrency = Math.max(1, Math.min(8, Number(argv[++i]) || 2));
    } else if (arg.startsWith('--concurrency=')) {
      opts.concurrency = Math.max(1, Math.min(8, Number(arg.slice('--concurrency='.length)) || 2));
    } else if (arg.startsWith('--workers=')) {
      opts.concurrency = Math.max(1, Math.min(8, Number(arg.slice('--workers='.length)) || 2));
    } else if (arg === '--cwd' && argv[i + 1]) opts.cwd = path.resolve(argv[++i]);
    else if (arg.startsWith('--cwd=')) opts.cwd = path.resolve(arg.slice('--cwd='.length));
    else if (arg === '--provider' && argv[i + 1]) opts.provider = String(argv[++i]);
    else if (arg.startsWith('--provider=')) opts.provider = arg.slice('--provider='.length);
    else if (arg === '--model' && argv[i + 1]) opts.model = String(argv[++i]);
    else if (arg.startsWith('--model=')) opts.model = arg.slice('--model='.length);
    else if (arg === '--out' && argv[i + 1]) { opts.out = String(argv[++i]); opts.explicitOut = true; }
    else if (arg.startsWith('--out=')) { opts.out = arg.slice('--out='.length); opts.explicitOut = true; }
    else if (!arg.startsWith('-')) positional.push(arg);
    else throw new Error(`unknown option "${arg}"`);
  }

  opts.goal = positional.join(' ').trim();
  return opts;
}

function resolveOutHtmlPath(outArg) {
  const raw = path.resolve(process.cwd(), String(outArg || './hhr2-dashboard.html'));
  if (/\.html?$/i.test(raw)) return raw;
  return path.join(raw, 'hhr2-dashboard.html');
}

function toDisplayPath(absPath) {
  const home = os.homedir();
  if (home && absPath.startsWith(home)) return `~${absPath.slice(home.length)}`;
  const rel = path.relative(process.cwd(), absPath);
  if (rel && !rel.startsWith('..')) return `./${rel}`;
  return absPath;
}

function exportHhr2Html(outArg, snapshot) {
  const outPath = resolveOutHtmlPath(outArg);
  const html = buildHhr2GuiHtml(snapshot || {});
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, html, 'utf8');
  return {
    outPath,
    displayPath: toDisplayPath(outPath),
    bytes: Buffer.byteLength(html, 'utf8'),
  };
}

function runGuiSelftest(sessionOrSnap) {
  const snap = sessionOrSnap && typeof sessionOrSnap.getSnapshot === 'function'
    ? sessionOrSnap.getSnapshot()
    : (sessionOrSnap || {});
  const html = buildHhr2GuiHtml(snap);
  const scriptStart = html.indexOf('window.__hhr2 =');
  const firstClose = scriptStart >= 0 ? html.indexOf('</script>', scriptStart) : -1;
  const lastClose = html.lastIndexOf('</script>');
  const scriptClean = scriptStart >= 0 && firstClose > scriptStart && firstClose === lastClose;
  const ok = Boolean(
    html.includes('id="hhr2-waves"')
    && html.includes('window.__hhr2')
    && scriptClean,
  );
  return {
    ok,
    mode: 'hhr2-gui',
    blueprintId: snap.blueprintId || 'auto',
    totalWaves: snap.totalWaves || 0,
    tasks: Array.isArray(snap.tasks) ? snap.tasks.length : 0,
  };
}

function pushGuiState(addon, snapshot) {
  const safeJson = JSON.stringify(snapshot || {})
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  addon.evalJs(`window.__hhr2 && window.__hhr2.setState(${safeJson});`);
}

function launchHhr2Gui(opts, session) {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    console.error('hhr --hhr-2 --gui: no DISPLAY or WAYLAND_DISPLAY found; run inside a desktop session or use --out.');
    process.exitCode = 1;
    return false;
  }

  const nativeHost = require('../../gui/native/native-host');
  const addon = nativeHost.loadAddon();
  const probe = addon.probe();
  if (!probe || !probe.ok) {
    console.error(`hhr --hhr-2 --gui: ${probe && probe.error ? probe.error : 'GTK4/WebKitGTK6 unavailable'}`);
    process.exitCode = 1;
    return false;
  }

  const initialSnap = session.getSnapshot();
  const keepAlive = setInterval(() => {}, 60000);
  const unsubscribe = session.subscribe((snap) => pushGuiState(addon, snap));

  addon.launch({
    title: `HHR-2 Orchestrator — ${String(initialSnap.goal || 'DAG').slice(0, 54)}`,
    theme: 'dark',
    width: 1320,
    height: 860,
    html: buildHhr2GuiHtml(initialSnap),
    onClose: () => {
      unsubscribe();
      clearInterval(keepAlive);
      process.exit(0);
    },
    onMessage: async (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.op === 'hhr2_ready') {
        pushGuiState(addon, session.getSnapshot());
        return;
      }
      if (msg.op === 'run_all') {
        await session.runAll();
        return;
      }
      if (msg.op === 'step_wave') {
        await session.stepNextWave();
        return;
      }
      if (msg.op === 'toggle_pause') {
        session.togglePause();
        return;
      }
      if (msg.op === 'retry_failed') {
        session.retryFailed();
        return;
      }
      if (msg.op === 'set_concurrency') {
        session.setConcurrency(msg.value);
        return;
      }
      if (msg.op === 'load_goal') {
        session.loadGoal({ blueprint: msg.blueprint, goal: msg.goal });
        return;
      }
      if (msg.op === 'export_html') {
        exportHhr2Html(opts.out, session.getSnapshot());
      }
    },
  });
  return true;
}

async function runHhr2Cli(argv = []) {
  let opts;
  try {
    opts = parseHhr2Args(argv);
  } catch (err) {
    process.stderr.write(`${formatCliError(`hhr-2: ${err.message}`, { hints: ['Run `hhr --hhr-2 --help` for options.'] })}\n`);
    process.exitCode = 1;
    return;
  }

  if (opts.help) {
    console.log(hhr2Usage());
    process.exitCode = 0;
    return;
  }

  const session = createHhr2Session({
    cwd: opts.cwd,
    goal: opts.goal || undefined,
    blueprint: opts.blueprint,
    concurrency: opts.concurrency,
    live: opts.live,
    provider: opts.provider,
    model: opts.model,
  });

  if (opts.selftest) {
    const res = runGuiSelftest(session);
    console.log(JSON.stringify(res, null, 2));
    process.exitCode = res.ok ? 0 : 1;
    return;
  }

  if (opts.mermaid) {
    const snap = session.getSnapshot();
    const steps = (snap.tasks || []).map((t) => ({ ...t, kind: t.kind || t.role }));
    process.stdout.write(exportWorkflowMermaid({ title: snap.goal, steps }));
    process.exitCode = 0;
    return;
  }

  if (opts.dryRun) {
    const snap = session.getSnapshot();
    if (opts.explicitOut) exportHhr2Html(opts.out, snap);
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, dryRun: true, ...snap }, null, 2));
    } else {
      console.log(renderHhr2Frame(snap, {}, process.stdout.columns || 100, process.stdout.rows || 28));
    }
    process.exitCode = 0;
    return;
  }

  if (opts.gui) {
    launchHhr2Gui(opts, session);
    return;
  }

  if (opts.json) {
    const finalSnap = await session.runAll();
    if (opts.explicitOut) exportHhr2Html(opts.out, finalSnap);
    console.log(JSON.stringify({ ok: finalSnap.status === 'done', ...finalSnap }, null, 2));
    process.exitCode = finalSnap.status === 'done' ? 0 : 1;
    return;
  }

  if (opts.tui || (process.stdin.isTTY && process.stdout.isTTY && !opts.explicitOut && !opts.goal)) {
    await startHhr2Tui({
      session,
      exportHtml: (target) => exportHhr2Html(target || opts.out, session.getSnapshot()),
      launchGui: () => launchHhr2Gui(opts, session),
    });
    return;
  }

  if (process.stdin.isTTY && process.stdout.isTTY) {
    await startHhr2Tui({
      session,
      exportHtml: (target) => exportHhr2Html(target || opts.out, session.getSnapshot()),
      launchGui: () => launchHhr2Gui(opts, session),
    });
    return;
  }

  const finalSnap = await session.runAll();
  if (opts.explicitOut) exportHhr2Html(opts.out, finalSnap);
  console.log(renderHhr2Frame(finalSnap, {}, process.stdout.columns || 100, process.stdout.rows || 28));
  process.exitCode = finalSnap.status === 'done' ? 0 : 1;
}

module.exports = {
  parseHhr2Args,
  exportHhr2Html,
  runGuiSelftest,
  runHhr2Cli,
};
