# CLI & Commands

## CLI Entrypoint

```bash
hhr [options]
hhr run "task" [options]
hhr <subcommand> [options]
```

### Main Options

| Flag | Description |
| :--- | :--- |
| `-v, --version` | Print version and exit |
| `--gui [mode]` | Launch Desktop GUI (native GTK4 C++ addon default, or `tk`, `compact`, `selftest`) |
| `--hack [mode]` | Launch Hack Workbench GUI (`compact`, `selftest`) |
| `--crawl [target]` | Run multi-host web crawler and synthesize a markdown report |
| `-u, --update` | Atomically update the HHR install before starting TUI |
| `--check-update` | Check local/upstream manifest fingerprint status |
| `-h, --help` | Print usage and exit |

### Headless Execution (`hhr run`)

```bash
hhr run "fix failing auth tests" \
  --provider anthropic \
  --model claude-sonnet-4-5 \
  --mode build \
  --approval auto \
  --json
```

| Flag | Description |
| :--- | :--- |
| `--json` | Stream structured JSONL events (`plan`, `task`, `tool`, `verify`, `evidence`, `done`) to stdout |
| `--cwd <dir>` | Working directory for the run |
| `--provider <id>` | Provider id (`kilocode`, `anthropic`, `openai`, `gemini`, `ollama`, or custom) |
| `--model <id>` | Model id (defaults to `HHR_MODEL` or saved settings) |
| `--mode <m>` | `build` (default), `plan`, `review`, or `architect` |
| `--approval <m>` | `auto` (default), `readonly`, or `none` |
| `--timeout-ms <n>` | Abort run after `n` milliseconds |

Exit code is `0` on evidence-addressed completion, `1` otherwise.

### Crawler (`hhr --crawl`)

```bash
# Live WebKitGTK GUI crawl + report viewer with follow-up Q&A
hhr --crawl --gui "quantum computing"

# Headless crawl with JSON output
hhr --crawl "rust async runtimes" --max-pages 10 --depth 2 --json
```

| Flag | Description |
| :--- | :--- |
| `--gui` | Open native WebKitGTK6 window with live overlay and compiled report view |
| `--max-pages <n>` | Max pages to crawl (default: `6`) |
| `--depth <n>` / `--max-depth <n>` | Link traversal depth (default: `1`) |
| `--same-origin` | Restrict traversal to the starting origin |
| `--json` | Output structured JSON |
| `--dry-run` | Resolve seeds without fetching pages |
| `--selftest` | Run crawler HTML/overlay self-test |

Reports are archived under `~/.local/share/hhr-ai/crawls/<slug>/report.md`.

### Workspace Subcommands

| Command | Description |
| :--- | :--- |
| `hhr audit [--json]` | Security scan, dependency graph, and git diff risk audit |
| `hhr bugswatter` | Scan codebase hotspots, run smoke tests, write `BUGSWATTER.md` |
| `hhr providers` | List built-in and custom providers with auth status and endpoints |
| `hhr doctor` | Print environment, provider, grounding, and workspace diagnostics |
| `hhr diag [--fast] [--json]` | Full engine and module require health check |
| `hhr index [--json]` | Build structural symbol index for the current workspace |
| `hhr skills [--json]` | List built-in (34) and local dynamic skills |
| `hhr sessions [--json]` | List saved conversation sessions |
| `hhr search <query>` | Web search (`--json`, `--max <n>`) |
| `hhr todos [TAG]` | Scan `TODO` / `FIXME` / `HACK` annotations (`--json`) |
| `hhr budget [--json]` | Code size budget and oversized file report |
| `hhr licenses [--json]` | SPDX license audit across `node_modules` |
| `hhr dead-exports` | Find externally unreferenced JS exports (`--json`) |

---

## TUI Keybindings

| Key | Action |
| :--- | :--- |
| `/` | Open scrollable slash command menu (`↑/↓`, wheel, `PageUp`/`PageDown`, `Tab` complete) |
| `@` | Fuzzy `@file` / `@dir` mention autocomplete (inlines content into prompt) |
| `Ctrl+R` | Incremental search over session prompt history |
| `Ctrl+Z` / `Ctrl+X` | Pause / resume active workflow |
| `Esc` | Interrupt active generation or dismiss modal/popup |
| `1`–`4` (or `y`/`a`/`n`) | Respond to permission approval cards (`Tab` to amend with a note) |

## Slash Commands

- **Workflow & Modes**: `/workflow`, `/wf`, `/plan`, `/graph`, `/waves`, `/resume`, `/presets`, `/mode [build|plan|review|architect]`
- **Providers & Safety**: `/provider`, `/models`, `/model`, `/permissions`, `/grounding [strict|standard|off]`, `/think`, `/think-trace`
- **Code & Audit**: `/bugswatter`, `/quickfix`, `/find`, `/tree`, `/grep`, `/refs`, `/callgraph`, `/smells`, `/audit-sec`, `/risk`, `/schema`
- **Git & Rollback**: `/git`, `/gitlog`, `/branches`, `/diff`, `/stash`, `/undo`, `/rewind`, `/rollback`, `/evidence`, `/timeline`
- **Sessions & Context**: `/sessions`, `/new`, `/rename`, `/close`, `/context`, `/compact`, `/export`, `/copy`, `/history`, `/bookmarks`, `/bm`
- **Diagnostics & Ops**: `/doctor`, `/health`, `/status`, `/cost`, `/bench`, `/microbench`, `/metrics`, `/ports`, `/deps`, `/env`, `/probe`, `/logs`, `/tests`, `/untested`, `/watch`, `/release`
