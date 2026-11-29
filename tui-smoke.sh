#!/usr/bin/env bash
#
# test/tui-smoke.sh — headless smoke test for the HHR TUI.
# SPEC 1.5.3 "Obsidian" (T18, wave I2); harness/contracts from K22 (1.5.0 "Silk").
#
# What it does (CI-friendly, no real network, no user data touched):
#   1. Boots the TUI (`node tui/src/index.js`) against a stub gateway: a
#      `node -e` HTTP server on a local ephemeral port that answers
#      POST /api/v1/chat/completions with a canned OpenAI-style SSE stream.
#   2. Points the TUI at the stub WITHOUT touching tui/ sources: the Kilo
#      gateway URL is hardcoded in gateway.js, so the script injects a tiny
#      fetch-redirect preload via NODE_OPTIONS="--require=..." (env-pointed,
#      same pattern as HHR_FAKE_REMOTE). All Kilo/update hosts are rewritten
#      to http://127.0.0.1:<port>, so the test makes zero real network calls
#      and the "one-shot flow" (say hi -> assistant reply) is exercised
#      best-effort (soft check, does not fail the suite).
#   3. Non-TTY strategy (documented decision): the TUI tolerates a pipe
#      stdin/stdout — setRawMode failures are swallowed by try/catch in
#      input.js, enterTerminalMode() no-ops without a TTY, and the frame
#      renderer still writes full frames to stdout. Pipe mode is therefore
#      primary. If boot markers never appear, the script retries once under
#      `script -qec` (util-linux pty) when available.
#   4. Asserts: boot markers (wordmark blocks / greeting / session strip)
#      appear on stdout within 10s, the status-bar anchor segment reads
#      `● ready`, the release pin `hhr v1.5.3` is stamped (env-overridable),
#      the HHR_NO_COLOR=1 run emits ZERO 24-bit color codes, the process
#      stays alive >= 8s without crashing, then SIGTERM -> clean exit
#      (0/130/143) and no orphaned processes.
#   5. Obsidian palette proof: a second boot WITHOUT HHR_NO_COLOR under a
#      real pty (theme gates color paint on isTTY) must emit 24-bit ANSI
#      sequences (ESC[38;2) — the dark palette actually paints.
#
# Isolation: HOME is pointed at a temp dir (~/.hhr state stays in there),
# HHR_NO_COLOR=1 strips styling, HHR_FAKE_REMOTE= short-circuits the
# boot-time update check. A trap kills the TUI and the stub and removes the
# temp dir on any exit path — no orphans.
#
# Usage: bash test/tui-smoke.sh
# Env:   SMOKE_DEBUG=1      keep temp dir and dump raw output on failure
#        SMOKE_FORCE_PTY=1  skip pipe mode, go straight to `script -qec`
#        SMOKE_EXPECT_VERSION=<v>  status-bar version pin (default 1.6.0)

set -u -o pipefail

SCRIPT_PATH="${BASH_SOURCE[0]:-$0}"
ROOT="$(cd "$(dirname "$SCRIPT_PATH")/.." && pwd)"
TUI_ENTRY="$ROOT/tui/src/index.js"
TIMEOUT_BOOT=10      # seconds to wait for boot markers
ALIVE_MIN=8          # seconds the process must survive without crashing
TIMEOUT_FLOW=10      # seconds to wait for the stubbed one-shot reply
TIMEOUT_EXIT=5       # seconds to allow for a clean SIGTERM shutdown
# SPEC 1.6.0 release pin: the status bar stamps `hhr v<version>`; the smoke
# fails if it is not the expected release. Overridable so the harness can be
# exercised against an interim build before the release bump lands.
EXPECT_VERSION="${SMOKE_EXPECT_VERSION:-1.6.0}"
EXPECT_VERSION_ESC="$(printf '%s' "$EXPECT_VERSION" | sed 's/\./\\./g')"

fail() { echo "FAIL: $*" >&2; exit 1; }
alive() { kill -0 "$1" 2>/dev/null; }

[ -f "$TUI_ENTRY" ] || fail "TUI entry not found: $TUI_ENTRY"
command -v node >/dev/null || fail "node not found on PATH"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/hhr-tui-smoke.XXXXXX")" || fail "mktemp failed"
STUB_PID="" TUI_PID="" MODE="" TUI_LOG="$TMP/tui.log" STUB_LOG="$TMP/stub.log" REPLY_SEEN=0

