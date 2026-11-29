'use strict';

const { inspectTargetForAi, buildAddAiPrompt } = require('../ai-integrator/inspector');
const { addAiUsage } = require('./help');
const { runProgressLine } = require('./cmd-run');
const { createSpinner, formatCliAnswer } = require('./format-output');

function parseAddAiArgs(argv) {
  const opts = {
    targetPath: '',
    tag: 'auto',
    provider: '',
    model: '',
    timeoutMs: 0,
    maxRounds: 16,
    dryRun: false,
    verbose: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--verbose' || arg === '-V') {
      opts.verbose = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--tui') {
      opts.tag = 'tui';
    } else if (arg === '--gui') {
      opts.tag = 'gui';
    } else if (arg === '--tag') {
      opts.tag = String(argv[++i] || 'auto').toLowerCase();
    } else if (arg.startsWith('--tag=')) {
      opts.tag = arg.slice('--tag='.length).toLowerCase() || 'auto';
    } else if (arg === '--add-ai-tui' || arg === 'add-ai-tui') {
      opts.tag = 'tui';
    } else if (arg.startsWith('--add-ai-tui=')) {
      opts.tag = 'tui';
      opts.targetPath = arg.slice('--add-ai-tui='.length);
    } else if (arg === '--add-ai-gui' || arg === 'add-ai-gui') {
      opts.tag = 'gui';
    } else if (arg.startsWith('--add-ai-gui=')) {
      opts.tag = 'gui';
      opts.targetPath = arg.slice('--add-ai-gui='.length);
    } else if (arg === '--add-ai' || arg === 'add-ai') {
      // Base trigger; target follows positionally.
    } else if (arg.startsWith('--add-ai=')) {
      opts.targetPath = arg.slice('--add-ai='.length);
    } else if (arg === '--provider') {
      opts.provider = argv[++i] || '';
    } else if (arg.startsWith('--provider=')) {
      opts.provider = arg.slice('--provider='.length);
    } else if (arg === '--model') {
      opts.model = argv[++i] || '';
    } else if (arg.startsWith('--model=')) {
      opts.model = arg.slice('--model='.length);
    } else if (arg === '--timeout-ms') {
      opts.timeoutMs = Number(argv[++i]) || 0;
    } else if (arg.startsWith('--timeout-ms=')) {
      opts.timeoutMs = Number(arg.slice('--timeout-ms='.length)) || 0;
    } else if (arg === '--max-rounds') {
      opts.maxRounds = Math.max(4, Number(argv[++i]) || 16);
    } else if (arg.startsWith('--max-rounds=')) {
      opts.maxRounds = Math.max(4, Number(arg.slice('--max-rounds='.length)) || 16);
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!opts.targetPath) {
      opts.targetPath = arg;
    }
  }
  return opts;
}

async function runAddAiCli(argv) {
  let opts;
  try {
    opts = parseAddAiArgs(argv);
  } catch (err) {
    process.stderr.write(`hhr --add-ai: ${(err && err.message) || err}\n\n${addAiUsage()}\n`);
    process.exitCode = 1;
    return;
  }

  if (opts.help) {
    console.log(addAiUsage());
    process.exitCode = 0;
    return;
  }

  if (!opts.targetPath) {
    process.stderr.write(`hhr --add-ai: target file or folder is required.\n\n${addAiUsage()}\n`);
    process.exitCode = 1;
    return;
  }

  let analysis;
  try {
    analysis = inspectTargetForAi(opts.targetPath, { tag: opts.tag });
  } catch (err) {
    process.stderr.write(`hhr --add-ai: ${(err && err.message) || err}\n`);
    process.exitCode = 1;
    return;
  }

  const prompt = buildAddAiPrompt(analysis);

  if (opts.dryRun) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, dryRun: true, analysis, prompt }, null, 2));
    } else {
      console.log(`HHR --add-ai analysis (${analysis.surface.toUpperCase()})`);
      console.log(`  Target:     ${analysis.relativeTarget}`);
      console.log(`  Root:       ${analysis.projectRoot}`);
      console.log(`  Language:   ${analysis.language}`);
      console.log(`  Frameworks: ${analysis.frameworks.length ? analysis.frameworks.join(', ') : '(none)'}`);
      console.log(`  Surface:    ${analysis.surface}${analysis.explicitTag ? ` (via ${analysis.explicitTag})` : ' (auto-detected)'}`);
      console.log('');
      console.log(prompt);
    }
    process.exitCode = 0;
    return;
  }

  let headless;
  try {
    headless = require('../headless');
  } catch (err) {
    process.stderr.write(`hhr --add-ai: headless agent runner unavailable (${(err && err.message) || err})\n`);
    process.exitCode = 1;
    return;
  }
  const runHeadless = headless && (headless.runHeadless || (headless.default && headless.default.runHeadless));
  if (typeof runHeadless !== 'function') {
    process.stderr.write('hhr --add-ai: headless runner missing runHeadless export\n');
    process.exitCode = 1;
    return;
  }

  const out = (line) => { if (line) process.stdout.write(`${line}\n`); };
  const errOut = (line) => { if (line) process.stderr.write(`${line}\n`); };
  const spinner = (!opts.json && !opts.verbose)
    ? createSpinner(process.stderr, `Integrating ${analysis.surface.toUpperCase()} chatbot into ${analysis.relativeTarget}…`)
    : null;
  if (!opts.json && opts.verbose) {
    errOut(`[add-ai] target=${analysis.relativeTarget} stack=${analysis.language} surface=${analysis.surface}`);
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  process.on('SIGINT', onAbort);
  process.on('SIGTERM', onAbort);

  let result;
  try {
    if (opts.provider) process.env.HHR_PROVIDER = opts.provider;
    result = await runHeadless({
      task: prompt,
      cwd: analysis.projectRoot,
      history: [],
      provider: opts.provider || undefined,
      model: opts.model || undefined,
      approval: 'auto',
      timeoutMs: opts.timeoutMs || undefined,
      maxToolRounds: opts.maxRounds,
      maxToolCalls: opts.maxRounds * 2,
      signal: controller.signal,
      onEvent: opts.json
        ? (event) => { try { out(JSON.stringify(event)); } catch (_) {} }
        : opts.verbose
          ? (event) => errOut(runProgressLine(event))
          : (event) => {
            if (!spinner || !event) return;
            if (event.type === 'tool' && event.action === 'start' && event.name) {
              spinner.update(`${event.name}${event.target ? ` ${event.target}` : ''}…`);
            } else if (event.type === 'done') {
              spinner.stop();
            }
          },
    });
  } catch (err) {
    if (spinner) spinner.stop();
    errOut(`hhr --add-ai: ${(err && err.message) || err}`);
    process.exitCode = 1;
    return;
  } finally {
    if (spinner) spinner.stop();
    process.removeListener('SIGINT', onAbort);
    process.removeListener('SIGTERM', onAbort);
  }

  if (!opts.json && result) {
    if (result.answer) out(formatCliAnswer(result.answer, process.stdout));
    else if (!result.ok && result.error) errOut(`hhr --add-ai: ${result.error}`);
  }
  process.exitCode = result && result.ok ? 0 : 1;
}

module.exports = { parseAddAiArgs, runAddAiCli };
