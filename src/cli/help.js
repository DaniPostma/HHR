'use strict';

function printMainUsage() {
  return [
    'Usage: hhr [options]',
    '       hhr run "task" [options]',
    '       hhr <subcommand> [options]',
    '',
    'Options:',
    '  -v, --version       Print version and exit',
    '  --gui [mode]        Launch Desktop GUI (native GTK4 C++ addon default, or tk|compact|selftest)',
    '  --hack [mode]       Launch HHR Hack Workbench GUI (native GTK4 C++ addon, compact|selftest)',
    '  -u, --update        Update HHR install atomically before starting TUI',
    '  --check-update      Check upstream/local manifest status and exit',
    '  -h, --help          Print usage and exit',
    '',
    'Subcommands:',
    '  run "task"          One non-interactive run (--json, --provider <id>, --model <id>, --mode <m>)',
    '  audit [--json]      Run workspace security, dependency graph, and git diff risk audit',
    '  skills [--json]     List available built-in and local dynamic skills',
    '  sessions [--json]   List saved workspace conversation sessions',
    '  search <query>      Run web search via configured or open JSON APIs (--json, --max <n>)',
    '  todos [TAG]         Scan workspace TODO/FIXME/HACK annotations (--json)',
    '  budget [--json]     Analyze code/size budget and oversized files',
    '  licenses [--json]   Audit package & node_modules SPDX licenses',
    '  dead-exports        Find externally unreferenced JS exports (--json)',
    '  bugswatter          Scan codebase, run smoke tests, and write BUGSWATTER.md',
    '  providers           List built-in & custom providers with auth status and endpoints',
    '  doctor              Print environment, provider, grounding, and workspace diagnostics',
    '  diag [--fast]       Run full engine/require health diagnostics (--json)',
    '  index [--json]      Build structural symbol index for current workspace',
  ].join('\n');
}

function runUsage() {
  return [
    'Usage: hhr run "task" [options]',
    '',
    'Options:',
    '  --json            Stream structured JSONL events (plan/task/tool/verify/evidence/done) to stdout',
    '  --cwd <dir>       Working directory for the run',
    '  --provider <id>   Provider id (kilocode, anthropic, openai, gemini, ollama, custom…)',
    '  --model <id>      Model id (default: HHR_MODEL / settings)',
    '  --mode <m>        Agent mode: build (default), plan, review, architect',
    '  --approval <m>    Tool approval policy: auto (default), readonly, none',
    '  --timeout-ms <n>  Abort the run after n milliseconds',
    '  --headless        Accepted for clarity; implied by run',
    '  -h, --help        Show this help',
    '',
    'Exit codes: 0 = evidence-addressed completion, 1 = otherwise.',
  ].join('\n');
}

module.exports = { printMainUsage, runUsage };
