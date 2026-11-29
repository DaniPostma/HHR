'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  buildForgeShellHtml,
  assembleStandaloneForgeHtml,
  compileZoneFragments,
} = require('../forge/compiler');
const { runForgeAssembly, refineForgeSpec } = require('../forge/orchestrator');
const { createSpinner } = require('./format-output');
const { forgeUsage } = require('./help');

function parseForgeArgs(argv) {
  const opts = {
    prompt: '',
    gui: false,
    theme: 'dark',
    out: './hhr-forge-out',
    model: '',
    provider: '',
    json: false,
    dryRun: false,
    selftest: false,
    help: false,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--forge' || arg === 'forge') continue;
    if (arg === '--gui') opts.gui = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--selftest' || arg === '--self-test') opts.selftest = true;
    else if (arg === '--theme') opts.theme = String(argv[++i] || 'dark').toLowerCase() === 'light' ? 'light' : 'dark';
    else if (arg.startsWith('--theme=')) opts.theme = arg.slice('--theme='.length).toLowerCase() === 'light' ? 'light' : 'dark';
    else if (arg === '--out') opts.out = String(argv[++i] || './hhr-forge-out');
    else if (arg.startsWith('--out=')) opts.out = String(arg.slice('--out='.length) || './hhr-forge-out');
    else if (arg === '--model') opts.model = String(argv[++i] || '');
    else if (arg.startsWith('--model=')) opts.model = String(arg.slice('--model='.length) || '');
    else if (arg === '--provider') opts.provider = String(argv[++i] || '');
    else if (arg.startsWith('--provider=')) opts.provider = String(arg.slice('--provider='.length) || '');
    else if (arg.startsWith('--forge=')) positional.push(arg.slice('--forge='.length));
    else if (arg === '-h' || arg === '--help') opts.help = true;
    else positional.push(arg);
  }
  opts.prompt = positional.join(' ').trim();
  return opts;
}

function resolveOutHtmlPath(outArg) {
  const raw = path.resolve(process.cwd(), String(outArg || './hhr-forge-out'));
  if (/\.html?$/i.test(raw)) return raw;
  return path.join(raw, 'index.html');
}

function toDisplayPath(absPath) {
  const home = os.homedir();
  if (absPath.startsWith(home)) return '~' + absPath.slice(home.length);
  const rel = path.relative(process.cwd(), absPath);
  if (rel && !rel.startsWith('..')) return './' + rel;
  return absPath;
}

function exportForgeSite({ outPath, spec }) {
  const html = assembleStandaloneForgeHtml(spec);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, html, 'utf8');
  return { outPath, displayPath: toDisplayPath(outPath), bytes: Buffer.byteLength(html, 'utf8') };
}

function safeEvalJs(addon, expr) {
  const safe = String(expr)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  addon.evalJs(safe);
}

