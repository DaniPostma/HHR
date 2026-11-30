'use strict';

const os = require('node:os');
const { runUsage, detectColorDepth, makePalette } = require('./help');
const { createSpinner, formatCliAnswer, formatCliError } = require('./format-output');

function shortenTarget(target) {
  const s = String(target || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const home = os.homedir();
  const compact = home && s.startsWith(home) ? `~${s.slice(home.length)}` : s;
  return compact.length <= 54 ? compact : `${compact.slice(0, 53)}…`;
}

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

function createInteractiveRunPresenter(errStream = process.stderr) {
  const depth = detectColorDepth(errStream);
  const p = makePalette(depth);
  const spinner = createSpinner(errStream, 'HHR thinking…');
  let lastToolCount = 0;

  const writeLine = (line) => {
    if (!line) return;
    spinner.pause();
    try { errStream.write(`${line}\n`); } catch (_) {}
    spinner.resume();
  };

  return {
    onEvent(event) {
      if (!event || typeof event !== 'object') return;
      if (event.type === 'plan') {
        const count = Array.isArray(event.steps) ? event.steps.length : 0;
        const summary = event.summary || (count > 1 ? `${count} steps` : '');
        if (summary) {
          writeLine(`  ${p.brand('▸')} ${p.white('plan'.padEnd(11))} ${p.muted(summary)}`);
        }
        return;
      }
      if (event.type === 'tool') {
        const name = String(event.name || 'tool');
        const target = shortenTarget(
          (event.args && (event.args.command || event.args.path || event.args.file)) || event.target || '',
        );
        if (event.action === 'start') {
          spinner.update(`${name}${target ? ` ${target}` : ''}…`);
          return;
        }
        if (event.action === 'result' || event.action === 'denied') {
          lastToolCount += 1;
          const ok = event.ok !== false && event.action !== 'denied';
          const icon = ok ? p.ok('✓') : '\x1b[38;5;203m✗\x1b[0m';
          const ms = Number.isFinite(event.durationMs) ? p.muted(` (${event.durationMs}ms)`) : '';
          writeLine(`  ${icon} ${p.arg(name.padEnd(11))} ${p.text(target || event.summary || '')}${ms}`);
          spinner.update('HHR thinking…');
        }
        return;
      }
      if (event.type === 'verify' && (event.status === 'passed' || event.status === 'failed')) {
        if (lastToolCount === 0) return;
        const icon = event.status === 'passed' ? p.ok('✓') : '\x1b[38;5;203m✗\x1b[0m';
        const cmd = shortenTarget(event.command || event.kind || '');
        writeLine(`  ${icon} ${p.white('verify'.padEnd(11))} ${p.muted(`${event.status}${cmd ? ` · ${cmd}` : ''}`)}`);
        return;
      }
      if (event.type === 'done') {
        spinner.stop();
      }
    },
    finish(result) {
      spinner.stop();
      if (!result) return;
      const secs = Number.isFinite(result.durationMs)
        ? `${(result.durationMs / 1000).toFixed(result.durationMs < 1000 ? 2 : 1)}s`
        : '';
      const ev = result.evidence || {};
      const mutations = Array.isArray(ev.mutations) ? ev.mutations.length : 0;
      const checks = Array.isArray(ev.checks) ? ev.checks.length : 0;
      const parts = [secs];
      if (mutations > 0) parts.push(`${mutations} edit${mutations === 1 ? '' : 's'}`);
      if (checks > 0) parts.push(ev.verified ? 'verified' : `${checks} check${checks === 1 ? '' : 's'}`);
      const badge = result.ok ? p.ok('✔') : (depth ? '\x1b[38;5;203m✗\x1b[0m' : '✗');
      const statusLabel = result.ok ? '' : (result.error ? ` ${result.error}` : ' not addressed');
      const meta = parts.filter(Boolean).join(' · ');
      const line = `  ${badge} ${p.muted(`${meta}${statusLabel}`)}`;
      if (errStream && errStream.isTTY) {
        try { errStream.write(`${line}\n`); } catch (_) {}
      }
    },
    stop() {
      spinner.stop();
    },
  };
}

async function runCommand(argv) {
  const taskParts = [];
  const opts = { json: false, verbose: false, cwd: '', provider: '', model: '', mode: '', approval: '', timeoutMs: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--verbose') opts.verbose = true;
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
      process.stderr.write(`${formatCliError(`run: unknown option "${arg}"`, { hints: ['Run `hhr run --help` for options.'] })}\n`);
      process.exitCode = 1;
      return;
    } else taskParts.push(arg);
  }
  const task = taskParts.join(' ').trim();
  if (!task) {
    process.stderr.write(`${formatCliError('run requires a task prompt', { hints: ['Example: `hhr run "fix the failing tests"`', 'Run `hhr run --help` for options.'] })}\n`);
    process.exitCode = 1;
    return;
  }

  let headless;
  try {
    headless = require('../headless');
  } catch (error) {
    process.stderr.write(`${formatCliError(`headless runner unavailable (${(error && error.message) || error})`)}\n`);
    process.exitCode = 1;
    return;
  }
  const runHeadless = headless && (headless.runHeadless || (headless.default && headless.default.runHeadless));
  if (typeof runHeadless !== 'function') {
    process.stderr.write(`${formatCliError('headless runner unavailable (runHeadless export missing)')}\n`);
    process.exitCode = 1;
    return;
  }

  const controller = new AbortController();
  const onInterrupt = () => controller.abort();
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onInterrupt);
  const out = (line) => { if (line) process.stdout.write(`${line}\n`); };
  const err = (line) => { if (line) process.stderr.write(`${line}\n`); };

  const presenter = (!opts.json && !opts.verbose)
    ? createInteractiveRunPresenter(process.stderr)
    : null;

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
        : opts.verbose
          ? (event) => err(runProgressLine(event))
          : (event) => presenter.onEvent(event),
    });
  } catch (error) {
    if (presenter) presenter.stop();
    err(`hhr run: ${(error && error.message) || error}`);
    process.exitCode = 1;
    return;
  } finally {
    if (presenter) presenter.stop();
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onInterrupt);
  }

  if (!opts.json && result) {
    if (result.answer) out(formatCliAnswer(result.answer, process.stdout));
    else if (!result.ok && result.error && !opts.verbose) err(`hhr run: ${result.error}`);
    if (presenter && (result.answer || !result.ok)) presenter.finish(result);
  }
  process.exitCode = result && result.ok ? 0 : 1;
}

module.exports = { runCommand, runProgressLine, createInteractiveRunPresenter };
