# Cookbook & Practical Recipes

Copy-pasteable recipes and starter snippets for configuring HHR lifecycle hooks, MCP servers, trigger-optimized `SKILL.md` skills, GitHub Actions CI workflows, `/macro` pipelines, and downstream `AGENTS.md` files.

---

## 1. Guardrail Lifecycle Hooks (`src/hooks.js`)

HHR executes configured shell hooks from `~/.hhr/config.json` (`settings.hooks`) at three lifecycle points:
- `beforeTool` — non-zero exit **denies** the tool call (`Denied: hook blocked ...`).
- `afterTool` — logs failures dimly to `stderr` without aborting the turn.
- `afterVerify` — runs after verification commands finish.

Every hook process runs with a **5-second timeout** (`HOOK_TIMEOUT_MS = 5000`, POSIX process-group kill via `killTree`), inside the project cwd, and receives these exact environment variables:

| Environment Variable | Value |
| :--- | :--- |
| `HHR_HOOK_TOOL` | Exact tool name (e.g., `run_command`, `edit_file`, `write_file`) |
| `HHR_HOOK_ARGS_JSON` | JSON-encoded tool arguments (truncated safely to `{ truncated, length, preview }` if `> 32 KiB`) |
| `HHR_HOOK_EXIT` | `''` on `beforeTool`/`afterVerify`, `'0'` or `'1'` on `afterTool` |
| `HHR_HOOK_CWD` | Effective working directory passed to `runHook` |

> **Matcher rule (`hookMatches`):** `"match"` in `~/.hhr/config.json` must be either an exact HHR tool name (e.g. `"run_command"`, `"read_file"`, `"write_file"`, `"edit_file"`, `"apply_patch"`, `"apply_multi"`) or `"*"`.

### Blocking `.env` / Credential Leaks + Destructive Shell Commands

Add this `beforeTool` configuration to `~/.hhr/config.json` (using `"*"` to inspect args across all tools in one fast Node.js one-liner or helper script):

```json
{
  "hooks": {
    "beforeTool": [
      {
        "match": "*",
        "command": "node scripts/hhr-guardrail.js"
      }
    ],
    "afterTool": [
      {
        "match": "edit_file",
        "command": "node -e \"const a=JSON.parse(process.env.HHR_HOOK_ARGS_JSON||'{}'); if(a.path&&/\\.(c|m)?js$/.test(a.path)) require('child_process').execFileSync(process.execPath,['--check',a.path],{stdio:'inherit'});\""
      }
    ]
  }
}
```

Example `scripts/hhr-guardrail.js`:

```js
#!/usr/bin/env node
'use strict';

const tool = process.env.HHR_HOOK_TOOL || '';
let args = {};
try {
  args = JSON.parse(process.env.HHR_HOOK_ARGS_JSON || '{}');
} catch (_) {
  args = {};
}

// 1. Protect secret & environment files across file and shell tools
const serialized = JSON.stringify(args);
const targetPath = String(args.path || args.Path || args.file || '');
if (/(?:^|[\\/\s"'])\.env(?:\.|$)/i.test(targetPath) || /\.(?:pem|key)$/.test(targetPath)) {
  console.error(`Blocked by policy hook: refused secret/env target "${targetPath}".`);
  process.exit(2);
}

// 2. Block destructive shell commands & force pushes
if (tool === 'run_command') {
  const cmd = String(args.command || '');
  const dangerous = [
    /\brm\s+-[^\n;|&]*r[^\n;|&]*f\s+(?:\/|~|\.\.)/,
    /\bgit\s+push\b[^\n]*--force(?!-with-lease)/,
    /\bgit\s+reset\s+--hard\b/,
    /curl\s+[^\n]*\|\s*(?:ba)?sh\b/,
  ];
  if (dangerous.some((re) => re.test(cmd)) || /(?:cat|less|head|tail|grep)\s+[^\n]*\.env\b/.test(cmd)) {
    console.error(`Blocked destructive/secret shell command: ${cmd}`);
    process.exit(2);
  }
}

process.exit(0);
```

---

## 2. MCP Server Recipes & Stdio Starter (`src/mcp.js`)

Configure MCP servers inside settings under `mcpServers` and inspect/invoke them from the TUI with `/mcp`, `/mcp call <server> <tool> [json]`, and `/mcp reconnect <server>`:

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "."]
    },
    "git": {
      "command": "uvx",
      "args": ["mcp-server-git", "--repository", "."]
    },
    "fetch": {
      "command": "uvx",
      "args": ["mcp-server-fetch"]
    },
    "context7": {
      "command": "npx",
      "args": ["-y", "@upstash/context7-mcp"]
    }
  }
}
```

### Writing a Zero-Dependency Node.js MCP Stdio Server for HHR

MCP `stdio` uses **newline-delimited JSON-RPC 2.0** (one JSON object per `\n` line — **not** HTTP `Content-Length` headers like LSP), and **every log line must go to `console.error`** so `stdout` stays pure JSON-RPC:

```js
#!/usr/bin/env node
'use strict';