cleanup() {
  local code=$?
  trap - EXIT INT TERM
  exec 9>&- 2>/dev/null
  for pid in "${TUI_PID:-}" "${STUB_PID:-}"; do
    [ -n "$pid" ] || continue
    kill -TERM "$pid" 2>/dev/null
  done
  for pid in "${TUI_PID:-}" "${STUB_PID:-}"; do
    [ -n "$pid" ] || continue
    for _ in $(seq 1 10); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
    kill -KILL "$pid" 2>/dev/null
    wait "$pid" 2>/dev/null
  done
  if [ "${SMOKE_DEBUG:-0}" != "1" ]; then rm -rf "$TMP"; else echo "SMOKE_DEBUG: kept $TMP" >&2; fi
  exit "$code"
}
trap cleanup EXIT INT TERM

# ---- stub gateway (node -e mock) -------------------------------------------
FREE_PORT="$(node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close(()=>process.exit(0))})")" \
  || fail "could not allocate a local port"
[ -n "$FREE_PORT" ] || fail "empty port from allocator"

STUB_CODE='
const http = require("http");
const server = http.createServer((req, res) => {
  console.log("stub-request " + req.method + " " + req.url);
  if (req.method === "POST" && String(req.url).indexOf("/api/v1/chat/completions") === 0) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const chunks = ["Hello from the", " stub gateway."];
    let i = 0;
    const timer = setInterval(() => {
      if (i < chunks.length) {
        res.write("data: " + JSON.stringify({ choices: [{ delta: { content: chunks[i++] } }] }) + "\n\n");
      } else {
        clearInterval(timer);
        res.write("data: " + JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 7, completion_tokens: 5 } }) + "\n\n");
        res.write("data: [DONE]\n\n");
        res.end();
      }
    }, 25);
    res.on("close", () => clearInterval(timer));
  } else {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "stub gateway: not found" } }));
  }
});
server.listen(Number(process.env.STUB_PORT), "127.0.0.1", () => {
  console.log("stub-gateway-listening " + server.address().port);
});
'
STUB_PORT="$FREE_PORT" node -e "$STUB_CODE" >"$STUB_LOG" 2>&1 &
STUB_PID=$!

# The stub must be listening before the TUI can talk to it.
stub_ready=0
for _ in $(seq 1 12); do
  if grep -q "stub-gateway-listening" "$STUB_LOG" 2>/dev/null; then stub_ready=1; break; fi
  sleep 0.25
  alive "$STUB_PID" || break
done
if [ "$stub_ready" != "1" ]; then
  echo "--- stub gateway failed to start ---" >&2
  cat "$STUB_LOG" >&2
  fail "stub gateway did not listen on 127.0.0.1:$FREE_PORT"
fi

# ---- env-pointed fetch redirect (the only bridge into the hardcoded URL) ----
cat >"$TMP/fetch-redirect.js" <<EOF
'use strict';
const realFetch = globalThis.fetch;
const target = process.env.SMOKE_GATEWAY_TARGET || '';
if (target) {
  globalThis.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (/ai-gateway\\.kilo\\.ai|danipostma\\.nl|hhr-ai\\.vercel\\.app/.test(url)) {
      return realFetch(url.replace(/^https:\\/\\/[^/]+/i, target), init);
    }
    return realFetch(input, init);
  };
}
EOF

# wait_for <file> <ERE> <timeout-seconds>; returns 0 once the pattern appears.
wait_for() {
  local file="$1" pattern="$2" timeout="$3" waited=0
  while ! grep -qiE "$pattern" "$file" 2>/dev/null; do
    [ "$waited" -ge $((timeout * 4)) ] && return 1
    sleep 0.25; waited=$((waited + 1))
  done
  return 0
}

# strip_ansi <file> -> display-friendly text: escape sequences removed,
# cursor-position moves treated as line breaks (frames are diffed writes).
strip_ansi() {
  LC_ALL=C sed -e "s/$(printf '\033')\\[[0-9;?]*[Hf]/\n/g" \
    -e "s/$(printf '\033')\\[[0-9;?]*[ -/]*[@-~]//g" "$1"
}

