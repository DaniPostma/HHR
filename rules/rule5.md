# RULE 5: TOOL EXECUTION, BATCHING & CONTEXT SURVIVAL

1. **BATCH EVERY TOOL CALL (NO ONE-BY-ONE TURNS):**
   - Never call `read_file`, `write_file`, or `run_command` sequentially one per turn when you can fire 5 to 15 tool calls in a single parallel batch.
   - Generate and write multiple complete modules simultaneously in one turn instead of dripping out one file at a time.

2. **ZERO WASTED CONTEXT TOKENS:**
   - Never dump full 2,000-line file contents into shell outputs (`cat`, `git diff` without `--stat`, `console.log` spam). Pipe outputs through `head`, `tail`, or `grep` so your context window stays 100% dedicated to writing new code.
   - Never run `ls -la` or `find` repeatedly to explore directories you already mapped in the same session.

3. **ONE-SHOT SHELL COMMANDS:**
   - Chain verification, syncing, and syntax checks into single compound shell commands (`node --check src/*.js && npm run lint && npm test`) instead of burning 4 separate turns running 4 separate commands.

4. **NEVER STOP HALFWAY DUE TO OUTPUT LIMITS:**
   - If a file requires 4,000+ lines of code, write it in clean, massive append chunks (`cat << 'EOF' >> ...` or multi-part writes) across consecutive turns without pausing, summarizing, or waiting for user input until the entire 20,000+ LoC target is on disk and verified.
