# Providers & Configuration

## Config File

User settings and provider keys are stored in `~/.hhr/config.json` (mode `0600`). Session history, memory, and workflow checkpoints also live under `~/.hhr/`.

Manage providers interactively inside the TUI:

```text
/provider                                          # Interactive TUI manager
/provider use <id>                                 # Switch active provider
/provider add <id> <baseUrl> [apiKey] [openai|anthropic]
/provider key <id> <key>                           # Set/update API key
/provider test [id]                                # Live /models connectivity test
/provider remove <id>                              # Remove custom provider
```

You can also route single requests with `provider:model` syntax.

## Supported Providers

- **Anthropic**: Native Messages API with streaming `tool_use` and thinking deltas.
- **OpenAI**, **Google Gemini**, **OpenRouter**, **DeepSeek**, **Groq**, **Kilo Code**.
- **Ollama** & **LM Studio**: Local, offline-first OpenAI-compatible endpoints (`OLLAMA_HOST` defaults to `http://localhost:11434/v1`).
- **Custom Endpoints**: Any OpenAI- or Anthropic-compatible API registered via `/provider add` or `UPSTREAMS`.

## Failover

On `429` rate limits or `5xx` upstream errors, `src/gateway.js` automatically fails over to the next configured model/upstream with backoff and emits failover events to the TUI/event stream.

## Environment Variables

| Variable | Description |
| :--- | :--- |
| `HHR_PROVIDER` | Default provider id (default: `kilocode`) |
| `HHR_MODEL` | Default model id (default: `kilo-auto/free`) |
| `HHR_MODELS` | Comma-separated fallback model list |
| `HHR_THINKING_LEVEL` | Override reasoning/thinking effort level |
| `HHR_STRICT_GROUNDING` | Set to `0` to disable post-response claim auditing (enabled by default) |
| `HHR_COMPACT_BUDGET_BYTES` | Context compaction budget threshold (in KB) |
| `HHR_AUTO_TIER` | Set to `1` to enable automatic tier selection |
| `HHR_DEEP_CRITIQUE` | Set to `1` to enable deep critique pass |
| `HHR_MAX_TOOL_ROUNDS` | Optional cap on tool rounds per turn (uncapped by default) |
| `HHR_MAX_TOOL_CALLS` | Optional cap on total tool calls per turn (uncapped by default) |
| `OLLAMA_HOST` | Custom Ollama base URL (default: `http://localhost:11434`) |
| `UPSTREAMS` | Custom upstream endpoint list |
| `UPSTREAM_API_KEY` | API key for custom `UPSTREAMS` |
| `HHR_KILOCODE_API_KEY` / `KILOCODE_API_KEY` | Kilo Code API key |
