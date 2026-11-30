'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');

function safeRequire(id) {
  try {
    return require(id);
  } catch (_) {
    return null;
  }
}

const pkg = safeRequire('../package.json') || { version: '3.5.2' };
const settingsMod = safeRequire('./settings');
const providersMod = safeRequire('./providers');
const gatewayMod = safeRequire('./gateway');
const agentMod = safeRequire('./agent');
const extraCommandsMod = safeRequire('./commands/extra-commands');
const presetsMod = safeRequire('./workflows/presets');
const schedulerMod = safeRequire('./workflows/scheduler');
const hyperHorizonMod = safeRequire('./reasoning/hyper-horizon');
const sysPromptLoaderMod = safeRequire('./prompts/sys-prompt-loader');
const skillManagerMod = safeRequire('./skills/skill-manager');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.venv', 'venv', '__pycache__']);

function readGitBranchAndDirty(cwd) {
  try {
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      timeout: 1000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const dirtyRaw = execFileSync('git', ['status', '--porcelain'], {
      cwd,
      encoding: 'utf8',
      timeout: 1000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const dirtyCount = dirtyRaw ? dirtyRaw.split(/\r?\n/).filter(Boolean).length : 0;
    return { isRepo: true, branch, dirtyCount };
  } catch {
    return { isRepo: false, branch: 'no-git', dirtyCount: 0 };
  }
}

function listWorkspaceTree(cwd, subdir = '', maxEntries = 250) {
  const root = path.resolve(cwd);
  const target = subdir ? path.resolve(root, subdir) : root;
  const relBase = path.relative(root, target);
  if (relBase.startsWith('..') || path.isAbsolute(relBase)) {
    return { ok: false, error: 'Path escapes workspace root', entries: [] };
  }

  const out = [];
  const queue = [{ dir: target, depth: 0 }];
  while (queue.length > 0 && out.length < maxEntries) {
    const { dir, depth } = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= maxEntries) break;
      if (SKIP_DIRS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full).replace(/\\/g, '/');
      out.push({ path: rel, name: e.name, isDir: e.isDirectory(), depth });
      if (e.isDirectory() && depth < 2) {
        queue.push({ dir: full, depth: depth + 1 });
      }
    }
  }
  return { ok: true, cwd: root, entries: out };
}

/**
 * Create an isolated, testable GUI bridge session backed by JSONL events.
 * @param {(msg: object) => void} emit
 * @param {{cwd?: string, approvalMode?: string}} [options]
 */