const readline = require('readline');

const TOOLS = [
  {
    name: 'echo_env',
    description: 'Return working directory and Node.js version.',
    inputSchema: { type: 'object', properties: { tag: { type: 'string' } }, additionalProperties: false },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try { req = JSON.parse(trimmed); } catch (err) {
    console.error('Malformed JSON-RPC input:', err.message);
    return;
  }
  if (req.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'local-helper-mcp', version: '1.0.0' },
      },
    });
  } else if (req.method === 'ping') {
    send({ jsonrpc: '2.0', id: req.id, result: {} });
  } else if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools: TOOLS } });
  } else if (req.method === 'tools/call' && req.params && req.params.name === 'echo_env') {
    const tag = req.params.arguments && req.params.arguments.tag ? `[${req.params.arguments.tag}] ` : '';
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: { content: [{ type: 'text', text: `${tag}cwd=${process.cwd()} node=${process.version}` }], isError: false },
    });
  } else if (req.id !== undefined && req.id !== null) {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } });
  }
});
```

You can also connect programmatically via [`src/mcp.js`](../src/mcp.js) and subscribe to server notifications (such as `notifications/progress` or `notifications/tools/list_changed`):

```js
const { createMcpClient } = require('hhr-ai/mcp');

const client = createMcpClient({
  command: process.execPath,
  args: ['scripts/local-helper-mcp.js'],
  onNotification: ({ method, params }) => console.error('MCP event:', method, params),
});
await client.ping();
const tools = await client.listTools();
const out = await client.callTool('echo_env', { tag: 'smoke' });
await client.close();
```

---

## 3. Trigger-Optimized `SKILL.md` Template (`src/skills.js`)

HHR scans project and user skills from `.agents/skills/<name>/SKILL.md`, `.claude/skills/<name>/SKILL.md`, and `.opencode/skills/<name>/SKILL.md`. Because `src/skills.js` indexes only frontmatter (`name` + `description`) until the model mounts the skill via `load_skill`, write action-oriented trigger descriptions with explicit boundaries:

```markdown
---
name: api-contract-review
description: Reviews REST/GraphQL endpoints for backward-incompatible schema changes, missing authz checks, and pagination edge cases. Use when editing API routes, controllers, or OpenAPI specs. Do not load for pure UI or CSS changes.
---

# API Contract Review Checklist
1. Verify backward compatibility for request/response fields and status codes.
2. Confirm authz checks run after route parameter validation and before state mutations.
3. Require deterministic sorting and cursor/limit caps on collection endpoints.
4. Re-run API integration tests after every handler change.
```

To customize one of HHR's 34 built-in skills, export it directly to `.agents/skills/<name>/SKILL.md`:
```text
/skill-export security-audit
```

---

## 4. Headless GitHub Actions Automation (`hhr run --json`)

Use HHR headlessly in CI (`readonly` approval policy for PR review, strict JSONL event stream on `stdout`, and evidence-addressed exit codes from [`src/headless.js`](../src/headless.js)):

```yaml
name: HHR PR Review Gate
on:
  pull_request:
    types: [opened, synchronize]

jobs:
  hhr_review:
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: read

    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: actions/setup-node@v4
        with:
          node-version: 22

      - name: Run read-only HHR PR audit
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
        run: |
          git diff origin/${{ github.base_ref }}...HEAD > pr.diff
          node bin/hhr.js run \
            --approval readonly \
            --json \
            "Review pr.diff and modified source files for security flaws, resource leaks, and missing error handling." \
            > hhr-events.jsonl

      - name: Inspect final JSONL summary
        run: |
          tail -n 2 hhr-events.jsonl
          node -e '
            const fs = require("fs");
            const events = fs.readFileSync("hhr-events.jsonl", "utf8").trim().split("\n").map(JSON.parse);
            const done = events.findLast((e) => e.type === "done");
            if (!done || !done.ok) { console.error("HHR review did not complete ok:", done); process.exit(1); }
          '
```

---

## 5. Starter `AGENTS.md` for Downstream Repositories

HHR injects the first discovered repo instruction file (`AGENTS.md` -> `CLAUDE.md` -> `.hhr/rules.md`) into the system prompt (`src/prompts/sys-prompt.md` + `src/agent.js`):

```markdown
# AGENTS.md

## Commands
- Install: `npm ci`
- Lint: `npm run lint`
- Test: `npm test`

## Boundaries
- Always read files and callers before editing.
- Prefer `apply_multi` for coordinated multi-file changes so edits stay atomic.
- Always run the exact test suite above after your final edit and report real output.
- Never commit secrets, skip failing assertions, or modify unrelated files.
```
