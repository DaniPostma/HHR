# Gateway, Streaming & Model Routing

Deep reference for HHR's outbound LLM transport (`src/gateway.js`), modular gateway helpers (`src/gateway/`), adaptive tier routing (`src/router.js`, `src/autosel.js`), token telemetry (`src/cost.js`), and plug-and-play Kaggle 2× T4 inference (`src/dxn1kaggle.js`).

---

## 1. Gateway Modules (`src/gateway/` + `src/gateway.js`)

| File | Key Exports | Responsibility |
| :--- | :--- | :--- |
| `src/gateway/headers.js` | `headerValue`, `parseCapacityHeaders`, `noteCapacity`, `lastCapacity`, `parseRetryAfterMs` | Reads `x-gateway-remaining` / `x-ratelimit-remaining-requests`, `x-gateway-limit`, `x-gateway-reset`, and parses HTTP `Retry-After` (seconds or HTTP-date) capped at `10,000` ms (`HHR_FAILOVER_RETRY_AFTER_CAP_MS`). |
| `src/gateway/sse-parser.js` | `extractDelta`, `createSseParser`, `sseErrorDetail` | Incremental `\r\n\r\n` SSE frame parser handling `data:` prefixes, `[DONE]`, text delta extraction, error payloads, and `1 MiB` oversized-event guard. |
| `src/gateway/message-normalizer.js` | `safeJsonParseObject`, `extractResponseText`, `extractMessageThinking`, `responseToolCalls`, `usageCount`, `normalizeUsage` | Unifies Anthropic Messages (`content[]` with `text`, `thinking`, `tool_use`) and OpenAI Chat Completions (`choices[0].message`/`delta`, `reasoning_content`, `tool_calls`), plus token/cache/speculative prediction metrics. |
| `src/gateway/error-messages.js` | `requestFailureMessage`, `networkFailureMessage` | Maps HTTP `401`/`403`/`404`/`429`/`5xx` and DNS/socket failures (`ENOTFOUND`, `ECONNREFUSED`, `ETIMEDOUT`, etc.) to actionable recovery hints. |
| `src/gateway.js` | `ask`, `configuredModels`, `listUpstreams`, `modelMetadata`, `providerDisplayName`, `testProviderConnection` | Coordinates provider resolution, Anthropic/OpenAI protocol payloads, watchdogs, retries, pre-first-byte failover, and capacity tracking. |

### Streaming Watchdogs & Failover State Machine (`src/gateway.js`)
- **Idle Watchdog (`HHR_STREAM_IDLE_TIMEOUT_MS`, default `45,000` ms)**: Armed before headers/body and reset on every received upstream byte (including SSE `: ping` keepalives), allowing long generations to stream indefinitely as long as bytes keep arriving.
- **Total Stream Cap (`HHR_STREAM_TOTAL_TIMEOUT_MS`, default `900,000` ms / 15 min)**: Hard backstop against infinite keepalive stalls.
- **Pre-First-Byte Retry & Failover**:
  - Retry schedule (`HHR_FAILOVER_RETRY_DELAYS_MS`, default `[500, 1500]` ms -> `FAILOVER_MAX_ATTEMPTS = 3`).
  - Honors upstream `Retry-After` up to `RETRY_AFTER_CAP_MS` (`10,000` ms).
  - Once the **first byte** is delivered to the consumer, failover is disabled so partial outputs are never spliced across models.
- **Max Response Size**: `MAX_RESPONSE_CHARS = 5 * 1024 * 1024` (`5 MiB`); stream diagnostic capture is bounded to `4,096` chars.

---

## 2. Normalized Token & Prediction Telemetry (`src/gateway/message-normalizer.js`, `src/cost.js`)

`normalizeUsage(usage)` normalizes heterogeneous upstream usage objects into:
- `inputTokens` (`prompt_tokens` / `input_tokens`)
- `outputTokens` (`completion_tokens` / `output_tokens`)
- `cacheReadTokens` (`cache_hit_tokens`, `cache_read_tokens`, `cache_read_input_tokens`, `prompt_tokens_details.cached_tokens`)
- `predictedTokens` (`accepted_prediction_tokens`, `predicted_tokens`, `speculative_tokens`)
- `rejectedPredictedTokens` (`rejected_prediction_tokens`)
- `predictionPercent` (computed when both accepted and rejected counts are present)

`src/cost.js` (`sessionCost(usage)`, `renderCostReport(data, width, opts)`) renders the `/cost` overlay deterministically from `input + output + cacheRead`, using a ruled mono table at widths `>= 46` and compact single-line records below `46` (or `HHR_NO_COLOR=1` plain output).

---

## 3. Adaptive Tier Routing (`src/router.js`, `src/autosel.js`)

### Measurement Store (`src/router.js`)
- `createRouter({ routes, dataDir })` tracks per-tier `{ requests, successes, failures, totalLatencyMs, maxLatencyMs }` for `KNOWN_KINDS = ['explore', 'codegen', 'architecture', 'verify']`, persisted atomically to `<dataDir>/router.json`.
- Default tier for all kinds is `DXN1-base`.

### Prompt Complexity Profiler (`src/autosel.js`)
- **4 Tiers (`TIERS`)**: `DXN1-base` → `DXN1-pro` → `DXN1-ultra` → `DXN1-MAX`.
- **Signals (`scoreQuestion` & `DOMAIN_SIGNAL_TABLE`)**: Scores prompt length (`> 400` chars), multi-file keywords, verification keywords, architecture keywords, code fences, stack traces, file references (`FILE_REF_RE`), and 8 weighted domains (`concurrency`, `compiler-ast`, `security-auth`, `database-tx`, `perf-memory`, `debug-crash`, `ui-tui`, `trivial-doc`).
- **Explicit Overrides**: Recognizes `DXN1-pro` / `ultra tier` / `tier: max` directly via `EXPLICIT_PATTERNS`.
- **Self-Check**: `npm run selfcheck:autosel` (`runAutoselSelfCheck`).

---

## 4. Plug-and-Play Kaggle GPU Server (`src/dxn1kaggle.js`, `src/dxn1kaggle-server.py`)

`dxn1kaggle` (10th built-in provider in `src/providers.js`) turns a logged-in `kaggle` CLI account into an OpenAI-compatible 2× T4 inference backend (`google/gemma-4-E4B-it-Q4_K_M`, 16,384 context):
- Searches for `kaggle` in `PATH`, `~/.local/bin/kaggle`, `/usr/local/bin/kaggle`, `/usr/bin/kaggle`.
- Attaches to or pushes kernel `dxai-hermes-3-8b-t4x2-server` (`src/dxn1kaggle-server.py`, 8h runtime budget) using staging dir `~/.hhr/dxn1kaggle-kernel/`.
- Scrapes `ENDPOINT=` and `TOKEN=` from kernel output and stores credentials in `~/.hhr/dxn1kaggle.json` (mode `0600`), seeding from legacy `~/modal_ai/config.json` when available.