function createBridgeSession(emit, options = {}) {
  const send = typeof emit === 'function' ? emit : () => {};
  const cfg = settingsMod ? settingsMod.readSettings() : {};
  const state = {
    cwd: path.resolve(options.cwd || process.cwd()),
    model: cfg.model || 'kilo-auto/free',
    provider: cfg.provider || 'kilocode',
    thinkingLevel: cfg.thinkingLevel || 'hyper',
    mode: cfg.mode || 'build',
    persona: options.persona || '',
    approvalMode: options.approvalMode || 'auto', // 'auto' | 'ask'
    sysPrompt: cfg.sysPrompt || 'default.md',
    chatHistory: [],
  };

  let activeTurnAbort = null;
  let activeTurnId = null;
  let approvalSeq = 0;
  const pendingApprovals = new Map();

  function snapshotState() {
    const mem = process.memoryUsage();
    const models = gatewayMod && typeof gatewayMod.configuredModels === 'function'
      ? gatewayMod.configuredModels()
      : [state.model];
    const providers = providersMod && typeof providersMod.listProviders === 'function'
      ? providersMod.listProviders(cfg).map((p) => ({ id: p.id, label: p.label, active: p.id === state.provider }))
      : [{ id: state.provider, label: state.provider, active: true }];
    const presets = presetsMod && Array.isArray(presetsMod.PRESETS)
      ? presetsMod.PRESETS.map((p) => ({ id: p.id, label: p.label, category: p.category, summary: p.summary }))
      : [];
    const promptList = sysPromptLoaderMod
      ? sysPromptLoaderMod.listSystemPrompts({ cwd: state.cwd })
      : { prompts: [], primaryDir: '' };
    const skillsCatalog = skillManagerMod
      ? skillManagerMod.listAvailableSkills({ cwd: state.cwd }).map((s) => ({
          name: s.name,
          description: s.description,
          category: s.category || (s.builtin ? 'Built-in' : 'Local'),
        }))
      : [];

    return {
      version: pkg.version || '3.5.2',
      cwd: state.cwd,
      model: state.model,
      provider: state.provider,
      thinkingLevel: state.thinkingLevel,
      mode: state.mode,
      persona: state.persona,
      approvalMode: state.approvalMode,
      sysPrompt: state.sysPrompt,
      sysPrompts: promptList.prompts,
      sysPromptPrimaryDir: promptList.primaryDir || '',
      skillsCatalog,
      git: readGitBranchAndDirty(state.cwd),
      memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      models,
      providers,
      presets,
      extraCommands: extraCommandsMod ? extraCommandsMod.EXTRA_COMMANDS : [],
      horizonTrace: hyperHorizonMod ? hyperHorizonMod.getLastTurnTrace() : null,
      running: Boolean(activeTurnAbort),
    };
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return { ok: false, error: 'Invalid JSON request' };
    const id = msg.id ?? null;
    const op = String(msg.op || '').trim();
    const reply = (payload) => {
      const out = { id, op, ...payload };
      send(out);
      return out;
    };

    try {
      if (op === 'ping') {
        return reply({ ok: true, ts: Date.now() });
      }

      if (op === 'state') {
        return reply({ ok: true, state: snapshotState() });
      }

      if (op === 'set_config') {
        if (typeof msg.cwd === 'string' && msg.cwd.trim()) {
          const nextDir = path.resolve(msg.cwd.trim());
          if (fs.existsSync(nextDir) && fs.statSync(nextDir).isDirectory()) {
            state.cwd = nextDir;
            try { process.chdir(nextDir); } catch {}
          }
        }
        if (typeof msg.model === 'string' && msg.model.trim()) state.model = msg.model.trim();
        if (typeof msg.provider === 'string' && msg.provider.trim()) state.provider = msg.provider.trim();
        if (typeof msg.mode === 'string' && ['build', 'plan', 'review', 'architect'].includes(msg.mode)) {
          state.mode = msg.mode;
        }
        if (typeof msg.approvalMode === 'string' && ['auto', 'ask'].includes(msg.approvalMode)) {
          state.approvalMode = msg.approvalMode;
        }
        if (typeof msg.thinkingLevel === 'string' && hyperHorizonMod) {
          state.thinkingLevel = hyperHorizonMod.normalizeThinkingLevel(msg.thinkingLevel, state.thinkingLevel);
        }
        if (settingsMod && typeof settingsMod.writeSettings === 'function') {
          settingsMod.writeSettings({
            model: state.model,
            provider: state.provider,
            mode: state.mode,
            thinkingLevel: state.thinkingLevel,
          });
        }
        return reply({ ok: true, state: snapshotState() });
      }

      if (op === 'list_sys_prompts') {
        if (!sysPromptLoaderMod) return reply({ ok: false, error: 'System prompt loader unavailable' });
        const list = sysPromptLoaderMod.listSystemPrompts({ cwd: state.cwd });
        return reply({ ...list, activeId: state.sysPrompt, state: snapshotState() });
      }

      if (op === 'set_sys_prompt') {
        if (!sysPromptLoaderMod) return reply({ ok: false, error: 'System prompt loader unavailable' });
        const res = sysPromptLoaderMod.readSystemPrompt(msg.id, { cwd: state.cwd });
        if (!res.ok) return reply({ ok: false, error: res.error });
        state.sysPrompt = res.id;
        if (settingsMod && typeof settingsMod.writeSettings === 'function') {
          settingsMod.writeSettings({ sysPrompt: state.sysPrompt });
        }
        return reply({ ok: true, prompt: res, state: snapshotState() });
      }

      if (op === 'upload_sys_prompt') {
        if (!sysPromptLoaderMod) return reply({ ok: false, error: 'System prompt loader unavailable' });
        const saved = sysPromptLoaderMod.saveSystemPrompt({
          filename: msg.filename,
          content: msg.content,
          cwd: state.cwd,
        });
        if (!saved.ok) return reply({ ok: false, error: saved.error });
        state.sysPrompt = saved.id;
        if (settingsMod && typeof settingsMod.writeSettings === 'function') {
          settingsMod.writeSettings({ sysPrompt: state.sysPrompt });
        }
        return reply({ ok: true, prompt: saved.prompt, state: snapshotState() });
      }

      if (op === 'delete_sys_prompt') {
        if (!sysPromptLoaderMod) return reply({ ok: false, error: 'System prompt loader unavailable' });
        const del = sysPromptLoaderMod.deleteSystemPrompt(msg.id, { cwd: state.cwd });
        if (!del.ok) return reply({ ok: false, error: del.error });
        if (state.sysPrompt === del.id) state.sysPrompt = 'default.md';
        if (settingsMod && typeof settingsMod.writeSettings === 'function') {
          settingsMod.writeSettings({ sysPrompt: state.sysPrompt });
        }
        return reply({ ok: true, deletedId: del.id, state: snapshotState() });
      }

      if (op === 'open_sys_prompts_dir') {
        if (!sysPromptLoaderMod) return reply({ ok: false, error: 'System prompt loader unavailable' });
        const { primaryDir } = sysPromptLoaderMod.resolveSysPromptDirs({ cwd: state.cwd });
        try { fs.mkdirSync(primaryDir, { recursive: true }); } catch (_) {}
        try {
          const { spawn } = require('node:child_process');
          const child = spawn('xdg-open', [primaryDir], { detached: true, stdio: 'ignore' });
          child.unref();
        } catch (_) {}
        return reply({ ok: true, primaryDir });
      }

      if (op === 'list_files') {
        const res = listWorkspaceTree(state.cwd, msg.subdir || '', Number(msg.maxEntries) || 260);
        return reply(res);
      }

      if (op === 'read_file') {
        const rel = String(msg.path || '').trim();
        const full = path.resolve(state.cwd, rel);
        const relCheck = path.relative(state.cwd, full);
        if (!rel || relCheck.startsWith('..') || path.isAbsolute(relCheck) || !fs.existsSync(full)) {
          return reply({ ok: false, error: `File not found inside workspace: ${rel}` });
        }
        const st = fs.statSync(full);
        if (!st.isFile()) return reply({ ok: false, error: 'Target is a directory' });
        const raw = fs.readFileSync(full, 'utf8');
        const lines = raw.split(/\r?\n/);
        return reply({
          ok: true,
          path: relCheck,
          totalLines: lines.length,
          bytes: st.size,
          content: lines.slice(0, 350).join('\n'),
          truncated: lines.length > 350,
        });
      }

      if (op === 'command') {
        if (!extraCommandsMod) return reply({ ok: false, error: 'Extra commands module unavailable' });
        const cmd = String(msg.command || '').trim();
        const arg = String(msg.argument || '').trim();
        const res = await extraCommandsMod.runExtraCommandAction(cmd, arg, {
          cwd: state.cwd,
          thinkingLevel: state.thinkingLevel,
          setThinkingLevel: (next) => {
            state.thinkingLevel = next;
            if (settingsMod) settingsMod.writeSettings({ thinkingLevel: next });
          },
          chat: { messages: state.chatHistory },
        });
        return reply({
          ok: Boolean(res && res.handled),
          handled: Boolean(res && res.handled),
          output: (res && res.output) || (res && res.handled ? '' : `Unknown GUI command: ${cmd}`),
          state: snapshotState(),
        });
      }

      if (op === 'workflow_plan') {
        if (!presetsMod) return reply({ ok: false, error: 'Workflow presets module unavailable' });
        const preset = String(msg.preset || 'auto');
        const goal = String(msg.goal || '');
        const built = presetsMod.buildWorkflowPlanFromPreset(preset, goal);
        if (!built) return reply({ ok: false, error: `Unknown preset: ${preset}` });
        const dagSteps = built.steps.map((s, idx) => ({
          ...s,
          deps: idx === 0 ? [] : (idx === 1 ? [built.steps[0].id] : [built.steps[idx - 1].id]),
        }));
        const wavesText = schedulerMod
          ? schedulerMod.formatExecutionWaves(dagSteps, built.title)
          : built.steps.map((s, i) => `${i + 1}. ${s.title}`).join('\n');
        return reply({ ok: true, plan: built, wavesText });
      }

      if (op === 'approve') {
        const reqId = String(msg.requestId || '');
        const resolver = pendingApprovals.get(reqId);
        if (resolver) {
          pendingApprovals.delete(reqId);
          resolver(Boolean(msg.allow));
        }
        return reply({ ok: true });
      }

      if (op === 'cancel') {
        if (activeTurnAbort) {
          activeTurnAbort.abort();
          for (const [reqId, resolver] of pendingApprovals.entries()) {
            pendingApprovals.delete(reqId);
            resolver(false);
          }
        }
        return reply({ ok: true, canceled: Boolean(activeTurnAbort) });
      }

      if (op === 'clear_history') {
        state.chatHistory = [];
        return reply({ ok: true });
      }

      if (op === 'set_history') {
        const items = Array.isArray(msg.history) ? msg.history : [];
        state.chatHistory = items
          .filter((m) => m && typeof m.content === 'string' && (m.role === 'user' || m.role === 'assistant'))
          .slice(-24)
          .map((m) => ({ role: m.role, content: m.content }));
        return reply({ ok: true, count: state.chatHistory.length });
      }

      if (op === 'prompt') {
        if (activeTurnAbort) {
          return reply({ ok: false, error: 'A turn is already running. Cancel it first.' });
        }
        if (!agentMod || typeof agentMod.runTurn !== 'function') {
          return reply({ ok: false, error: 'Agent module unavailable' });
        }
        const question = String(msg.question || '').trim();
        if (!question) return reply({ ok: false, error: 'Prompt cannot be empty' });

        activeTurnAbort = new AbortController();
        activeTurnId = id;
        const turnSignal = activeTurnAbort.signal;
        const historySnapshot = state.chatHistory.slice(-16);

        reply({ ok: true, accepted: true });

        const runTurnAsync = async () => {
          try {
            process.chdir(state.cwd);
          } catch {}
          try {
            let customSystemPrompt = '';
            let customSystemPromptName = '';
            if (sysPromptLoaderMod && state.sysPrompt && state.sysPrompt !== 'default.md') {
              const loadedPrompt = sysPromptLoaderMod.readSystemPrompt(state.sysPrompt, { cwd: state.cwd });
              if (loadedPrompt && loadedPrompt.ok && loadedPrompt.content) {
                customSystemPrompt = loadedPrompt.content;
                customSystemPromptName = loadedPrompt.name || loadedPrompt.id;
              }
            }
            const res = await agentMod.runTurn({
              question,
              history: historySnapshot,
              model: state.model,
              provider: state.provider,
              mode: state.mode,
              persona: state.persona,
              thinkingLevel: state.thinkingLevel,
              readOnlyMode: state.mode === 'plan',
              customSystemPrompt,
              customSystemPromptName,
              workflowPlan: msg.workflowPlan || null,
              signal: turnSignal,
              onStep: (ev) => send({ type: 'turn_event', turnId: activeTurnId, event: ev }),
              onChunk: (delta) => send({ type: 'turn_chunk', turnId: activeTurnId, delta }),
              onUsage: (usage) => send({ type: 'turn_usage', turnId: activeTurnId, usage }),
              onToolCall: async (action) => {
                if (state.approvalMode === 'auto') return true;
                const reqId = `apr_${++approvalSeq}`;
                send({
                  type: 'approval_request',
                  turnId: activeTurnId,
                  requestId: reqId,
                  tool: action && action.name,
                  args: action && action.args,
                  command: action && action.command,
                });
                return new Promise((resolve) => {
                  pendingApprovals.set(reqId, resolve);
                });
              },
            });

            const answer = (res && res.answer) || '';
            if (answer) {
              state.chatHistory.push({ role: 'user', content: question });
              state.chatHistory.push({ role: 'assistant', content: answer });
            }
            send({
              type: 'turn_done',
              turnId: activeTurnId,
              answer,
              route: (res && res.route) || null,
              canceled: Boolean(res && res.canceled),
              verified: res ? res.verified : undefined,
              state: snapshotState(),
            });
          } catch (err) {
            send({
              type: 'turn_error',
              turnId: activeTurnId,
              error: err && err.message ? err.message : String(err),
              state: snapshotState(),
            });
          } finally {
            activeTurnAbort = null;
            activeTurnId = null;
          }
        };

        // Run detached so stdin keeps accepting `cancel` / `approve` / `state`
        setImmediate(runTurnAsync);
        return { ok: true, accepted: true };
      }

      return reply({ ok: false, error: `Unknown op: ${op}` });
    } catch (err) {
      return reply({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  }

  return {
    state,
    snapshotState,
    handleMessage,
  };
}

function startStdioBridge() {
  const sendLine = (obj) => {
    try {
      process.stdout.write(`${JSON.stringify(obj)}\n`);
    } catch (_) {}
  };
  const session = createBridgeSession(sendLine);
  sendLine({ type: 'ready', state: session.snapshotState() });

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      sendLine({ ok: false, error: `Invalid JSON: ${err.message}` });
      return;
    }
    session.handleMessage(parsed);
  });
  rl.on('close', () => process.exit(0));
}

if (require.main === module) {
  startStdioBridge();
}

module.exports = {
  listWorkspaceTree,
  readGitBranchAndDirty,
  createBridgeSession,
  startStdioBridge,
};
