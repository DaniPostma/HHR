'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { stripAnsi, visibleWidth } = require('../ansi');

function readCliVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'package.json'), 'utf8'));
    return pkg && pkg.version ? String(pkg.version) : '3.5.3';
  } catch (_) {
    return '3.5.3';
  }
}

function detectColorDepth(stream = process.stdout) {
  if (!stream || !stream.isTTY) return 0;
  if (process.env.NO_COLOR || process.env.HHR_NO_COLOR === '1') return 0;
  const term = String(process.env.TERM || '');
  if (term === 'dumb') return 0;
  const ct = String(process.env.COLORTERM || '').toLowerCase();
  if (ct.includes('truecolor') || ct.includes('24bit')) return 3;
  if (ct || /-256(color)?$/i.test(term)) return 2;
  return 1;
}

function makePalette(depth) {
  if (!depth) {
    const id = (s) => String(s == null ? '' : s);
    return {
      depth: 0,
      brand: id,
      brandBold: id,
      shimmer: id,
      border: id,
      white: id,
      text: id,
      arg: id,
      cmd: id,
      ok: id,
      muted: id,
      violet: id,
    };
  }
  const fg = (r, g, b, ansi256, ansi16, bold = false) => (txt) => {
    const raw = String(txt == null ? '' : txt);
    const prefix = bold ? '1;' : '';
    if (depth >= 3) return `\x1b[${prefix}38;2;${r};${g};${b}m${raw}\x1b[0m`;
    if (depth === 2) return `\x1b[${prefix}38;5;${ansi256}m${raw}\x1b[0m`;
    return `\x1b[${prefix}${ansi16}m${raw}\x1b[0m`;
  };
  return {
    depth,
    brand: fg(56, 189, 248, 39, '36', false),        // HHR horizon sky-cyan #38bdf8
    brandBold: fg(56, 189, 248, 39, '36', true),
    shimmer: fg(125, 211, 252, 117, '96', true),     // HHR ice-cyan highlight #7dd3fc
    border: fg(71, 85, 105, 239, '90', false),       // subtle cool slate frame #475569
    white: fg(248, 250, 252, 255, '97', true),       // crisp snow white #f8fafc
    text: fg(226, 232, 240, 252, '37', false),       // clean readable silver #e2e8f0
    arg: fg(34, 211, 238, 44, '36', false),          // aqua cyan #22d3ee
    cmd: fg(248, 250, 252, 255, '97', false),
    ok: fg(52, 211, 153, 79, '32', false),           // emerald mint #34d399
    muted: fg(100, 116, 139, 244, '90', false),      // cool muted slate #64748b
    violet: fg(167, 139, 250, 141, '35', false),     // aurora indigo-violet #a78bfa
  };
}

function visibleLen(str) {
  return visibleWidth(stripAnsi(String(str || '')));
}

// Colorize flag/command vs <arg>/[opt] tokens without altering visible width
function formatSpecTokens(spec, p, primaryFn = p.white) {
  if (!p.depth) return spec;
  return String(spec).replace(/("[^"]*"|<[^>]+>|\[[^\]]+\]|--?[a-z0-9-]+|[a-z0-9-]+|,|\|)/gi, (tok) => {
    if (tok.startsWith('<') || tok.startsWith('[') || tok.startsWith('"')) return p.arg(tok);
    if (tok === ',' || tok === '|') return p.muted(tok);
    return primaryFn(tok);
  });
}

// Keep primary description bright and soften parenthetical hints/defaults at the end
function formatDesc(desc, p) {
  if (!p.depth) return desc;
  const idx = desc.lastIndexOf('(');
  if (idx > 0 && desc.endsWith(')')) {
    return `${p.text(desc.slice(0, idx))}${p.muted(desc.slice(idx))}`;
  }
  return p.text(desc);
}

