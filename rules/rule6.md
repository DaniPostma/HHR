# RULE 6: HEAVYWEIGHT MODULES & HARD WIRING (TARGET FILES ONLY)
- Only apply size floors to the specific files you create or modify in the current task (+1,000+ LoC per touched file). Do NOT audit untouched legacy files in src/.
- Every module you create or touch MUST be imported and actively invoked in src/app.js, src/tools.js, src/agent.js, or bin/hhr.js.
- Verify with node --check and node bin/hhr.js --help before finishing.
