# Skills, Prompts, Hooks & MCP

Guide to HHR's 34 built-in expert skills, progressive mounting runtime, custom `SKILL.md` authoring, custom system prompt profiles, lifecycle shell hooks, and Model Context Protocol (MCP) stdio integration.

---

## 1. Progressive Skill Mounting (`src/skills/skill-manager.js`)

Rather than bloating every system prompt with 34 full checklists, HHR injects only a compact catalog of skill names and 1-line summaries into `sys-prompt.md`.
- **On-Demand Mount (`load_skill`)**: When a subtask needs domain guidance, the model calls `load_skill({ name, reason })`.
- **Active Slot Cap (`maxActive = 2`)**: `createSkillRuntime({ cwd, maxActive: 2 })` keeps at most **2 active skills** mounted in a dedicated system message slot; loading a 3rd automatically evicts the least-recently-loaded skill and tracks reclaimed tokens.
- **Explicit Unload (`unload_skill`)**: Calling `unload_skill({ name, summary })` frees context immediately once a domain subtask finishes.
- **Direct User Invocation**: Inside the TUI prompt box, typing `$skill-name` (e.g., `$security-audit`, `$tui-terminal`) injects that skill explicitly. Browse all skills in TUI via `/skills` or in CLI via `hhr skills [--json]`.

---

## 2. Built-In Skill Catalog (`src/builtin-skills.js`, 34 Skills)

Built-in skills are generated into frozen Markdown structures by `src/skills/skill-builder.js` (`Core Principles`, `Architecture & Patterns`, `Common Bugs & Pitfalls`, `Verification & Commands`, `Code Review Checklist`) across 4 packs under `src/skills/packs/`:

### Languages & Frontend (`src/skills/packs/languages-frontend.js` — 7 skills)
- `typescript` — Strict TypeScript architecture, discriminated unions, type narrowing, zero-`any` safety
- `react-nextjs` — React & Next.js App Router performance, Server/Client boundaries, hooks hygiene, hydration safety
- `css-design-system` — Responsive CSS architecture, semantic tokens, contrast accessibility, layout stability
- `tui-terminal` — ANSI-safe terminal rendering, grapheme cell widths, raw mode cleanup, flicker prevention, key/mouse handling
- `regex-master` — Linear-time regexes, ReDoS avoidance, lookaround clarity, Unicode boundaries
- `web-accessibility` — WCAG AA semantic HTML, keyboard navigation, ARIA correctness, focus management
- `browser-extension` — Manifest V3 service workers, least-privilege permissions, CSP safety, content-script isolation

### Backend & Data (`src/skills/packs/backend-data.js` — 9 skills)
- `node-backend` — Node.js APIs, streams, backpressure, error middleware, graceful shutdown, CJS/ESM rigor
- `python-fastapi` — Python 3.11+, FastAPI, Pydantic v2, async SQLAlchemy, typing, clean exception handling
- `rust-systems` — Rust ownership, zero-panic error propagation, clippy rigor, async Tokio safety, FFI bounds
- `go-services` — Idiomatic Go services, context propagation, goroutine lifecycle safety, race checks
- `sql-postgres` — PostgreSQL query design, indexing, transactions, lock avoidance, N+1 elimination
- `api-design` — REST/JSON API contracts, pagination, idempotency, versioning, clear error envelopes
- `graphql` — Schema-first GraphQL safety, DataLoader N+1 prevention, depth/cost limits, authorization
- `redis-caching` — Cache invalidation correctness, stampede protection, TTL jitter, atomic Lua/pipelines
- `database-migrations` — Zero-downtime schema evolution, expand-contract rollouts, lock-safe DDL, rollback plans

### Infra & Workflow (`src/skills/packs/infra-workflow.js` — 7 skills)
- `docker-k8s` — Minimal multi-stage containers, non-root security, Kubernetes probes, graceful rollout
- `git-surgery` — Safe Git bisect, rebase, worktree isolation, conflict resolution, history preservation
- `ci-cd-pipelines` — Deterministic CI workflows, pinned Actions SHAs, minimal permissions, caching
- `linux-sysadmin` — Linux systemd services, permissions, process signals, network/disk diagnostics
- `shell-scripting` — POSIX/Bash script hardening, strict error handling, quoting, temp cleanup
- `monorepo-tooling` — Workspace dependency hygiene, deterministic lockfiles, selective builds
- `observability` — Structured logging, latency/token telemetry, correlation IDs, secret redaction

### Security, Quality & Architecture (`src/skills/packs/security-quality-arch.js` — 11 skills)
- `security-audit` — OWASP Top 10 auditing, authz boundaries, injection prevention, SSRF defense, secret hygiene
- `perf-profiler` — Measure-first optimization, algorithmic complexity, I/O batching, render frame budgets
- `test-architect` — High-signal unit, integration, contract & regression tests without mock theater
- `auth-oauth` — OAuth 2.1/OIDC PKCE, session cookies, JWT hygiene, Argon2/bcrypt, MFA flows
- `state-machines` — Explicit state transition tables, impossible-state elimination, cleanup invariants
- `concurrency-async` — Bounded parallelism, race prevention, `AbortSignal` propagation, single-flight dedup
- `error-resilience` — Actionable error handling, retry/backoff with jitter, circuit breaking, fail-closed safety
- `crypto-security` — AES-GCM/ChaCha20-Poly1305 AEAD, HKDF/Argon2, CSPRNGs, constant-time checks
- `ml-engineering` — Reproducible ML/LLM evaluation, prompt/tool determinism, structured output validation
- `refactor-surgeon` — Surgical refactoring, behavior-preserving extraction, zero duplication
- `crash-forensics` — Stack trace analysis, minimal reproducers, boundary/null fixes, regression guards

