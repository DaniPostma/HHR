# RULE 7: ZERO SCRIPTED CODEGEN & ZERO FAKE BLOAT

1. **BANNED: GENERATOR SCRIPTS & REPETITIVE CLONES:**
   - You are STRICTLY FORBIDDEN from running `node -e`, `python`, `awk`, `sed`, or shell loops to auto-generate lines of code, numbered function families (`fn1`..`fn3500`), lookup arrays, or copy-pasted blocks.
   - Every single line of code you write MUST be directly emitted as unique, hand-authored logic in your file edit / write tool calls.

2. **UNIQUE LOGIC ONLY (NO DEAD REPETITION):**
   - Duplicate or near-duplicate functions, numbered stage chains, comment padding, and blank-line inflation count as **0 LoC** and result in immediate termination.
   - Every function, branch, and error handler must perform distinct, genuine work on real runtime data structures.

3. **20,000+ UNIQUE LoC TARGET PER UPDATE (MATCHING RULE 1):**
   - Write **20,000+ lines of genuine, unique, non-repetitive code** directly across consecutive tool-call batches per update until the full feature set and 20,000+ LoC quota from `rule1.md` are met.

