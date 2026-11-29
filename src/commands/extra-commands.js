'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

function safeRequire(id) {
  try {
    return require(id);
  } catch (_) {
    return null;
  }
}

const portInspector = safeRequire('../devtools/port-inspector');
const depAudit = safeRequire('../devtools/dep-audit');
const symbolXref = safeRequire('../devtools/symbol-xref');
const complexityRadar = safeRequire('../devtools/complexity-radar');
const envDoctor = safeRequire('../devtools/env-doctor');
const httpProbe = safeRequire('../devtools/http-probe');
const gitInsights = safeRequire('../devtools/git-insights');
const logAnalyzer = safeRequire('../devtools/log-analyzer');
const testMapper = safeRequire('../devtools/test-mapper');
const diffRisk = safeRequire('../devtools/diff-risk');
const schemaSniffer = safeRequire('../devtools/schema-sniffer');
const codeSmells = safeRequire('../devtools/code-smells');
const testWatcher = safeRequire('../devtools/test-watcher');
const astQueries = safeRequire('../devtools/ast-queries');
const securityScanner = safeRequire('../devtools/security-scanner');
const perfBench = safeRequire('../devtools/perf-bench');
const releaseChecklist = safeRequire('../devtools/release-checklist');
const hyperHorizon = safeRequire('../reasoning/hyper-horizon');
const contextPacker = safeRequire('../reasoning/context-packer');
const treeOfThought = safeRequire('../reasoning/tree-of-thought');
const macroRecorder = safeRequire('../workflows/macro-recorder');
const richWidgets = safeRequire('../ui/rich-widgets');
const settingsMod = safeRequire('../settings');
const presetsMod = safeRequire('../workflows/presets');
const schedulerMod = safeRequire('../workflows/scheduler');
const checkpointMod = safeRequire('../workflows/checkpoint-manager');
const diagMod = safeRequire('../diagnostics-engine');
const devtoolsPanel = safeRequire('../ui/devtools-panel');
const shortcutsMod = safeRequire('../shortcuts');
const inspectCommands = safeRequire('./inspect-commands');

const EXTRA_COMMANDS = [
  '/ports',
  '/deps',
  '/refs',
  '/metrics',
  '/complexity',
  '/env',
  '/probe',
  '/presets',
  '/grep',
  '/branches',
  '/history',
  '/bookmarks',
  '/bm',
  '/shortcuts',
  '/churn',
  '/gitlog',
  '/logs',
  '/tests',
  '/untested',
  '/risk',
  '/schema',
  '/waves',
  '/resume',
  '/health',
  '/think',
  '/think-trace',
  '/smells',
  '/stats',
  '/watch',
  '/pack',
  '/callgraph',
  '/audit-sec',
  '/microbench',
  '/decide',
  '/macro',
  '/release',
  '/todos',
  '/budget',
  '/licenses',
  '/dead-exports',
];

const GREP_SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.venv', 'venv']);

// Pure-Node bounded workspace grep (no external shell spawn required).
function findWorkspaceMatches(patternRaw, options = {}) {
  const root = path.resolve(options.path || options.cwd || process.cwd());
  const raw = String(patternRaw || '').trim();
  if (!raw) return { ok: false, error: 'Usage: /grep <pattern|regex> [subdir]', matches: [] };

  let regex = null;
  const regexMatch = /^\/(.+)\/([gimsuy]*)$/.exec(raw);
  if (regexMatch) {
    try {
      regex = new RegExp(regexMatch[1], regexMatch[2].replace(/g/g, ''));
    } catch (err) {
      return { ok: false, error: `Invalid regex: ${err.message}`, matches: [] };
    }
  } else {
    const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    regex = new RegExp(escaped, 'i');
  }

  const maxResults = Math.min(Math.max(Number(options.limit) || 60, 5), 200);
  const matches = [];
  const queue = [root];
  let filesScanned = 0;

  while (queue.length > 0 && filesScanned < 900 && matches.length < maxResults) {
    const dir = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (filesScanned >= 900 || matches.length >= maxResults) break;
      if (GREP_SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        queue.push(full);
      } else if (entry.isFile()) {
        filesScanned += 1;
        let text;
        try {
          const st = fs.statSync(full);
          if (st.size > 384 * 1024) continue;
          text = fs.readFileSync(full, 'utf8');
        } catch {
          continue;
        }
        if (text.includes('\0')) continue;
        const lines = text.split(/\r?\n/);
        const rel = path.relative(options.cwd || root, full).replace(/\\/g, '/') || path.basename(full);
        for (let i = 0; i < lines.length; i += 1) {
          if (regex.test(lines[i])) {
            matches.push({ file: rel, line: i + 1, text: lines[i].trim().slice(0, 140) });
            if (matches.length >= maxResults) break;
          }
        }
      }
    }
  }

  return { ok: true, pattern: raw, filesScanned, matches };
}