async function runGuiForge(opts) {
  const outPath = resolveOutHtmlPath(opts.out);
  const displayOut = toDisplayPath(outPath);

  if (opts.selftest) {
    const html = buildForgeShellHtml({
      prompt: opts.prompt || 'selftest',
      theme: opts.theme,
      outDisplay: displayOut,
    });
    const hasZones = ['forge-topbar', 'forge-kpis', 'forge-visual', 'forge-actions', 'forge-table']
      .every((id) => html.includes(`id="${id}"`));
    console.log(JSON.stringify({
      ok: hasZones && html.includes('__hhrForge') && html.includes('__hhr_forge_overlay'),
      mode: 'forge-gui',
      theme: opts.theme,
      outPath: displayOut,
    }));
    process.exitCode = 0;
    return;
  }

  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    console.error('hhr --forge --gui: no DISPLAY or WAYLAND_DISPLAY found; run inside a desktop session or omit --gui.');
    process.exitCode = 1;
    return;
  }

  const nativeHost = require('../../gui/native/native-host');
  const buildSpinner = createSpinner(process.stderr, 'Preparing Forge WebKitGTK canvas…');
  let addon;
  try {
    addon = nativeHost.loadAddon();
  } finally {
    buildSpinner.stop();
  }

  const probe = addon.probe();
  if (!probe || !probe.ok) {
    console.error(`hhr --forge --gui: ${probe && probe.error ? probe.error : 'GTK4/WebKitGTK6 unavailable'}`);
    process.exitCode = 1;
    return;
  }

  let webReady = false;
  let startedAssembly = false;
  const queuedEval = [];
  let latestSpec = null;
  let activeAbort = null;
  const keepAlive = setInterval(() => {}, 60000);

  const sendExpr = (js) => {
    if (webReady) safeEvalJs(addon, js);
    else queuedEval.push(js);
  };

  const flushQueued = () => {
    while (queuedEval.length) {
      safeEvalJs(addon, queuedEval.shift());
    }
  };

  const handleForgeEvent = (ev) => {
    if (!ev) return;
    if (ev.type === 'stage') {
      sendExpr(`window.__hhrForge && window.__hhrForge.setStage(${JSON.stringify(ev.label || '')}, ${JSON.stringify(ev.zoneSel || '')}, ${JSON.stringify(ev.reticleLabel || '')});`);
    } else if (ev.type === 'spec') {
      latestSpec = ev.spec;
      const app = (ev.spec && ev.spec.app) || {};
      sendExpr(`window.__hhrForge && window.__hhrForge.setThemeAndAccent(${JSON.stringify(app.theme || opts.theme)}, ${JSON.stringify(app.accentColor || '')});`);
      if (typeof addon.setTheme === 'function') {
        addon.setTheme(app.theme === 'light' ? 'light' : 'dark');
      }
    } else if (ev.type === 'mount_zone') {
      sendExpr(`window.__hhrForge && window.__hhrForge.mountZone(${JSON.stringify(ev.zoneId)}, ${JSON.stringify(ev.html)}, ${JSON.stringify(ev.reticleLabel || '')}, ${JSON.stringify(ev.runtimeCode || '')});`);
    } else if (ev.type === 'audit') {
      sendExpr('window.__hhrForge && window.__hhrForge.runAudit();');
    } else if (ev.type === 'complete') {
      latestSpec = ev.spec || latestSpec;
      sendExpr(`window.__hhrForge && window.__hhrForge.setDone(${JSON.stringify({ elapsedMs: ev.elapsedMs, savedPath: displayOut })});`);
      process.stdout.write(`Forge build complete -> ${displayOut} (${(ev.elapsedMs / 1000).toFixed(1)}s)\n`);
    }
  };

  const kickOffAssembly = () => {
    if (startedAssembly) return;
    startedAssembly = true;
    activeAbort = new AbortController();
    runForgeAssembly({
      prompt: opts.prompt,
      theme: opts.theme,
      model: opts.model,
      provider: opts.provider,
      signal: activeAbort.signal,
      onEvent: handleForgeEvent,
    }).catch((err) => {
      process.stderr.write(`hhr --forge: ${(err && err.message) || err}\n`);
    });
  };

  addon.launch({
    title: `HHR Forge — ${opts.prompt.slice(0, 60)}`,
    theme: opts.theme,
    width: 1320,
    height: 860,
    html: buildForgeShellHtml({
      prompt: opts.prompt,
      theme: opts.theme,
      outDisplay: displayOut,
    }),
    onClose: () => {
      if (activeAbort) activeAbort.abort();
      clearInterval(keepAlive);
      process.exit(0);
    },
    onMessage: async (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;

      if (msg.op === 'forge_ready') {
        webReady = true;
        flushQueued();
        kickOffAssembly();
        return;
      }

      if (msg.op === 'page_loaded' && !webReady) {
        setTimeout(() => {
          if (!webReady) {
            webReady = true;
            flushQueued();
            kickOffAssembly();
          }
        }, 120);
        return;
      }

      if (msg.op === 'forge_export' && latestSpec) {
        const res = exportForgeSite({ outPath, spec: latestSpec });
        safeEvalJs(addon, `window.__hhrForge && window.__hhrForge.notifyExport(${JSON.stringify(res.displayPath)});`);
        process.stdout.write(`Exported app -> ${res.displayPath}\n`);
        return;
      }

      if (msg.op === 'forge_open_browser' && latestSpec) {
        const res = exportForgeSite({ outPath, spec: latestSpec });
        safeEvalJs(addon, `window.__hhrForge && window.__hhrForge.notifyExport(${JSON.stringify(res.displayPath)});`);
        try {
          const child = spawn('xdg-open', [res.outPath], { detached: true, stdio: 'ignore' });
          child.unref();
        } catch (_) {}
        process.stdout.write(`Opened app in browser -> ${res.displayPath}\n`);
        return;
      }

      if (msg.op === 'forge_refine' && latestSpec) {
        const instruction = String(msg.prompt || '').trim();
        if (!instruction) return;
        const startedAt = Date.now();
        safeEvalJs(addon, `window.__hhrForge && window.__hhrForge.resetRefine(${JSON.stringify(`Applying delta: ${instruction.slice(0, 34)}…`)});`);
        try {
          const { spec } = await refineForgeSpec({
            prompt: opts.prompt,
            instruction,
            currentSpec: latestSpec,
            model: opts.model,
            provider: opts.provider,
          });
          latestSpec = spec;
          const nextApp = spec.app || {};
          if (typeof addon.setTheme === 'function') {
            addon.setTheme(nextApp.theme === 'light' ? 'light' : 'dark');
          }
          safeEvalJs(addon, `window.__hhrForge && window.__hhrForge.setThemeAndAccent(${JSON.stringify(nextApp.theme || opts.theme)}, ${JSON.stringify(nextApp.accentColor || '')});`);
          const zones = compileZoneFragments(spec);
          safeEvalJs(addon, `window.__hhrForge && window.__hhrForge.mountZone('forge-topbar', ${JSON.stringify(zones.topbar)}, 'Delta · Topbar');`);
          safeEvalJs(addon, `window.__hhrForge && window.__hhrForge.mountZone('forge-kpis', ${JSON.stringify(zones.kpis)}, 'Delta · KPI Strip');`);
          safeEvalJs(addon, `window.__hhrForge && window.__hhrForge.mountZone('forge-visual', ${JSON.stringify(zones.visual)}, 'Delta · Visual');`);
          safeEvalJs(addon, `window.__hhrForge && window.__hhrForge.mountZone('forge-table', ${JSON.stringify(zones.table)}, 'Delta · Data Grid');`);
          safeEvalJs(addon, `window.__hhrForge && window.__hhrForge.mountZone('forge-actions', ${JSON.stringify(zones.actions)}, 'Delta · Controls');`);
          safeEvalJs(addon, `window.__hhrForge && window.__hhrForge.mountZone('forge-palette-mount', ${JSON.stringify(zones.palette)}, 'Delta · ⌘K', ${JSON.stringify(zones.runtimeScript)});`);
          safeEvalJs(addon, 'window.__hhrForge && window.__hhrForge.runAudit();');
          safeEvalJs(addon, `window.__hhrForge && window.__hhrForge.setDone(${JSON.stringify({ elapsedMs: Date.now() - startedAt, savedPath: displayOut })});`);
        } catch (err) {
          process.stderr.write(`hhr --forge refine: ${(err && err.message) || err}\n`);
        }
      }
    },
  });

  kickOffAssembly();
}

