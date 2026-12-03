# Providers & Configuration

Reference for HHR's multi-provider registry, configuration file (`~/.hhr/config.json`), permissions, lifecycle hooks, `.gitignore` filtering, and environment variables.

---

## 1. Configuration File (`~/.hhr/config.json`)

`src/settings.js` stores user configuration in `~/.hhr/config.json` (respecting `$HOME`, written atomically with `0700` directory and `0600` file permissions).

### Full Schema & Defaults (`DEFAULTS` in `src/settings.js`)

| Key | Default | Allowed Values / Notes |
| :--- | :--- | :--- |
| `provider` | `HHR_PROVIDER` or `'kilocode'` | Any built-in provider id, `local`, or key in `customProviders`. |
| `model` | `HHR_MODEL` or `'kilo-auto/free'` | Default model id (or `provider:model`). |
| `mode` | `'build'` | `'build' \| 'plan' \| 'review' \| 'architect'` |
| `grounding` | `'strict'` | `'strict' \| 'standard' \| 'off'` |
| `thinkingLevel` | `'hyper'` | `'fast' \| 'balanced' \| 'deep' \| 'hyper'` |
| `showThinking` | `true` | Boolean — expand/show reasoning blocks. |
| `permissionMode` | `'auto'` | `'auto' \| 'confirm-before-send'` (runtime also supports session-only `'full-access'`). |
| `confirmDestructive` | `true` | Boolean — keeps approval gate on destructive tools. |
| `workflowAutonomy` | `'ask'` | `'ask' \| 'auto'` |
| `maxToolRounds` | `0` | Non-negative integer (`0` = uncapped unless `HHR_MAX_TOOL_ROUNDS` is set). |
| `maxToolCalls` | `0` | Non-negative integer (`0` = uncapped unless `HHR_MAX_TOOL_CALLS` is set). |
| `animations` | `'on'` | `'on' \| 'reduced' \| 'off'` |
| `progressStyle` | `'auto'` | `'auto' \| 'bar' \| 'spinner'` |
| `theme` | `'obsidian'` | `'obsidian'` |
| `onboarded` | `false` | Set `true` after first-run onboarding screen is dismissed. |
| `skippedVersion` | `''` | Version string skipped in update prompt. |
| `customProviders` | `{}` | Map of user-defined OpenAI/Anthropic-compatible providers. |
| `providerKeys` | `{}` | Map of `providerId -> apiKey` stored at mode `0600`. |
| `hooks` | `{ beforeTool: [], afterTool: [], afterVerify: [] }` | Tool lifecycle shell commands (`{ match, command }`). |

---

## 2. Built-In Providers (`src/providers.js`)

HHR ships with **10 built-in providers** supporting two wire protocols: `openai-chat-completions` and native `anthropic-messages` (with streaming `tool_use` and thinking deltas).

| Provider ID | Label | Protocol | Default Base URL | Default Model | API Key Env Vars |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `kilocode` | Kilo Code | `openai-chat-completions` | `https://ai-gateway.kilo.ai/api/v1` | `kilo-auto/free` | `HHR_KILOCODE_API_KEY`, `KILOCODE_API_KEY`, `KILO_API_KEY` |
| `anthropic` | Anthropic | `anthropic-messages` | `https://api.anthropic.com/v1` | `claude-sonnet-4-20250514` | `ANTHROPIC_API_KEY`, `HHR_ANTHROPIC_API_KEY` |
| `openai` | OpenAI | `openai-chat-completions` | `https://api.openai.com/v1` | `gpt-4.1` | `OPENAI_API_KEY`, `HHR_OPENAI_API_KEY` |
| `gemini` | Google Gemini | `openai-chat-completions` | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-pro` | `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `HHR_GEMINI_API_KEY` |
| `openrouter` | OpenRouter | `openai-chat-completions` | `https://openrouter.ai/api/v1` | `anthropic/claude-sonnet-4` | `OPENROUTER_API_KEY`, `HHR_OPENROUTER_API_KEY` |
| `deepseek` | DeepSeek | `openai-chat-completions` | `https://api.deepseek.com/v1` | `deepseek-chat` | `DEEPSEEK_API_KEY`, `HHR_DEEPSEEK_API_KEY` |
| `groq` | Groq | `openai-chat-completions` | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` | `GROQ_API_KEY`, `HHR_GROQ_API_KEY` |
| `ollama` | Ollama (Local) | `openai-chat-completions` | `${OLLAMA_HOST}/v1` or `http://localhost:11434/v1` | `qwen2.5-coder:14b` | `OLLAMA_API_KEY` (optional) |
| `lmstudio` | LM Studio (Local) | `openai-chat-completions` | `http://localhost:1234/v1` | `local-model` | `LMSTUDIO_API_KEY` (optional) |
| `dxn1kaggle` | DXN1 Kaggle (Gemma 4 E4B Q4) | `openai-chat-completions` | `https://dxn1kaggle.local/v1` (resolved dynamically via `~/.hhr/dxn1kaggle.json`) | `google/gemma-4-E4B-it-Q4_K_M` | `DXN1_KILOCODE`/`DXN1_KAGGLE_API_KEY` / auto-scraped kernel token |