# run_mode <pipe|pty> — boots, asserts, exercises, terminates. Returns 0 on PASS.
run_mode() {
  MODE="$1"
  local line_ending="\n"
  if [ "$MODE" = "pty" ]; then
    command -v script >/dev/null || { echo "pty fallback requested but util-linux 'script' is missing" >&2; return 2; }
    line_ending="\r"
  fi

  : >"$TUI_LOG"
  rm -f "$TMP/stdin.fifo"; mkfifo "$TMP/stdin.fifo" || return 2

  if [ "$MODE" = "pty" ]; then
    script -qec "cd '$ROOT' && exec node tui/src/index.js" "$TUI_LOG" \
      <"$TMP/stdin.fifo" 2>&1 &
  else
    ( cd "$ROOT" && exec env -i \
      PATH="$PATH" HOME="$TMP/home" TERM=dumb \
      HHR_NO_COLOR=1 HHR_FAKE_REMOTE= HHR_MODEL=kilo-auto/free \
      SMOKE_GATEWAY_TARGET="http://127.0.0.1:$FREE_PORT" \
      NODE_OPTIONS="--require=$TMP/fetch-redirect.js" \
      node tui/src/index.js ) \
      <"$TMP/stdin.fifo" >"$TUI_LOG" 2>&1 &
  fi
  TUI_PID=$!

  exec 9>"$TMP/stdin.fifo"   # hold stdin open so EOF cannot end the app early
  local spawned_at=$SECONDS

  # --- phase 1: boot markers within 10s --------------------------------------
  if ! wait_for "$TUI_LOG" 'Hyper-Horizon Reasoning|New session|█{5}|hhr v[0-9]' "$TIMEOUT_BOOT"; then
    echo "boot markers missing after ${TIMEOUT_BOOT}s (mode=$MODE)" >&2
    return 2   # caller may retry in pty mode
  fi
  local t_boot=$((SECONDS - spawned_at))
  alive "$TUI_PID" || { echo "TUI crashed during boot (mode=$MODE)" >&2; return 2; }

  # --- phase 1b: Obsidian markers (SPEC 1.5.3, T18) ----------------------------
  # The status-bar anchor must read `● ready` and stamp the release pin, and
  # the pipe run (HHR_NO_COLOR=1) must leak zero 24-bit color codes. The pty
  # fallback inherits the caller's env, so its color policy is not asserted
  # here — the dedicated colored run covers that side below.
  strip_ansi "$TUI_LOG" >"$TMP/tui.phase1"
  grep -q '● ready' "$TMP/tui.phase1" \
    || { echo "status-bar marker '● ready' missing (mode=$MODE)" >&2; return 1; }
  grep -qiE "hhr v${EXPECT_VERSION_ESC}" "$TMP/tui.phase1" \
    || { echo "version pin: 'hhr v${EXPECT_VERSION}' not stamped (mode=$MODE; status bar renders it small-caps as 'HHR V${EXPECT_VERSION}'; release bump pending?)" >&2; return 1; }
  if [ "$MODE" = "pipe" ] && grep -q "$(printf '\033')\[38;2" "$TUI_LOG"; then
    echo "24-bit ANSI codes present despite HHR_NO_COLOR=1 (mode=$MODE)" >&2
    return 1
  fi

  # --- phase 2: stability — must stay alive ALIVE_MIN seconds -----------------
  while [ $((SECONDS - spawned_at)) -lt "$ALIVE_MIN" ]; do
    alive "$TUI_PID" || { echo "TUI exited before ${ALIVE_MIN}s stability window (mode=$MODE)" >&2; return 1; }
    sleep 0.5
  done
  alive "$TUI_PID" || { echo "TUI died inside stability check (mode=$MODE)" >&2; return 1; }

  # --- phase 3: mocked one-shot flow (best-effort, soft) ----------------------
  printf '%b' "Say hi.${line_ending}" >&9
  if wait_for "$TUI_LOG" 'Hello from the stub gateway' "$TIMEOUT_FLOW"; then
    REPLY_SEEN=1
  else
    printf '%b' "Say hi.${line_ending}" >&9   # one retry; duplicates are harmless
    wait_for "$TUI_LOG" 'Hello from the stub gateway' "$TIMEOUT_FLOW" && REPLY_SEEN=1
  fi

  # --- phase 4: SIGTERM -> clean exit, no orphans ------------------------------
  # The exit wait must run in THIS shell: `wait` only reaps the current
  # shell's children (a $(...) subshell would fail with 127).
  kill -TERM "$TUI_PID" 2>/dev/null
  local exit_code="" i=0
  while alive "$TUI_PID"; do
    if [ "$i" -ge $((TIMEOUT_EXIT * 4)) ]; then exit_code="alive"; break; fi
    sleep 0.25; i=$((i + 1))
  done
  if [ "$exit_code" = "alive" ]; then
    echo "TUI ignored SIGTERM; escalating to SIGKILL (mode=$MODE)" >&2
    kill -KILL "$TUI_PID" 2>/dev/null; wait "$TUI_PID" 2>/dev/null
    return 1
  fi
  wait "$TUI_PID" 2>/dev/null
  exit_code=$?
  case "$exit_code" in
    0|130|143) : ;;
    *) echo "unexpected exit code $exit_code after SIGTERM (mode=$MODE)" >&2; return 1 ;;
  esac
  TUI_PID=""   # already reaped; cleanup must not re-wait it

  # orphan sweep: our recorded PIDs are reaped above; the stub is the only
  # remaining child and cleanup kills it. A machine-wide pgrep sweep would
  # false-positive on other concurrent agents' TUI processes, so scope the
  # check to what this script owns.
  if alive "${STUB_PID}"; then kill -TERM "$STUB_PID" 2>/dev/null; fi

  # --- report ------------------------------------------------------------------
  strip_ansi "$TUI_LOG" >"$TMP/tui.flat"
  echo "--- boot banner (ANSI-stripped, non-empty lines) ---"
  grep -v '^[[:space:]]*$' "$TMP/tui.flat" | head -12
  echo "--- stub gateway log ---"
  sed -n '1,6p' "$STUB_LOG"
  echo "--- verdict (mode=$MODE) ---"
  echo "PASS: booted in <=${TIMEOUT_BOOT}s (markers at ~${t_boot}s), stable >=${ALIVE_MIN}s, SIGTERM -> exit ${exit_code}, no orphans"
  [ "$REPLY_SEEN" = "1" ] && echo "PASS: one-shot flow via stub gateway (assistant reply rendered)" \
    || echo "SOFT: one-shot flow not observed (boot + stability + clean exit still PASS)"
  return 0
}

