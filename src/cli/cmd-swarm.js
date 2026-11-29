'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { buildSwarmCanvasHtml, assembleStandaloneHtml } = require('../swarm/swarm-overlay');
const { runSwarmBuild, runSwarmRefine } = require('../swarm/orchestrator');
const { createSpinner } = require('./format-output');
const { swarmUsage } = require('./help');

function parseSwarmArgs(argv) {
  const opts = {
    prompt: '',
    gui: false,
    agents: 6,
    out: './hhr-site',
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
    if (arg === '--swarm' || arg === 'swarm') continue;
    if (arg === '--gui') opts.gui = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--selftest' || arg === '--self-test') opts.selftest = true;
    else if (arg === '--agents') opts.agents = Math.max(1, Math.min(12, Number(argv[++i]) || 6));
    else if (arg.startsWith('--agents=')) opts.agents = Math.max(1, Math.min(12, Number(arg.slice('--agents='.length)) || 6));
    else if (arg === '--out') opts.out = String(argv[++i] || './hhr-site');
    else if (arg.startsWith('--out=')) opts.out = String(arg.slice('--out='.length) || './hhr-site');
    else if (arg === '--model') opts.model = String(argv[++i] || '');
    else if (arg.startsWith('--model=')) opts.model = String(arg.slice('--model='.length) || '');
    else if (arg === '--provider') opts.provider = String(argv[++i] || '');
    else if (arg.startsWith('--provider=')) opts.provider = String(arg.slice('--provider='.length) || '');
    else if (arg.startsWith('--swarm=')) positional.push(arg.slice('--swarm='.length));
    else if (arg === '-h' || arg === '--help') opts.help = true;
    else positional.push(arg);
  }
  opts.prompt = positional.join(' ').trim();
  return opts;
}

