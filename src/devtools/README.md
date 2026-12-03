# HHR DevTools (`src/devtools/`)

Zero-dependency static analysis, security auditing, runtime diagnostics, and benchmarking modules shared across the TUI slash commands (`src/commands/`), CLI subcommands (`src/cli/`), and agent tool definitions (`src/tools/definitions.js`).

## Modules

- `index.js` — `DEVTOOLS_CATALOG` (`listDevtools`, `loadDevtool`) indexing 12 core analyzers (`ports`, `deps`, `security`, `diff-risk`, `complexity`, `smells`, `ast`, `xref`, `todos`, `budget`, `licenses`, `dead-exports`).
- `port-inspector.js` — TCP socket inspection (`/proc/net/tcp` / `ss`) and port probing (`/ports`, `check_ports`).
- `dep-audit.js` — Package manifest & JS/TS import-cycle/missing-import checker (`/deps`, `inspect_deps`).
- `security-scanner.js` — Static vulnerability & masked secret scanner (`/audit-sec`, `security_scan`, `hhr audit`).
- `diff-risk.js` — Git diff blast-radius & risk scoring (`/risk`, `assess_diff_risk`, `hhr audit`).
- `complexity-radar.js` — LoC, comment density, cyclomatic branches & nesting hotspots (`/metrics`, `/complexity`, `analyze_complexity`).
- `code-smells.js` — Empty catches, deep nesting, param bloat & oversized files (`/smells`, `scan_code_smells`).
- `ast-queries.js` — Function call-graph edges, fan-in/fan-out hubs & dead helper detection (`/callgraph`, `analyze_call_graph`).
- `symbol-xref.js` — Cross-file identifier definition & reference lookup (`/refs`, `symbol_refs`).
- `todo-tracker.js` — `TODO` / `FIXME` / `HACK` / `XXX` / `BUG` / `NOTE` scanner (`/todos`, `hhr todos`).
- `bundle-budget.js` — File count/byte/line-budget report (`/budget`, `hhr budget`).
- `license-audit.js` — `package.json` & `node_modules` SPDX license audit (`/licenses`, `hhr licenses`).
- `dead-exports.js` — Unreferenced `module.exports` detector (`/dead-exports`, `hhr dead-exports`).
- `env-doctor.js` — Toolchain presence, masked `.env*` audit & `process.env` references (`/env`, `inspect_env`).
- `http-probe.js` — Read-only HTTP(S) `GET`/`HEAD` latency & header probe (`/probe`, `http_probe`).
- `git-insights.js` — Commit velocity, contributor stats & hot-file churn (`/churn`, `/gitlog`, `git_insights`).
- `log-analyzer.js` — Error clustering & stack-frame frequency analysis (`/logs`, `analyze_logs`).
- `test-mapper.js` — Source-to-test import mapping & coverage % (`/tests`, `/untested`, `map_tests`).
- `test-watcher.js` — Test/check snapshot runner with timing delta (`/watch`).
- `schema-sniffer.js` — Recursive schema inference for JSON/JSONL/CSV/TSV (`/schema`, `inspect_json_schema`).
- `perf-bench.js` — 5-iteration CLI microbenchmark reporting min/mean/p50/p95/p99 (`/microbench`).
- `release-checklist.js` — Version, `manifest.json`, git clean, test entry & changelog check (`/release`, `release_check`).

See [DevTools & Code Intelligence](../../docs/devtools-and-intelligence.md).