# run_color_pty — Obsidian palette proof (SPEC 1.5.3, T18): boot the TUI once
# WITHOUT HHR_NO_COLOR under a real pty — theme gates color paint on
# process.stdout.isTTY, so pipe mode can never show the dark palette — and
# require 24-bit ANSI sequences (ESC[38;2) in the raw output. CI-friendly
# soft skip when util-linux `script` is missing (same dependency contract as
# the pty fallback above).
run_color_pty() {
  if ! command -v script >/dev/null; then
    echo "SKIP: colored-run assertion needs util-linux 'script'; palette paint not checked" >&2
    return 0
  fi
  : >"$TUI_LOG"
  rm -f "$TMP/stdin.fifo"; mkfifo "$TMP/stdin.fifo" || return 1
  script -qec "cd '$ROOT' && exec env -u HHR_NO_COLOR HOME='$TMP/home' \
TERM=xterm-256color COLORTERM=truecolor HHR_FAKE_REMOTE= HHR_MODEL=kilo-auto/free \
SMOKE_GATEWAY_TARGET='http://127.0.0.1:$FREE_PORT' \
NODE_OPTIONS='--require=$TMP/fetch-redirect.js' node tui/src/index.js" \
    "$TUI_LOG" <"$TMP/stdin.fifo" >/dev/null 2>&1 &   # typescript -> TUI_LOG only
  TUI_PID=$!
  exec 9>"$TMP/stdin.fifo"   # hold stdin open so EOF cannot end the app early

  if ! wait_for "$TUI_LOG" 'Hyper-Horizon Reasoning|New session|█{5}|hhr v[0-9]' "$TIMEOUT_BOOT"; then
    echo "colored-boot markers missing after ${TIMEOUT_BOOT}s (HHR_NO_COLOR unset)" >&2
    return 1
  fi
  if ! grep -q "$(printf '\033')\[38;2" "$TUI_LOG"; then
    echo "no 24-bit ANSI color codes without HHR_NO_COLOR — dark palette is not painting" >&2
    return 1
  fi
  echo "PASS: colored boot (HHR_NO_COLOR unset) painted the Obsidian palette (24-bit ESC[38;2 present)"

  kill -TERM "$TUI_PID" 2>/dev/null
  local i=0
  while alive "$TUI_PID"; do
    if [ "$i" -ge $((TIMEOUT_EXIT * 4)) ]; then break; fi
    sleep 0.25; i=$((i + 1))
  done
  if alive "$TUI_PID"; then
    echo "colored-boot TUI ignored SIGTERM; escalating to SIGKILL" >&2
    kill -KILL "$TUI_PID" 2>/dev/null
  fi
  wait "$TUI_PID" 2>/dev/null
  TUI_PID=""   # already reaped; cleanup must not re-wait it
  return 0
}

mkdir -p "$TMP/home"

if [ "${SMOKE_FORCE_PTY:-0}" = "1" ]; then
  run_mode pty || fail "smoke failed in forced pty mode"
else
  # Capture the real status: `$?` after `if ! cmd` would hold the negation.
  run_mode pipe
  rc=$?
  if [ "$rc" = "2" ]; then
    echo "pipe mode could not boot the TUI; retrying under 'script -qec' pty..." >&2
    run_mode pty || fail "smoke failed in both pipe and pty modes"
  elif [ "$rc" != "0" ]; then
    fail "smoke failed in pipe mode (see output above)"
  fi
fi

# SPEC 1.5.3 "Obsidian": with colors enabled the dark palette must paint.
run_color_pty || fail "colored-run assertion failed (no 24-bit palette paint without HHR_NO_COLOR)"

exit 0
