'use strict';

const { runUsage } = require('./help');

function runProgressLine(event) {
  if (!event || typeof event !== 'object') return '';
  if (event.type === 'task') {
    if (event.status === 'start') return `run: ${event.task}${event.cwd ? ` (in ${event.cwd})` : ''}`;
    return `[task] ${event.text || event.status}`;
  }
  if (event.type === 'plan') {
    const count = Array.isArray(event.steps) ? event.steps.length : 0;
    return `[plan] ${event.summary || `${count} step(s)`}${event.replan ? ' (replan)' : ''}`;
  }
  if (event.type === 'tool') {
    const name = event.name || 'tool';
    if (event.action === 'output') return '';
    const tail = [event.summary, event.ok === false ? `failed (${event.status || 'error'})` : '']
      .filter(Boolean).join(' — ');
    return `[tool] ${name} ${event.action}${tail ? `: ${tail}` : ''}`;
  }
  if (event.type === 'verify') return `[verify] ${event.status}${event.kind ? ` (${event.kind})` : ''}`;
  if (event.type === 'evidence') {
    const mutations = Array.isArray(event.mutations) ? event.mutations.length : 0;
    const checks = Array.isArray(event.checks) ? event.checks.length : 0;
    return `[evidence] ${mutations} mutation(s), ${checks} check(s), verified=${event.verified ? 'yes' : 'no'}`;
  }
  if (event.type === 'done') {
    return `[done] ${event.ok ? 'ok' : 'not addressed'}${event.error ? `: ${event.error}` : ''} (${event.durationMs} ms)`;
  }
  return '';
}

async function runCommand(argv) {
  const taskParts = [];
  const opts = { json: false, cwd: '', provider: '', model: '', mode: '', approval: '', timeoutMs: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--headless') { /* implied */ } else if (arg === '--cwd') opts.cwd = argv[++i] || '';
    else if (arg.startsWith('--cwd=')) opts.cwd = arg.slice('--cwd='.length);
    else if (arg === '--provider') opts.provider = argv[++i] || '';
    else if (arg.startsWith('--provider=')) opts.provider = arg.slice('--provider='.length);
    else if (arg === '--model') opts.model = argv[++i] || '';
    else if (arg.startsWith('--model=')) opts.model = arg.slice('--model='.length);
    else if (arg === '--mode') opts.mode = argv[++i] || '';
    else if (arg.startsWith('--mode=')) opts.mode = arg.slice('--mode='.length);
    else if (arg === '--approval') opts.approval = argv[++i] || '';
    else if (arg.startsWith('--approval=')) opts.approval = arg.slice('--approval='.length);
    else if (arg === '--timeout-ms') opts.timeoutMs = Number(argv[++i]) || 0;
    else if (arg.startsWith('--timeout-ms=')) opts.timeoutMs = Number(arg.slice('--timeout-ms='.length)) || 0;
    else if (arg === '-h' || arg === '--help') {
      console.log(runUsage());
      process.exitCode = 0;
      return;
    } else if (arg === '--') {
      taskParts.push(...argv.slice(i + 1));
      break;
    } else if (arg.startsWith('--')) {
      process.stderr.write(`hhr run: unknown option ${arg}\n\n${runUsage()}\n`);
      process.exitCode = 1;
      return;
    } else taskParts.push(arg);
  }
  const task = taskParts.join(' ').trim();
  if (!task) {
    process.stderr.write('hhr run: a task is required, e.g. hhr run "fix the failing tests"\n\n' + runUsage() + '\n');
    process.exitCode = 1;
    return;
  }

  let headless;
  try {
    headless = require('../headless');
  } catch (error) {
    process.stderr.write(`hhr run: headless runner unavailable (${(error && error.message) || error})\n`);
    process.exitCode = 1;
    return;
  }
  const runHeadless = headless && (headless.runHeadless || (headless.default && headless.default.runHeadless));
  if (typeof runHeadless !== 'function') {
    process.stderr.write('hhr run: headless runner unavailable (runHeadless export missing)\n');
    process.exitCode = 1;
    return;
  }

  const controller = new AbortController();
  const onInterrupt = () => controller.abort();
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onInterrupt);
  const out = (line) => { if (line) process.stdout.write(`${line}\n`); };
  const err = (line) => { if (line) process.stderr.write(`${line}\n`); };

  let result;
  try {
    if (opts.provider) process.env.HHR_PROVIDER = opts.provider;
    result = await runHeadless({
      task,
      cwd: opts.cwd || undefined,
      provider: opts.provider || undefined,
      model: opts.model || undefined,
      mode: opts.mode || undefined,
      approval: opts.approval || undefined,
      timeoutMs: opts.timeoutMs || undefined,
      signal: controller.signal,
      onEvent: opts.json
        ? (event) => { try { process.stdout.write(`${JSON.stringify(event)}\n`); } catch (_) {} }
        : (event) => err(runProgressLine(event)),
    });
  } catch (error) {
    err(`hhr run: ${(error && error.message) || error}`);
    process.exitCode = 1;
    return;
  } finally {
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onInterrupt);
  }

  if (!opts.json && result && result.answer) out(result.answer);
  process.exitCode = result && result.ok ? 0 : 1;
}

module.exports = { runCommand, runProgressLine };