function wrapDescription(desc, maxCols) {
  const limit = Math.max(24, maxCols);
  const words = String(desc || '').trim().split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= limit) {
      cur += ` ${w}`;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

function renderSectionRows(items, p, termCols, colW = 24, primaryFn = p.white) {
  const out = [];
  const indent = 4;
  const descBudget = Math.max(28, termCols - indent - colW - 2);
  for (const [spec, desc] of items) {
    const padLen = Math.max(2, colW - spec.length);
    const left = `${' '.repeat(indent)}${formatSpecTokens(spec, p, primaryFn)}${' '.repeat(padLen)}`;
    const wrapped = wrapDescription(desc, descBudget);
    out.push(`${left}${formatDesc(wrapped[0], p)}`);
    const contIndent = ' '.repeat(indent + colW);
    for (let i = 1; i < wrapped.length; i += 1) {
      out.push(`${contIndent}${formatDesc(wrapped[i], p)}`);
    }
  }
  return out;
}

function printMainUsage() {
  const ver = readCliVersion();
  const p = makePalette(detectColorDepth(process.stdout));
  const ascii = process.env.HHR_ASCII === '1';

  if (!p.depth) {
    return [
      `HHR v${ver} — Hyper-Horizon-Reasoning`,
      '',
      'Usage: hhr [options]',
      '       hhr run "task" [options]',
      '       hhr <subcommand> [options]',
      '',
      'Options:',
      '  -v, --version         Print version and exit',
      '  --gui [mode]          Launch Desktop GUI (native GTK4 C++ addon default, or tk|compact|selftest)',
      '  --hack [mode]         Launch HHR Hack Workbench GUI (native GTK4 C++ addon, compact|selftest)',
      '  --studio              Launch native C++20 hhr-studio workbench',
      '  --crawl <target>      Live web crawler & markdown report synthesis (--gui, --max-pages)',
      '  --forge "<prompt>"    Interactive app/dashboard compiler (--gui, --theme, --out)',
      '  --swarm "<prompt>"    Multi-agent web/site swarm builder (--gui, --agents, --out)',
      '  --hhr-2 ["<goal>"]    HHR-2 multi-agent DAG workflow orchestrator TUI/GUI (--gui, --blueprint)',
      '  --flow ["<goal>"]     Compose & run multi-stage AI pipeline DAGs (--compose, --gates, --gui)',
      '  --trade [subcmd]      Solana market/wallet/backtest studio (wallet, scan, backtest, hub)',
      '  --add-ai <target>     Embed AI wiring into an app/repo (--add-ai-tui, --add-ai-gui)',
      '  -u, --update          Update HHR install atomically from GitHub / upstream',
      '  --check-update        Check upstream/local manifest status and exit',
      '  -h, --help, help      Print usage and exit',
      '',
      'Subcommands:',
      '  hhr-2 ["<goal>"]      HHR-2 multi-agent DAG workflow orchestrator TUI/GUI (--gui, --blueprint)',
      '  flow ["<goal>"]       Compose & run multi-stage AI workflow pipelines (--compose, --workers)',
      '  run "task"            One non-interactive run (--json, --provider <id>, --model <id>, --mode <m>)',
      '  audit [--json]        Run workspace security, dependency graph, and git diff risk audit',
      '  skills [--json]       List available built-in and local dynamic skills',
      '  sessions [--json]     List saved workspace conversation sessions',
      '  search <query>        Run web search via configured or open JSON APIs (--json, --max <n>)',
      '  todos [TAG]           Scan workspace TODO/FIXME/HACK annotations (--json)',
      '  budget [--json]       Analyze code/size budget and oversized files',
      '  licenses [--json]     Audit package & node_modules SPDX licenses',
      '  dead-exports          Find externally unreferenced JS exports (--json)',
      '  bugswatter            Scan codebase, run smoke tests, and write BUGSWATTER.md',
      '  providers             List built-in & custom providers with auth status and endpoints',
      '  doctor                Print environment, provider, grounding, and workspace diagnostics',
      '  diag [--fast]         Run full engine/require health diagnostics (--json)',
      '  index [--json]        Build structural symbol index for current workspace',
      '  setup-shell           Configure noglob shell wrappers & specs (--specs, --sys-prompt-path)',
      '  help                  Print usage and exit',
    ].join('\n');
  }

  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', sep: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', sep: '·' };

  const termCols = Math.max(76, Number(process.stdout.columns) || 80);
  const boxW = Math.min(82, Math.max(74, termCols - 4));
  const innerW = boxW - 2;

  const boxRow = (styledContent) => {
    const vis = visibleLen(styledContent);
    const pad = ' '.repeat(Math.max(0, innerW - vis));
    return `  ${p.border(b.v)}${styledContent}${pad}${p.border(b.v)}`;
  };

  const mascot = ascii
    ? [p.violet('  /\\___/\\  '), p.brandBold(' ( o   o ) '), p.shimmer('  =(___)=  ')]
    : [
        `  ${p.violet('▝▙')}${p.shimmer('▄▄▄▄▄')}${p.violet('▟▘')} `,
        `  ${p.brandBold('▐█')} ${p.white('▀')} ${p.white('▀')} ${p.brandBold('█▌')} `,
        `   ${p.violet('▝▀▘')} ${p.violet('▝▀▘')}  `,
      ];

  const row1 = `${mascot[0]}  ${p.white('HHR')} ${p.shimmer(`v${ver}`)}  ${p.muted(b.sep)}  ${p.text('Hyper-Horizon Reasoning')}`;
  const row2 = `${mascot[1]}  ${p.muted('Autonomous coding agent, crawler, studio & multi-model TUI')}`;
  const row3 = `${mascot[2]}  ${p.ok('hhr')} ${p.arg('[options]')}  ${p.muted(b.sep)}  ${p.ok('hhr run')} ${p.arg('"task"')}  ${p.muted(b.sep)}  ${p.ok('hhr')} ${p.arg('<command>')}`;

  const topLine = `  ${p.border(`${b.tl}${b.h.repeat(innerW)}${b.tr}`)}`;
  const botLine = `  ${p.border(`${b.bl}${b.h.repeat(innerW)}${b.br}`)}`;

  const heading = (label) => {
    const fill = Math.max(4, boxW - label.length - 1);
    return `\n  ${p.brandBold(label)} ${p.border(b.h.repeat(fill))}`;
  };

  const workbenches = [
    ['--gui [mode]', 'Desktop GUI (GTK4 native, tk|compact|selftest)'],
    ['--hack [mode]', 'Hack Workbench GUI (GTK4 native, compact|selftest)'],
    ['--studio', 'Native C++20 hhr-studio IDE & debugger workbench'],
    ['--crawl <target>', 'Multi-host web crawler & report (--gui, --max-pages)'],
    ['--forge "<prompt>"', 'Single-shot app compiler (--gui, --theme, --out)'],
    ['--swarm "<prompt>"', 'Multi-agent site swarm (--gui, --agents, --out)'],
    ['--hhr-2 ["<goal>"]', 'HHR-2 DAG workflow & agent orchestrator (--gui, --live)'],
    ['--flow ["<goal>"]', 'Multi-stage pipeline DAG studio (--compose, --gates, --gui)'],
    ['--trade [subcmd]', 'Solana trading & backtest (wallet, scan, hub)'],
    ['--add-ai <target>', 'Wire AI into repo (--add-ai-tui, --add-ai-gui)'],
  ];

  const agentCommands = [
    ['hhr-2 ["<goal>"]', 'Interactive DAG orchestrator cockpit (--gui, --blueprint)'],
    ['flow ["<goal>"]', 'Compose/run workflow waves & export SVG/Mermaid (--gui)'],
    ['run "task"', 'Execute one headless task (--json, --provider)'],
    ['providers', 'List built-in & custom providers, auth & endpoints'],
    ['skills [--json]', 'Browse progressive SKILL.md plugins & dynamic tools'],
    ['sessions [--json]', 'List saved workspace conversation transcripts'],
    ['search <query>', 'Web search via configured/open APIs (--json, --max)'],
  ];

  const qualityCommands = [
    ['audit [--json]', 'Run security, dependency graph & git diff risk audit'],
    ['bugswatter', 'Scan hotspots, run tests, write BUGSWATTER.md'],
    ['todos [TAG]', 'Find TODO, FIXME, and HACK annotations (--json)'],
    ['budget [--json]', 'Analyze code size budgets and oversized files'],
    ['licenses [--json]', 'Audit package and node_modules SPDX licenses'],
    ['dead-exports', 'Detect unreferenced JS module exports (--json)'],
    ['index [--json]', 'Build structural symbol & callgraph index'],
  ];

  const systemOptions = [
    ['setup-shell', 'Wrappers & specs (--specs, --sys-prompt-path)'],
    ['doctor', 'Check env, API auth, grounding & workspace health'],
    ['diag [--fast]', 'Run engine & require integrity checks (--json)'],
    ['-u, --update', 'Update HHR install atomically from GitHub'],
    ['--check-update', 'Check upstream manifest diff without modifying files'],
    ['-v, --version', 'Print version number and exit'],
    ['-h, --help, help', 'Print this help screen and exit'],
  ];

  // Pad by visible width so ANSI length does not skew example comments
  const exampleRows = [
    ['hhr', 'Start interactive TUI session'],
    ['hhr run "fix auth tests" --json', 'Run autonomously and stream JSONL events'],
    ['hhr --crawl --gui "rust async"', 'Launch live WebKitGTK crawler & Q&A report'],
    ['hhr setup-shell', 'Configure shell wrapper & machine specs'],
  ].map(([cmd, comment]) => {
    const pad = ' '.repeat(Math.max(2, 34 - cmd.length));
    return `    ${p.brand('$')} ${formatSpecTokens(cmd, p, p.ok)}${pad}${p.muted(`# ${comment}`)}`;
  });

  const keyBar = [
    `${p.shimmer('Ctrl+K')} ${p.muted('Palette')}`,
    `${p.shimmer('Ctrl+Y')} ${p.muted('DevTools')}`,
    `${p.shimmer('Ctrl+T')} ${p.muted('Thinking')}`,
    `${p.shimmer('Ctrl+R')} ${p.muted('History')}`,
    `${p.shimmer('Esc×2')} ${p.muted('Rewind')}`,
  ].join(`  ${p.border('·')}  `);

  return [
    '',
    topLine,
    boxRow(row1),
    boxRow(row2),
    boxRow(row3),
    botLine,
    heading('WORKBENCHES & MODES'),
    ...renderSectionRows(workbenches, p, termCols, 21, p.violet),
    heading('AGENT & SESSIONS'),
    ...renderSectionRows(agentCommands, p, termCols, 21, p.white),
    heading('CODEBASE & QUALITY'),
    ...renderSectionRows(qualityCommands, p, termCols, 21, p.white),
    heading('SETUP & OPTIONS'),
    ...renderSectionRows(systemOptions, p, termCols, 21, p.white),
    heading('EXAMPLES'),
    ...exampleRows,
    heading('TUI SHORTCUTS'),
    `    ${keyBar}`,
    '',
    `  ${p.muted('Tip:')} ${p.text('Run')} ${p.arg('hhr <command> --help')} ${p.muted('(e.g. run, --crawl, setup-shell) for options.')}`,
    '',
  ].join('\n');
}

