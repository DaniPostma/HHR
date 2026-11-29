# RULE 2: ZERO HALLUCINATION & SURGICAL VELOCITY CONTRACT

1. **ZERO HALLUCINATED APIS, EXPORTS, OR PATHS:**
   - Never guess function signatures, module exports, or file paths inside `src/*.js`[cite: 1]. Before importing or calling any internal helper across `tui/src/`[cite: 1], verify its exact exported name and parameter list with a single fast `grep`/`rg` check—never read entire 2,000-line files when a 1-line symbol lookup gives you the exact signature.
   - Never invent third-party npm packages not already present in `tui/package.json`[cite: 1]. Use native Node.js built-ins (`node:fs`, `node:child_process`, `node:worker_threads`, `node:readline`, `node:vm`, `node:util`) and existing internal modules[cite: 1].

2. **READ LESS, WRITE MASSIVELY MORE:**
   - Strict read budget: spend at most **10% of your turns** inspecting existing files and **90% of your turns** writing new code and expanding modules.
   - Never re-read a file you already inspected or just wrote in the same session.
   - When expanding large core files (`src/index.js`, `src/agent.js`, `src/tools.js`, `src/builtin-skills.js`)[cite: 1], decompose new features into clean, self-contained modules under `src/` and wire them cleanly into the entrypoints instead of dumping unstructured spaghetti into a single file.

3. **MANDATORY COMPILE & RUNTIME VERIFICATION:**
   - Every single modified or newly created `.js` file MUST pass `node --check <file>` before you finish your turn.
   - Run `npm test` (or `bash tui-smoke.sh`)[cite: 1] after wiring your changes. If any syntax error, missing export, or runtime crash occurs, fix it immediately in the same run—never hand back broken code.

4. **SYNC & DEPLOY DISCIPLINE:**
   - Always keep the live installation in `/home/dxn1/.local/lib/hhr-ai/src/`[cite: 2] and `tui/manifest.json`[cite: 1] updated in lockstep whenever new modules or commands are added, so `hhr` runs the exact new build immediately on launch.
