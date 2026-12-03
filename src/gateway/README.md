# HHR Gateway Helpers (`src/gateway/`)

Zero-dependency streaming, header, normalization, and error-formatting helpers backing `src/gateway.js`.

## Modules

- `headers.js` — `headerValue`, `parseCapacityHeaders` (`x-gateway-*` / `x-ratelimit-*`), `noteCapacity`, `lastCapacity`, `parseRetryAfterMs`.
- `sse-parser.js` — `createSseParser`, `extractDelta`, `sseErrorDetail` (incremental `\r\n\r\n` SSE parser with `1 MiB` event cap).
- `message-normalizer.js` — `safeJsonParseObject`, `extractResponseText`, `extractMessageThinking`, `responseToolCalls`, `usageCount`, `normalizeUsage` across Anthropic Messages and OpenAI Chat Completions formats.
- `error-messages.js` — `requestFailureMessage`, `networkFailureMessage`.

See [Gateway, Streaming & Routing](../../docs/gateway-and-streaming.md).