function listGitBranches(cwd) {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['branch', '-a', '-vv', '--sort=-committerdate'],
      { cwd: cwd || process.cwd(), timeout: 4000, maxBuffer: 512 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          resolve({ ok: false, error: (stderr || err.message || 'git branch failed').trim() });
          return;
        }
        resolve({ ok: true, output: String(stdout || '').trim() });
      },
    );
  });
}

function loadBookmarkStore(dataDir) {
  if (!dataDir) return {};
  const file = path.join(dataDir, 'bookmarks.json');
  try {
    if (!fs.existsSync(file)) return {};
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveBookmarkStore(dataDir, store) {
  if (!dataDir) return false;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'bookmarks.json'), JSON.stringify(store, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

function manageBookmarks(argument, context = {}) {
  const tokens = String(argument || '').trim().split(/\s+/).filter(Boolean);
  const sub = (tokens[0] || 'list').toLowerCase();
  const cwd = context.cwd || process.cwd();
  const dataDir = context.dataDir || null;
  const mem = context.memoryBookmarks || (manageBookmarks._mem = manageBookmarks._mem || {});
  const store = dataDir ? loadBookmarkStore(dataDir) : mem;

  const commitStore = () => {
    if (dataDir) saveBookmarkStore(dataDir, store);
  };

  if (sub === 'list' || sub === 'ls') {
    const entries = Object.entries(store);
    if (entries.length === 0) {
      return 'Bookmarks: (none yet)\nUsage: /bm add <name> [path]  |  /bm del <name>  |  /bm clear';
    }
    const lines = [`Bookmarks (${entries.length}):`];
    for (const [name, item] of entries) {
      lines.push(`  • ${name.padEnd(16)} ${item.target}  (${item.addedAt})`);
    }
    return lines.join('\n');
  }

  if (sub === 'add' || sub === 'save') {
    const name = tokens[1];
    if (!name) return 'Usage: /bm add <name> [target-path]';
    const target = tokens.slice(2).join(' ') || cwd;
    store[name] = { target: path.resolve(cwd, target), addedAt: new Date().toISOString().slice(0, 19) };
    commitStore();
    return `Saved bookmark \`${name}\` -> ${store[name].target}`;
  }

  if (sub === 'del' || sub === 'rm' || sub === 'remove') {
    const name = tokens[1];
    if (!name || !Object.prototype.hasOwnProperty.call(store, name)) {
      return `Bookmark not found: ${name || '(missing name)'}`;
    }
    delete store[name];
    commitStore();
    return `Removed bookmark \`${name}\`.`;
  }

  if (sub === 'clear') {
    for (const k of Object.keys(store)) delete store[k];
    commitStore();
    return 'Cleared all bookmarks.';
  }

  if (Object.prototype.hasOwnProperty.call(store, tokens[0])) {
    return `Bookmark \`${tokens[0]}\` -> ${store[tokens[0]].target}`;
  }
  return 'Usage: /bm [list | add <name> [path] | del <name> | clear]';
}

function formatHistoryReport(argument, chat) {
  const filter = String(argument || '').trim().toLowerCase();
  const messages = chat && Array.isArray(chat.messages) ? chat.messages : [];
  if (messages.length === 0) return 'Session history is currently empty.';
  const out = [];
  messages.forEach((msg, idx) => {
    const role = String(msg && msg.role ? msg.role : 'unknown');
    const text = String(msg && msg.text ? msg.text : '').replace(/\s+/g, ' ').trim();
    if (filter && !text.toLowerCase().includes(filter) && !role.toLowerCase().includes(filter)) return;
    out.push(`${String(idx + 1).padStart(3, ' ')}. [${role}] ${text.slice(0, 120)}`);
  });
  if (out.length === 0) return `No session messages match "${argument}".`;
  const sliced = out.slice(-30);
  return [`Session History (showing ${sliced.length}/${out.length} matching messages):`, ...sliced].join('\n');
}

function formatShortcutsSummary(argument) {
  if (!shortcutsMod) return 'Shortcuts module unavailable.';
  const arg = String(argument || '').trim();
  if (arg.toLowerCase() === 'audit' && typeof shortcutsMod.formatKeymapHealthReport === 'function') {
    const reg = shortcutsMod.KeymapRegistry ? new shortcutsMod.KeymapRegistry() : null;
    const rep = reg ? shortcutsMod.formatKeymapHealthReport(reg, process.platform) : null;
    return rep && Array.isArray(rep.lines) ? rep.lines.join('\n') : 'Shortcut audit complete.';
  }
  const all = [
    ...(Array.isArray(shortcutsMod.SHORTCUTS) ? shortcutsMod.SHORTCUTS : []),
    ...(Array.isArray(shortcutsMod.EXTENDED_SHORTCUTS) ? shortcutsMod.EXTENDED_SHORTCUTS : []),
  ];
  const needle = arg.toLowerCase();
  const filtered = needle
    ? all.filter((s) => `${s.key} ${s.description} ${s.context || ''}`.toLowerCase().includes(needle))
    : all;
  if (filtered.length === 0) return `No shortcuts matched "${arg}".`;
  const lines = [`Keyboard Shortcuts (${filtered.length}):`];
  for (const s of filtered.slice(0, 32)) {
    lines.push(`  • ${String(s.key || '').padEnd(18)} ${s.description || ''}${s.context ? ` [${s.context}]` : ''}`);
  }
  return lines.join('\n');
}

/**
 * Execute an extra slash command asynchronously and return structured output.
 * @param {string} command
 * @param {string} argument
 * @param {object} ctx
 * @returns {Promise<{handled: boolean, output?: string}>}
 */
async function runExtraCommandAction(command, argument, ctx = {}) {
  const cmd = String(command || '').toLowerCase();
  const arg = String(argument || '').trim();
  const cwd = ctx.cwd || process.cwd();

  if (cmd === '/ports') {
    if (!portInspector) return { handled: true, output: 'port-inspector module unavailable.' };
    const tokens = arg.split(/\s+/).filter(Boolean);
    const maybePort = tokens[0] && /^\d+$/.test(tokens[0]) ? Number(tokens[0]) : null;
    const filter = maybePort ? tokens.slice(1).join(' ') : arg;
    const rep = await portInspector.inspectPorts({ port: maybePort, filter });
    return { handled: true, output: portInspector.formatPortsReport(rep) };
  }

  if (cmd === '/deps') {
    if (!depAudit) return { handled: true, output: 'dep-audit module unavailable.' };
    const target = arg ? path.resolve(cwd, arg) : cwd;
    const rep = depAudit.auditWorkspaceDeps({ cwd: target });
    return { handled: true, output: depAudit.formatDepsReport(rep) };
  }

  if (cmd === '/refs') {
    if (!symbolXref) return { handled: true, output: 'symbol-xref module unavailable.' };
    const [symbol, ...pathRest] = arg.split(/\s+/).filter(Boolean);
    if (!symbol) return { handled: true, output: 'Usage: /refs <symbol> [subdir]' };
    const subPath = pathRest.join(' ');
    const rep = symbolXref.findSymbolReferences(symbol, { cwd, path: subPath ? path.resolve(cwd, subPath) : cwd });
    return { handled: true, output: symbolXref.formatSymbolRefsReport(rep) };
  }

  if (cmd === '/metrics' || cmd === '/complexity') {
    if (!complexityRadar) return { handled: true, output: 'complexity-radar module unavailable.' };
    const rep = complexityRadar.analyzeComplexity({ cwd, targetPath: arg || undefined });
    return { handled: true, output: complexityRadar.formatComplexityReport(rep) };
  }

  if (cmd === '/env') {
    if (!envDoctor) return { handled: true, output: 'env-doctor module unavailable.' };
    const target = arg ? path.resolve(cwd, arg) : cwd;
    const rep = envDoctor.auditEnvAndToolchain({ cwd: target });
    return { handled: true, output: envDoctor.formatEnvReport(rep) };
  }

  if (cmd === '/probe') {
    if (!httpProbe) return { handled: true, output: 'http-probe module unavailable.' };
    const [url, method] = arg.split(/\s+/).filter(Boolean);
    if (!url) return { handled: true, output: 'Usage: /probe <http(s)://url> [GET|HEAD]' };
    const rep = await httpProbe.probeHttpEndpoint(url, { method });
    return { handled: true, output: httpProbe.formatHttpProbeReport(rep) };
  }

  if (cmd === '/presets') {
    if (!presetsMod) return { handled: true, output: 'Workflow presets module unavailable.' };
    if (arg) {
      const suggestion = presetsMod.suggestPresetForGoal(arg);
      return {
        handled: true,
        output: `Recommended preset: **${suggestion.preset.id}** (${suggestion.preset.label}) — ${suggestion.reason}\n`
          + `Run: /workflow ${suggestion.preset.id} ${arg}`,
      };
    }
    return { handled: true, output: presetsMod.formatPresetCatalog() };
  }

  if (cmd === '/grep') {
    const [pat, ...subParts] = arg.split(/\s+/).filter(Boolean);
    if (!pat) return { handled: true, output: 'Usage: /grep <pattern|/regex/> [subdir]' };
    const subDir = subParts.join(' ');
    const res = findWorkspaceMatches(pat, { cwd, path: subDir ? path.resolve(cwd, subDir) : cwd });
    if (!res.ok) return { handled: true, output: res.error };
    if (res.matches.length === 0) return { handled: true, output: `No matches for ${res.pattern} (${res.filesScanned} files scanned).` };
    const lines = [`Grep \`${res.pattern}\` — ${res.matches.length} hit(s) (${res.filesScanned} files scanned):`];
    for (const m of res.matches) lines.push(`  • ${m.file}:${m.line}  ${m.text}`);
    return { handled: true, output: lines.join('\n') };
  }

  if (cmd === '/branches') {
    const res = await listGitBranches(cwd);
    if (!res.ok) return { handled: true, output: `Git branches unavailable: ${res.error}` };
    return { handled: true, output: `Git Branches:\n${res.output || '(none)'}` };
  }

  if (cmd === '/history') {
    return { handled: true, output: formatHistoryReport(arg, ctx.chat) };
  }

  if (cmd === '/bookmarks' || cmd === '/bm') {
    return { handled: true, output: manageBookmarks(arg, ctx) };
  }

  if (cmd === '/shortcuts') {
    if (!arg && typeof ctx.openShortcutsOverlay === 'function') {
      ctx.openShortcutsOverlay();
      return { handled: true, output: '' };
    }
    return { handled: true, output: formatShortcutsSummary(arg) };
  }

  if (cmd === '/churn' || cmd === '/gitlog') {
    if (!gitInsights) return { handled: true, output: 'git-insights module unavailable.' };
    const tokens = arg.split(/\s+/).filter(Boolean);
    const num = tokens[0] && /^\d+$/.test(tokens[0]) ? Number(tokens[0]) : 80;
    const rep = await gitInsights.analyzeGitInsights({ cwd, maxCommits: num });
    return { handled: true, output: gitInsights.formatGitInsightsReport(rep) };
  }

  if (cmd === '/logs') {
    if (!logAnalyzer) return { handled: true, output: 'log-analyzer module unavailable.' };
    if (!arg) return { handled: true, output: 'Usage: /logs <path-to-log-file>' };
    const rep = logAnalyzer.analyzeLogFile(arg, { cwd });
    return { handled: true, output: logAnalyzer.formatLogReport(rep) };
  }

  if (cmd === '/tests' || cmd === '/untested') {
    if (!testMapper) return { handled: true, output: 'test-mapper module unavailable.' };
    const target = arg ? path.resolve(cwd, arg) : cwd;
    const rep = testMapper.mapTestsToSources({ cwd, path: target });
    return { handled: true, output: testMapper.formatTestMapReport(rep) };
  }

  if (cmd === '/risk') {
    if (!diffRisk) return { handled: true, output: 'diff-risk module unavailable.' };
    const rep = await diffRisk.assessDiffRisk({ cwd, base: arg || undefined });
    const badge = devtoolsPanel ? `\nRisk Gauge: ${devtoolsPanel.renderMetricGauge(rep.riskScore || 0, 100, 18)}` : '';
    return { handled: true, output: `${diffRisk.formatDiffRiskReport(rep)}${rep.ok ? badge : ''}` };
  }

  if (cmd === '/schema') {
    if (!schemaSniffer) return { handled: true, output: 'schema-sniffer module unavailable.' };
    if (!arg) return { handled: true, output: 'Usage: /schema <path-to-json|jsonl|csv>' };
    const rep = schemaSniffer.inspectDataSchema(arg, { cwd });
    return { handled: true, output: schemaSniffer.formatSchemaReport(rep) };
  }

  if (cmd === '/waves') {
    if (!presetsMod || !schedulerMod) return { handled: true, output: 'Workflow scheduler unavailable.' };
    const [first, ...rest] = arg.split(/\s+/).filter(Boolean);
    const built = presetsMod.buildWorkflowPlanFromPreset(first || 'feature', rest.join(' '))
      || presetsMod.buildWorkflowPlanFromPreset('auto', arg || 'build new module');
    const dagSteps = built.steps.map((s, idx) => ({
      ...s,
      deps: idx === 0 ? [] : (idx <= 1 ? [built.steps[0].id] : [built.steps[idx - 1].id]),
    }));
    const text = schedulerMod.formatExecutionWaves(dagSteps, built.title);
    const card = devtoolsPanel
      ? `\n${devtoolsPanel.renderWavePlanCard(schedulerMod.computeExecutionWaves(dagSteps), built.label, 72).join('\n')}`
      : '';
    return { handled: true, output: `${text}${card}` };
  }

  if (cmd === '/resume') {
    if (!checkpointMod) return { handled: true, output: 'checkpoint-manager module unavailable.' };
    const rawEntries = Array.isArray(ctx.checkpointEntries) ? ctx.checkpointEntries : [];
    const list = checkpointMod.listResumableCheckpoints(rawEntries);
    if (list.length === 0) {
      return { handled: true, output: 'No incomplete or paused workflow checkpoints available to resume. Run `/workflow` to inspect live runs.' };
    }
    const lines = [`Resumable Checkpoints (${list.length}):`];
    for (const wf of list.slice(0, 12)) {
      lines.push(`  • [${wf.id}] ${wf.title} — ${wf.remainingSteps}/${wf.steps.length} remaining (${wf.status})`);
    }
    return { handled: true, output: lines.join('\n') };
  }

  if (cmd === '/health') {
    const parts = [];
    if (diagMod && typeof diagMod.runQuickHealthCheck === 'function') {
      const h = diagMod.runQuickHealthCheck(cwd);
      parts.push(`Diagnostics Score: ${h.score.score}/100 (${h.score.grade}) · Missing requires: ${h.requires.missing.length} · Circular: ${h.requires.circular.length}`);
    }
    if (depAudit) {
      const d = depAudit.auditWorkspaceDeps({ cwd });
      parts.push(`Module Graph: ${d.graph.filesScanned} files, ${d.graph.missingImports.length} missing, ${d.graph.circularDependencies.length} cycles`);
    }
    if (envDoctor) {
      const e = envDoctor.auditEnvAndToolchain({ cwd });
      const okBins = e.binaries.filter((b) => b.present).map((b) => b.name).join(', ');
      parts.push(`Toolchain Ready: ${okBins || 'none'}`);
    }
    return { handled: true, output: parts.length ? `System Health Sweep:\n${parts.map((p) => `  • ${p}`).join('\n')}` : 'Health subsystems unavailable.' };
  }

  if (cmd === '/think') {
    if (!hyperHorizon) return { handled: true, output: 'Hyper-Horizon reasoning module unavailable.' };
    if (!arg || arg.toLowerCase() === 'status') {
      const cur = ctx.thinkingLevel || (settingsMod && settingsMod.readSettings().thinkingLevel) || 'hyper';
      const spec = hyperHorizon.getThinkingSpec(cur);
      return {
        handled: true,
        output: `Hyper-Horizon Reasoning: **${spec.id}** (${spec.horizons} horizons, effort=${spec.openaiReasoningEffort}, anthropicBudget=${spec.anthropicBudgetTokens}, maxTokens=${spec.maxTokens})\n`
          + `Summary: ${spec.summary}\nUsage: /think <fast|balanced|deep|hyper>`,
      };
    }
    const cleanArg = arg.trim().toLowerCase();
    const recognized = ['fast', 'balanced', 'deep', 'hyper', 'max', 'ultra', 'extreme', 'high', 'thorough', 'medium', 'med', 'standard', 'low', 'quick', 'off'];
    if (!recognized.includes(cleanArg)) {
      return { handled: true, output: `Unknown reasoning level "${arg}". Choose: fast, balanced, deep, or hyper.` };
    }
    const next = hyperHorizon.normalizeThinkingLevel(cleanArg, 'hyper');
    if (typeof ctx.setThinkingLevel === 'function') {
      ctx.setThinkingLevel(next);
    } else if (settingsMod && typeof settingsMod.writeSettings === 'function') {
      settingsMod.writeSettings({ thinkingLevel: next });
    }
    const spec = hyperHorizon.getThinkingSpec(next);
    return {
      handled: true,
      output: `✓ Hyper-Horizon Reasoning set to **${spec.id}** (${spec.horizons} horizons · maxTokens=${spec.maxTokens}).\n${spec.summary}`,
    };
  }

  if (cmd === '/think-trace') {
    if (!hyperHorizon) return { handled: true, output: 'Hyper-Horizon reasoning module unavailable.' };
    return { handled: true, output: hyperHorizon.formatThinkingTraceReport() };
  }

  if (cmd === '/smells') {
    if (!codeSmells) return { handled: true, output: 'code-smells module unavailable.' };
    const rep = codeSmells.scanWorkspaceSmells({ cwd, path: arg || undefined });
    return { handled: true, output: codeSmells.formatSmellsReport(rep) };
  }

  if (cmd === '/stats') {
    const comp = complexityRadar ? complexityRadar.analyzeComplexity({ cwd, targetPath: arg || undefined, topN: 5 }) : null;
    const tmap = testMapper ? testMapper.mapTestsToSources({ cwd, path: arg ? path.resolve(cwd, arg) : cwd }) : null;
    const g = gitInsights ? await gitInsights.analyzeGitInsights({ cwd, maxCommits: 40 }) : null;
    const curThink = ctx.thinkingLevel || (settingsMod && settingsMod.readSettings().thinkingLevel) || 'hyper';
    const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    const heapMb = Math.round(process.memoryUsage().heapUsed / (1024 * 1024));
    const spark = richWidgets && comp && comp.hotspots && comp.hotspots.length
      ? richWidgets.renderSparkline(comp.hotspots.map((h) => h.complexityScore))
      : '';
    const rows = [
      ['Codebase', comp && comp.ok ? `${comp.filesAnalyzed} files · ${comp.totals.lines} LoC (${comp.totals.codeLines} code)` : 'n/a'],
      ...(spark ? [['Complexity', `${spark} (top hotspot scores)`]] : []),
      ['Test Map', tmap && tmap.ok ? `${tmap.coveredCount}/${tmap.sourceCount} covered (${tmap.coveragePct}%)` : 'n/a'],
      ['Git', g && g.ok ? `${g.branch} · ${g.commitsAnalyzed} commits · ${g.dirtyCount} dirty` : 'n/a'],
      ['Horizon', `${curThink} (${hyperHorizon ? hyperHorizon.getThinkingSpec(curThink).horizons : 6} horizons)`],
      ['Memory', `${rssMb} MB RSS · ${heapMb} MB V8 heap`],
    ];
    const table = devtoolsPanel
      ? devtoolsPanel.renderFramedTable('HHR Workspace Telemetry', ['Metric', 'Value'], rows, 74).join('\n')
      : rows.map(([k, v]) => `  • ${k}: ${v}`).join('\n');
    return { handled: true, output: table };
  }

  if (cmd === '/watch') {
    if (!testWatcher) return { handled: true, output: 'test-watcher module unavailable.' };
    const rep = await testWatcher.runCheckSnapshot(arg || 'npm test', { cwd });
    return { handled: true, output: testWatcher.formatCheckSnapshotReport(rep) };
  }

  if (cmd === '/pack') {
    if (!contextPacker) return { handled: true, output: 'context-packer module unavailable.' };
    const packed = contextPacker.packRelevantContext(arg, { cwd });
    return { handled: true, output: contextPacker.formatPackedContextReport(packed) };
  }

  if (cmd === '/callgraph') {
    if (!astQueries) return { handled: true, output: 'ast-queries module unavailable.' };
    const rep = astQueries.analyzeModuleCallGraph({ cwd, path: arg || undefined });
    return { handled: true, output: astQueries.formatCallGraphReport(rep) };
  }

  if (cmd === '/audit-sec') {
    if (!securityScanner) return { handled: true, output: 'security-scanner module unavailable.' };
    const rep = securityScanner.scanWorkspaceSecurity({ cwd, path: arg || undefined });
    return { handled: true, output: securityScanner.formatSecurityReport(rep) };
  }

  if (cmd === '/microbench') {
    if (!perfBench) return { handled: true, output: 'perf-bench module unavailable.' };
    const targetCmd = arg || 'node bin/hhr.js --version';
    const rep = perfBench.benchmarkCommand(targetCmd, { cwd, iterations: 5 });
    return { handled: true, output: perfBench.formatBenchReport(rep) };
  }

  if (cmd === '/decide') {
    if (!treeOfThought) return { handled: true, output: 'tree-of-thought module unavailable.' };
    if (!arg) return { handled: true, output: 'Usage: /decide <topic> :: <option 1> | <option 2> | <option 3>' };
    const rep = treeOfThought.parseQuickDecisionPrompt(arg);
    return { handled: true, output: treeOfThought.formatDecisionReport(rep) };
  }

  if (cmd === '/macro') {
    if (!macroRecorder) return { handled: true, output: 'macro-recorder module unavailable.' };
    const res = macroRecorder.handleMacroCommand(arg, ctx);
    if (res.expandedCommands && res.expandedCommands.length && typeof ctx.onExecuteSubcommand === 'function') {
      for (const subCmd of res.expandedCommands) ctx.onExecuteSubcommand(subCmd);
    }
    return { handled: true, output: res.output };
  }

  if (cmd === '/release') {
    if (!releaseChecklist) return { handled: true, output: 'release-checklist module unavailable.' };
    const rep = releaseChecklist.checkReleaseReadiness({ cwd, targetVersion: arg || undefined });
    return { handled: true, output: releaseChecklist.formatReleaseReport(rep) };
  }

  if (inspectCommands) {
    const inspected = inspectCommands.runInspectExtraCommand(cmd, arg, cwd);
    if (inspected) return inspected;
  }

  return { handled: false };
}

/**
 * Synchronous dispatch hook for app.js executeCommand().
 * Returns true if the command is owned by extra-commands.js.
 * @param {string} command
 * @param {string} argument
 * @param {object} ctx
 * @returns {boolean}
 */
function handleExtraCommand(command, argument, ctx = {}) {
  const cmd = String(command || '').toLowerCase();
  if (!EXTRA_COMMANDS.includes(cmd)) return false;

  const post = (text) => {
    if (text && ctx.chat && typeof ctx.chat.add === 'function') {
      ctx.chat.add({ role: 'system', text: String(text) });
    }
    if (typeof ctx.render === 'function') ctx.render();
  };

  runExtraCommandAction(cmd, argument, ctx)
    .then((res) => {
      if (res && res.output) post(res.output);
    })
    .catch((err) => {
      post(`Command ${cmd} failed: ${err && err.message ? err.message : String(err)}`);
    });
  return true;
}

module.exports = {
  EXTRA_COMMANDS,
  findWorkspaceMatches,
  listGitBranches,
  manageBookmarks,
  formatHistoryReport,
  formatShortcutsSummary,
  runExtraCommandAction,
  handleExtraCommand,
};