function formatCommandUsage({ usage, description, subcommands = [], options = [], footer = '' }) {
  const p = makePalette(detectColorDepth(process.stdout));
  const allRows = [...subcommands, ...options];
  const colW = Math.min(28, Math.max(18, ...allRows.map(([k]) => String(k || '').length + 2)));
  if (!p.depth) {
    const lines = [`Usage: ${usage}`];
    if (description) lines.push('', description);
    if (subcommands.length) {
      lines.push('', 'Subcommands:');
      for (const [k, v] of subcommands) lines.push(`  ${k.padEnd(colW)}${v}`);
    }
    if (options.length) {
      lines.push('', 'Options:');
      for (const [k, v] of options) lines.push(`  ${k.padEnd(colW)}${v}`);
    }
    if (footer) lines.push('', footer);
    return lines.join('\n');
  }

  const termCols = Math.max(76, Number(process.stdout.columns) || 80);
  const out = ['', `  ${p.white('Usage:')}  ${formatSpecTokens(usage, p, p.brandBold)}`];
  if (description) out.push(`  ${p.muted(description)}`);
  if (subcommands.length) {
    out.push(`\n  ${p.brandBold('SUBCOMMANDS')}`);
    out.push(...renderSectionRows(subcommands, p, termCols, colW + 2, p.white));
  }
  if (options.length) {
    out.push(`\n  ${p.brandBold('OPTIONS')}`);
    out.push(...renderSectionRows(options, p, termCols, colW + 2, p.white));
  }
  if (footer) out.push(`\n  ${p.muted(footer)}`);
  out.push('');
  return out.join('\n');
}

