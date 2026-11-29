'use strict';

module.exports = [
  {
    "name": "typescript",
    "description": "Strict TypeScript architecture, discriminated unions, type narrowing, and zero-any safety.",
    "category": "Language",
    "principles": [
      "Enable strict mode, noUncheckedIndexedAccess, and exactOptionalPropertyTypes whenever configuring tsconfig.",
      "Model domain states with discriminated unions instead of boolean flag soup (`isLoading`, `isError`, `hasData`).",
      "Prefer `unknown` over `any` at all trust boundaries; narrow with runtime type guards or schema validators.",
      "Derive types from single sources of truth (`typeof config`, Zod/Valibot schemas, `as const` tuples).",
      "Keep public function return types explicit so breaking signature changes fail immediately at definition sites.",
      "Favor structural readonly interfaces (`readonly T[]`, `Readonly<Record<K, V>>`) to prevent accidental mutation.",
      "Use `satisfies` to validate object literals against a contract without widening literal inference.",
      "Isolate ambient `.d.ts` shims and never suppress errors with `@ts-ignore` (use `@ts-expect-error` with reason if unavoidable)."
    ],
    "patterns": [
      "Exhaustiveness helper `assertNever(x: never): never` in switch default branches over tagged unions.",
      "Branded opaque primitives (`type UserId = string & { readonly __brand: unique symbol }`) for ID safety.",
      "Result/Outcome objects (`{ ok: true, data } | { ok: false, error }`) for recoverable domain errors.",
      "Mapper/adapter boundary parsing raw JSON/API payloads before passing typed structs downstream.",
      "Generic utility constraints `<T extends Record<string, unknown>>` over loose `<T = any>`.",
      "Const enums avoided in favor of `const FOO = { ... } as const; type Foo = (typeof FOO)[keyof typeof FOO];`.",
      "Path aliases resolved consistently across `tsconfig.json`, bundler, and test runner.",
      "Barrel `index.ts` files kept minimal to prevent circular runtime initialization bugs."
    ],
    "pitfalls": [
      "Array/Record indexing `arr[i]` or `map[key]` silently typed without `undefined` unless `noUncheckedIndexedAccess` is on.",
      "Type assertions (`as Foo`) masking runtime shape mismatches after refactors or API drift.",
      "`Object.keys(obj)` returning `string[]` instead of `(keyof T)[]` due to structural subtyping.",
      "Forgotten `await` on floating Promises in event handlers (`no-floating-promises`).",
      "Circular `import type` vs runtime value imports causing `undefined` exports in CJS/ESM interop.",
      "Overusing conditional/mapped types until compiler error messages become unreadable.",
      "Spreading optional `{ ...opts }` where explicit `undefined` overwrites defaults unless `exactOptionalPropertyTypes` is checked.",
      "Mixing `.js` / `.ts` extensions inconsistently under `NodeNext` moduleResolution."
    ],
    "commands": [
      "npx tsc --noEmit",
      "npx tsc --noEmit --strict",
      "npm run typecheck && npm run lint",
      "npx vitest run"
    ],
    "checklist": [
      "Zero new `any`, `as any`, or `@ts-ignore` introduced.",
      "External JSON, env vars, and request inputs validated before typed access.",
      "Switch statements over unions handle every variant or assert `never`.",
      "`tsc --noEmit` exits 0 after final edits."
    ]
  },
  {
    "name": "react-nextjs",
    "description": "React & Next.js App Router performance, Server/Client boundaries, hooks hygiene, and hydration safety.",
    "category": "Frontend",
    "principles": [
      "Default to Server Components in Next.js App Router; add `\"use client\"` only at the smallest interactive leaf.",
      "Treat `useEffect` as an escape hatch for external synchronization, never for derived state or event logic.",
      "Derive computed values directly during render (or `useMemo` only when profiling shows real cost).",
      "Keep server secrets, DB clients, and privileged tokens strictly inside Server Components, Route Handlers, or Server Actions.",
      "Pass stable keys based on persistent IDs, never array indices when items reorder, insert, or delete.",
      "Co-locate data fetching with components or parallelize via `Promise.all` to eliminate request waterfalls.",
      "Handle loading, empty, and error states explicitly (`loading.tsx`, `error.tsx`, `ErrorBoundary`).",
      "Validate every Server Action and Route Handler input on the server regardless of client form checks."
    ],
    "patterns": [
      "URL search params (`useSearchParams` / server `searchParams`) for shareable filter, sort, and pagination state.",
      "Optimistic updates with automatic rollback on server error (`useOptimistic` / React Query `onMutate`).",
      "Cleanup AbortController signals inside async effects to prevent race-condition stale state overwrites.",
      "Dynamic imports (`next/dynamic`) for heavy client-only charts, editors, or WebGL canvases.",
      "Explicit cache invalidation (`revalidatePath` / `revalidateTag`) after mutations.",
      "Compound components or render-clean props instead of 15-boolean prop drilling.",
      "Image dimensions specified via `next/image` or explicit aspect-ratio containers to guarantee zero CLS.",
      "Streaming Suspense boundaries around slow independent panels while keeping shell interactive."
    ],
    "pitfalls": [
      "Hydration mismatch caused by `Date.now()`, `Math.random()`, `window`, or `localStorage` during initial SSR render.",
      "Missing or over-broad `useEffect` dependency arrays triggering infinite render/fetch loops.",
      "Passing non-serializable functions, Dates, or Maps across Server-to-Client component boundaries.",
      "Mutating React state arrays/objects in place (`state.items.push(...)`), silently skipping re-renders.",
      "Importing client-only libraries at top level of shared modules executed on the server.",
      "Leaking `NEXT_PUBLIC_*` mental mistakes by placing sensitive keys in client bundles.",
      "Unbounded waterfall awaits inside nested Server Components without `Promise.all` or Suspense.",
      "Using `useCallback`/`useMemo` everywhere around cheap primitives without stable consumer memoization."
    ],
    "commands": [
      "npm run lint && npm run typecheck && npm run build",
      "npx next typegen && npx tsc --noEmit",
      "npm test"
    ],
    "checklist": [
      "Client/Server boundary is minimal and contains zero server-only secrets.",
      "No SSR/client hydration mismatches (`typeof window` guarded post-mount if needed).",
      "Every async effect cleans up subscriptions, timers, and AbortControllers.",
      "Production build (`next build`) and typecheck pass with zero errors."
    ]
  },
  {
    "name": "css-design-system",
    "description": "Clean responsive CSS architecture, semantic tokens, accessibility contrast, layout stability, and motion restraint.",
    "category": "Frontend",
    "principles": [
      "Use design tokens (CSS custom properties) for colors, spacing, radii, typography, and z-index layers.",
      "Prefer Flexbox and CSS Grid over fragile absolute positioning or magic-number margins.",
      "Design mobile-first responsive breakpoints and test 320px, 768px, and 1440px+ viewports.",
      "Maintain WCAG AA contrast (>= 4.5:1 body text, >= 3:1 large text/UI controls) and visible `:focus-visible` outlines.",
      "Keep CSS specificity flat (classes / `:where()` / `@layer`) — never rely on `!important` wars.",
      "Reserve animations strictly for compositor-friendly properties (`transform`, `opacity`) and honor `prefers-reduced-motion`.",
      "Respect fluid typography (`clamp()`), comfortable line lengths (`55ch–70ch`), and clean whitespace hierarchy.",
      "Verify zero horizontal overflow (`scrollWidth <= innerWidth`) across mobile and desktop."
    ],
    "patterns": [
      "Root `:root` palette + spacing scale (`4px`/`8px` grid) shared consistently across pages.",
      "`minmax(0, 1fr)` on CSS Grid tracks so long unbroken strings/code blocks do not blow out columns.",
      "`gap` for spacing between siblings instead of fragile `:last-child` margin hacks.",
      "Logical properties (`margin-inline`, `padding-block`, `inset-inline-start`) for clean RTL/layout consistency.",
      "Sticky headers with explicit height and `scroll-padding-top` so anchor links never hide behind the navbar.",
      "`aspect-ratio` placeholders on media cards to prevent layout shift.",
      "Interactive states covered uniformly: `:hover`, `:focus-visible`, `:active`, `:disabled`.",
      "Light/dark surface contrast checked on borders, muted labels, and pills alike."
    ],
    "pitfalls": [
      "Animating `width`, `height`, `top`, `left`, or `box-shadow` in continuous loops causing layout thrash/jank.",
      "Using `outline: none` without a custom `:focus-visible` ring, breaking keyboard accessibility.",
      "Forgetting `min-width: 0` on flex children containing `overflow: hidden` / ellipsis truncation.",
      "Using `100vh` on mobile browsers where dynamic toolbars clip bottom controls (`100dvh` instead).",
      "Z-index escalation (`z-index: 999999`) creating hidden stacking-context bugs (`transform`/`opacity` traps).",
      "Text unreadable over gradients/images without scrims or contrast verification.",
      "Overflowing tables/code blocks breaking mobile page width instead of wrapping or `overflow-x: auto`.",
      "Conflicting stylesheet rules loaded in uncertain order."
    ],
    "commands": [
      "npm run build",
      "npx stylelint \"**/*.css\""
    ],
    "checklist": [
      "Zero horizontal scrollbars on mobile (375px) or desktop (1440px).",
      "WCAG contrast and visible `:focus-visible` rings verified on all interactive elements.",
      "Reduced-motion preference respected; no layout-thrashing animations."
    ]
  },
  {
    "name": "tui-terminal",
    "description": "ANSI-safe terminal rendering, Grapheme cell widths, raw mode cleanup, flickering prevention, and key/mouse handling.",
    "category": "UI",
    "principles": [
      "Always restore terminal state (`\u001b[0m`, show cursor `\u001b[?25h`, disable mouse tracking, exit alt screen `\u001b[?1049l`) on exit, crash, and SIGTERM.",
      "Compute visible widths stripping ANSI CSI/OSC sequences and accounting for wide CJK/emoji graphemes (2 cells) and zero-width marks.",
      "Clip strings ANSI-safely (preserving active escapes and appending `\u001b[0m`) — never slice raw `.slice(0, w)` over escape codes.",
      "Render off-screen to frame line arrays and diff or write one synchronized frame buffer (`\u001b[?2026h ... \u001b[?2026l` or line-diff) to eliminate flicker.",
      "Handle terminal resize (`SIGWINCH` / `process.stdout.on(\"resize\")`) and tiny terminals (`w < 20`, `h <= 3`) without negative `.repeat()` crashes.",
      "Guard every color helper against `HHR_NO_COLOR=1`, `TERM=dumb`, and non-TTY pipes.",
      "Clamp scroll/wheel bursts gently and separate keyboard wrap vs mouse-wheel clamping.",
      "Never write raw `console.log` inside alternate-screen TUI loops."
    ],
    "patterns": [
      "Line-by-line frame diffing so unchanged rows aren't re-emitted on cursor blink or partial updates.",
      "SGR (`\u001b[<b;x;yM`) + X10 mouse packet parser coalescing fast wheel bursts onto one 16ms tick.",
      "Buffered stdin parser distinguishing bare `Esc` key from multi-byte arrow/function CSI sequences.",
      "CJK / emoji / combining-mark grapheme cell measurement (`Intl.Segmenter` + East Asian Width ranges).",
      "Coalesced keystroke batch flushing with immediate fallback when idle/un-animated.",
      "Strict box geometry helper (`inner = Math.max(1, panelWidth - 4)`) ensuring top/body/bottom borders always match exact width.",
      "Dual-mode support: truecolor 24-bit RGB -> ANSI-256 fallback -> 16-color -> monochrome.",
      "Automated headless PTY tests exercising boot, typing, resize, scrolling, and clean SIGTERM shutdown."
    ],
    "pitfalls": [
      "Negative repeat count (`\"─\".repeat(w - len)`) crashing with `RangeError` on narrow splits/resizes!",
      "Using `.length` instead of visible cell width when padding rows containing ANSI colors or Unicode box/emoji glyphs.",
      "Blocking the event loop with synchronous subprocesses inside the render loop.",
      "Leaving stdin in raw mode or hiding the cursor after an uncaught exception.",
      "Wrapping cursor past the final column causing terminal auto-wrap corruption of the whole frame.",
      "Assuming `wheelup`/`wheeldown` means the same sign across top-anchored views (`patchNotesScroll`) and bottom-anchored views (`chatScroll`).",
      "Unbounded scroll bursts jumping 30+ lines from a single macOS/Linux trackpad flick.",
      "Swallowing `Esc` keypress inside CSI timeouts or misparsing bracketed paste (`\u001b[200~...\u001b[201~`)."
    ],
    "commands": [
      "node --check src/*.js bin/*.js",
      "bash tui-smoke.sh"
    ],
    "checklist": [
      "Every `.repeat()` argument wrapped in `Math.max(0, ...)`.",
      "Narrow terminal widths (`20x6`) and wide layouts (`160x50`) render without crashes or wrap corruption.",
      "Clean terminal state restored on SIGINT, SIGTERM, and exceptions.",
      "PTY smoke test passes cleanly."
    ]
  },
  {
    "name": "regex-master",
    "description": "Safe linear-time regexes, ReDoS avoidance, lookaround clarity, Unicode boundaries, and edge-case tests.",
    "category": "Language",
    "principles": [
      "Avoid nested quantifiers (`(a+)+`, `(.*a)*`, `(\\s|\\S)+`) that cause exponential ReDoS backtracking on non-matching strings.",
      "Prefer simple string methods (`startsWith`, `includes`, `split`, structured parsers) when regex isn't needed.",
      "Compile static regexes once at module top level instead of recreating `new RegExp()` inside tight loops.",
      "Escape untrusted literal user strings (`escapeRegExp`) before passing them to `new RegExp(...)`.",
      "Avoid stateful `/g` or `/y` flags on shared module-level RegExp constants (their `.lastIndex` mutates across calls!).",
      "Handle `\r?\n` CRLF line endings cleanly alongside `\n` in cross-platform text parsers.",
      "Consider astral Unicode code points and ANSI escape sequences when matching characters vs terminal cells.",
      "Write explicit positive, negative, and pathological long-string test cases for every complex regex."
    ],
    "patterns": [
      "`[^\\s]+` / negated character classes instead of greedy `.*` where delimiters exist.",
      "Named capture groups `(?<name>...)` for self-documenting regex matches.",
      "Non-capturing groups `(?:...)` whenever grouping only for alternation or quantifiers.",
      "Fresh `matchAll()` iterator instead of manual `while ((m = re.exec(s)))` mutations on shared regexes.",
      "Bounded quantifiers `{0,160}` on identifiers, URLs, and header fields.",
      "Anchored patterns `^...$` for validation checks so partial substrings don't falsely pass.",
      "`escapeRegExp(str) = str.replace(/[.*+?^${}()|[\\]\\\\]/g, \"\\\\$&\")`.",
      "Input length guard (`if (s.length > MAX_LEN) return false`) before applying complex expressions."
    ],
    "pitfalls": [
      "Sharing `const RE = /foo/g;` globally across calls, causing alternating `true`/`false` bugs via `lastIndex`!",
      "Using `.test()` on a `/g` regex inside `.filter()` and silently skipping every other matching item.",
      "Greedy `.*` eating across multiple lines or multiple delimiters (`\"<p>a</p><p>b</p>\".match(/<p>.*<\\/p>/)`).",
      "Catastrophic backtracking (ReDoS) hanging Node/Python for minutes on 40 repeated chars.",
      "Forgetting `\\r?\\n` on Windows/HTTP bodies when matching `$` or line headers.",
      "Assuming `.` matches newlines without the `/s` flag.",
      "Unescaped user `.` or `+` or `[` crashing `new RegExp(userInput)` with `SyntaxError`.",
      "Parsing nested HTML/JSON/balanced brackets with regex instead of a real parser."
    ],
    "commands": [
      "node -e \"console.log(/test/.test('test'))\""
    ],
    "checklist": [
      "No nested quantifiers or catastrophic backtracking patterns.",
      "No shared module-level regexes carrying `/g` or `/y` flags across `.test()`/`.exec()` calls.",
      "Untrusted inputs escaped via `escapeRegExp` and length-bounded.",
      "Positive, negative, and CRLF edge cases tested."
    ]
  },
  {
    "name": "web-accessibility",
    "description": "WCAG AA semantic HTML, keyboard navigation, ARIA correctness, focus management, and screen-reader clarity.",
    "category": "Frontend",
    "principles": [
      "First rule of ARIA: use native semantic HTML (`<button>`, `<a href>`, `<nav>`, `<main>`, `<label>`) instead of clickable `<div>`s.",
      "Every interactive control must be keyboard operable (`Tab`, `Enter`, `Space`, `Escape`, arrow keys inside menus) with visible focus.",
      "Manage focus cleanly when opening/closing modals, popovers, and drawers (`Escape` closes & restores focus to trigger).",
      "Associate every input with an explicit `<label>` or `aria-label` and describe errors via `aria-describedby` / `aria-invalid`.",
      "Keep heading hierarchy sequential (`h1` -> `h2` -> `h3`) without skipping levels for font styling.",
      "Provide descriptive `alt` text on informative images and `alt=\"\"` + `aria-hidden=\"true\"` on decorative icons.",
      "Meet contrast ratios (>= 4.5:1 text, >= 3:1 UI borders/icons) and avoid communicating state by color alone.",
      "Respect `prefers-reduced-motion` and use `aria-live=\"polite\"` sparingly for important status updates."
    ],
    "patterns": [
      "`<button type=\"button\">` for actions, `<a href=\"...\">` for navigation.",
      "Skip-to-content link at top of page layout.",
      "`aria-expanded`, `aria-controls`, `aria-haspopup` synced dynamically on launcher menus/accordions.",
      "`role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"...\"` with Tab trap + Esc close on modal dialogs.",
      "Icon-only buttons always carrying descriptive `aria-label`.",
      "Custom focus styles via `:focus-visible` so mouse clicks stay clean while keyboard focus glows clearly.",
      "Table `<th scope=\"col|row\">` headers and `<caption>`.",
      "Readable link labels (\"Read docs\") rather than \"Click here\"."
    ],
    "pitfalls": [
      "`<div onClick={...}>` inaccessible to Tab/Enter/Space and invisible to screen readers.",
      "`outline: none` on `*` / `button` destroying keyboard navigation visibility.",
      "Placeholder text used as a substitute for `<label>` (disappears on focus, low contrast).",
      "Opening a popover/modal without `Escape` handling or leaving screen-reader focus behind an overlay.",
      "Color-only indicators (red/green dots without icon or text label).",
      "Duplicate `id` attributes breaking `for` / `aria-labelledby` associations.",
      "Low-contrast light-grey muted text (`#9aa0a6` on `#ffffff`) failing WCAG AA.",
      "Auto-playing distracting animations with no reduced-motion escape."
    ],
    "commands": [
      "npm run build"
    ],
    "checklist": [
      "Entire primary flow completes using Keyboard only (Tab / Shift+Tab / Enter / Space / Esc).",
      "Native semantic elements used; icon buttons have `aria-label`.",
      "Contrast ratios and visible `:focus-visible` outlines verified."
    ]
  },
  {
    "name": "browser-extension",
    "description": "Manifest V3 service workers, least-privilege permissions, CSP safety, content-script isolation, and messaging.",
    "category": "Frontend",
    "principles": [
      "Treat MV3 service workers as ephemeral: persist all state to `chrome.storage`, never rely on in-memory globals across sleep.",
      "Request minimal `permissions` and `host_permissions`; prefer `activeTab` over `<all_urls>` whenever possible.",
      "Keep content scripts strictly isolated from untrusted page JS (`isolated world`); sanitize all DOM data passed over messages.",
      "Never load remote hosted code or use `eval` / `new Function` (violates MV3 CSP and store policy).",
      "Validate `sender.id === chrome.runtime.id` and message shapes inside `runtime.onMessage` listeners.",
      "Use `chrome.alarms` instead of long `setTimeout` / `setInterval` inside MV3 background workers.",
      "Handle async `sendResponse` carefully (return `true` synchronously, or return a Promise safely).",
      "Clean up injected DOM/listeners cleanly on navigation/SPA transitions."
    ],
    "patterns": [
      "Typed message router validating `{ type, payload }` before acting.",
      "Storage wrapper batching `chrome.storage.local` reads/writes cleanly.",
      "MutationObserver with debounce for dynamic SPA sites.",
      "Offscreen documents when DOM/audio/clipboard APIs are needed from service worker.",
      "`declarativeNetRequest` rules instead of blocking webRequest.",
      "Error boundary + user-visible status badge on API/permission issues.",
      "Explicit `web_accessible_resources` scoped strictly to required origins.",
      "Cross-browser `browser || chrome` compatibility shims tested cleanly."
    ],
    "pitfalls": [
      "Keeping session state only in `let cache = {}` inside `background.js` — wiped every 30s when SW suspends!",
      "Using `innerHTML` with scraped webpage titles/strings inside extension popup (`chrome-extension://` XSS!).",
      "Leaving `<all_urls>` when one origin suffices (rejected in Chrome Web Store review).",
      "Forgetting `return true` in `onMessage` listener with async `sendResponse`, causing \"message port closed\" errors.",
      "Duplicate content script injection stacking multiple listeners on SPA routes.",
      "Exposing powerful background actions (`fetch`, storage dump) to `window.postMessage` from hostile webpages.",
      "Registering listeners conditionally *after* an `await` inside service worker startup (dropped on wake!).",
      "Missing graceful handling when `chrome.tabs` returns restricted `chrome://` URLs."
    ],
    "commands": [
      "npm run build && npm test"
    ],
    "checklist": [
      "Zero persistent state held solely in MV3 service worker RAM; alarms replace timers.",
      "Listeners registered synchronously at top level of background script.",
      "No `innerHTML` of untrusted page text; minimal permissions requested."
    ]
  }
];