async function runForgeCli(argv) {
  const opts = parseForgeArgs(argv);
  if (opts.help) {
    console.log(forgeUsage());
    process.exitCode = 0;
    return;
  }

  if (opts.gui && opts.selftest) {
    await runGuiForge(opts);
    return;
  }

  if (!opts.prompt) {
    process.stderr.write(`hhr --forge: an app prompt is required.\n\n${forgeUsage()}\n`);
    process.exitCode = 1;
    return;
  }

  const outPath = resolveOutHtmlPath(opts.out);
  const displayOut = toDisplayPath(outPath);

  if (opts.dryRun) {
    console.log(JSON.stringify({ ok: true, dryRun: true, prompt: opts.prompt, theme: opts.theme, outPath: displayOut }, null, 2));
    process.exitCode = 0;
    return;
  }

  if (opts.gui) {
    await runGuiForge(opts);
    return;
  }

  const spinner = !opts.json ? createSpinner(process.stderr, 'Forging UI specification…') : null;
  try {
    const res = await runForgeAssembly({
      prompt: opts.prompt,
      theme: opts.theme,
      model: opts.model,
      provider: opts.provider,
      stageStepMs: 0,
      onEvent: (ev) => {
        if (spinner && ev && ev.type === 'stage' && ev.label) spinner.update(ev.label);
      },
    });
    if (spinner) spinner.stop();
    const exported = exportForgeSite({ outPath, spec: res.spec });
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, ...exported, elapsedMs: res.elapsedMs, usedFallback: res.usedFallback }, null, 2));
    } else {
      console.log(`Exported app -> ${exported.displayPath} (${(res.elapsedMs / 1000).toFixed(1)}s, 1 AI call)`);
    }
    process.exitCode = 0;
  } catch (err) {
    if (spinner) spinner.stop();
    process.stderr.write(`hhr --forge: ${(err && err.message) || err}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  parseForgeArgs,
  resolveOutHtmlPath,
  exportForgeSite,
  runForgeCli,
  runGuiForge,
};