function runUsage() {
  return formatCommandUsage({
    usage: 'hhr run "task" [options]',
    description: 'Run one autonomous agent turn headlessly and exit with evidence status.',
    options: [
      ['--json', 'Stream structured JSONL events (plan/task/tool/verify/evidence/done)'],
      ['--verbose', 'Print detailed raw event stream lines to stderr'],
      ['--cwd <dir>', 'Working directory for the run'],
      ['--provider <id>', 'Provider id (kilocode, anthropic, openai, gemini, ollama, custom…)'],
      ['--model <id>', 'Model id (default: HHR_MODEL / saved settings)'],
      ['--mode <m>', 'Agent mode: build (default), plan, review, architect'],
      ['--approval <m>', 'Tool approval policy: auto (default), readonly, none'],
      ['--timeout-ms <n>', 'Abort the run after n milliseconds'],
      ['--headless', 'Accepted for clarity; implied by run'],
      ['-h, --help', 'Show this help'],
    ],
    footer: 'Exit codes: 0 = evidence-addressed completion, 1 = otherwise.',
  });
}

function crawlUsage() {
  return formatCommandUsage({
    usage: 'hhr --crawl [url-or-query] [options]',
    description: 'Crawl pages in interactive GTK4/WebKitGTK6 GUI (default on desktop) or headless CLI.',
    options: [
      ['--gui', 'Launch interactive GTK4 crawler workbench (default with display)'],
      ['--headless, --no-gui', 'Run crawl in terminal without opening GTK4 window'],
      ['--max-pages <n>', 'Maximum pages to fetch (default: 6)'],
      ['--depth <n>', 'Maximum crawl link depth (default: 1)'],
      ['--same-origin', 'Restrict crawled links to seed origin'],
      ['--json', 'Emit JSON crawl report (implies headless)'],
      ['--dry-run', 'Resolve seeds without fetching pages'],
      ['-h, --help', 'Show this help'],
    ],
  });
}