function resolveOutHtmlPath(outArg) {
  const raw = path.resolve(process.cwd(), String(outArg || './hhr-site'));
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

function exportSwarmSite({ outPath, prompt, title, zones }) {
  const html = assembleStandaloneHtml({ title: title || prompt, prompt, zones });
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

async function runGuiSwarm(opts) {
  const outPath = resolveOutHtmlPath(opts.out);
  const displayOut = toDisplayPath(outPath);

  if (opts.selftest) {
    const html = buildSwarmCanvasHtml({
      prompt: opts.prompt || 'selftest',
      agentCount: opts.agents,
      outDisplay: displayOut,
    });
    const hasZones = ['zone-theme', 'zone-nav', 'zone-hero', 'zone-features', 'zone-showcase', 'zone-footer']
      .every((id) => html.includes(`id="${id}"`));
    console.log(JSON.stringify({
      ok: hasZones && html.includes('__hhr_swarm_overlay') && html.includes('__hhrSwarm'),
      mode: 'swarm-gui',
      agents: opts.agents,
      outPath: displayOut,
    }));
    process.exitCode = 0;
    return;
  }

  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    console.error('hhr --swarm --gui: no DISPLAY or WAYLAND_DISPLAY found; run inside a desktop session or omit --gui.');
    process.exitCode = 1;
    return;
  }

  const nativeHost = require('../../gui/native/native-host');
  const buildSpinner = createSpinner(process.stderr, 'Preparing Swarm WebKitGTK canvas…');
  let addon;
  try {
    addon = nativeHost.loadAddon();
  } finally {
    buildSpinner.stop();
  }

  const probe = addon.probe();
  if (!probe || !probe.ok) {
    console.error(`hhr --swarm --gui: ${probe && probe.error ? probe.error : 'GTK4/WebKitGTK6 unavailable'}`);
    process.exitCode = 1;
    return;
  }

  let webReady = false;
  let startedOrchestrator = false;
  const queuedEval = [];
  let latestBlueprint = null;
  let latestZones = {};
  let activeRunAbort = null;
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

  const handleBuildEvent = (ev) => {
    if (!ev) return;
    if (ev.type === 'phase') {
      sendExpr(`window.__hhrSwarm && window.__hhrSwarm.setPhase(${JSON.stringify(ev.label || '')});`);
    } else if (ev.type === 'blueprint') {
      latestBlueprint = ev.blueprint;
      const tasks = (ev.blueprint && ev.blueprint.tasks) || [];
      sendExpr(`window.__hhrSwarm && window.__hhrSwarm.initAgents(${JSON.stringify(tasks)});`);
    } else if (ev.type === 'chunk') {
      sendExpr(`window.__hhrSwarm && window.__hhrSwarm.patchZone(${JSON.stringify(ev.agentId)}, ${JSON.stringify(ev.zoneId)}, ${JSON.stringify(ev.markup)});`);
    } else if (ev.type === 'zone_done') {
      latestZones[ev.zoneId] = ev.markup;
      sendExpr(`window.__hhrSwarm && window.__hhrSwarm.finalizeZone(${JSON.stringify(ev.agentId)}, ${JSON.stringify(ev.zoneId)}, ${JSON.stringify(ev.markup)});`);
    } else if (ev.type === 'refine_start') {
      const ids = (ev.tasks || []).map((t) => t.id);
      sendExpr(`window.__hhrSwarm && window.__hhrSwarm.resetForRefine(${JSON.stringify(ids)}, ${JSON.stringify(`Refining: ${String(ev.instruction || '').slice(0, 32)}`)});`);
    } else if (ev.type === 'complete') {
      latestBlueprint = ev.blueprint || latestBlueprint;
      latestZones = { ...latestZones, ...(ev.zones || {}) };
      sendExpr(`window.__hhrSwarm && window.__hhrSwarm.setDone(${JSON.stringify({ elapsedMs: ev.elapsedMs, savedPath: displayOut })});`);
      process.stdout.write(`Swarm build complete -> ${displayOut} (${(ev.elapsedMs / 1000).toFixed(1)}s)\n`);
    }
  };

  const kickOffBuild = () => {
    if (startedOrchestrator) return;
    startedOrchestrator = true;
    activeRunAbort = new AbortController();
    runSwarmBuild({
      prompt: opts.prompt,
      agentCount: opts.agents,
      model: opts.model,
      provider: opts.provider,
      signal: activeRunAbort.signal,
      onEvent: handleBuildEvent,
    }).catch((err) => {
      process.stderr.write(`hhr --swarm: ${(err && err.message) || err}\n`);
    });
  };

  addon.launch({
    title: `HHR Swarm — ${opts.prompt.slice(0, 60)}`,
    theme: 'dark',
    width: 1360,
    height: 880,
    html: buildSwarmCanvasHtml({
      prompt: opts.prompt,
      agentCount: opts.agents,
      outDisplay: displayOut,
    }),
    onClose: () => {
      if (activeRunAbort) activeRunAbort.abort();
      clearInterval(keepAlive);
      process.exit(0);
    },
    onMessage: async (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;

      if (msg.op === 'swarm_ready') {
        webReady = true;
        flushQueued();
        kickOffBuild();
        return;
      }

      if (msg.op === 'page_loaded' && !webReady) {
        setTimeout(() => {
          if (!webReady) {
            webReady = true;
            flushQueued();
            kickOffBuild();
          }
        }, 120);
        return;
      }

      if (msg.op === 'swarm_export') {
        const res = exportSwarmSite({
          outPath,
          prompt: opts.prompt,
          title: latestBlueprint && latestBlueprint.brand ? `${latestBlueprint.brand} — ${opts.prompt}` : opts.prompt,
          zones: latestZones,
        });
        safeEvalJs(addon, `window.__hhrSwarm && window.__hhrSwarm.notifyExport(${JSON.stringify(res.displayPath)});`);
        process.stdout.write(`Exported site -> ${res.displayPath}\n`);
        return;
      }

      if (msg.op === 'swarm_open_browser') {
        const res = exportSwarmSite({
          outPath,
          prompt: opts.prompt,
          title: latestBlueprint && latestBlueprint.brand ? `${latestBlueprint.brand} — ${opts.prompt}` : opts.prompt,
          zones: latestZones,
        });
        safeEvalJs(addon, `window.__hhrSwarm && window.__hhrSwarm.notifyExport(${JSON.stringify(res.displayPath)});`);
        try {
          const child = spawn('xdg-open', [res.outPath], { detached: true, stdio: 'ignore' });
          child.unref();
        } catch (_) {}
        process.stdout.write(`Opened in browser -> ${res.displayPath}\n`);
        return;
      }

      if (msg.op === 'swarm_refine') {
        const instruction = String(msg.prompt || '').trim();
        if (!instruction || !latestBlueprint) return;
        if (activeRunAbort) activeRunAbort.abort();
        activeRunAbort = new AbortController();
        runSwarmRefine({
          prompt: opts.prompt,
          instruction,
          blueprint: latestBlueprint,
          zones: latestZones,
          model: opts.model,
          provider: opts.provider,
          signal: activeRunAbort.signal,
          onEvent: handleBuildEvent,
        }).catch((err) => {
          process.stderr.write(`hhr --swarm refine: ${(err && err.message) || err}\n`);
        });
      }
    },
  });

  // Start architect immediately in parallel with WebKitGTK startup so zero ms is wasted
  kickOffBuild();
}

async function runSwarmCli(argv) {
  const opts = parseSwarmArgs(argv);
  if (opts.help) {
    console.log(swarmUsage());
    process.exitCode = 0;
    return;
  }

  if (opts.gui && opts.selftest) {
    await runGuiSwarm(opts);
    return;
  }

  if (!opts.prompt) {
    process.stderr.write(`hhr --swarm: a build prompt is required.\n\n${swarmUsage()}\n`);
    process.exitCode = 1;
    return;
  }

  const outPath = resolveOutHtmlPath(opts.out);
  const displayOut = toDisplayPath(outPath);

  if (opts.dryRun) {
    console.log(JSON.stringify({ ok: true, dryRun: true, prompt: opts.prompt, agents: opts.agents, outPath: displayOut }, null, 2));
    process.exitCode = 0;
    return;
  }

  if (opts.gui) {
    await runGuiSwarm(opts);
    return;
  }

  const spinner = !opts.json ? createSpinner(process.stderr, `Swarm building (${opts.agents} agents)…`) : null;
  try {
    const result = await runSwarmBuild({
      prompt: opts.prompt,
      agentCount: opts.agents,
      model: opts.model,
      provider: opts.provider,
      onEvent: (ev) => {
        if (spinner && ev && ev.type === 'zone_done') {
          spinner.update(`Built ${ev.agentId} · ${ev.badge} (${ev.durationMs}ms)…`);
        }
      },
    });
    if (spinner) spinner.stop();
    const exported = exportSwarmSite({
      outPath,
      prompt: opts.prompt,
      title: result.blueprint && result.blueprint.brand ? `${result.blueprint.brand} — ${opts.prompt}` : opts.prompt,
      zones: result.zones,
    });
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, ...exported, elapsedMs: result.elapsedMs, agents: result.workerResults.length }, null, 2));
    } else {
      console.log(`Exported site -> ${exported.displayPath} (${(result.elapsedMs / 1000).toFixed(1)}s, ${result.workerResults.length} agents)`);
    }
    process.exitCode = 0;
  } catch (err) {
    if (spinner) spinner.stop();
    process.stderr.write(`hhr --swarm: ${(err && err.message) || err}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  parseSwarmArgs,
  resolveOutHtmlPath,
  exportSwarmSite,
  runSwarmCli,
  runGuiSwarm,
};