### Managing Providers in the TUI & CLI

```text
/provider                                          # Open interactive TUI manager (t=test, k=key, m=model, d=delete, a=add)
/provider use <id>                                 # Switch active provider
/provider add <id> <baseUrl> [apiKey] [openai|anthropic]
/provider key <id> <key>                           # Store key in ~/.hhr/config.json (0600)
/provider test [id]                                # Live /models connectivity test
/provider remove <id>                              # Remove custom provider
```

- **Per-request routing**: Prefix any model with `provider:model` (e.g., `/model anthropic:claude-opus-4-20250514` or `hhr run "..." --model openai:gpt-4.1`).
- **Custom Upstreams (`UPSTREAMS`)**: Set `UPSTREAMS` and `UPSTREAMS_API_KEY` to expose `local:<model>` entries in the command palette (`localProviderModels` in `src/palette.js`).
- **Plug-and-Play Kaggle GPU (`dxn1kaggle`)**: `src/dxn1kaggle.js` detects the logged-in `kaggle` CLI, attaches to or pushes `dxai-hermes-3-8b-t4x2-server` (`src/dxn1kaggle-server.py`) on 2× T4 GPUs, scrapes `ENDPOINT=` and `TOKEN=`, and persists state to `~/.hhr/dxn1kaggle.json` (seeding from `~/modal_ai/config.json` if present).

---

## 3. Failover, Watchdogs & Adaptive Router

### Streaming Watchdogs & Pre-First-Byte Failover (`src/gateway.js`)
- **Idle watchdog (`HHR_STREAM_IDLE_TIMEOUT_MS`, default `45000` ms)**: Reset on every upstream byte, including SSE keepalive comment frames (`: ping`).
- **Absolute stream cap (`HHR_STREAM_TOTAL_TIMEOUT_MS`, default `900000` ms / 15 min)**: Reaps indefinitely hung streams.
- **Retry & Failover**: Before the first byte is delivered, HTTP `429`/`5xx`, network errors, and watchdog timeouts retry with backoff (`HHR_FAILOVER_RETRY_DELAYS_MS`, default `500,1500` ms; honors `Retry-After` capped by `HHR_FAILOVER_RETRY_AFTER_CAP_MS`, default `10000` ms) and then fail over across candidate models (`HHR_MODELS`). Failover never occurs mid-stream once bytes have been delivered.

### Telemetry Router (`src/router.js`)
- `createRouter({ routes, dataDir })` maps task kinds (`explore`, `codegen`, `architecture`, `verify`) to tiers (`DXN1-base`, `DXN1-pro`, `DXN1-ultra`, `DXN1-MAX`; default `DXN1-base`).
- Persists measured `{ requests, successes, failures, totalLatencyMs, maxLatencyMs }` atomically to `<dataDir>/router.json`.

---

## 4. Permissions & Granular Capabilities (`src/permissions.js`)

HHR separates **prompt/tool approval modes** from **per-capability toggles**:

| Mode ID | Behavior |
| :--- | :--- |
| `auto` | Send prompts immediately; read tools auto-allow, mutating/shell/network tools ask before running (unless granular grants allow). |
| `confirm-before-send` | Review every prompt before sending; mutating/shell/network tools ask. |
| `full-access` | Run file edits and shell commands without approval until this HHR run ends (`--god` or `HHR_GOD=1` also enables god mode). |

**Granular Capabilities (`resolveCapability`):**
- `read` — **locked always allow** (view files, search, read context)
- `write` — create and edit files
- `shell` — run shell commands
- `network` — fetch URLs, package installs
- `destructive` — deletes, force ops, rollbacks (stays approval-gated by default even when granular mode narrows `full-access`)

---

## 5. Lifecycle Hooks & `.gitignore` Filtering

- **Hooks (`src/hooks.js`)**: Configured in `~/.hhr/config.json` under `hooks.{beforeTool, afterTool, afterVerify}` as arrays of `{ match, command }` where `match` is an exact tool name or `'*'`.
  - Runs via `spawn(..., { shell: true })` in its own POSIX process group with a 5s timeout (`killTree` on timeout).
  - Receives `HHR_HOOK_ARGS_JSON` (capped at 32 KiB, safely truncated into `{ truncated, length, preview }` JSON if larger).
  - A non-zero exit on `beforeTool` denies the tool; failures on `afterTool`/`afterVerify` log a dim notice without breaking execution.