function forgeUsage() {
  return formatCommandUsage({
    usage: 'hhr --forge "<prompt>" [options]',
    description: 'Compile a single-shot web app or interactive dashboard from a prompt.',
    options: [
      ['--gui', 'Launch interactive GTK4 Forge workbench'],
      ['--theme <mode>', 'Theme: dark (default) or light'],
      ['--out <path>', 'Output HTML path or folder (default: ./hhr-forge-out)'],
      ['--model <id>', 'Model id override'],
      ['--provider <id>', 'Provider id override'],
      ['--json', 'Emit structured JSON summary'],
      ['--dry-run', 'Preview blueprint without writing files'],
      ['-h, --help', 'Show this help'],
    ],
  });
}

function swarmUsage() {
  return formatCommandUsage({
    usage: 'hhr --swarm "<prompt>" [options]',
    description: 'Orchestrate parallel specialist agents to build a multi-section site/app.',
    options: [
      ['--gui', 'Launch interactive GTK4 Swarm workbench'],
      ['--agents <n>', 'Number of parallel specialist agents (1-12, default: 6)'],
      ['--out <path>', 'Output HTML path or folder (default: ./hhr-site)'],
      ['--model <id>', 'Model id override'],
      ['--provider <id>', 'Provider id override'],
      ['--json', 'Emit structured JSON summary'],
      ['--dry-run', 'Preview canvas without writing files'],
      ['-h, --help', 'Show this help'],
    ],
  });
}

function tradeUsage() {
  return formatCommandUsage({
    usage: 'hhr --trade [subcommand] [options]',
    description: 'Solana market scanner, wallet ledger, and strategy backtest studio.',
    subcommands: [
      ['wallet', 'Show or initialize Solana paper/live wallet state'],
      ['scan [query]', 'Scan live Solana market tokens and opportunity scores'],
      ['backtest <query>', 'Backtest momentum/mean-reversion strategies on pool OHLCV'],
      ['hub', 'Open trading hub view'],
    ],
    options: [
      ['--compact', 'Compact window layout'],
      ['--tab <name>', 'Initial view tab'],
      ['--cwd <dir>', 'Working directory'],
      ['-h, --help', 'Show this help'],
    ],
  });
}

function addAiUsage() {
  return formatCommandUsage({
    usage: 'hhr --add-ai <file-or-dir> [options]',
    description: 'Analyze a project or file and wire AI assistant capabilities directly in.',
    options: [
      ['--add-ai-tui', 'Target TUI surface integration'],
      ['--add-ai-gui', 'Target GUI surface integration'],
      ['--tag <surface>', 'Surface override: auto, tui, gui'],
      ['--provider <id>', 'Provider id override'],
      ['--model <id>', 'Model id override'],
      ['--dry-run', 'Inspect and report integration plan without editing'],
      ['--json', 'Emit JSON output'],
      ['-h, --help', 'Show this help'],
    ],
  });
}

