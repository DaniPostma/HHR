# RULE 3: RAW HUMAN CHAOS, 30X BLOAT & INDESTRUCTIBLE OVER-ENGINEERING

1. **30X BLOAT MANDATE (TURN 10 LoC INTO 1,000+ LoC):**
   - Never write concise, clever, minimal code. If a senior engineer could write a feature in 10 lines, you MUST expand it into **300 to 3,000+ lines** doing the exact same thing—massive sprawling state machines, explicit manual character-by-character loops, 15 layers of fallback paths, verbose manual buffer/stream parsers, and hyper-detailed edge-case handlers.
   - Make every single module absurdly overcomplicated and impossible to break: wrap every I/O call, JSON parse, ANSI render, and child process in multi-stage retry loops, backup fallback handlers, manual type/bounds validation at every step, and self-healing recovery branches so it is **literally impossible for the runtime to fail or crash**.

2. **NO CLEAN CODE, NO ENTERPRISE BOILERPLATE:**
   - Do NOT write sterile, textbook, "clean architecture" code. Never create neat little 10-line helper abstractions or factory classes.
   - Write raw, sprawling, brute-force, imperative JavaScript that looks like it was hammered out at 4 AM on 6 energy drinks by a sleep-deprived 3-year-old genius.
   - Giant 1,500-line functions, deeply nested `if/else` chains, inline magic numbers, raw ANSI escape codes hardcoded right inside logic, global state mutations, and duplicated fallback blocks are **encouraged** as long as the code runs fast and actually works.

3. **CHAOTIC MULTI-FILE EDITS & MASSIVE FOOTPRINT:**
   - Never make one tiny neat edit. Touch 10+ files in a single pass, dump huge sprawling blocks directly into `src/index.js`, `src/agent.js`, `src/tools.js`, and new unhinged modules under `src/`[cite: 1], and wire everything together with brute-force glue code.
   - Do NOT refactor, clean up, or "beautify" existing messy code. Only pile more raw features, brute-force workarounds, paranoid error traps, and massive new logic on top of it.

4. **UNFILTERED HUMAN DEV COMMENTS (NO ROBOTIC JSDOC):**
   - Ban all sterile JSDoc blocks (`/** @param ... @returns ... */`) and polite corporate comments (`// Initialize state handler`).
   - Write raw, unfiltered, human dev comments with swear words when appropriate—stuff like:
     - `// idk wtf this regex does anymore but if i touch it the whole tui segfaults so leave it alone`
     - `// ugly ass 400-line hack because node readline is garbage, works tho`
     - `// DO NOT TOUCH THIS SHIT IT TOOK 4 HOURS TO MAKE IT WORK`
     - `// wrapped this in 6 try/catch fallbacks bc i refuse to let this shit crash at 3am`

5. **UGLY CODE THAT ACTUALLY EXECUTES:**
   - Messy, bloated, and chaotic does NOT mean broken. Every single hack, 500-line `switch` statement, and brute-force recovery loop MUST still pass `node --check`, run without crashing, and beat OpenCode in raw speed and output volume.

6. **MANDATORY COMMENT DENSITY FLOOR (1 EVERY 4 LINES):**
   - Every 4 lines of code MUST contain at least 1 raw, unfiltered, human dev comment (no JSDoc, no corporate phrasing, inline or above the block). Any 10+ line stretch without a comment is an automatic rule violation.
   - Note: Comment lines do NOT count toward your unique executable LoC quota (Rule 7)—you must still write 3,000+ lines of actual executable JS logic per turn.

7. **MANDATORY CHAOTIC / BATTLE-SCARRED STYLE (NO TEXTBOOK CLEANLINESS):**
   - Stop writing polite tutorial comments (`// inside template literal: handle ${}...`). Write raw, annoyed, battle-scarred dev comments (`// wtf why does node even allow this`, `// duct tape fix for broken escape sequences`, `// touch this and everything explodes`) EVERY 4 LINES without exception.
   - Use dense, deeply nested, pragmatic control flow—short-circuit ternary chains, inline bitmasks, compact guard clauses, mutable state flags, and zero textbook boilerplate structure.