- **Ignore Rules (`src/ignorefile.js`)**: Read-only discovery tools (`list_files`, `search_files`, `find_files`) compile `.gitignore` from the repo root and nested directories up to depth 3 (supporting comments `#`, negation `!`, trailing `/`, anchored vs basename patterns, `[...]` classes, and `**`), while skipping `.git` and `node_modules`.

---

## 6. Environment Variables

### Provider & Model Selection
| Variable | Purpose |
| :--- | :--- |
| `HHR_PROVIDER` | Default provider id (default `kilocode`). |
| `HHR_MODEL` | Default model id (default `kilo-auto/free`). |
| `HHR_MODELS` | Comma-separated fallback model chain for failover and palette listing. |
| `UPSTREAMS` / `UPSTREAMS_API_KEY` | Custom OpenAI-compatible local/remote upstream endpoints and API key. |
| `OLLAMA_HOST` | Custom Ollama base host (default `http://localhost:11434`). |
| `HHR_KILOCODE_API_KEY`, `KILOCODE_API_KEY`, `KILO_API_KEY` | Kilo Code API key lookup order. |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, `GROQ_API_KEY` | Provider credentials (each also checks `HHR_<NAME>_API_KEY`). |

### Reasoning, Grounding & Agent Limits
| Variable | Purpose |
| :--- | :--- |
| `HHR_THINKING_LEVEL` | Default reasoning level (`fast` \| `balanced` \| `deep` \| `hyper`). |
| `HHR_STRICT_GROUNDING` | Set to `0` to disable post-response claim auditing (enabled by default). |
| `HHR_DEEP_CRITIQUE` | Set to `1` to enable deep pre-final critique pass. |
| `HHR_AUTO_TIER` | Set to `1` to enable automatic tier routing (`src/autosel.js`). |
| `HHR_MAX_TOOL_ROUNDS` | Optional integer cap on tool rounds per turn (uncapped by default). |
| `HHR_MAX_TOOL_CALLS` | Optional integer cap on total tool calls per turn (uncapped by default). |
| `HHR_TOOL_PARALLEL_CAP` | Override parallel read-only tool concurrency limit. |
| `HHR_HOURLY_REQ_CAP` | Override rolling hourly request budget in `src/workflow-guard.js` (default `200`). |
| `HHR_MAX_OUTPUT_TOKENS` | Override max completion tokens sent to model gateways. |
| `HHR_COMPACT_BUDGET_BYTES` | Compaction budget threshold in KiB (default `256` KiB). |
| `HHR_COMPACT_CLEAR_AT` / `HHR_COMPACT_SUMMARIZE_AT` | Fractional thresholds for clearing (`0.70`) and summarization (`0.85`). |

### Safety, Search, Storage & UI
| Variable | Purpose |
| :--- | :--- |
| `HHR_GOD` | Set to `1` to run with god-mode permission bypass. |
| `HHR_HEADLESS_APPROVAL` | Default approval behavior in headless mode. |
| `HHR_NO_NETWORK` | Set to `1` to block outbound web search / fetch / crawl requests. |
| `SEARXNG_URL`, `TAVILY_API_KEY`, `BRAVE_API_KEY` | Optional web search backends (fallback is DuckDuckGo HTML + open JSON APIs). |
| `HHR_TX_DATA_DIR` | Override backup directory for atomic multi-file transactions (default `~/.hhr`). |
| `HHR_CRAWL_DIR` | Override crawl report archive directory (default `~/.local/share/hhr-ai/crawls`). |
| `HHR_SOLANA_RPC` | Custom Solana JSON-RPC URL for `hhr --trade`. |
| `HHR_CONFIG_PATH`, `HHR_HISTORY_PATH`, `HHR_HOME`, `HHR_REPO_DIR` | Path overrides for tests and custom installs. |
| `NO_COLOR`, `HHR_NO_COLOR` | Disable ANSI styling. |
| `HHR_ASCII`, `HHR_NO_GLYPHS` | Use pure ASCII box-drawing (`+-|`) and spinner characters. |
| `COLORTERM` | Set `truecolor` / `24bit` for 24-bit RGB output. |
| `HHR_MOUSE_MOVE` | Control terminal mouse motion tracking. |
| `HHR_DEBUG` | Print startup/first-frame diagnostic timings. |
| `HHR_GITHUB_REPO`, `HHR_GITHUB_BRANCH`, `HHR_INSTALL_BASE_URL`, `HHR_FAKE_REMOTE` | Updater source overrides and offline/mock remote testing. |
| `HHR_INSTALL_SPECS`, `HHR_INSTALL_NO_AI` | Non-interactive overrides for `hhr setup-shell`. |
| `CXX` | C++ compiler override for `gui/native/build.js`, `hack/native/build.js`, `trade/native/build.js`. |