---

## 3. Local Custom Skills & Exporting (`src/skills.js`)

### Discovery Precedence & Security Boundaries
`src/skills.js` scans six directories (workspace first, then `$HOME`) using a fast header-only (`16 KiB`) frontmatter cache validated by `(size, mtimeNs, inode)`:
1. `<cwd>/.agents/skills/<name>/SKILL.md`
2. `<cwd>/.claude/skills/<name>/SKILL.md`
3. `<cwd>/.opencode/skills/<name>/SKILL.md`
4. `~/.agents/skills/<name>/SKILL.md`
5. `~/.claude/skills/<name>/SKILL.md`
6. `~/.opencode/skills/<name>/SKILL.md`

- Local skills override built-in skills with the same name.
- Symlinked skill directories/files escaping the skill root are rejected (`realpathSync` check); max file size is `128 KiB`.

### `SKILL.md` Format
```markdown
---
name: my-custom-skill
description: One-line summary shown in /skills and the agent skill catalog.
---

# Guidance
Your project-specific rules, checks, and conventions...
```

### Exporting Built-In Skills
Export one or all 34 built-in skills into `.agents/skills/<name>/SKILL.md` for customization or cross-tool sharing:
```text
/skill-export all
/skill-export security-audit
```

---

## 4. Custom System Prompt Profiles (`gui/sys_prompts/`)

Separate from `src/prompts/sys-prompt.md` (which is always active), `src/prompts/sys-prompt-loader.js` loads optional user-selectable profiles (`.md` or `.txt`, max `128 KiB`) from:
1. `<cwd>/gui/sys_prompts/` (if `<cwd>/gui` exists)
2. Package `gui/sys_prompts/`
3. `~/.hhr/sys_prompts/`

Built-in profiles in `gui/sys_prompts/`:
- `default.md` — **Default (HHR Core)**: standard engineering prompt without extra overrides.
- `architect.md` — **Systems Architect**: module boundaries, invariants, failure modes, decomposition.
- `concise-hacker.md` — **Concise Hacker**: terse, patch-first responses under 5 lines.
- `mentor.md` — **Clarity Mentor**: mental models, rationale, and annotated walkthroughs.
- `security-auditor.md` — **Security Auditor**: untrusted input validation, path traversal, races (also default for `hhr --hack`).

Drop `.md`/`.txt` files into `gui/sys_prompts/` (or drag-and-drop onto the `--gui` window) and switch live from the GUI sidebar.

---

## 5. Lifecycle Hooks (`src/hooks.js`)

Configure shell hooks in `~/.hhr/config.json`:

```json
{
  "hooks": {
    "beforeTool": [
      { "match": "run_command", "command": "node scripts/check-policy.js" }
    ],
    "afterTool": [
      { "match": "edit_file", "command": "npm run lint" }
    ],
    "afterVerify": [
      { "match": "*", "command": "echo Verified >> .hhr-audit.log" }
    ]
  }
}
```

- `match`: Exact tool name or `'*'` wildcard.
- **Environment**: Receives `HHR_HOOK_TOOL`, `HHR_HOOK_ARGS_JSON` (truncated safely to valid JSON if `> 32 KiB`), `HHR_HOOK_EXIT` (`''` before tool execution, `'0'`/`'1'` after), and `HHR_HOOK_CWD`.
- **Behavior**: 5-second timeout (`killTree` kills the POSIX process group). Non-zero exit on `beforeTool` denies the tool call; failures on `afterTool` / `afterVerify` log a dim diagnostic without aborting the turn.

---

## 6. MCP Stdio Client (`src/mcp.js`)

`createMcpClient({ command, args, env, cwd, timeoutMs, onNotification })` implements a zero-dependency **JSON-RPC 2.0 MCP stdio client** (protocol version `2025-06-18`):
- **Handshake & Health**: `initialize()` sends `initialize` + `notifications/initialized` and returns `{ protocolVersion, capabilities, serverInfo }`; `ping()` issues an initialized health request.
- **Server Notifications**: Asynchronous server-to-client notifications (e.g., `notifications/tools/list_changed`, `notifications/progress`) increment internal telemetry and invoke `onNotification({ method, params })`.
- **Tool Discovery**: `listTools()` paginates `tools/list` (up to `MAX_LIST_PAGES = 20`) returning `[{ name, description, inputSchema }]`.
- **Invocation & Lifecycle**: `callTool(name, args)` enforces per-call timeouts (default `10s`) and caps oversized stdout frames (`32 MiB`); `close()` performs graceful stdin close + `SIGTERM`/`SIGKILL` shutdown with `stderr` tail diagnostics on unexpected exit.