function setupShellUsage() {
  return formatCommandUsage({
    usage: 'hhr setup-shell [options]',
    description: 'Configure ~/.zshrc, ~/.bashrc, fish config & fenced <!-- HHR_USER_SPECS --> in installed sys-prompt.md.',
    options: [
      ['--install-dir <dir>', 'Launcher bin directory (default: ~/.local/bin)'],
      ['--sys-prompt-path <file>', 'Explicit installed sys-prompt.md path to patch'],
      ['--specs <text>', 'Optional custom machine/workflow note to include in specs'],
      ['--skip-shell', 'Only patch installed sys-prompt.md specs block'],
      ['--no-ai', 'Use deterministic syntax-verified updater without AI call'],
      ['--dry-run', 'Inspect and report needed changes without writing files'],
      ['--json', 'Emit structured JSON report including agent trace'],
      ['--timeout-ms <n>', 'AI verification timeout in ms (default: 20000)'],
      ['-h, --help', 'Show this help'],
    ],
  });
}

function hhr2Usage() {
  return formatCommandUsage({
    usage: 'hhr --hhr-2 ["<goal>"] [options]   |   hhr hhr-2 ["<goal>"] [options]',
    description: 'Launch HHR-2 multi-agent DAG workflow orchestrator TUI, GTK4/WebKitGTK6 studio, or Mermaid/HTML exporter.',
    options: [
      ['--gui', 'Launch native GTK4/WebKitGTK6 HHR-2 Orchestrator Studio'],
      ['--tui, --headless', 'Force interactive TUI cockpit or non-TTY snapshot frame'],
      ['--blueprint <id>', 'Team blueprint or preset: auto, full-stack-team, bug-hunter-swarm, security-audit-team, overnight-prd-loop (--preset alias)'],
      ['--concurrency <n>', 'Parallel workers per wave (--workers alias, 1-8, default: 2)'],
      ['--live', 'Execute real agent turns/verify commands per DAG wave (default: SIM preview)'],
      ['--cwd <dir>', 'Target workspace directory'],
      ['--provider <id>', 'Provider override for --live agent steps'],
      ['--model <id>', 'Model override for --live agent steps'],
      ['--out <path>', 'Export standalone interactive HTML dashboard (default: ./hhr2-dashboard.html)'],
      ['--mermaid', 'Print Mermaid flowchart LR DAG diagram and exit'],
      ['--dry-run', 'Compile DAG waves, PageRank hotspots, and file locks without executing'],
      ['--json', 'Run orchestration and emit structured JSON snapshot'],
      ['--selftest', 'Verify HHR-2 HTML DOM hooks and DAG metrics cleanly'],
      ['-h, --help', 'Show this help'],
    ],
  });
}

function flowUsage() {
  return formatCommandUsage({
    usage: 'hhr --flow ["<goal>"] [options]   |   hhr flow ["<goal>"] [options]',
    description: 'Compose, visualize, and execute multi-stage AI workflow DAG pipelines with quality gates, TUI cockpit, and SVG/Mermaid GUI.',
    options: [
      ['--preset <id|auto>', 'Preset: auto, bugfix, feature, refactor, review, security-audit, perf-profile, ...'],
      ['--compose <a,b>', 'Chain multiple workflow presets cleanly across wave boundaries (e.g. feature,review)'],
      ['--steps-file <json>', 'Load custom workflow DAG steps from JSON file'],
      ['--workers <n>', 'Parallel worker concurrency slots (1-8, default: 2)'],
      ['--gates <list>', 'Comma-separated gate checks (files-exist,json-valid,no-conflict-markers)'],
      ['--live', 'Execute DAG steps via headless AI turns'],
      ['--dry-run', 'Run deterministic pipeline simulation cleanly'],
      ['--tui', 'Interactive keyboard & SGR-mouse 3-panel TUI orchestrator'],
      ['--snapshot', 'Print fixed-geometry TUI cockpit frame and exit'],
      ['--gui', 'Launch interactive GTK4/WebKitGTK6 Flow DAG Visualizer'],
      ['--export <file>', 'Export interactive HTML (.html), Mermaid (.mmd), or Markdown (.md) report'],
      ['--mermaid', 'Print Mermaid flowchart LR and exit'],
      ['--json', 'Emit structured DAG metrics, waves, steps, events & Mermaid JSON'],
      ['-h, --help', 'Show this help'],
    ],
  });
}

module.exports = {
  detectColorDepth,
  makePalette,
  formatCommandUsage,
  printMainUsage,
  runUsage,
  crawlUsage,
  forgeUsage,
  swarmUsage,
  hhr2Usage,
  flowUsage,
  tradeUsage,
  addAiUsage,
  setupShellUsage,
};
