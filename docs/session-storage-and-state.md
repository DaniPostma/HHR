# Session Storage, State & Persistence

Reference for HHR's on-disk persistence stores, retention limits, atomic write guarantees, session exports, and self-updater state.

---

## 1. Atomic Write & Sanitization Guarantees

Every persistence module in HHR follows two strict invariants:
1. **Atomic temp-file + `renameSync`**: Writes to a sibling temporary file (`.tmp.<pid>` or random hex suffix) and atomically renames into place so crashes or concurrent readers never observe partial JSON.
2. **Best-effort non-fatal I/O & control-byte stripping**: Corrupted/missing files fall back cleanly instead of crashing startup; persisted text strips ANSI CSI/OSC sequences and C0/C1 control bytes (`cleanString`).

---

## 2. Store Inventory

### User Configuration (`src/settings.js`)
- **Path**: `~/.hhr/config.json` (dir mode `0700`, file mode `0600`).
- **Stores**: `model`, `provider`, `mode`, `grounding`, `thinkingLevel`, `showThinking`, `permissionMode`, `confirmDestructive`, `workflowAutonomy`, `maxToolRounds`, `maxToolCalls`, `animations`, `progressStyle`, `theme`, `onboarded`, `skippedVersion`, `customProviders`, `providerKeys`, `hooks`.

### Interactive TUI Sessions, Checkpoints, TaskGraphs & Evidence (`src/session_store.js`)
Persisted under `~/.hhr-ai/` with debounced saves (`350ms` sessions, `400ms` checkpoints):

| Record Type | Max Count | Max File / Record Cap | Notes |
| :--- | :--- | :--- | :--- |
| Sessions | `100` (`MAX_SESSIONS`) | `8 MiB` file, `160` msgs/session, `48 KiB`/msg text, `32 KiB`/thinking | Preserves role (`user`, `assistant`, `system`, `tool`, `activity`), thinking blocks, tool status/summary, and branch forks (`MANAGED_FORK_LIMIT = 25`, `30s` TTL). |
| Workflow Checkpoints | `25` (`MAX_CHECKPOINTS`) | `4 MiB` file, `512 KiB`/entry | Synced by `src/workflow.js` on every step state transition (`pending -> active -> done | failed | skipped`, plus `paused`). |
| TaskGraphs | `50` (`MAX_TASKGRAPHS`) | `4 MiB` file, `512 KiB`/entry | Serialized `src/taskgraph.js` DAG state (`toJSON` / `load`). |
| Evidence Records | `200` (`MAX_EVIDENCE`) | `4 MiB` file, `512 KiB`/entry | Recorded file mutations & verification checks (`src/evidence.js` caps live lists at `500` entries each). |

### Workspace Bookmarks & Macros (`src/commands/extra-commands.js`, `src/workflows/macro-recorder.js`)
- **`~/.hhr-ai/bookmarks.json`**: Named workspace path bookmarks managed via `/bookmarks` (`/bm`).
- **`~/.hhr-ai/macros.json`**: Parameterized `;;`-chained slash-command macros (`{{param}}`) managed via `/macro`.

### Headless Run History (`src/cli/run-history.js`)
- **Path**: `~/.hhr/run-history.json` (or `$HHR_HOME/run-history.json`).
- **Caps**: Up to `24` workspaces (`MAX_WORKSPACES`), `16` messages per workspace (`MAX_MESSAGES_PER_CWD`), `12,000` chars per entry (`MAX_ENTRY_CHARS`).

### Project Memory & Repo Instructions (`src/memory.js`)
- **Per-project memory**: Caps at `50` entries (`MAX_ENTRIES`), `4 KiB`/text, across three kinds: `architecture`, `failure`, `solution` (`RECALL_LIMIT = 20`).
- **Repo instructions (`loadRepoInstructions`)**: Reads first existing file among `AGENTS.md`, `CLAUDE.md`, `.hhr/rules.md` (8 KiB clip) + `package.json#hhr` `{ instructions, style, constraints }` (2 KiB clip each), cached per project root with stat signature invalidation.

### Cross-Session Episodic Brain (`src/episodic-brain.js`)
- **Path**: `~/.hhr/brain.json`.
- **Caps**: `500` solved episodes (symptom + fix + project with deterministic SHA-1 IDs), `500` negative failure constraints (`blacklistFailure`), `styleProfiles`, and `300` post-mortems.

### Atomic File Transaction Journal (`src/tx.js`, `src/multiapply.js`)
- **Journal dir**: `~/.hhr/tx/<txId>.json` + `idempotency-keys.json`.
- **Backups dir**: `<txDataDir>/backups/<txId>/<seq>-<basename>` (`HHR_TX_DATA_DIR`, default `~/.hhr`).
- **Limits**: `MAX_OPS = 1000` per `tx.js` transaction; `MAX_EDITS = 50` and `MAX_FILE_BYTES = 256 KiB` per `apply_multi` call.

### Trade, Crawler & Kaggle State
- `~/.hhr/trade-wallet.json` (`0600`), `~/.hhr/trade-config.json`, `~/.hhr/trade-paper-state.json` (default `15.0` starting SOL).
- `~/.hhr/dxn1kaggle.json` (`0600`) + staging kernel directory `~/.hhr/dxn1kaggle-kernel/`.
- `~/.local/share/hhr-ai/crawls/<slug>/report.md` (or `$HHR_CRAWL_DIR/<slug>/`).
- `~/.hhr/last-crash.log` — uncaught exceptions / unhandled rejections captured by `src/index.js`.

---

## 3. Deterministic Session Exporter (`src/exporter.js`)

`exportSession(session, format)` powers `/export [md|json|filename]`:
- **Pure & Deterministic**: Zero timers, I/O, or ambient state; strips ANSI/control characters before writing.
- **Markdown (`md`)**: Renders `# <title>`, `## You` / `## hhr` sections, `⎿ <tool> · <status> · <duration>` blocks with dynamically sized backtick fences (and `diff` syntax when `diffLines` exist), plus evidence summary.
- **JSON (`json`)**: Full structured object including `messages`, `usage`, `evidence`, and `workflow`.
