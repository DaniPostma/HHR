'use strict';

module.exports = [
  {
    "name": "docker-k8s",
    "description": "Minimal multi-stage containers, non-root security, Kubernetes probes, limits, and graceful rollout.",
    "category": "Infra",
    "principles": [
      "Use pinned minimal base images (distroless / slim / alpine with explicit tags/digests), never unpinned `:latest`.",
      "Build with multi-stage Dockerfiles so compilers, headers, and build tokens never ship in the runtime image.",
      "Run containers as a dedicated non-root `USER` with read-only root filesystem where possible.",
      "Maintain a strict `.dockerignore` excluding `.git`, `node_modules`, `.env*`, and build caches.",
      "Ensure PID 1 handles `SIGTERM` directly (`exec` form `CMD [\"node\", \"server.js\"]`, no shell wrapper swallowing signals).",
      "Configure accurate Kubernetes `readinessProbe` (dependency-checked), `livenessProbe` (cheap), and `startupProbe`.",
      "Set CPU requests and memory requests == limits carefully to prevent OOMKills and noisy-neighbor throttling.",
      "Never bake secrets, `.env` files, or API keys into Docker image layers (`ENV`/`COPY`) or ConfigMaps."
    ],
    "patterns": [
      "Layer ordering: copy `package*.json` / `go.mod` / `Cargo.toml` first and install deps before copying source code.",
      "PreStop sleep (`sleep 5`) + PodDisruptionBudget for zero-downtime rolling deployments during endpoint propagation.",
      "Kubernetes External Secrets / sealed secrets / mounted secret volumes with mode `0400`.",
      "Healthcheck endpoints fast and independent of heavy DB writes.",
      "`init: true` or `tini` when processes spawn zombies that need reaping.",
      "OCI labels (`org.opencontainers.image.*`) and deterministic builds.",
      "Docker Compose `depends_on: service_healthy` for reliable local dev orchestration.",
      "Immutable image tags per git SHA in deployment manifests."
    ],
    "pitfalls": [
      "Copying `.env` or `.git` into build context via missing `.dockerignore`, leaking secrets inside image history.",
      "Shell-form `CMD npm start` spawning `sh -c` that never forwards `SIGTERM` to Node/Python, causing 30s SIGKILL delays.",
      "Checking external third-party APIs inside `livenessProbe`, causing cascading Pod restart loops during outages.",
      "Leaving `RUN apt-get install` cache in `/var/lib/apt/lists` inflating image sizes by hundreds of MB.",
      "Running as `root` with `privileged: true` or `hostNetwork: true` unnecessarily.",
      "Missing `resources.limits.memory` letting one leaky worker OOM an entire cluster node.",
      "Writing runtime logs/temp files to container writable layer instead of `stdout`/`stderr` or `emptyDir`.",
      "Forgetting multi-arch (`linux/amd64`, `linux/arm64`) compatibility when building locally on Apple Silicon for Linux prod."
    ],
    "commands": [
      "docker build --no-cache -t app:check .",
      "docker compose config -q",
      "kubectl apply --dry-run=client -f k8s/"
    ],
    "checklist": [
      "Multi-stage build, pinned base image, and non-root `USER` configured.",
      "`.dockerignore` blocks `.git`, `.env*`, credentials, and local artifacts.",
      "PID 1 receives `SIGTERM` and drains cleanly before exit.",
      "Probes and resource requests/limits are sane and verified."
    ]
  },
  {
    "name": "git-surgery",
    "description": "Safe Git bisect, rebase, worktree isolation, conflict resolution, and history preservation.",
    "category": "Workflow",
    "principles": [
      "Never run destructive history/tree commands (`reset --hard`, `push --force`, `clean -fd`) unless explicitly requested.",
      "Inspect `git status` and `git diff` carefully before staging or discarding anything.",
      "Keep unrelated local edits untouched; stash or stage narrowly rather than wholesale checkout.",
      "Write concise, honest commit messages explaining what changed and why (only when user asks to commit).",
      "Use `git bisect` with automated test scripts to isolate regression commits in logarithmic steps.",
      "Use `git worktree` for parallel branch testing/experiments without disturbing the active working tree.",
      "Understand both sides of every merge conflict before choosing either side or combining both.",
      "Verify tests pass cleanly after resolving any merge/rebase conflict."
    ],
    "patterns": [
      "`git diff --check` to catch whitespace errors and leftover conflict markers before finishing.",
      "`git log -n 10 --oneline` / `git show <sha>` to learn local conventions and recent context.",
      "`git grep` across tracked files for fast symbol lookup without touching untracked/ignored artifacts.",
      "`git add -p` or path-scoped staging so debug/scratch files never leak into commits.",
      "`git push --force-with-lease` (never bare `--force`) when rebasing shared feature branches if requested.",
      "`git worktree add ../wt branch` and `git worktree remove` for clean experiment sandboxes.",
      "Checking `.gitignore` before creating build artifacts, temp logs, or cache files.",
      "`git reflog` recovery when a local reset or rebase goes sideways."
    ],
    "pitfalls": [
      "Blindly running `git checkout -- .` when the user has unsaved work or untracked files they want kept.",
      "Leaving `<<<<<<<` conflict markers or broken imports after a rush rebase.",
      "Accidentally committing `.env`, private keys, `node_modules/`, or giant binary images.",
      "Forgetting submodule / lockfile sync during merges.",
      "Squashing away helpful attribution or mixing unrelated refactors with urgent hotfixes.",
      "Running `git commit --amend` on already-pushed shared commits without warning.",
      "Case-only filename renames (`File.js` -> `file.js`) breaking macOS/Windows case-insensitive filesystems.",
      "Ignoring CRLF vs LF `.gitattributes` causing entire-file diff noise."
    ],
    "commands": [
      "git status -sb && git diff --stat",
      "git diff --check",
      "git log -n 8 --oneline"
    ],
    "checklist": [
      "Only intended files modified; zero stray temp files or conflict markers.",
      "No secrets, credentials, or oversized binaries staged.",
      "All checks re-run and passing on the post-merge/post-edit tree."
    ]
  },
  {
    "name": "ci-cd-pipelines",
    "description": "Fast deterministic CI workflows, pinned Actions SHAs, minimal permissions, caching, and atomic deploys.",
    "category": "Infra",
    "principles": [
      "Pin third-party GitHub Actions to full 40-char commit SHAs with version comments, never floating tags like `@main`.",
      "Declare minimal `permissions:` (`contents: read` at workflow top level; elevate only inside specific release jobs).",
      "Run fast fail-early checks (lint, syntax, typecheck) in parallel with or before heavier integration tests.",
      "Never interpolate untrusted PR titles, branch names, or commit messages directly inside `run:` shell scripts (use `env:`).",
      "Use lockfile-enforcing installs (`npm ci`, `cargo test --locked`, `pip --require-hashes`) for reproducible CI.",
      "Scope `pull_request_target` cautiously; never check out and execute untrusted fork PR code with write secrets.",
      "Keep build caches keyed by OS + lockfile hash and add `concurrency:` cancellation for outdated commits on a PR.",
      "Require green smoke/health verification before declaring any deployment ready."
    ],
    "patterns": [
      "`concurrency: { group: \"${{ github.workflow }}-${{ github.ref }}\", cancel-in-progress: true }` on PR runs.",
      "Environment variables bridging GitHub contexts safely: `env: { PR_TITLE: ${{ github.event.pull_request.title }} }`.",
      "Matrix testing across supported LTS runtimes/OS targets with `fail-fast: false` when diagnosing.",
      "Artifact upload of test logs, coverage reports, and Playwright screenshots on failure (`if: failure()`).",
      "OIDC short-lived cloud auth (`id-token: write`) instead of static long-lived AWS/GCP/Vercel secret keys.",
      "Separate PR verification workflow from tagged/main deployment workflow.",
      "Checksums/manifests verified fail-closed during release artifact installation.",
      "Automated smoke curl check against preview/prod deployment URL after rollout."
    ],
    "pitfalls": [
      "Script injection via `echo \"${{ github.event.issue.title }}\"` allowing arbitrary shell execution on CI runners!",
      "Using `npm install` instead of `npm ci`, silently mutating lockfile/deps in CI.",
      "Over-privileged `GITHUB_TOKEN` (default write-all) combined with unpinned community actions.",
      "Stale cache poisoning or sharing cache between untrusted PRs and main releases.",
      "Silent `|| true` or missing `set -euo pipefail` hiding failing deploy checks.",
      "Running deployment step even when tests were skipped or failed.",
      "Hardcoding secrets or echoing `${{ secrets.* }}` inside debug steps.",
      "Ignoring exit codes of background servers left alive without cleanup."
    ],
    "commands": [
      "npm ci && npm run lint && npm test",
      "bash tui-smoke.sh"
    ],
    "checklist": [
      "All CI workflows set minimal `permissions` and `concurrency` groups.",
      "Untrusted GitHub context expressions passed via `env:`, never raw shell interpolation.",
      "Reproducible installs (`npm ci`) and strict `set -euo pipefail` in scripts.",
      "Post-deploy health/smoke verification passes."
    ]
  },
  {
    "name": "linux-sysadmin",
    "description": "Linux systemd services, permissions, process signals, network/disk diagnostics, and safe automation.",
    "category": "Infra",
    "principles": [
      "Enforce strict `0700` directory and `0600` file permissions on config, private keys, and token stores.",
      "Inspect system state non-destructively (`ss`, `ps`, `df`, `free`, `journalctl`) before killing or modifying services.",
      "Manage persistent daemons cleanly with `systemd` unit files (Restart policy, dedicated user, resource caps, stdout -> journal).",
      "Prefer `SIGTERM` and wait for graceful exit before resorting to `SIGKILL` (`kill -9`).",
      "Never modify firewall rules, `/etc/sudoers`, or SSH daemon configs without an active fallback session and syntax test (`sshd -t`, `visudo -c`).",
      "Verify free disk space and inodes (`df -h`, `df -i`) and open fd limits (`ulimit -n`) when diagnosing mysterious I/O failures.",
      "Use atomic file replacements (`mv` on same filesystem or `install -m 0600`) for live binaries and configs.",
      "Isolate loopback diagnostics cleanly from external interfaces (`127.0.0.1` vs `0.0.0.0`)."
    ],
    "patterns": [
      "`systemctl status`, `journalctl -u service -n 100 --no-pager` for immediate service diagnostics.",
      "`ss -tulpn` to verify actual listening sockets and owning PIDs.",
      "Systemd `MemoryMax`, `CPUQuota`, `ProtectSystem=strict`, `NoNewPrivileges=yes` hardening.",
      "`mktemp -d` + `trap \"rm -rf $TMP\" EXIT` for safe temporary staging directories.",
      "`logrotate` policies for any custom service writing files to `/var/log`.",
      "User-level services (`~/.config/systemd/user/` + `~/.local/bin`) avoiding unnecessary `sudo`/root installs.",
      "Checking `$PATH`, shebangs, and executable bits (`chmod +x`) cleanly.",
      "Verifying dynamic library / runtime dependencies (`ldd`, `node -v`) after installs."
    ],
    "pitfalls": [
      "Binding internal admin/metrics endpoints on `0.0.0.0` instead of `127.0.0.1`, exposing them publicly.",
      "Running `rm -rf` on unquoted or empty shell variables (`rm -rf $DIR/` -> `/`!).",
      "Writing staging files into `/tmp` and cross-filesystem `mv` losing atomicity across mounts.",
      "Ignoring zombie processes or orphaned background test servers holding ports (`EADDRINUSE`).",
      "Setting `chmod 777` to \"fix\" permission errors instead of matching owning user/group (`0755`/`0644` or `0700`/`0600`).",
      "Running interactive editors/pagers (`less`, `vim`) inside automated scripts without `PAGER=cat` / `--no-pager`.",
      "Full `/var` or `/tmp` partition silently corrupting PID files and partial config writes.",
      "Letting background shells inherit open pipes so SSH/CI waits indefinitely for EOF."
    ],
    "commands": [
      "ps aux | head -n 20 && df -h .",
      "ss -tulpn || netstat -tulpn"
    ],
    "checklist": [
      "Secret files written with `0600`, dirs with `0700`.",
      "Temp dirs cleaned up on `EXIT` trap; zero orphaned background PIDs.",
      "Internal listeners bound to loopback unless external access is intended."
    ]
  },
  {
    "name": "shell-scripting",
    "description": "POSIX/Bash script hardening, strict error handling, quoting, temp cleanup, and injection-free installers.",
    "category": "Systems",
    "principles": [
      "Start Bash scripts with `set -euo pipefail` (or `set -eu` for POSIX `sh`) so failures never silently cascade.",
      "Quote EVERY variable expansion (`\"$var\"`, `\"${arr[@]}\"`) — unquoted variables break on spaces and globs.",
      "Use `mktemp` / `mktemp -d` paired with `trap cleanup EXIT INT TERM` for all temp files.",
      "Verify integrity (SHA-256 checksums / signatures) fail-closed before replacing installed executables or scripts.",
      "Prefer POSIX `[ ... ]` or Bash `[[ ... ]]` consistently matching the script shebang (`#!/usr/bin/env bash` vs `#!/bin/sh`).",
      "Validate required binaries (`command -v curl`, `node`) early with clear actionable error messages.",
      "Write diagnostic/progress messages to `stderr` (`>&2`) when stdout carries structured data or paths.",
      "Stage multi-file updates into a temp dir first, verify everything, then move atomically into place."
    ],
    "patterns": [
      "Atomic swap staging (`TMP_STAGE` -> verify SHA-256 -> `mv -f` target -> cleanup on `EXIT`).",
      "Explicit `IFS` setting (`IFS=\"$(printf ' \t\n')\"`) and `read -r` so backslashes aren't mangled.",
      "`printf '%s\\n' \"$var\"` instead of `echo \"$var\"` (which breaks on `-n`, `-e`, or backslashes).",
      "Pass user strings cleanly without `eval` or `sh -c \"cmd $ARG\"`.",
      "Exit code preservation (`rc=$?`) when inspecting failing commands under `set -e`.",
      "`curl -fsSL` with explicit `--connect-timeout` and `--max-time` so network hangs don't stall forever.",
      "Run `shellcheck` / `bash -n` on every shell script change.",
      "Document flags and `--help` cleanly at the top of CLI scripts."
    ],
    "pitfalls": [
      "Forgetting double quotes around `$FILE` or `$DIR`, blowing up on `/Users/Jane Doe/...` spaces.",
      "Using `echo` or `cat <<EOF` on untrusted strings or variables containing `-n`.",
      "Piping `curl ... | sh` in installers without fail-closed TLS + checksum verification of downloaded payloads.",
      "Parsing `ls` output instead of iterating globs directly (`for f in *.js; do [ -e \"$f\" ] || continue; ...`).",
      "Bash-isms (`[[ ... ]]`, arrays, `pipefail`) used inside a `#!/bin/sh` script failing on `dash`/Alpine!",
      "Using `set -e` alongside `(( count++ ))` when `count=0` (evaluates to exit status 1 and aborts the script!).",
      "Overwriting partial target directory in place so a network drop half-way leaves a broken install.",
      "Not cleaning up background processes (`kill \"$PID\" 2>/dev/null || true`) on `EXIT`."
    ],
    "commands": [
      "bash -n script.sh",
      "sh -n install.sh",
      "shellcheck *.sh"
    ],
    "checklist": [
      "Shebang matches syntax (`sh` vs `bash`); `sh -n` / `bash -n` passes.",
      "All variables double-quoted; temp artifacts cleaned via `trap ... EXIT`.",
      "Fail-closed verification on downloads and atomic installs.",
      "Zero `eval` or unvalidated `sh -c` interpolation."
    ]
  },
  {
    "name": "monorepo-tooling",
    "description": "Workspace dependency hygiene, shared configs, deterministic lockfiles, fast selective builds, and boundary rules.",
    "category": "Workflow",
    "principles": [
      "Keep one root lockfile and consistent package manager (`pnpm`/`npm`/`yarn` workspaces) across packages.",
      "Avoid phantom dependencies — every package must declare all imports in its own `package.json`.",
      "Enforce acyclic package dependency graphs (`app -> shared -> core`, never circular cross-imports).",
      "Keep shared eslint/tsconfig/prettier presets at root and extend cleanly per package.",
      "Scope scripts, CI jobs, and tests to affected packages while verifying downstream dependents on shared changes.",
      "Ensure `package.json` `exports`, `main`, `types`, and `bin` fields match real built artifacts.",
      "Preserve zero extraneous runtime dependencies inside standalone CLI/TUI packages.",
      "Verify fresh clean installs (`npm ci`) work without relying on global/hoisted system packages."
    ],
    "patterns": [
      "Explicit `\"files\": [...]` allowlists in publishable packages so test/tmp files never bloat releases.",
      "SHA-256 release manifest verification keeping standalone installers and auto-updaters in sync.",
      "Guarded optional module boundaries (`try { require(\"./optional\") } catch (_) {}`) for resilient partial installs.",
      "Workspace root scripts orchestrating lint/typecheck/test cleanly.",
      "Shared Node version `.nvmrc` / `engines` alignment across workspace and CI.",
      "Consistent CommonJS vs ESM boundaries avoiding dual-package hazard.",
      "Isolated per-package `.gitignore` rules keeping artifacts cleanly ignored.",
      "Pre-publish / pre-deploy verification checking manifest completeness against disk files."
    ],
    "pitfalls": [
      "Importing a module from another package that happens to work locally only because of root hoisting.",
      "Adding a new file in `src/` without registering it in `package.json` `files`, `hhr-install.sh`, or `manifest.json`!",
      "Stale `node_modules` masking broken imports when `package-lock.json` wasn't updated.",
      "Circular dependency between two workspace packages breaking TypeScript project references and ESM.",
      "Bloating a fast zero-dep CLI with heavy framework dependencies (`lodash`, `axios` when native `fetch` works).",
      "Mixed package manager lockfiles (`package-lock.json` + `yarn.lock` + `pnpm-lock.yaml`).",
      "Mismatched `tsconfig.json` `rootDir` / `outDir` emitting `dist/src/...` instead of `dist/...`.",
      "Running root scripts inside sub-packages with relative paths assuming `process.cwd()`."
    ],
    "commands": [
      "npm run lint && npm test"
    ],
    "checklist": [
      "Every new source file is registered in installer lists / manifests (`hhr-install.sh`, `manifest.json`).",
      "Zero undeclared/phantom dependencies; lockfile stays clean.",
      "Cross-package imports respect acyclic architecture."
    ]
  },
  {
    "name": "observability",
    "description": "Structured logging, latency/token telemetry, correlation IDs, secret redaction, and honest metrics.",
    "category": "Operations",
    "principles": [
      "Emit structured JSON logs with timestamp, severity, event name, `requestId`/`sessionId`, and duration.",
      "Redact ALL credentials (`Authorization`, `x-api-key`, `token`, cookies, passwords) BEFORE logging or persisting.",
      "Measure real latency breakdowns separately (`ttfbMs`, total `durationMs`, `tokensPerSec`) using monotonic timestamps.",
      "Never invent, extrapolate, or synthesize missing telemetry metrics (show `n/a` or omit rather than faking counts).",
      "Include enough context on errors (route, provider, HTTP status, model ID, attempt count) to debug without SSHing.",
      "Keep telemetry non-blocking and bounded — measurement errors must NEVER crash user requests.",
      "Separate high-volume debug traces from always-on error/audit events.",
      "Track resource health (memory, active timers/subprocesses, error rates, capacity headers)."
    ],
    "patterns": [
      "Header/key masking (`maskKey(\"sk-ant-...abcd\") -> \"sk-a…abcd\"`) anywhere auth status is displayed.",
      "Per-turn usage & speed measurement recorded once after stream end with `firstOutputAt` precision.",
      "Bounded diagnostic log caps keeping recent N events (`COCKPIT_LOG_MAX = 240`) rather than infinite arrays.",
      "Event timelines with phase transitions (`intent`, `route`, `tool`, `verify`, `evidence`, `done`).",
      "Honest `supported` / capacity flags surfaced verbatim from upstream response headers.",
      "One-command diagnostic `/doctor` snapshot summarizing runtime, auth sources, workspace state, and endpoints.",
      "Correlation trace IDs propagated across subagents and tool batches.",
      "Exit-code and signal tracking on every subprocess run."
    ],
    "pitfalls": [
      "Logging full request `headers` or `process.env` containing user API keys!",
      "Computing `t/s` using only final-text time after 10 seconds of `thinking` or buffered bursts (inflating to 500+ t/s).",
      "Synthesizing fake `predictedTokens` or cost figures when the gateway didn't report them.",
      "Flooding terminal scrollback or disk logs inside tight streaming `onChunk` loops.",
      "Measuring latency with non-monotonic or overwritten `startedAt` across retries.",
      "Dropping error reasons (`[object Object]`) during JSON serialization.",
      "Leaking unredacted PII in debug crash dumps.",
      "Letting a metrics reporter throw and abort an otherwise successful model response."
    ],
    "commands": [
      "node bin/hhr.js doctor"
    ],
    "checklist": [
      "API keys, auth headers, and secrets are masked/redacted everywhere.",
      "Metrics reflect exact observed counts/timings — zero synthetic estimates.",
      "Telemetry hooks never throw into primary control flow."
    ]
  }
];
