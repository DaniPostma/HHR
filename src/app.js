// Dear programmer:
// When I wrote this code, only god and
// I knew how it worked.
// Now, only god knows it!
//
// Therefore, if you are trying to optimize
// this file and it fails (most surely),
// please increase this counter as a
// warning for the next person:
//
// total_hours_wasted_here = 242 (23h improving with AI + 219h manual code improvements)
//

const { stripAnsi } = require('./ansi');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

const theme = require('./theme');
const { Chat } = require('./chat');
const { renderMarkdown } = require('./markdown');
const { Input } = require('./input');
const { Tabs, MAX_OPEN_SESSIONS } = require('./tabs');
const { renderSidebar } = require('./ui/sidebar');
const { extractAtToken, filterAtFiles, renderFilePicker } = require('./ui/file-picker');
const { renderModelPickerOverlay, updateModelQuery } = require('./ui/model-picker');
const { createCheckpointStore, renderRewindPickerOverlay } = require('./ui/rewind-picker');
const gitOverlayMod = require('./ui/git-overlay');
const historyOverlayMod = require('./ui/history-overlay');
const devtoolsPanelMod = require('./ui/devtools-panel');
const commandPaletteMod = require('./ui/command-palette');
const { createParticleField, renderUpdateModalOverlay } = require('./ui/update-modal');
const workflowViewMod = require('./ui/workflow-view');
const cliUpdater = require('./updater');
const { probeGitState } = require('./diagnostics-engine');
const providerView = require('./providerview');
const providersLib = require('./providers');
const palette = require('./palette'), { renderPalette, COMMANDS } = palette;
const { renderShortcuts, renderShortcutsOverlay, SHORTCUTS, getShortcut } = require('./shortcuts');
let extraCommandsMod = null;
try { extraCommandsMod = require('./commands/extra-commands'); } catch (_) { extraCommandsMod = null; }
const { renderPermissions, PERMISSION_MODES } = require('./permissions');
const update = require('./update');
const agent = require('./agent');
const status = require('./status');
const gateway = require('./gateway');
const skills = require('./skills');
const settings = require('./settings');
const { createSessionStore } = require('./session_store');
// 1.7.1: guarded — a partial install must degrade, never crash on boot.
let exportSession = null;
try { ({ exportSession } = require('./exporter')); } catch (_) { exportSession = null; }
let cost = null;
try { cost = require('./cost'); } catch (_) { cost = null; }
const localTools = require('./tools');
// Silk 1.5.1: one shared animation scheduler (anim.js) and the high-quality
// progress engine (progress.js, both K2). The shell owns no animation timers
// of its own — everything animated renders from the scheduler's frame counter.
const anim = require('./anim');
const { createProgress } = require('./progress');

// ---------------------------------------------------------------------------
// Obsidian 1.5.2 guarded sibling wiring (SPEC-160 wave). T13 (diffview.js) and
// T15 (onboarding.js) build in parallel; both are consumed through guards so
// this shell boots cleanly before, while, and after they land. diffview
// availability is noted here for the chat/tools owners (T3/T14): the shell
// exposes nothing and owns no diff rendering of its own. onboarding is polled
// below (maybeShowOnboarding) so a first-run user gets the welcome once the
// module and its settings flag exist.
// ---------------------------------------------------------------------------
let diffview = null;
try { diffview = require('./diffview'); } catch (_) { diffview = null; }
let onboarding = null;

// ---------------------------------------------------------------------------
// GOAT-2 Claude-style wave (spinner.js, composer.js, approval.js, wordiff.js).
// The four sibling modules build in parallel; every one of them is consumed
// through the same throttle-and-cache guard the cockpit modules use above, so
// this shell boots — and keeps every pre-wave flow — before, while, and after
// they land. Each consumer (verb line, composer area, approval card/keys,
// diff hunk pairs) falls back to the exact pre-wave behavior when its module
// is absent, exports nothing usable, or throws. claudeModulesAttached()
// reports the attach state for the one-shot integration banner below.
// ---------------------------------------------------------------------------
const CLAUDE_STYLE_MODULES = ['spinner', 'composer', 'approval', 'wordiff'];
const CLAUDE_STYLE_MODULE_RETRY_MS = 15000;
const claudeStyleCache = Object.create(null); // name -> module or null
let claudeStyleLastTry = 0;
let claudeStyleBannerShown = false;
let claudeStyleBannerPending = false;

function claudeModulesAttached() {
  return CLAUDE_STYLE_MODULES.filter((key) => claudeStyleCache[key]).length;
}

// The integration banner: when all four Claude-style modules are attached,
// say so once in the system log (first-run message, GOAT-2 acceptance).
// First-run onboarding owns the empty-transcript state (its guard reads
// chat.messages.length), so while the welcome is pending the banner holds
// and flushes on dismissal instead — same first-run message, just sequenced
// after the welcome.
function maybeClaudeStyleBanner() {
  if (claudeStyleBannerShown) return;
  if (claudeModulesAttached() !== CLAUDE_STYLE_MODULES.length) return;
  const onboardingPending = typeof preferences === 'object' && preferences !== null
    && preferences.onboarded !== true
    && (!chat || !chat.messages.length)
    && typeof tryLoadOnboarding === 'function'
    && Boolean(tryLoadOnboarding());
  if (onboardingPending) {
    claudeStyleBannerPending = true;
    return;
  }
  claudeStyleBannerShown = true;
  claudeStyleBannerPending = false;
  if (chat && typeof chat.add === 'function') {
    chat.add({ role: 'system', text: 'Type a task or question to begin; type /help for commands.' });
  }
}

function claudeModule(name) {
  if (claudeStyleCache[name]) return claudeStyleCache[name];
  const now = Date.now();
  if (now - claudeStyleLastTry < CLAUDE_STYLE_MODULE_RETRY_MS) return claudeStyleCache[name] || null;
  claudeStyleLastTry = now;
  for (const key of CLAUDE_STYLE_MODULES) {
    if (claudeStyleCache[key]) continue;
    try {
      const resolved = require.resolve(`./${key}`);
      const loaded = require(`./${key}`);
      if (loaded && (typeof loaded === 'object' || typeof loaded === 'function')) claudeStyleCache[key] = loaded;
    } catch (_) {
      claudeStyleCache[key] = null;
    }
  }
  maybeClaudeStyleBanner();
  return claudeStyleCache[name] || null;
}

// Tolerant export probe: GOAT-2 modules are built in parallel, so consumers
// accept several plausible export names (and a bare function / default export)
// instead of guessing one exact shape. Returns the first function found.
function firstModuleFunction(module, names) {
  if (!module) return null;
  if (typeof module === 'function') return module;
  for (const name of names) {
    if (module && typeof module[name] === 'function') return module[name];
  }
  if (module && typeof module.default === 'function') return module.default;
  return null;
}

// ---------------------------------------------------------------------------
const { renderTaskGraph } = require('./view-taskgraph');
const { renderEvidence } = require('./view-evidence');
const { renderTimeline } = require('./view-timeline');
const { renderRollback, renderCompare } = require('./view-rollback');
const { renderPromptBox, renderCursorBlinkDelta } = require('./ui/prompt-box');

// /export palette row: the palette owner lists /export under Session with
// wording from the old inline transcript dump. Re-point that row at the
// exporter-backed command — new description, Config section — by updating the
// imported list in place (removing the stale row, inserting before the Config
// group so section grouping stays contiguous; palette.js itself stays
// untouched, same additive contract as the loop above).
const EXPORT_COMMAND = ['/export', 'Export the session as markdown or JSON', 'Config'];
const staleExportRow = COMMANDS.findIndex(([name]) => name === '/export');
if (staleExportRow >= 0) COMMANDS.splice(staleExportRow, 1);
const configGroupStart = COMMANDS.findIndex(([name]) => name === '/permissions');
COMMANDS.splice(configGroupStart >= 0 ? configGroupStart : COMMANDS.length, 0, EXPORT_COMMAND);
if (!COMMANDS.some(([name]) => name === '/rewind')) {
  COMMANDS.splice(configGroupStart >= 0 ? configGroupStart + 1 : COMMANDS.length, 0, ['/rewind', 'Restore workspace files to a previous turn checkpoint', 'Session']);
}
if (!COMMANDS.some(([name]) => name === '/git')) {
  COMMANDS.splice(configGroupStart >= 0 ? configGroupStart + 2 : COMMANDS.length, 0, ['/git', 'Interactive git stage, diff preview, commit, and branch modal', 'Git']);
}
if (!COMMANDS.some(([name]) => name === '/devtools')) {
  COMMANDS.splice(configGroupStart >= 0 ? configGroupStart + 3 : COMMANDS.length, 0, ['/devtools', 'Live telemetry, latency flame bars, memory & event inspector', 'View']);
}
if (!COMMANDS.some(([name]) => name === '/jump')) {
  COMMANDS.splice(configGroupStart >= 0 ? configGroupStart + 4 : COMMANDS.length, 0, ['/jump', 'Fuzzy command palette & action launcher (Ctrl+K)', 'Navigation']);
}

const VERSION = require('../package.json').version;
const {
  ANSI_CONTROL,
  RELEASE_NOTES,
  PIXEL_GLYPHS,
  THEME_160,
  terminalCellWidth,
  themeHexStop,
  accentHex,
  accent2Hex,
  accent2,
  truecolorEnabled,
  hexToRgb,
  gradientText,
  gradientRule,
  renderDivider,
  renderWordmark,
} = require('./tui/color-gradient');
const {
  safeToolDisplay,
  toolCallTitle,
  toolCardTitle,
  describeToolCall,
  summarizeToolResult,
  writeTextFileAtomic,
  safeExportFileName,
} = require('./tui/tool-presentation');
const {
  claudeHunkPairLines,
  colorizeDiffWithWordiff,
} = require('./tui/diff-colorizer');

let chat, tabs, input;
let updateInfo = null;
let updateError = null;
let lastRoute = null;
let view = 'home';
let whatsNewVersion = null;
let patchNotesText = '';
let patchNotesScroll = 0;
let patchNotesLayout = null;
let sessionStartedAt = null;
let sessionMessages = new Map();
let sessionTimes = new Map();
let sessionPreviews = new Map();
let sessionUsage = new Map();
const sessionModifiedFiles = new Map();
const sessionLastTool = new Map();
const sessionTtft = new Map();
const sessionWorkflows = new Map();
// /cost per-turn token records (best effort, memory only — never persisted;
// session aggregates in sessionUsage remain the durable source of truth).
let sessionTurns = new Map();
let isRunning = false;
let activeAbort = null;
let paletteSelection = 0;
let paletteTopY = 0; // screen offset of the palette panel, for click mapping
let providerTopY = 0;
let bugswatterTopY = 0;
let bugswatterState = null;
let providerSel = 0;
let providerForm = null; // wizard state for add-custom / set-key
let providerStatus = {}; // id -> { ok, text } from the last connection test
let providerConfirmRemove = null;
let paletteMessage = null;
let preferences = settings.readSettings();
let selectedModel = preferences.model;
let selectedProvider = preferences.provider;
let permissionMode = preferences.permissionMode;
let agentMode = preferences.mode || 'build';
let groundingLevel = preferences.grounding || 'standard';
let thinkingLevel = preferences.thinkingLevel || 'hyper';
let pendingPrompt = null;
let pendingToolApproval = null;
let toolApprovalMode = 'ask';
let showToolDetails = false;
let pendingInputs = [];
let modelSelection = 0;
// The picker owns its filter text. Keeping it out of the readline buffer means
// typing can never pollute the composer or re-open the slash menu behind the
// modal, and Enter can be handled directly even though readline's writer is
// guarded while the modal is open.
let modelQuery = '';
let modelCatalog = [];
let modelCatalogState = 'idle';
let modelCatalogProvider = null;
let modelCatalogRequest = 0;
let permissionSelection = 0;
let sessionSelection = 0;
let skillSelection = 0;
let inlineSelection = 0;
let inlineSuggestionsTopY = 0;
let inlineLayoutRows = [];
let dismissedAtToken = null;
let modelOverlayRegions = [];
let footerModelRegion = null;
const checkpointStore = createCheckpointStore(20);
let rewindSelection = 0;
let rewindOverlayRegions = [];
let lastHomeEscAt = 0;
let gitOverlayState = null;
let gitOverlayRegions = [];
let historyOverlayRegions = [];
let sidebarGitScreenRow = null;
let sidebarWorkflowRange = null;
let workflowOverlayState = null;
let updateModalState = null;
let updateAnimTimer = null;
let cursorBlinkOn = true;
let cursorBlinkTimer = null;
// CC19 (Ctrl+R history search, R4 #22): null when closed; otherwise
// { selection: <index into filterHistory()> }. The query lives in the
// composer input (input.value) so typing/backspace reuse readline.
let historySearch = null;
// live telemetry store & fuzzy command palette state (wired into /devtools & Ctrl+K)
const telemetryStore = devtoolsPanelMod.createTelemetryStore({ maxEvents: 300, maxSamples: 120 });
let cmdPaletteState = null;
let cmdPaletteRegions = [];
let devtoolsRegions = [];
let chatScroll = 0;
let sidebarScrollOffset = 0;
let sidebarMaxScroll = 0;
let lastSidebarStartCol = Infinity;
let lastRenderedTranscriptLines = 0;
let lastRenderedTranscriptWidth = 0;
let lastRenderedTranscriptViewport = 0;
let lastTranscriptStart = 0;
let pendingWheelDelta = 0;
let pendingWheelEvents = 0;
let wheelScrollTimer = null;
let pendingWheelSessionId = null;
let lastTranscriptWidth = 78;
let lastTranscriptViewport = 0;
let transcriptSelection = null;
let transcriptSelectionLines = new Map();
let selectionClipboardText = '';
let copyNotice = '';

let terminalModeActive = false;
let shuttingDown = false;
let sessionSaveTimer = null;
let previousFrame = null;
let previousFrameWidth = 0;
let previousFrameHeight = 0;
// Silk 1.5.1 frame core: coalesced renders on the single anim.js scheduler.
let frameUnsubscribe = null;
let frameRenderQueued = false;
let streamRenderGateUntil = 0;
let renderInProgress = false;
let workingHeartbeatActive = false;
let shellProgress = null;
let progressDetailVisible = false;
let sidebarCollapsed = false;
let workflowPaused = false;
let toastTimer = null;

// Foundry 1.5.5 cockpit state (SPEC-153 A15). Fed exclusively by agent.js
// step events ({phase:'plan'|'workflow-step'|'evidence'|...}) and small
// read-only disk probes; every consumer is render-only and degrades when the
// state or its view module is absent.
const COCKPIT_LOG_MAX = 240;
const cockpitEventLog = []; // timeline entries {ts, phase, label, detail?, status?}
let cockpitGraph = null; // last taskgraph snapshot {request, tasks:[{id,title,kind,status,deps}]}
let cockpitEvidence = null; // last evidence summary from the Atlas run
let cockpitViewScroll = null; // null = follow the newest timeline row
const COCKPIT_TASK_STATUS = new Set(['pending', 'running', 'done', 'failed', 'blocked']);

const whatsNewFile = path.join(os.homedir(), '.hhr', 'whats-new.txt');
const sessionStore = createSessionStore();

function emptySessionUsage() {
  return {
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    contextTokens: null,
    predictedTokens: null,
    rejectedPredictedTokens: null,
    predictionMetricsComplete: true,
    tokensPerSec: null,
  };
}

function recordSessionUsage(sessionId, usage) {
  if (!sessionId || !tabs || !tabs.sessions.some((session) => session.id === sessionId)) return;
  const current = { ...(sessionUsage.get(sessionId) || emptySessionUsage()) };
  if (!usage || !Number.isSafeInteger(usage.predictedTokens) || !Number.isSafeInteger(usage.rejectedPredictedTokens)) {
    current.predictionMetricsComplete = false;
  }
  for (const field of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'predictedTokens', 'rejectedPredictedTokens']) {
    const amount = usage && usage[field];
    if (!Number.isSafeInteger(amount) || amount < 0) continue;
    const total = (Number.isSafeInteger(current[field]) ? current[field] : 0) + amount;
    current[field] = Number.isSafeInteger(total) ? total : Number.MAX_SAFE_INTEGER;
  }
  // track live context window size from the latest single API round, never cumulative multi-round sum
  const roundContext = (Number.isSafeInteger(usage && usage.inputTokens) && usage.inputTokens >= 0 ? usage.inputTokens : 0)
    + (Number.isSafeInteger(usage && usage.outputTokens) && usage.outputTokens >= 0 ? usage.outputTokens : 0);
  if (roundContext > 0) current.contextTokens = roundContext;
  if (usage && Number.isFinite(Number(usage.tokensPerSec)) && Number(usage.tokensPerSec) > 0) {
    current.tokensPerSec = Number(usage.tokensPerSec);
  }
  sessionUsage.set(sessionId, current);
  // /cost per-turn history: one record per onUsage delivery that carried any
  // token counts (agent.js calls it once per turn). Capped; a huge session
  // keeps the most recent 24 turns for the per-turn table.
  const turnHasCounts = usage && ['inputTokens', 'outputTokens', 'cacheReadTokens']
    .some((field) => Number.isSafeInteger(usage[field]) && usage[field] >= 0);
  if (turnHasCounts) {
    const turns = sessionTurns.get(sessionId) || [];
    turns.push({
      inputTokens: Number.isSafeInteger(usage.inputTokens) && usage.inputTokens >= 0 ? usage.inputTokens : 0,
      outputTokens: Number.isSafeInteger(usage.outputTokens) && usage.outputTokens >= 0 ? usage.outputTokens : 0,
      cacheReadTokens: Number.isSafeInteger(usage.cacheReadTokens) && usage.cacheReadTokens >= 0 ? usage.cacheReadTokens : 0,
    });
    sessionTurns.set(sessionId, turns.slice(-24));
  }
  scheduleActiveSessionSave();
}

function sidebarSessionUsage(sessionId) {
  const usage = sessionUsage.get(sessionId) || emptySessionUsage();
  const accepted = Number.isSafeInteger(usage.predictedTokens) && usage.predictedTokens >= 0
    ? usage.predictedTokens
    : null;
  const rejected = Number.isSafeInteger(usage.rejectedPredictedTokens) && usage.rejectedPredictedTokens >= 0
    ? usage.rejectedPredictedTokens
    : null;
  const totalPredictions = accepted != null && rejected != null ? accepted + rejected : null;
  let predictionPercent = null;
  if (totalPredictions > 0) {
    predictionPercent = (accepted / totalPredictions) * 100;
  } else if (accepted != null && Number.isSafeInteger(usage.outputTokens) && usage.outputTokens > 0) {
    predictionPercent = Math.min(100, (accepted / usage.outputTokens) * 100);
  }
  // Resolve the active model against the curated catalog so a paid route is
  // never reported as free. Order: live catalog entry -> gateway metadata ->
  // curated provider model -> unknown (treated as not free).
  const activeModel = usage.model || selectedModel || '';
  let freeRoute = null;
  if (activeModel) {
    const catalogEntry = modelCatalogProvider === selectedProvider
      ? modelCatalog.find((entry) => entry && (entry.id === activeModel || entry === activeModel))
      : null;
    if (catalogEntry && typeof catalogEntry.free === 'boolean') {
      freeRoute = catalogEntry.free;
    } else {
      const metadata = typeof gateway.modelMetadata === 'function' ? gateway.modelMetadata(activeModel) : {};
      if (metadata && typeof metadata.free === 'boolean') {
        freeRoute = metadata.free;
      } else {
        const prov = providersLib && typeof providersLib.getProvider === 'function'
          ? providersLib.getProvider(selectedProvider)
          : null;
        const curated = prov && Array.isArray(prov.curatedModels) ? prov.curatedModels : [];
        const hit = curated.find((entry) => (typeof entry === 'string' ? entry : entry && entry.id) === activeModel);
        if (hit && typeof hit === 'object' && typeof hit.free === 'boolean') freeRoute = hit.free;
      }
    }
  }
  const priced = cost.sessionCost({ ...usage, free: freeRoute === true, model: activeModel });
  return {
    ...usage,
    predictedTokens: accepted,
    predictionPercent,
    model: activeModel || null,
    freeRoute,
    costUsd: Number.isSafeInteger(usage.costUsd) ? usage.costUsd : priced.costUsd,
  };
}

let exitHookRegistered = false;
function enterTerminalMode() {
  if (terminalModeActive || !process.stdout.isTTY || !process.stdin.isTTY) return;
  const moveMode = process.env.HHR_MOUSE_MOVE === '1' ? '\x1b[?1003h' : '\x1b[?1002h';
  process.stdout.write(`\x1b[?1049h\x1b[?25l\x1b[?1000h${moveMode}\x1b[?1006h\x1b[?2004h`);
  terminalModeActive = true;
  previousFrame = null;
  if (!exitHookRegistered) {
    exitHookRegistered = true;
    process.on('exit', () => { try { restoreTerminal(); } catch (_) {} });
  }
}

function restoreTerminal() {
  if (!terminalModeActive) return;
  const seq = '\x1b[0m\x1b[?2004l\x1b[?1006l\x1b[?1003l\x1b[?1002l\x1b[?1000l\x1b[?25h\x1b[?1049l';
  try {
    if (process.stdout && typeof process.stdout.fd === 'number') fs.writeSync(process.stdout.fd, seq);
    else process.stdout.write(seq);
  } catch (_) {
    try { process.stdout.write(seq); } catch (_) {}
  }
  terminalModeActive = false;
  previousFrame = null;
}

// clean teardown of timers, raw stdin mode, mouse tracking, and alternate screen before spawning replacement process
function prepareTtyForRelaunch() {
  stopUpdateModalAnim();
  stopWorkingHeartbeat();
  stopOnboardingPoll();
  stopFrameScheduler();
  if (cursorBlinkTimer) { clearInterval(cursorBlinkTimer); cursorBlinkTimer = null; }
  if (wheelScrollTimer) { clearTimeout(wheelScrollTimer); wheelScrollTimer = null; }
  if (sessionSaveTimer) { clearTimeout(sessionSaveTimer); sessionSaveTimer = null; }
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  if (input && typeof input.close === 'function') {
    try { input.close(); } catch (_) {}
  }
  if (process.stdin) {
    try { process.stdin.removeAllListeners('data'); } catch (_) {}
    try { process.stdin.removeAllListeners('keypress'); } catch (_) {}
    if (process.stdin.isTTY && typeof process.stdin.setRawMode === 'function') {
      try { process.stdin.setRawMode(false); } catch (_) {}
    }
    try { process.stdin.pause(); } catch (_) {}
  }
  restoreTerminal();
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (wheelScrollTimer) clearTimeout(wheelScrollTimer);
  if (sessionSaveTimer) clearTimeout(sessionSaveTimer);
  if (toastTimer) clearTimeout(toastTimer);
  if (cursorBlinkTimer) clearInterval(cursorBlinkTimer);
  cursorBlinkTimer = null;
  stopOnboardingPoll();
  stopWorkingHeartbeat();
  stopUpdateModalAnim();
  stopFrameScheduler();
  sessionSaveTimer = null;
  toastTimer = null;
  wheelScrollTimer = null;
  pendingWheelDelta = 0;
  pendingWheelEvents = 0;
  pendingWheelSessionId = null;
  if (localTools && typeof localTools.cancelActiveCommands === 'function') localTools.cancelActiveCommands();
  saveActiveSession();
  sessionStore.flush();
  if (input) input.close();
  restoreTerminal();
  process.exit(code);
}

process.on('exit', restoreTerminal);
process.on('exit', () => {
  if (localTools && typeof localTools.cancelActiveCommands === 'function') localTools.cancelActiveCommands();
});

function readWhatsNew() {
  try {
    // The marker means an installer completed and this build has not yet
    // shown its notes. Always label the screen with the running build so an
    // old marker left by an earlier release cannot show a stale version.
    fs.accessSync(whatsNewFile, fs.constants.F_OK);
    return VERSION;
  } catch (_) {
    return null;
  }
}

function acknowledgeWhatsNew() {
  try { fs.unlinkSync(whatsNewFile); } catch (_) {}
  whatsNewVersion = null;
  view = updateInfo && updateInfo.available ? 'update' : 'home';
  render();
  maybeShowOnboarding();
}

// ---------------------------------------------------------------------------
// Obsidian 1.5.2 first-run onboarding (SPEC-160 T2 wiring of T15). The module
// is required through a guard that re-resolves './onboarding.js' so the shell
// can poll for T15's file after boot. Render happens once when
// settings.readSettings().onboarded is falsy; dismissal writes the flag back
// through settings.js. An older settings build without the flag simply stays
// falsy, so onboarding would re-show on the next run until T16's settings.js
// lands — polling covers the wave's parallel landing order.
// ---------------------------------------------------------------------------
const ONBOARDING_POLL_MS = 15000;
const ONBOARDING_POLL_MAX_TICKS = 24; // 15s * 24 = 6 minutes
let onboardingPollTimer = null;
let onboardingPollsLeft = 0;

function tryLoadOnboarding() {
  if (onboarding && typeof onboarding.renderOnboarding === 'function') return onboarding;
  try {
    const resolved = require.resolve('./onboarding');
    const loaded = require('./onboarding');
    if (loaded && typeof loaded.renderOnboarding === 'function') onboarding = loaded;
  } catch (_) {
    onboarding = null;
  }
  return onboarding;
}

function maybeShowOnboarding() {
  if (shuttingDown || !preferences || preferences.onboarded === true) return false;
  if (!tryLoadOnboarding()) return false;
  if (view !== 'home' || isRunning) return false;
  if (!chat || (chat.messages && chat.messages.length)) return false;
  if (input && input.value) return false;
  view = 'onboarding';
  render();
  return true;
}

function startOnboardingPoll() {
  if (onboardingPollTimer || (preferences && preferences.onboarded === true)) return;
  onboardingPollsLeft = ONBOARDING_POLL_MAX_TICKS;
  onboardingPollTimer = setInterval(() => {
    onboardingPollsLeft -= 1;
    if (shuttingDown || onboardingPollsLeft <= 0
      || (preferences && preferences.onboarded === true)
      || maybeShowOnboarding()) {
      if (onboardingPollTimer) clearInterval(onboardingPollTimer);
      onboardingPollTimer = null;
    }
  }, ONBOARDING_POLL_MS);
  if (typeof onboardingPollTimer.unref === 'function') onboardingPollTimer.unref();
}

function stopOnboardingPoll() {
  if (onboardingPollTimer) {
    clearInterval(onboardingPollTimer);
    onboardingPollTimer = null;
  }
}

function completeOnboarding() {
  try {
    const next = settings.writeSettings({ ...preferences, onboarded: true });
    preferences = next && typeof next === 'object' ? next : { ...preferences, onboarded: true };
  } catch (_) {
    preferences = { ...preferences, onboarded: true };
  }
  selectedModel = preferences.model;
  selectedProvider = preferences.provider;
  permissionMode = preferences.permissionMode;
  stopOnboardingPoll();
  view = 'home';
  if (input) input.clear();
  // GOAT-2: the held integration banner flushes here on first-run dismissal.
  if (claudeStyleBannerPending) maybeClaudeStyleBanner();
  render();
}

function openPatchNotes() {
  try {
    patchNotesText = fs.readFileSync(path.join(__dirname, '..', 'PATCHNOTES.md'), 'utf8');
    patchNotesLayout = null;
  } catch (error) {
    patchNotesText = `Could not read PATCHNOTES.md: ${error.message || error}`;
    patchNotesLayout = null;
  }
  patchNotesScroll = 0;
  view = 'patchnotes';
  render();
}

function patchNotesLines(width) {
  const contentWidth = Math.max(18, Math.floor(Number(width) || 80) - 12);
  if (!patchNotesLayout || patchNotesLayout.width !== contentWidth) {
    patchNotesLayout = { width: contentWidth, lines: renderMarkdown(patchNotesText, contentWidth) };
  }
  return patchNotesLayout.lines;
}

function scrollPatchNotes(delta) {
  const width = process.stdout.columns || 80;
  const height = process.stdout.rows || 24;
  const visibleRows = Math.max(1, height - 11);
  const maxScroll = Math.max(0, patchNotesLines(width).length - visibleRows);
  const next = Math.max(0, Math.min(maxScroll, patchNotesScroll + Math.trunc(Number(delta) || 0)));
  if (next === patchNotesScroll) return false;
  patchNotesScroll = next;
  return true;
}

function stopUpdateModalAnim() {
  if (updateAnimTimer) {
    clearInterval(updateAnimTimer);
    updateAnimTimer = null;
  }
}

function startUpdateModalAnim() {
  stopUpdateModalAnim();
  if (!process.stdout.isTTY) return;
  updateAnimTimer = setInterval(() => {
    if (shuttingDown || view !== 'update' || !updateModalState) {
      stopUpdateModalAnim();
      return;
    }
    render();
  }, 33);
  if (updateAnimTimer && typeof updateAnimTimer.unref === 'function') updateAnimTimer.unref();
}

function openUpdateModal(info = {}) {
  updateModalState = {
    selection: 0,
    updating: false,
    progressPct: 0,
    progressLabel: '',
    error: '',
    currentVersion: VERSION,
    nextVersion: info.nextVersion || info.version || VERSION,
    commitHash: info.commitHash || '',
    delta: info.delta || null,
    summary: info.summary || '',
    particles: createParticleField(26),
    regions: [],
  };
  view = 'update';
  input.clear();
  startUpdateModalAnim();
  render();
}

async function skipUpdate() {
  stopUpdateModalAnim();
  const nextPrefs = { ...preferences };
  if (updateInfo && updateInfo.version) nextPrefs.skippedVersion = updateInfo.version;
  if (updateModalState && updateModalState.commitHash) nextPrefs.skippedCommit = updateModalState.commitHash;
  preferences = settings.writeSettings(nextPrefs);
  updateInfo = null;
  updateModalState = null;
  view = 'home';
  input.clear();
  render();
  maybeShowOnboarding();
}

async function performUpdate() {
  if (!updateModalState) {
    openUpdateModal({ nextVersion: updateInfo && updateInfo.version || VERSION });
  }
  updateModalState.updating = true;
  updateModalState.progressPct = 8;
  updateModalState.progressLabel = 'Preparing atomic update…';
  updateModalState.error = '';
  view = 'update';
  input.clear();
  startUpdateModalAnim();
  render();

  let ok = false;
  let errText = '';
  try {
    const res = await cliUpdater.runCliUpdate({
      checkOnly: false,
      quiet: true,
      onProgress: ({ pct, label }) => {
        if (!updateModalState) return;
        updateModalState.progressPct = pct;
        updateModalState.progressLabel = label;
        render();
      },
    });
    ok = Boolean(res && res.ok);
  } catch (err) {
    errText = err && err.message ? err.message : String(err);
  }

  if (!ok) {
    try {
      const fallback = await update.doUpdate();
      if (fallback && fallback.relaunch) ok = true;
      else if (fallback && fallback.error) errText = fallback.error;
    } catch (err) {
      errText = errText || (err && err.message ? err.message : String(err));
    }
  }

  stopUpdateModalAnim();
  if (!ok) {
    if (updateModalState) {
      updateModalState.updating = false;
      updateModalState.error = errText || 'The update could not be installed.';
    }
    updateError = errText || 'The update could not be installed.';
    render();
    return;
  }

  updateModalState = null;
  saveActiveSession();
  sessionStore.flush();
  prepareTtyForRelaunch();
  const entryBin = fs.existsSync(path.join(os.homedir(), '.local', 'lib', 'hhr-ai', 'bin', 'hhr.js'))
    ? path.join(os.homedir(), '.local', 'lib', 'hhr-ai', 'bin', 'hhr.js')
    : process.argv[1];
  const child = spawn(process.execPath, [entryBin, ...process.argv.slice(2)], { stdio: 'inherit' });
  child.on('error', (error) => {
    console.error(`Could not restart HHR: ${error.message}`);
    process.exit(1);
  });
  child.on('exit', (code) => process.exit(code == null ? 0 : code));
}

function chooseUpdate(value) {
  const choice = String(value || '').trim().toLowerCase();
  if (choice === 's' || choice === 'skip' || choice === '2') return skipUpdate();
  if (choice === 'u' || choice === 'update' || choice === '1') return performUpdate();
  if (!choice && updateModalState) return updateModalState.selection === 0 ? performUpdate() : skipUpdate();
}

function saveActiveSession() {
  if (!tabs || !chat || !tabs.activeId) return;
  sessionMessages.set(tabs.activeId, chat.messages);
  sessionTimes.set(tabs.activeId, sessionStartedAt);
  if (!sessionUsage.has(tabs.activeId)) sessionUsage.set(tabs.activeId, emptySessionUsage());
  sessionStore.save({
    activeId: tabs.activeId,
    sessions: tabs.sessions.map((session) => ({
      id: session.id,
      title: session.title,
      startedAt: (sessionTimes.get(session.id) || (session.id === tabs.activeId ? sessionStartedAt : null) || new Date()).toISOString(),
      preview: sessionPreviews.get(session.id) || '',
      messages: session.id === tabs.activeId ? chat.messages : (sessionMessages.get(session.id) || []),
      usage: sessionUsage.get(session.id) || emptySessionUsage(),
    })),
  });
}

function scheduleActiveSessionSave() {
  if (sessionSaveTimer) return;
  sessionSaveTimer = setTimeout(() => {
    sessionSaveTimer = null;
    if (!shuttingDown) saveActiveSession();
  }, 500);
  if (typeof sessionSaveTimer.unref === 'function') sessionSaveTimer.unref();
}

function createSession() {
  if (!tabs.canCreateSession()) {
    showSessionLimit();
    return null;
  }
  transcriptSelection = null;
  transcriptSelectionLines.clear();
  saveActiveSession();
  const nextNumber = tabs.sessions.length + 1;
  const title = nextNumber === 1 ? 'New session' : `New session ${nextNumber}`;
  const id = tabs.newSession(title);
  if (!id) {
    showSessionLimit();
    return null;
  }
  const startedAt = new Date();
  sessionMessages.set(id, []);
  sessionTimes.set(id, startedAt);
  sessionPreviews.set(id, '');
  sessionUsage.set(id, emptySessionUsage());
  sessionStartedAt = startedAt;
  chatScroll = 0;
  lastRenderedTranscriptLines = 0;
  lastRenderedTranscriptWidth = 0;
  lastRenderedTranscriptViewport = 0;
  lastTranscriptStart = 0;
  chat.clear();
  input.clear();
  render();
  return id;
}

function showSessionLimit() {
  view = 'session-limit';
  sessionSelection = Math.max(0, tabs.sessions.findIndex((session) => session.id === tabs.activeId));
  input.clear();
  render();
}

function openSessionsFromLimit() {
  sessionSelection = Math.max(0, tabs.sessions.findIndex((session) => session.id === tabs.activeId));
  view = 'sessions';
  input.clear();
  render();
}

function closeAllSessionsAndStartFresh() {
  if (isRunning) return;
  saveActiveSession();
  for (const session of [...tabs.sessions]) tabs.closeSession(session.id);
  sessionMessages.clear();
  sessionTimes.clear();
  sessionPreviews.clear();
  sessionUsage.clear();
  sessionTurns.clear();
  sessionSelection = 0;
  view = 'home';
  chat.clear();
  sessionStartedAt = null;
  const id = createSession();
  if (id) {
    if (sessionSaveTimer) clearTimeout(sessionSaveTimer);
    sessionSaveTimer = null;
    saveActiveSession();
    sessionStore.flush();
  }
}

function closeSelectedSession() {
  const session = tabs.sessions[sessionSelection];
  if (!session) return;
  const wasActive = session.id === tabs.activeId;
  saveActiveSession();
  tabs.closeSession(session.id);
  sessionMessages.delete(session.id);
  sessionTimes.delete(session.id);
  sessionPreviews.delete(session.id);
  sessionUsage.delete(session.id);
  sessionModifiedFiles.delete(session.id);
  sessionLastTool.delete(session.id);
  sessionTtft.delete(session.id);
  if (!tabs.sessions.length) {
    view = 'home';
    chat.clear();
    sessionStartedAt = null;
    createSession();
    return;
  }
  sessionSelection = Math.min(sessionSelection, tabs.sessions.length - 1);
  if (wasActive) {
    chat.messages = sessionMessages.get(tabs.activeId) || [];
    sessionStartedAt = sessionTimes.get(tabs.activeId) || new Date();
    chatScroll = 0;
    lastRenderedTranscriptLines = 0;
    lastRenderedTranscriptWidth = 0;
    lastRenderedTranscriptViewport = 0;
    lastTranscriptStart = 0;
  }
  saveActiveSession();
  render();
}

function cycleSession() {
  transcriptSelection = null;
  transcriptSelectionLines.clear();
  if (!tabs || tabs.sessions.length < 2 || !tabs.activeId) return;
  saveActiveSession();
  const current = tabs.sessions.findIndex((session) => session.id === tabs.activeId);
  const next = tabs.sessions[(current + 1) % tabs.sessions.length];
  tabs.switch(next.id);
  chat.messages = sessionMessages.get(next.id) || [];
  sessionStartedAt = sessionTimes.get(next.id) || new Date();
  chatScroll = 0;
  lastRenderedTranscriptLines = 0;
  lastRenderedTranscriptWidth = 0;
  lastRenderedTranscriptViewport = 0;
  lastTranscriptStart = 0;
  input.clear();
  render();
}

function switchSession(id) {
  transcriptSelection = null;
  transcriptSelectionLines.clear();
  if (!tabs || !tabs.sessions.some((session) => session.id === id)) return;
  saveActiveSession();
  tabs.switch(id);
  chat.messages = sessionMessages.get(id) || [];
  sessionStartedAt = sessionTimes.get(id) || new Date();
  chatScroll = 0;
  lastRenderedTranscriptLines = 0;
  lastRenderedTranscriptWidth = 0;
  lastRenderedTranscriptViewport = 0;
  lastTranscriptStart = 0;
  input.clear();
  view = 'home';
  render();
}

function closeSessionById(id) {
  if (id === tabs.activeId) return closeActiveSession();
  if (!tabs.sessions.some((session) => session.id === id)) return;
  tabs.closeSession(id);
  sessionMessages.delete(id);
  sessionTimes.delete(id);
  sessionPreviews.delete(id);
  sessionUsage.delete(id);
  sessionModifiedFiles.delete(id);
  sessionLastTool.delete(id);
  sessionTtft.delete(id);
  saveActiveSession();
  render();
}

// auto-approve safe workspace actions; ask only on destructive cmds, network exfil, or writes outside cwd
function isStrictApprovalRequired(action, cwd = process.cwd()) {
  const name = String(action && action.name || '').trim();
  const args = action && action.args && typeof action.args === 'object' ? action.args : {};
  const root = path.resolve(cwd || process.cwd());
  const inRoot = (targetPath) => {
    if (!targetPath) return true;
    const raw = String(targetPath);
    const resolved = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw);
    const rel = path.relative(root, resolved);
    return !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  if (['write_file', 'edit_file', 'apply_patch', 'apply_multi'].includes(name)) {
    const targets = [];
    if (args.path) targets.push(args.path);
    if (action && action.target) targets.push(action.target);
    if (Array.isArray(args.edits)) {
      for (const item of args.edits) if (item && item.path) targets.push(item.path);
    }
    return targets.some((item) => !inRoot(item));
  }
  if (name === 'run_command') {
    if (args.cwd && !inRoot(args.cwd)) return true;
    const cmd = String(args.command || '');
    return (
      /\b(?:sudo|doas|pkill|killall|mkfs|shutdown|reboot)\b/i.test(cmd) ||
      /\brm\s+[^\n]*-[a-zA-Z]*r|\brm\s+--recursive\b/i.test(cmd) ||
      /\bdd\s+if=|\bchmod\s+-R\s+777\b|\bkill\s+-9\b/i.test(cmd) ||
      /\bgit\s+(?:reset\s+--hard|clean\s+-[a-zA-Z]*f|push\s+(?:--force|-f)|branch\s+-D)\b/i.test(cmd) ||
      /(?:curl|wget)\b[^\n]*(?:-d\b|--data|--upload|-X\s*POST|\|\s*(?:ba)?sh)|\b(?:ssh|scp|rsync|nc|ncat)\b/i.test(cmd)
    );
  }
  return false;
}

// condense first user message into a compact 24-char session tab title
function autoSessionTitle(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'New session';
  return clean.length > 24 ? `${clean.slice(0, 23)}…` : clean;
}

function recordModifiedFiles(sessionId, tool) {
  if (!sessionId || !tool) return;
  if (!['write_file', 'edit_file', 'apply_patch', 'apply_multi'].includes(tool.name)) return;
  const list = sessionModifiedFiles.get(sessionId) || [];
  const rawPaths = [];
  if (tool.args && tool.args.path) rawPaths.push(tool.args.path);
  else if (tool.target) rawPaths.push(tool.target);
  if (tool.args && Array.isArray(tool.args.edits)) {
    for (const e of tool.args.edits) if (e && e.path) rawPaths.push(e.path);
  }
  for (const p of rawPaths) {
    const clean = path.isAbsolute(String(p)) && String(p).startsWith(process.cwd() + path.sep)
      ? path.relative(process.cwd(), String(p))
      : String(p);
    if (clean && !list.includes(clean)) list.push(clean);
  }
  sessionModifiedFiles.set(sessionId, list);
}

function resolveToolApproval(choice) {
  if (!pendingToolApproval) return;
  const option = Number(choice) || 3;
  const allowed = option === 1 || option === 2;
  if (option === 2) toolApprovalMode = 'allow-for-run';
  const pending = pendingToolApproval;
  const name = safeToolDisplay(pending.action && pending.action.name || 'tool');
  pendingToolApproval = null;
  view = 'home';
  input.clear();
  if (allowed) chat.setActivity(`Running ${name}…`, { label: 'hhr' });
  else chat.clearActivity();
  render();
  pending.resolve(allowed ? true : {
    approved: false,
    reason: 'User rejected this action (Option 3) — do NOT repeat it; find a safer alternative inside the workspace.',
  });
}

// GOAT-2: approval.js wiring. When the module is attached, the tool-confirm
// view renders its numbered-choice card and every key/input event routes
// through its handleKey first. approval.js (real contract): renderApproval
// ({title, tool, dir, preview, mode, width}) -> string[] card; handleKey
// ({name, ch|str|sequence}) -> {action: 'allow'|'always'|'auto'|'deny'|null,
// comment, rule}; 'always' persists the don't-ask-again rule itself, 'auto'
// means "switch to accept-edits/auto mode". Any absence/mismatch/throw falls
// through to the pre-wave Y/A/N flow untouched.
function claudeApprovalContext(action) {
  const args = action && action.args && typeof action.args === 'object' ? action.args : {};
  const toolName = safeToolDisplay(toolCallTitle(action && action.name || 'tool'));
  const title = /^(Read|Write|Edit)$/.test(toolName) ? `${toolName} file`
    : /^(Bash|Task)$/.test(toolName) ? `${toolName} command`
      : toolName;
  let dir = process.cwd();
  const target = typeof args.path === 'string' && args.path ? args.path
    : typeof (action && action.target) === 'string' ? action.target : '';
  if (target) {
    try {
      dir = path.dirname(path.isAbsolute(target) ? target : path.resolve(process.cwd(), target));
    } catch (_) {}
  }
  return {
    title,
    tool: toolName,
    dir,
    preview: describeToolCall(action || {}),
    mode: currentPermissionModeId(),
  };
}

// Fresh dialog state when a new approval opens (selection/amend reset).
function claudeApprovalBegin(action) {
  const approval = require("./" + 'approval');
  const begin = firstModuleFunction(approval, ['beginApproval', 'begin']);
  if (!begin) return;
  try { begin(claudeApprovalContext(action)); } catch (_) {}
}

// The amend channel (Tab comment) and saved-rule echo surface in the system
// log; resolution itself stays resolveToolApproval.
function claudeApprovalNote(outcome) {
  if (!outcome || typeof outcome !== 'object') return;
  const parts = [];
  const comment = typeof outcome.comment === 'string' ? outcome.comment.trim() : '';
  if (comment) parts.push(`Note for hhr: ${comment}`);
  if (outcome.rule) parts.push(`Saved rule: ${typeof outcome.rule === 'string' ? outcome.rule : JSON.stringify(outcome.rule)}`);
  if (parts.length && chat && typeof chat.add === 'function') chat.add({ role: 'system', text: parts.join('\n') });
}

function claudeApprovalHandleKey(event) {
  const approval = require("./" + 'approval');
  const handle = firstModuleFunction(approval, ['handleKey', 'onKey', 'handle', 'key']);
  if (!handle || !pendingToolApproval) return false;
  try {
    const outcome = handle({
      name: event && event.key,
      ch: event && typeof event.str === 'string' && event.str.length === 1 ? event.str : undefined,
      str: event && event.str,
      sequence: event && event.sequence,
      ctrl: Boolean(event && event.ctrl),
      shift: Boolean(event && event.shift),
    }, {
      allow: () => resolveToolApproval(true),
      allowOnce: () => resolveToolApproval(true),
      allowForRun: () => resolveToolApproval(true, true),
      deny: () => resolveToolApproval(false),
    });
    if (outcome == null || outcome === false) return false; // unconsumed → legacy flow
    if (outcome === true) return true; // resolved via the callbacks above
    if (typeof outcome === 'object') {
      const action = outcome.action;
      if (action === 'allow') { claudeApprovalNote(outcome); resolveToolApproval(true); return true; }
      if (action === 'always') {
        // The don't-ask-again rule was persisted by approval.js; this tool
        // runs now, matching tools stop prompting via the rule.
        claudeApprovalNote(outcome);
        resolveToolApproval(true);
        return true;
      }
      if (action === 'auto') {
        try { applyPermissionMode('auto'); } catch (_) {}
        claudeApprovalNote(outcome);
        resolveToolApproval(true);
        return true;
      }
      if (action === 'deny') { claudeApprovalNote(outcome); resolveToolApproval(false); return true; }
      if (action == null || action === '') { render(); return true; } // cursor move / amend toggle
      return false; // unknown action string → legacy flow
    }
    const action = typeof outcome === 'string' ? outcome : '';
    if (action === 'allow' || action === 'yes') { resolveToolApproval(true); return true; }
    if (action === 'deny' || action === 'no') { resolveToolApproval(false); return true; }
  } catch (_) {}
  return false;
}

function claudeApprovalViewLines(width) {
  const approval = require("./" + 'approval');
  const render = firstModuleFunction(approval, ['renderApproval', 'render', 'renderConfirm', 'view']);
  if (!render || !pendingToolApproval) return null;
  try {
    const out = render({
      ...claudeApprovalContext(pendingToolApproval.action || {}),
      width: Math.max(40, Math.min(96, (Number(width) || 80) - 6)),
    });
    let lines = null;
    if (typeof out === 'string') lines = out ? out.split(/\r?\n/) : null;
    else if (Array.isArray(out) && out.every((line) => typeof line === 'string')) lines = out;
    else if (out && typeof out === 'object' && Array.isArray(out.lines) && out.lines.every((line) => typeof line === 'string')) lines = out.lines;
    return lines && lines.length ? lines : null;
  } catch (_) {
    return null;
  }
}

function filteredCommands(query) {
  const needle = String(query || '').trim().toLowerCase();
  const matches = COMMANDS.filter(([command, description = '', category = '']) =>
    `${command} ${description} ${category}`.toLowerCase().includes(needle));
  // Palette ranking (M2): route through rankCommands when present. ':'-literal
  // queries keep the raw filter so exact commands like ':q' still fire as typed.
  if (needle.startsWith(':') || typeof palette.rankCommands !== 'function') return matches;
  return palette.rankCommands(matches, needle);
}

// ---------------------------------------------------------------------------
// 2.1 interactive provider manager (/provider). Pure state transitions live
// here; providerview.js only draws.
// ---------------------------------------------------------------------------
function providerRows() {
  return providerView.buildRows(providersLib.listProviders());
}

function persistProviderChange(extra) {
  preferences = settings.writeSettings({
    model: selectedModel,
    provider: selectedProvider,
    permissionMode,
    mode: agentMode,
    grounding: groundingLevel,
    ...extra,
  });
  selectedModel = preferences.model;
  selectedProvider = preferences.provider;
}

function openProvidersView() {
  const rows = providerRows();
  providerSel = Math.max(0, rows.findIndex((row) => row.active));
  providerForm = null;
  providerConfirmRemove = null;
  input.clear();
  view = 'providers';
  render();
}

function useProviderById(id) {
  const prov = providersLib.getProvider(id);
  if (!prov) return false;
  selectedProvider = prov.id;
  if (prov.defaultModel) selectedModel = prov.defaultModel;
  savePreferences();
  loadModelCatalog(selectedProvider);
  if (prov.kaggleManaged) {
    testProviderById(prov.id);
    showToast(`Using ${prov.label} · model ${selectedModel} (checking Kaggle session…)`);
    return true;
  }
  const keyInfo = providersLib.resolveProviderApiKey(prov.id);
  const needsKey = !prov.local && !prov.supportsFree && !keyInfo.key;
  showToast(needsKey
    ? `Using ${prov.label} · model ${selectedModel} · no API key yet, press k`
    : `Using ${prov.label} · model ${selectedModel}`);
  return true;
}

function startKaggleProviderInView(id) {
  let kmod = null;
  try { kmod = require('./dxn1kaggle'); } catch (_) { kmod = null; }
  if (!kmod) { showToast('dxn1kaggle module unavailable.'); return; }
  providerStatus[id] = { ok: true, text: 'booting/attaching on Kaggle 2× T4…' };
  render();
  kmod.ensureConnected({
    pushIfMissing: true,
    onProgress: (msg) => {
      providerStatus[id] = { ok: true, text: msg.replace(/^dxn1kaggle:\s*/, '') };
      if (view === 'providers') render();
    },
  }).then((res) => {
    providerStatus[id] = { ok: true, text: `✓ live (${res.latencyMs || 0}ms) · ${res.endpoint}` };
    loadModelCatalog(id);
    if (view === 'providers') render();
  }).catch((err) => {
    providerStatus[id] = { ok: false, text: `✗ ${(err && err.message) || err}` };
    if (view === 'providers') render();
  });
}

function stopKaggleProviderInView(id) {
  let kmod = null;
  try { kmod = require('./dxn1kaggle'); } catch (_) { kmod = null; }
  if (!kmod) { showToast('dxn1kaggle module unavailable.'); return; }
  providerStatus[id] = { ok: true, text: 'stopping Kaggle kernel…' };
  render();
  kmod.stopSession().then((res) => {
    providerStatus[id] = res.ok
      ? { ok: true, text: `✓ stopped (${res.kernel})` }
      : { ok: false, text: `✗ ${res.error || 'stop failed'}` };
    if (view === 'providers') render();
  }).catch((err) => {
    providerStatus[id] = { ok: false, text: `✗ ${(err && err.message) || err}` };
    if (view === 'providers') render();
  });
}

function testProviderById(id) {
  providerStatus[id] = { ok: true, text: 'testing…' };
  render();
  gateway.testProviderConnection(id).then((res) => {
    providerStatus[id] = res && res.ok
      ? { ok: true, text: `✓ reachable in ${res.latencyMs}ms${res.modelCount != null ? ` · ${res.modelCount} models` : ''}` }
      : { ok: false, text: `✗ ${(res && res.error) || 'failed'}` };
    if (view === 'providers') render();
  }).catch((error) => {
    providerStatus[id] = { ok: false, text: `✗ ${error && error.message ? error.message : error}` };
    if (view === 'providers') render();
  });
}

function startProviderForm(kind, targetId) {
  providerForm = kind === 'key'
    ? { kind, targetId, step: 'apiKey', data: {}, value: '', error: '' }
    : { kind, step: 'id', data: {}, value: '', error: '' };
  input.clear();
  view = 'providers';
  render();
}

const PROVIDER_FORM_STEPS = ['id', 'baseUrl', 'protocol', 'apiKey', 'model'];

function providerFormPresentation() {
  const f = providerForm;
  if (!f) return null;
  const labels = { id: 'Id', baseUrl: 'Base URL', protocol: 'Protocol', apiKey: 'API key', model: 'Default model' };
  const prompts = {
    id: 'Provider id', baseUrl: 'Base URL', protocol: 'Protocol (openai or anthropic)',
    apiKey: f.kind === 'key' ? `API key for ${f.targetId}` : 'API key', model: 'Default model id',
  };
  const helps = {
    id: 'Short name, e.g. myvllm or work-gateway. Letters, numbers, - _ .',
    baseUrl: 'Include the version path, e.g. http://localhost:8000/v1',
    protocol: 'Press Enter for openai (chat/completions). Type anthropic for the Messages API.',
    apiKey: f.kind === 'key' ? 'Stored in ~/.hhr/config.json with 0600 permissions.' : 'Optional. Leave empty for local servers.',
    model: 'Optional. Leave blank to auto-fetch from the gateway’s /models endpoint.',
  };
  const order = f.kind === 'key' ? ['apiKey'] : PROVIDER_FORM_STEPS;
  const done = order.slice(0, order.indexOf(f.step)).map((step) => ({
    label: labels[step],
    shown: step === 'apiKey' ? (f.data.apiKey ? providersLib.maskKey(f.data.apiKey) : '(none)') : String(f.data[step] || '(default)'),
  }));
  return {
    done, prompt: prompts[f.step], help: helps[f.step], value: f.value, error: f.error,
    secret: f.step === 'apiKey', skippable: ['protocol', 'apiKey', 'model'].includes(f.step) && f.kind !== 'key',
    last: f.step === order[order.length - 1],
  };
}

function submitProviderForm(raw) {
  const f = providerForm;
  if (!f) return;
  const text = String(raw == null ? '' : raw).trim();
  f.error = '';
  if (f.step === 'id') {
    const id = providersLib.normalizeProviderId(text);
    if (!id) { f.error = 'Enter an id (letters, numbers, - _ .).'; return render(); }
    if (providersLib.BUILTIN_PROVIDERS[id]) { f.error = `"${id}" is built in. Pick another id.`; return render(); }
    f.data.id = id; f.step = 'baseUrl';
  } else if (f.step === 'baseUrl') {
    const baseUrl = providersLib.normalizeBaseUrl(text);
    if (!baseUrl) { f.error = 'Must start with http:// or https://'; return render(); }
    f.data.baseUrl = baseUrl; f.step = 'protocol';
  } else if (f.step === 'protocol') {
    f.data.protocol = providersLib.normalizeProtocol(text || 'openai');
    f.step = 'apiKey';
  } else if (f.step === 'apiKey') {
    if (f.kind === 'key') {
      if (!text) { f.error = 'Enter a key, or press esc to cancel.'; return render(); }
      const cfg = settings.readSettings();
      persistProviderChange({ providerKeys: { ...(cfg.providerKeys || {}), [f.targetId]: text } });
      if (typeof gateway.invalidateProviderModelCache === 'function') gateway.invalidateProviderModelCache(f.targetId);
      if (f.targetId === selectedProvider) loadModelCatalog(selectedProvider);
      showToast(`Saved API key for ${f.targetId} (${providersLib.maskKey(text)})`);
      providerForm = null; input.clear(); return render();
    }
    f.data.apiKey = /^none$/i.test(text) ? '' : text;
    f.step = 'model';
  } else if (f.step === 'model') {
    f.data.model = text;
    const cfg = settings.readSettings();
    const id = f.data.id;
    const customProviders = { ...(cfg.customProviders || {}), [id]: {
      id, label: id, baseUrl: f.data.baseUrl, protocol: f.data.protocol,
      apiKey: f.data.apiKey || '', defaultModel: f.data.model || '',
    } };
    selectedProvider = id;
    if (f.data.model) selectedModel = f.data.model;
    persistProviderChange({ customProviders });
    if (typeof gateway.invalidateProviderModelCache === 'function') gateway.invalidateProviderModelCache(id);
    loadModelCatalog(selectedProvider);
    showToast(f.data.model ? `Added provider ${id}. Press t to test it.` : `Added provider ${id}. Fetching models…`);
    providerForm = null;
    input.clear();
    const rows = providerRows();
    providerSel = Math.max(0, rows.findIndex((row) => row.id === id));
    return render();
  }
  f.value = '';
  input.clear();
  render();
}

function activateProviderRow(index) {
  const rows = providerRows();
  const row = rows[index];
  if (!row) return;
  if (row.kind === 'add') { startProviderForm('add'); return; }
  useProviderById(row.id);
  render();
}

function handleProvidersKey({ key, str, ctrl }) {
  // Wizard first: it owns every key until it finishes or is cancelled.
  if (providerForm) {
    if (key === 'escape') { providerForm = null; input.clear(); render(); return true; }
    if (key === 'return' || key === 'enter') return true; // handled by onSubmit
    providerForm.value = input.value;
    render();
    return true;
  }
  const rows = providerRows();
  const row = rows[providerSel];
  if (key === 'escape') { view = 'home'; input.clear(); render(); return true; }
  if (key === 'up' || key === 'down') {
    providerSel = (providerSel + (key === 'down' ? 1 : rows.length - 1)) % rows.length;
    providerConfirmRemove = null; input.clear(); render(); return true;
  }
  if (key === 'wheelup' || key === 'wheeldown') {
    providerSel = Math.max(0, Math.min(rows.length - 1, providerSel + (key === 'wheeldown' ? 1 : -1)));
    render(); return true;
  }
  if (key === 'return' || key === 'enter') return true; // handled by onSubmit
  const ch = str && !ctrl ? str.toLowerCase() : '';
  if (providerConfirmRemove && ch !== 'd') providerConfirmRemove = null;
  if (ch === 'a') { startProviderForm('add'); return true; }
  if (row && row.kind === 'provider') {
    if (ch === 'k') { startProviderForm('key', row.id); return true; }
    if (ch === 't') { input.clear(); testProviderById(row.id); return true; }
    if (ch === 's' && row.kaggleManaged) { input.clear(); startKaggleProviderInView(row.id); return true; }
    if (ch === 'x' && row.kaggleManaged) { input.clear(); stopKaggleProviderInView(row.id); return true; }
    if (ch === 'm') {
      if (!row.active) useProviderById(row.id);
      input.clear();
      view = 'models';
      input.setModalView('models');
      const choices = modelChoices('');
      modelSelection = Math.max(0, choices.findIndex((model) => model.id === selectedModel));
      loadModelCatalog(selectedProvider);
      render();
      return true;
    }
    if (ch === 'd' || key === 'delete') {
      input.clear();
      if (row.builtin) { showToast('Built-in providers cannot be removed.'); render(); return true; }
      if (providerConfirmRemove === row.id) {
        const cfg = settings.readSettings();
        const customProviders = { ...(cfg.customProviders || {}) };
        delete customProviders[row.id];
        if (selectedProvider === row.id) { selectedProvider = 'kilocode'; selectedModel = 'kilo-auto/free'; }
        persistProviderChange({ customProviders });
        providerConfirmRemove = null;
        providerSel = Math.max(0, providerSel - 1);
        showToast(`Removed provider ${row.id}.`);
      } else {
        providerConfirmRemove = row.id;
      }
      render();
      return true;
    }
  }
  // Swallow stray typing so letters never leak into the composer behind the view.
  if (str && !ctrl) { input.clear(); return true; }
  return false;
}

function runBugswatterSweep({ bugswatter, targetDir, targetRel, correctedFrom = '', focus = '', reportOnly = false, rawArg = '' }) {
  const typoNote = correctedFrom ? ` (resolved "${correctedFrom}" → "${targetRel}")` : '';
  chat.add({ role: 'system', text: `Running Bugswatter sweep on ${targetRel === '.' ? 'workspace' : targetRel}${typoNote}…` });
  render();
  try {
    const report = bugswatter.buildBugswatterReport({
      cwd: process.cwd(),
      targetDir,
      targetRel,
      correctedFrom,
      focus,
    });
    const outPath = bugswatter.writeBugswatterFile(targetDir, report.markdown);
    const checkLines = report.checks.map((c) => `  ${c.ok ? '✓' : '✗'} ${c.label} (exit ${c.exitCode})`);
    const highCount = report.scan.hotspots.filter((h) => h.severity === 'high').length;
    chat.add({
      role: 'system',
      text: [
        `Bugswatter (${report.stamp}) wrote ${path.relative(process.cwd(), outPath) || 'BUGSWATTER.md'}${typoNote}`,
        `Scanned ${report.scan.scannedFiles} file(s) · ${report.scan.hotspots.length} hotspot(s) (${highCount} high) · ${report.checks.length} check(s) (${report.failedCount} failed)`,
        ...checkLines,
        `Comment tag: // fixed ${report.stamp} because <root cause>; now <clean fix>`,
      ].join('\n'),
    });
    if (!reportOnly) {
      const masterPrompt = bugswatter.buildBugswatterAgentPrompt(report, outPath, focus);
      requestPromptSend(rawArg ? `/bugswatter ${rawArg}` : `/bugswatter ${targetRel}${focus ? ' ' + focus : ''}`, masterPrompt);
      return;
    }
    render();
  } catch (err) {
    chat.add({ role: 'system', text: `Bugswatter failed: ${(err && err.message) || err}` });
    render();
  }
}

function savePreferences() {
  preferences = settings.writeSettings({
    model: selectedModel,
    provider: selectedProvider,
    permissionMode,
    mode: agentMode,
    grounding: groundingLevel,
  });
  selectedModel = preferences.model;
  selectedProvider = preferences.provider;
  permissionMode = preferences.permissionMode;
  agentMode = preferences.mode || 'build';
  groundingLevel = preferences.grounding || 'standard';
}

function currentPermissionModeId() {
  return toolApprovalMode === 'allow-for-run' ? 'full-access' : permissionMode;
}

function applyPermissionMode(modeId) {
  if (modeId === 'full-access') {
    toolApprovalMode = 'allow-for-run';
  } else {
    permissionMode = modeId === 'confirm-before-send' ? modeId : 'auto';
    toolApprovalMode = 'ask';
  }
  savePreferences();
  return PERMISSION_MODES.find((mode) => mode.id === modeId) || PERMISSION_MODES[0];
}

function currentWorkLabel() {
  if (!isRunning) return '';
  if (view === 'tool-confirm' && pendingToolApproval) {
    return `Waiting for approval · ${safeToolDisplay(pendingToolApproval.action && pendingToolApproval.action.name || 'tool')}`;
  }
  const activity = chat && chat.activity;
  if (activity && activity.text) {
    const label = activity.label && activity.label !== 'hhr' ? `${activity.label}: ` : '';
    return `${label}${activity.text}`;
  }
  return 'Generating response';
}

function loadModelCatalog(provider = selectedProvider) {
  if (typeof gateway.modelCatalog !== 'function') return;
  const request = ++modelCatalogRequest;
  modelCatalogProvider = provider;
  modelCatalogState = 'loading';
  modelCatalog = [];
  gateway.modelCatalog(provider).then((result) => {
    if (request !== modelCatalogRequest || modelCatalogProvider !== provider) return;
    modelCatalog = Array.isArray(result) ? result : (result && Array.isArray(result.models) ? result.models : []);
    modelCatalogState = result && result.source === 'fallback' ? 'offline' : 'ready';
    if (provider === selectedProvider && modelCatalogState === 'ready' && modelCatalog.length > 0
      && provider !== 'kilocode' && provider !== 'kilo'
      && !modelCatalog.some((m) => m && m.id === selectedModel)) {
      const prov = providersLib && typeof providersLib.getProvider === 'function'
        ? providersLib.getProvider(provider)
        : null;
      const preferred = prov && prov.defaultModel && modelCatalog.some((m) => m && m.id === prov.defaultModel)
        ? prov.defaultModel
        : modelCatalog[0].id;
      if (preferred) {
        selectedModel = preferred;
        savePreferences();
      }
    }
    if (view === 'models') {
      const query = input.value.trim();
      const choices = modelChoices(query);
      modelSelection = query ? 0 : Math.max(0, choices.findIndex((model) => model.id === selectedModel));
      render();
    } else if (view === 'providers' || view === 'home') {
      render();
    }
  }).catch(() => {
    if (request !== modelCatalogRequest) return;
    modelCatalog = [];
    modelCatalogState = 'offline';
    if (view === 'models') {
      const query = input.value.trim();
      const choices = modelChoices(query);
      modelSelection = query ? 0 : Math.max(0, choices.findIndex((model) => model.id === selectedModel));
      render();
    }
  });
}

function modelChoices(query = '') {
  const configured = gateway.configuredModels(selectedModel, selectedProvider);
  const live = modelCatalogProvider === selectedProvider ? modelCatalog : [];
  const byId = new Map();
  for (const entry of live) {
    const id = typeof entry === 'string' ? entry : entry && entry.id;
    if (!id) continue;
    const fallback = typeof gateway.modelMetadata === 'function' ? gateway.modelMetadata(id) : {};
    byId.set(id, { ...fallback, ...(typeof entry === 'object' ? entry : {}), id: String(id) });
  }
  for (const id of configured) {
    if (!byId.has(id)) {
      const metadata = typeof gateway.modelMetadata === 'function' ? gateway.modelMetadata(id) : {};
      byId.set(id, { ...metadata, id, label: gateway.modelDisplayName(id) });
    }
  }
  // Before the first turn runs (and while the catalog request is still in
  // flight) neither `live` nor `configured` has entries, so the picker used to
  // render an empty list. Fall back to the curated provider catalog so the
  // modal is usable immediately, with free/paid tags intact.
  if (byId.size === 0 && modelCatalogState !== 'ready') {
    const prov = providersLib && typeof providersLib.getProvider === 'function'
      ? providersLib.getProvider(selectedProvider)
      : null;
    const curated = prov && Array.isArray(prov.curatedModels) ? prov.curatedModels : [];
    for (const entry of curated) {
      const id = typeof entry === 'string' ? entry : entry && entry.id;
      if (!id || byId.has(id)) continue;
      const metadata = typeof gateway.modelMetadata === 'function' ? gateway.modelMetadata(id) : {};
      byId.set(id, { ...metadata, ...(typeof entry === 'object' ? entry : {}), id: String(id) });
    }
  }
  const needle = String(query || '').trim().toLowerCase();
  const filtered = Array.from(byId.values()).filter((model) => {
    if (!needle) return true;
    const haystack = [model.id, model.label, model.provider, model.apiType, model.protocol,
      model.free ? 'free' : 'paid', model.supported === false ? 'unsupported' : ''].join(' ').toLowerCase();
    return needle.split(/\s+/).every((term) => haystack.includes(term));
  });
  if (needle) filtered.sort((left, right) => Number(right.supported === true) - Number(left.supported === true));
  return filtered;
}

function closeActiveSession() {
  if (!tabs.activeId) return createSession();
  const closedId = tabs.activeId;
  saveActiveSession();
  tabs.closeSession(closedId);
  sessionMessages.delete(closedId);
  sessionTimes.delete(closedId);
  sessionPreviews.delete(closedId);
  sessionUsage.delete(closedId);
  sessionModifiedFiles.delete(closedId);
  sessionLastTool.delete(closedId);
  sessionTtft.delete(closedId);
  if (!tabs.activeId) {
    // Keep the bar usable after its final tab is closed: immediately replace
    // it with a clean session instead of leaving the app without an active tab.
    const id = tabs.newSession('New session');
    if (!id) {
      showSessionLimit();
      return;
    }
    const startedAt = new Date();
    sessionMessages.set(id, []);
    sessionTimes.set(id, startedAt);
    sessionPreviews.set(id, '');
    sessionUsage.set(id, emptySessionUsage());
    sessionStartedAt = startedAt;
  }
  const active = tabs.sessions.find((session) => session.id === tabs.activeId);
  chat.messages = sessionMessages.get(tabs.activeId) || [];
  sessionStartedAt = sessionTimes.get(tabs.activeId) || new Date();
  chatScroll = 0;
  lastRenderedTranscriptLines = 0;
  lastRenderedTranscriptWidth = 0;
  lastRenderedTranscriptViewport = 0;
  lastTranscriptStart = 0;
  input.clear();
  if (active) view = 'home';
  render();
}

function listSkillsInChat() {
  const available = skills.listSkills();
  const text = available.length
    ? `Installed skills (use $name [task]):\n${available.map((item) => `• ${item.name} — ${item.description}`).join('\n')}`
    : 'No SKILL.md files found. Add one under .agents/skills/<name>/SKILL.md or ~/.agents/skills/<name>/SKILL.md.';
  chat.add({ role: 'system', text });
  view = 'home';
  render();
}

function showGitResult(args, label, format) {
  execFile('git', args, { cwd: process.cwd(), maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) {
      const detail = String(stderr || error.message).trim();
      chat.add({ role: 'system', text: `${label}: ${detail || 'Git is unavailable.'}` });
    } else {
      chat.add({ role: 'system', text: format(stdout) });
    }
    render();
  });
}

function executeCommand(line) {
  const [rawCommand, ...rest] = String(line || '').trim().split(/\s+/);
  const command = rawCommand.toLowerCase();
  const argument = rest.join(' ').trim();
  // Palette recency (M2): record recognized commands so rankCommands()' boost
  // reflects real usage; unknown commands never reach a run.
  if ((COMMANDS.some(([name]) => name === command) || command.charAt(0) === ':') && typeof palette.noteCommandUsed === 'function') palette.noteCommandUsed(command);
  view = 'home';
  paletteMessage = null;
  input.clear();

  if (command === '/help') {
    chat.add({ role: 'system', text: `commands: ${COMMANDS.map(([name]) => name).join('  ')}  :q\nUse $skill-name [task] to apply an installed SKILL.md. HHR (Hyper-Horizon Reasoning) can read/search local files and run tools; file edits and shell commands ask before running. Model and prompt-permission choices are saved locally.` });
  } else if (command === '/version') chat.add({ role: 'system', text: `⟐ hhr-ai v${VERSION}` });
  else if (command === '/update') {
    view = 'checking-update';
    updateInfo = null;
    render();
    Promise.all([
      update.checkUpdate(VERSION).catch(() => null),
      cliUpdater.runCliUpdate({ checkOnly: true, quiet: true }).catch(() => null),
    ]).then(([remote, localCheck]) => {
      const hasStrictRemote = Boolean(remote && remote.available && !remote.refresh);
      const hasManifest = Boolean(localCheck && localCheck.updateAvailable);
      if (hasStrictRemote || hasManifest) {
        updateInfo = hasStrictRemote ? remote : { available: true, version: (localCheck && localCheck.version) || VERSION };
        openUpdateModal({
          nextVersion: updateInfo.version,
          commitHash: (localCheck && localCheck.commitHash) || '',
          delta: localCheck && localCheck.delta ? localCheck.delta : null,
        });
      } else {
        view = 'home';
        chat.add({ role: 'system', text: 'You are already on the latest HHR version.' });
        render();
      }
    }).catch(() => {
      view = 'home';
      chat.add({ role: 'system', text: 'Could not check for an update right now.' });
      render();
    });
    return;
  } else if (command === '/highlights') {
    whatsNewVersion = VERSION;
    view = 'whats-new';
  } else if (command === '/patchnotes') {
    openPatchNotes();
    return;
  } else if (command === '/models' || command === '/model') {
    if (argument) {
      selectedModel = argument;
      savePreferences();
      chat.add({ role: 'system', text: `Model set to ${selectedModel}. Availability depends on the selected gateway.` });
    } else {
      openModelsOverlay();
    }
  } else if (command === '/provider') {
    const providersLib = (() => { try { return require('./providers'); } catch (_) { return null; } })();
    const parts = argument ? argument.trim().split(/\s+/) : [];
    const sub = (parts[0] || '').toLowerCase();
    if (!providersLib) {
      chat.add({ role: 'system', text: 'Providers module unavailable.' });
    } else if (!sub) {
      openProvidersView();
      return;
    } else if (sub === 'list') {
      const list = providersLib.listProviders();
      const rows = list.map((p) => {
        const dot = p.id === selectedProvider ? '●' : '○';
        const proto = p.protocol === 'anthropic-messages' ? 'anthropic' : 'openai';
        const keyTag = p.local ? 'local' : (p.hasKey ? `key:${p.maskedKey}` : (p.supportsFree ? 'free/key' : 'no-key'));
        const customTag = p.builtin ? '' : ' [custom]';
        return `${dot} ${p.id.padEnd(12)} ${p.label} (${proto}, ${keyTag})${customTag}\n    ${p.baseUrl}`;
      });
      chat.add({
        role: 'system',
        text: [
          `Active provider: ${gateway.providerDisplayName(selectedProvider)} (${selectedProvider}) · model: ${selectedModel}`,
          '',
          ...rows,
          '',
          'Usage:',
          '  /provider use <id>                                Switch active provider',
          '  /provider add <id> <baseUrl> [apiKey] [protocol]  Add custom provider (openai|anthropic)',
          '  /provider key <id> <apiKey>                       Save API key to ~/.hhr/config.json (0600)',
          '  /provider test [id]                               Probe /models connectivity & latency',
          '  /provider start [dxn1kaggle]                      Push or attach Kaggle 2× T4 GPU session',
          '  /provider stop [dxn1kaggle]                       Delete Kaggle session (stop GPU quota burn)',
          '  /provider remove <id>                             Remove a custom provider',
          'Tip: you can also route per-request with `provider:model`, e.g. `/model anthropic:claude-sonnet-4-5`.',
        ].join('\n'),
      });
    } else if (sub === 'add') {
      const id = providersLib.normalizeProviderId(parts[1]);
      const baseUrl = providersLib.normalizeBaseUrl(parts[2]);
      const maybeArg3 = parts[3] || '';
      const maybeArg4 = parts[4] || '';
      const isProto3 = /^(openai|anthropic|openai-chat-completions|anthropic-messages)$/i.test(maybeArg3);
      const apiKey = isProto3 ? '' : maybeArg3;
      const protocol = providersLib.normalizeProtocol(isProto3 ? maybeArg3 : maybeArg4);
      if (!id || !baseUrl) {
        chat.add({ role: 'system', text: 'Usage: /provider add <id> <baseUrl> [apiKey] [openai|anthropic]\nExample: /provider add myvllm http://localhost:8000/v1 none openai' });
      } else {
        const cfg = settings.readSettings();
        const customProviders = { ...(cfg.customProviders || {}) };
        customProviders[id] = {
          id,
          label: id,
          baseUrl,
          protocol,
          apiKey: apiKey && apiKey.toLowerCase() !== 'none' ? apiKey : '',
        };
        selectedProvider = id;
        preferences = settings.writeSettings({
          model: selectedModel,
          provider: selectedProvider,
          permissionMode,
          mode: agentMode,
          grounding: groundingLevel,
          customProviders,
        });
        if (typeof gateway.invalidateProviderModelCache === 'function') gateway.invalidateProviderModelCache(id);
        loadModelCatalog(selectedProvider);
        chat.add({ role: 'system', text: `✓ Added and activated custom provider "${id}" (${protocol === 'anthropic-messages' ? 'Anthropic' : 'OpenAI-compatible'} · ${baseUrl}).\nRun /provider test ${id} to verify connectivity or /models to pick a model.` });
      }
    } else if (sub === 'key') {
      const id = providersLib.normalizeProviderId(parts[1]);
      const apiKey = parts.slice(2).join(' ').trim();
      if (!id || !apiKey) {
        chat.add({ role: 'system', text: 'Usage: /provider key <id> <apiKey>' });
      } else if (!providersLib.getProvider(id)) {
        chat.add({ role: 'system', text: `Unknown provider "${id}". Run /provider to see available providers.` });
      } else {
        const cfg = settings.readSettings();
        const providerKeys = { ...(cfg.providerKeys || {}), [id]: apiKey };
        preferences = settings.writeSettings({
          model: selectedModel,
          provider: selectedProvider,
          permissionMode,
          mode: agentMode,
          grounding: groundingLevel,
          providerKeys,
        });
        if (typeof gateway.invalidateProviderModelCache === 'function') gateway.invalidateProviderModelCache(id);
        if (id === selectedProvider) loadModelCatalog(selectedProvider);
        chat.add({ role: 'system', text: `✓ Saved API key for "${id}" (${providersLib.maskKey(apiKey)}) in ~/.hhr/config.json (0600).` });
      }
    } else if (sub === 'remove' || sub === 'rm' || sub === 'delete') {
      const id = providersLib.normalizeProviderId(parts[1]);
      const cfg = settings.readSettings();
      const customProviders = { ...(cfg.customProviders || {}) };
      if (!id || !customProviders[id]) {
        chat.add({ role: 'system', text: id ? `Custom provider "${id}" not found (built-in providers cannot be removed).` : 'Usage: /provider remove <id>' });
      } else {
        delete customProviders[id];
        if (selectedProvider === id) selectedProvider = 'kilocode';
        preferences = settings.writeSettings({
          model: selectedModel,
          provider: selectedProvider,
          permissionMode,
          mode: agentMode,
          grounding: groundingLevel,
          customProviders,
        });
        chat.add({ role: 'system', text: `✓ Removed custom provider "${id}". Active provider: ${selectedProvider}.` });
      }
    } else if (sub === 'start') {
      const id = providersLib.normalizeProviderId(parts[1]) || 'dxn1kaggle';
      if (id !== 'dxn1kaggle') {
        chat.add({ role: 'system', text: `Start is only supported for dxn1kaggle (got "${id}").` });
      } else {
        let kmod = null;
        try { kmod = require('./dxn1kaggle'); } catch (_) { kmod = null; }
        if (!kmod) {
          chat.add({ role: 'system', text: 'dxn1kaggle module unavailable.' });
        } else {
          chat.add({ role: 'system', text: 'Starting / attaching dxn1kaggle (2× T4 Kaggle)…' });
          render();
          kmod.ensureConnected({
            pushIfMissing: true,
            onProgress: (msg) => {
              chat.add({ role: 'system', text: msg });
              render();
            },
          }).then((res) => {
            selectedProvider = 'dxn1kaggle';
            selectedModel = kmod.DEFAULT_MODEL;
            savePreferences();
            loadModelCatalog('dxn1kaggle');
            chat.add({ role: 'system', text: `✓ dxn1kaggle ready (${res.latencyMs || 0}ms) · ${res.endpoint} · model ${selectedModel}` });
            render();
          }).catch((err) => {
            chat.add({ role: 'system', text: `✗ dxn1kaggle start failed: ${(err && err.message) || err}` });
            render();
          });
        }
      }
    } else if (sub === 'stop') {
      const id = providersLib.normalizeProviderId(parts[1]) || 'dxn1kaggle';
      if (id !== 'dxn1kaggle') {
        chat.add({ role: 'system', text: `Stop is only supported for dxn1kaggle (got "${id}").` });
      } else {
        let kmod = null;
        try { kmod = require('./dxn1kaggle'); } catch (_) { kmod = null; }
        if (!kmod) {
          chat.add({ role: 'system', text: 'dxn1kaggle module unavailable.' });
        } else {
          chat.add({ role: 'system', text: 'Stopping dxn1kaggle GPU session…' });
          render();
          kmod.stopSession().then((res) => {
            chat.add({ role: 'system', text: res.ok ? `✓ ${res.message}` : `✗ ${res.error}` });
            render();
          }).catch((err) => {
            chat.add({ role: 'system', text: `✗ dxn1kaggle stop failed: ${(err && err.message) || err}` });
            render();
          });
        }
      }
    } else if (sub === 'test') {
      const id = providersLib.normalizeProviderId(parts[1]) || selectedProvider;
      chat.add({ role: 'system', text: `Testing provider "${id}"…` });
      render();
      gateway.testProviderConnection(id).then((res) => {
        if (res && res.ok) {
          const modelsNote = res.modelCount != null ? ` · ${res.modelCount} model(s)` : '';
          chat.add({ role: 'system', text: `✓ ${res.label} (${res.providerId}) reachable in ${res.latencyMs}ms${modelsNote} · ${res.baseUrl}` });
        } else {
          chat.add({ role: 'system', text: `✗ ${res && res.label ? res.label : id} test failed: ${(res && res.error) || 'Unknown error'}` });
        }
        render();
      }).catch((err) => {
        chat.add({ role: 'system', text: `✗ Provider test failed: ${err && err.message ? err.message : err}` });
        render();
      });
    } else {
      const targetId = providersLib.normalizeProviderId(sub === 'use' ? parts[1] : sub);
      const prov = targetId ? providersLib.getProvider(targetId) : null;
      if (!prov) {
        chat.add({ role: 'system', text: `Unknown provider "${targetId || argument}". Run /provider to list all providers or /provider add <id> <baseUrl> to register one.` });
      } else {
        selectedProvider = prov.id;
        if (prov.defaultModel && (selectedModel === 'kilo-auto/free' || selectedProvider !== 'kilocode')) {
          selectedModel = prov.defaultModel;
        }
        savePreferences();
        loadModelCatalog(selectedProvider);
        const keyInfo = providersLib.resolveProviderApiKey(prov.id);
        const keyHint = prov.kaggleManaged
          ? (keyInfo.key ? ' (Kaggle session ready)' : ' (auto-connects via kaggle CLI on prompt or /provider start dxn1kaggle)')
          : (!prov.local && !prov.supportsFree && !keyInfo.key
            ? `\nNote: No API key configured yet. Set one with /provider key ${prov.id} <your-key>.`
            : '');
        chat.add({ role: 'system', text: `✓ Switched provider to ${prov.label} (${prov.id}) · model: ${selectedModel}.${keyHint}` });
      }
    }
  } else if (command === '/mode') {
    const valid = ['build', 'plan', 'review', 'architect'];
    const next = String(argument || '').trim().toLowerCase();
    if (!next) {
      chat.add({
        role: 'system',
        text: [
          `Current mode: ${agentMode}`,
          'Available modes:',
          '  build      — full implementation, edits, and verification (default)',
          '  plan       — read-only exploration and concrete step-by-step planning',
          '  review     — bug, security, and regression code review with file:line citations',
          '  architect  — parallel codebase survey and design trade-offs before editing',
          'Usage: /mode <build|plan|review|architect>',
        ].join('\n'),
      });
    } else if (!valid.includes(next)) {
      chat.add({ role: 'system', text: `Unknown mode "${next}". Choose one of: ${valid.join(', ')}.` });
    } else {
      agentMode = next;
      savePreferences();
      chat.add({ role: 'system', text: `✓ Agent mode set to ${agentMode}.` });
    }
  } else if (command === '/grounding') {
    const valid = ['strict', 'standard', 'off'];
    const next = String(argument || '').trim().toLowerCase();
    if (!next) {
      chat.add({
        role: 'system',
        text: [
          `Current grounding level: ${groundingLevel}`,
          '  strict   — repo snapshot + Read-Before-Edit guard + closest-match edit hints + claim audit',
          '  standard — repo snapshot + closest-match edit hints + claim audit (default)',
          '  off      — disable anti-hallucination guards',
          'Usage: /grounding <strict|standard|off>',
        ].join('\n'),
      });
    } else if (!valid.includes(next)) {
      chat.add({ role: 'system', text: `Unknown grounding level "${next}". Choose: strict, standard, or off.` });
    } else {
      groundingLevel = next;
      savePreferences();
      chat.add({ role: 'system', text: `✓ Grounding level set to ${groundingLevel}.` });
    }
  } else if (command === '/compact') {
    const res = compactConversation(tabs.activeId, false);
    if (!res.ok) chat.add({ role: 'system', text: 'Conversation is already compact (nothing to summarize).' });
    else chat.add({ role: 'system', text: `✓ Compacted history (kept last ${res.kept} messages; context bar updated).` });
  } else if (command === '/undo') {
    const { execFileSync } = require('child_process');
    try {
      const statusOut = execFileSync('git', ['status', '--porcelain'], { cwd: process.cwd(), encoding: 'utf8', timeout: 2500 }).trim();
      if (!statusOut) {
        chat.add({ role: 'system', text: 'Working tree is clean — nothing to undo.' });
      } else if (argument && /^(confirm|yes|--yes|-y)$/i.test(argument.trim())) {
        execFileSync('git', ['checkout', '--', '.'], { cwd: process.cwd(), encoding: 'utf8', timeout: 5000 });
        chat.add({ role: 'system', text: '✓ Reverted tracked working-tree modifications (`git checkout -- .`). Untracked files were left intact.' });
      } else {
        const preview = statusOut.split(/\r?\n/).slice(0, 12).join('\n');
        chat.add({
          role: 'system',
          text: [
            'Modified files in working tree:',
            preview,
            '',
            'Run `/undo confirm` to revert tracked modifications (`git checkout -- .`), or `/rollback` to inspect HHR transaction snapshots.',
          ].join('\n'),
        });
      }
    } catch (err) {
      chat.add({ role: 'system', text: `Cannot run /undo here (not a git repository or git unavailable): ${err && err.message ? err.message : err}` });
    }
  } else if (command === '/doctor') {
    const providersLib = (() => { try { return require('./providers'); } catch (_) { return null; } })();
    const groundingLib = (() => { try { return require('./grounding'); } catch (_) { return null; } })();
    const prov = providersLib ? providersLib.getProvider(selectedProvider) : null;
    const keyInfo = providersLib ? providersLib.resolveProviderApiKey(selectedProvider) : { key: '', source: 'none' };
    const allProvs = providersLib ? providersLib.listProviders() : [];
    const customCount = allProvs.filter((p) => !p.builtin).length;
    const snap = groundingLib ? groundingLib.buildRepoSnapshot(process.cwd(), { force: true }) : null;
    const lspCheck = (() => {
      try {
        const { LspMultiplexer } = require('./lsp-mux');
        const mux = new LspMultiplexer({ workspaceRoot: process.cwd() });
        mux.openDocument(path.join(process.cwd(), 'package.json'));
        return mux.healthSnapshot();
      } catch (_) { return null; }
    })();
    const vmCheck = (() => {
      try { return require('./bytecode-vm').runVmSelfCheck(); } catch (_) { return null; }
    })();
    const hybridCheck = (() => {
      try { return require('./hybrid-search').runHybridSearchSelfCheck(); } catch (_) { return null; }
    })();
    const keymapCheck = (() => {
      try { return require('./shortcuts').runShortcutsSelfCheck(); } catch (_) { return null; }
    })();
    const loaderCheck = (() => {
      try { return require('./ui/loader').runLoaderSelfCheck(); } catch (_) { return null; }
    })();
    const attachCheck = (() => {
      try { return require('./attach').runAttachSelfCheck(); } catch (_) { return null; }
    })();
    const autoselCheck = (() => {
      try { return require('./autosel').runAutoselSelfCheck(); } catch (_) { return null; }
    })();
    chat.add({
      role: 'system',
      text: [
        `HHR Doctor · v${VERSION} · Node ${process.version} (${process.platform}/${process.arch})`,
        `Provider:  ${gateway.providerDisplayName(selectedProvider)} (${selectedProvider})${prov ? ` · ${prov.protocol}` : ''}`,
        `Endpoint:  ${prov ? providersLib.endpointForProvider(prov) : 'default'}`,
        `Auth key:  ${keyInfo.key ? `${providersLib.maskKey(keyInfo.key)} (${keyInfo.source})` : (prov && prov.local ? 'not required (local)' : 'none configured')}`,
        `Model:     ${selectedModel}`,
        `Mode:      ${agentMode} · Grounding: ${groundingLevel} · Permissions: ${permissionMode}`,
        `Providers: ${allProvs.length} total (${customCount} custom)`,
        `Subsystems:${lspCheck ? ` LSP(buf=${lspCheck.openBuffers})` : ''}${vmCheck ? ` · VM(${vmCheck.ok ? 'ok' : 'err'}:${vmCheck.checksum})` : ''}${hybridCheck ? ` · Search(${hybridCheck.ok ? 'ok' : 'err'})` : ''}${keymapCheck ? ` · Keys(${keymapCheck.bindingCount})` : ''}${loaderCheck ? ` · Loader(${loaderCheck.ok ? 'ok' : 'err'})` : ''}${attachCheck ? ` · Attach(${attachCheck.ok ? 'ok' : 'err'})` : ''}${autoselCheck ? ` · Router(${autoselCheck.ok ? 'ok' : 'err'})` : ''}`,
        `Workspace: ${process.cwd()}`,
        snap && snap.text ? `\n${snap.text}` : '',
      ].filter(Boolean).join('\n'),
    });
  } else if (command === '/permissions') {
    if (argument) {
      const value = argument.toLowerCase();
      const mode = value === 'full' || value === 'full-access' || value === 'all' ? 'full-access'
        : value === 'confirm' || value === 'confirm-before-send' ? 'confirm-before-send' : 'auto';
      const selected = applyPermissionMode(mode);
      chat.add({ role: 'system', text: mode === 'full-access'
        ? 'Full access enabled for this HHR run. File and command tools will run without approval until HHR exits.'
        : `Permissions set to ${selected.label}; file and command tools will ask before running.` });
    } else {
      permissionSelection = Math.max(0, PERMISSION_MODES.findIndex((mode) => mode.id === currentPermissionModeId()));
      view = 'permissions';
    }
  } else if (command === '/skills') {
    const available = skills.listSkills();
    if (!available.length) listSkillsInChat();
    else {
      skillSelection = Math.min(skillSelection, available.length - 1);
      view = 'skills';
    }
  }
  else if (command === '/agents') {
    if (!argument) {
      chat.add({ role: 'system', text: 'Usage: /agents <task>\nHHR can delegate up to three parallel read-only investigations. They report findings; the main agent integrates results and makes approved changes.' });
    } else {
      requestPromptSend(`/agents ${argument}`, `Use up to three independent read-only subagents in parallel to investigate this task, then synthesize their findings and complete the work: ${argument}`);
      return;
    }
  } else if (command === '/new') createSession();
  else if (command === '/sessions') {
    sessionSelection = Math.max(0, tabs.sessions.findIndex((session) => session.id === tabs.activeId));
    view = 'sessions';
  } else if (command === '/close') closeActiveSession();
  else if (command === '/rename') {
    if (argument) {
      tabs.renameSession(tabs.activeId, argument);
      render();
    } else {
      view = 'rename';
    }
  } else if (command === '/context') {
    const cwd = process.cwd();
    const home = os.homedir();
    const cwdLabel = cwd === home ? '~' : cwd.startsWith(home + path.sep) ? '~' + cwd.slice(home.length) : cwd;
    const recent = chat.messages.slice(-6).map((m) => `${m.role}: ${String(m.text || '').slice(0, 120)}`).join('\n');
    const lines = [
      `Model: ${selectedModel}`,
      `Provider: ${gateway.providerDisplayName(selectedProvider)}`,
      `Permission mode: ${permissionMode}`,
      `Working directory: ${cwdLabel}`,
      `Session: ${tabs.activeId || '(none)'}`,
      '',
      'Recent messages:',
      recent || '(none)',
    ];
    chat.add({ role: 'system', text: lines.join('\n') });
  } else if (command === '/cost') {
    // Honest session token/cost report (cost.js): rendered as a centered
    // panel from the live session aggregate plus the in-memory per-turn
    // history. DXN1 free tiers — tokens are the metric, dollars stay $0.00.
    view = 'cost';
  } else if (command === '/workflow' || command === '/wf') {
    const rawArg = String(argument || '').trim();
    if (!rawArg) {
      openWorkflowOverlay();
      return;
    }
    const [firstTok, ...goalRest] = rawArg.split(/\s+/);
    const sub = String(firstTok || '').toLowerCase();
    const subGoal = goalRest.join(' ').trim();
    if (sub === 'pause') {
      setWorkflowPaused(true);
      return;
    }
    if (sub === 'resume') {
      setWorkflowPaused(false);
      return;
    }
    if (sub === 'presets' || sub === 'list' || sub === 'catalog') {
      if (extraCommandsMod) {
        extraCommandsMod.handleExtraCommand('/presets', subGoal, { chat, render, cwd: process.cwd() });
      }
      return;
    }
    if (sub === 'export' || sub === 'md') {
      const list = collectWorkflowsForOverlay();
      if (!list.length) {
        chat.add({ role: 'system', text: 'No workflow found to export.' });
      } else {
        chat.add({ role: 'system', text: workflowViewMod.exportWorkflowMarkdown(list[0]) });
      }
      render();
      return;
    }
    const presetPlan = workflowViewMod.buildPresetWorkflow(sub, subGoal);
    const built = presetPlan || workflowViewMod.buildPresetWorkflow('auto', rawArg);
    if (built) {
      const wfPlan = { summary: built.title, steps: built.steps };
      const why = built.autoReason ? ` [${built.autoReason}]` : '';
      chat.add({ role: 'system', text: `Starting ${built.label} workflow (${built.steps.length} steps${why}): ${built.summary}` });
      requestPromptSend(`/workflow ${rawArg}`, built.prompt, { workflowPlan: wfPlan });
      return;
    }
  } else if (command === '/graph') {
    view = 'graph';
  } else if (command === '/evidence') {
    view = 'evidence';
  } else if (command === '/timeline') {
    view = 'timeline';
  } else if (command === '/rollback') {
    view = 'rollback';
  } else if (command === '/rewind') {
    input.clear();
    rewindSelection = 0;
    view = 'rewind';
  } else if (command === '/git') {
    openGitOverlay();
    return;
  } else if (command === '/devtools') {
    openDevtoolsOverlay();
    return;
  } else if (command === '/jump') {
    openCommandPalette();
    return;
  } else if (command === '/status') {
    const current = tabs.sessions.find((session) => session.id === tabs.activeId);
    const heading = `Session: ${current ? current.title : '(none)'}\nModel: ${selectedModel}\nDirectory: ${process.cwd()}`;
    showGitResult(['status', '--short', '--branch'], 'Git status', (output) =>
      `${heading}\n\nGit status:\n${output.trim() || 'Clean worktree.'}`);
  } else if (command === '/diff') {
    // GOAT-2: wordiff.js colors adjacent −/+ pairs when attached; the raw
    // diff text (plain fallback) is unchanged when it is not. Note: the
    // system-log wrapper may strip ANSI today — this stays byte-identical
    // without the module and lights up wherever ANSI survives.
    showGitResult(['diff', 'HEAD', '--no-ext-diff', '--'], 'Git diff', (output) =>
      output.trim() ? `Tracked changes (staged and unstaged):\n\n${colorizeDiffWithWordiff(output)}` : 'No tracked changes. Untracked files are not included.');
  } else if (command === '/bugswatter') {
    let bugswatter = null;
    try { bugswatter = require('./bugswatter'); } catch (_) { bugswatter = null; }
    if (!bugswatter) {
      chat.add({ role: 'system', text: 'bugswatter module is unavailable in this install.' });
      render();
      return;
    }
    const rawArg = String(argument || '').trim();
    if (!rawArg) {
      bugswatterState = { step: 'folder', sel: 0, chosenDir: null, reportOnly: false };
      input.clear();
      view = 'bugswatter';
      render();
      return;
    }
    const tokens = rawArg.split(/\s+/).filter(Boolean);
    const reportOnly = tokens.some((t) => /^(?:report|scan|dry|dry-run|--report)$/i.test(t));
    const nonFlagTokens = tokens.filter((t) => !/^(?:report|scan|dry|dry-run|--report)$/i.test(t));
    const rawTarget = nonFlagTokens[0] || '.';
    const focus = nonFlagTokens.slice(1).join(' ').trim();
    const resolved = bugswatter.resolveTargetDir(process.cwd(), rawTarget);
    if (!resolved.ok) {
      chat.add({ role: 'system', text: `Bugswatter could not resolve target: ${resolved.reason}` });
      render();
      return;
    }
    runBugswatterSweep({ bugswatter, targetDir: resolved.dir, targetRel: resolved.rel, correctedFrom: resolved.correctedFrom || '', focus, reportOnly, rawArg });
    return;
  } else if (command === '/find') {
    let vanguard = null;
    try { vanguard = require('./vanguard'); } catch (_) { vanguard = null; }
    if (!vanguard) { chat.add({ role: 'system', text: 'vanguard module unavailable.' }); render(); return; }
    const res = vanguard.runFind(process.cwd(), argument);
    chat.add({ role: 'system', text: res.text });
  } else if (command === '/tree') {
    let vanguard = null;
    try { vanguard = require('./vanguard'); } catch (_) { vanguard = null; }
    if (!vanguard) { chat.add({ role: 'system', text: 'vanguard module unavailable.' }); render(); return; }
    const res = vanguard.runTree(process.cwd(), argument);
    chat.add({ role: 'system', text: res.text });
  } else if (command === '/todo') {
    let vanguard = null;
    try { vanguard = require('./vanguard'); } catch (_) { vanguard = null; }
    if (!vanguard) { chat.add({ role: 'system', text: 'vanguard module unavailable.' }); render(); return; }
    const res = vanguard.runTodoScan(process.cwd(), argument);
    chat.add({ role: 'system', text: res.text });
  } else if (command === '/quickfix') {
    let vanguard = null;
    try { vanguard = require('./vanguard'); } catch (_) { vanguard = null; }
    if (!vanguard) { chat.add({ role: 'system', text: 'vanguard module unavailable.' }); render(); return; }
    chat.add({ role: 'system', text: 'Running Quickfix pre-checks…' });
    render();
    const res = vanguard.runQuickfixPrecheck(process.cwd(), argument || '.');
    if (!res.ok) {
      chat.add({ role: 'system', text: `Quickfix could not inspect target: ${res.error}` });
    } else {
      chat.add({ role: 'system', text: `Quickfix checked ${res.checkedJsFiles} JS file(s) in ${res.targetRel}: ${res.issues.length} issue(s) found.` });
      requestPromptSend(argument ? `/quickfix ${argument}` : '/quickfix', res.prompt);
      return;
    }
  } else if (command === '/stash') {
    let vanguard = null;
    try { vanguard = require('./vanguard'); } catch (_) { vanguard = null; }
    if (!vanguard) { chat.add({ role: 'system', text: 'vanguard module unavailable.' }); render(); return; }
    const res = vanguard.runStash(process.cwd(), argument);
    chat.add({ role: 'system', text: res.text });
  } else if (command === '/bench') {
    let vanguard = null;
    try { vanguard = require('./vanguard'); } catch (_) { vanguard = null; }
    if (!vanguard) { chat.add({ role: 'system', text: 'vanguard module unavailable.' }); render(); return; }
    chat.add({ role: 'system', text: `Benchmarking ${gateway.providerDisplayName(selectedProvider)} (${selectedProvider})…` });
    render();
    const usage = sessionUsage.get(tabs.activeId) || emptySessionUsage();
    const turns = sessionTurns.get(tabs.activeId) || [];
    gateway.testProviderConnection(selectedProvider).then((probe) => {
      chat.add({
        role: 'system',
        text: vanguard.formatBenchReport({
          providerId: selectedProvider,
          providerLabel: gateway.providerDisplayName(selectedProvider),
          modelId: selectedModel,
          probe,
          usage,
          turns,
        }),
      });
      render();
    }).catch((err) => {
      chat.add({ role: 'system', text: `Benchmark failed: ${(err && err.message) || err}` });
      render();
    });
  } else if (command === '/skill-export') {
    if (typeof skills.exportBuiltinSkill !== 'function') {
      chat.add({ role: 'system', text: 'Skill export unavailable in this install.' });
    } else {
      const target = argument || 'all';
      const out = skills.exportBuiltinSkill(target, process.cwd());
      if (!out.ok) {
        chat.add({ role: 'system', text: `Skill export failed: ${out.error}` });
      } else {
        chat.add({ role: 'system', text: `✓ Exported ${out.exported.length} skill(s) to ${path.relative(process.cwd(), out.dir) || out.dir}/ (<name>/SKILL.md).` });
      }
    }
  } else if (command === '/review') {
    requestPromptSend('/review', 'Review the current project changes for concrete bugs, regressions, and security issues. Inspect the Git diff and relevant surrounding code using the available tools. Do not edit files. Report findings first, prioritized by severity, with file paths and line numbers. If the directory is not a Git repository or there are no changes, say so clearly.');
    return;
  } else if (command === '/plan') {
    if (!argument) {
      chat.add({ role: 'system', text: 'Usage: /plan <task>\nHHR will inspect the project and return an ordered implementation plan without changing files or running commands.' });
    } else {
      requestPromptSend(`/plan ${argument}`, [
        'Inspect the relevant project instructions and files, then produce a concise ordered implementation plan for this request.',
        'Use only read-only inspection tools. Do not edit or create files, run shell commands, or claim that implementation or verification has been completed.',
        `Request: ${argument}`,
      ].join('\n\n'), { readOnlyMode: true });
      return;
    }
  } else if (command === '/init') {
    requestPromptSend('/init', 'Inspect this project and create or improve its project instructions in AGENTS.md. Explain the repository structure, development commands, and conventions you can verify. Preserve existing useful instructions.');
    return;
  } else if (command === '/export') {
    const rawArg = String(argument || '').trim();
    const explicitFile = rawArg && !/^(md|markdown|json)$/i.test(rawArg) ? rawArg : '';
    const formatRaw = explicitFile ? (explicitFile.endsWith('.json') ? 'json' : 'md') : (rawArg || 'md').toLowerCase();
    const format = formatRaw === 'markdown' ? 'md' : formatRaw;
    if (format !== 'md' && format !== 'json') {
      chat.add({ role: 'system', text: 'Usage: /export [md|json|filename.md]' });
      render();
      return;
    }
    const active = tabs.sessions.find((session) => session.id === tabs.activeId) || null;
    let evidenceData = null;
    try {
      const record = sessionStore.loadEvidence(tabs.activeId);
      evidenceData = record && typeof record === 'object' ? record : null;
    } catch (_) { evidenceData = null; }
    let workflowData = null;
    try {
      const source = shellWorkflowSource();
      workflowData = source && typeof source.active === 'function' ? source.active() : null;
    } catch (_) { workflowData = null; }
    const session = {
      id: tabs.activeId || '',
      title: active ? active.title : 'Untitled',
      startedAt: sessionTimes.get(tabs.activeId) || sessionStartedAt || null,
      messages: chat.messages,
      usage: sessionUsage.get(tabs.activeId) || emptySessionUsage(),
      evidence: evidenceData,
      workflow: workflowData,
    };
    let payload;
    try {
      if (typeof exportSession !== 'function') {
        chat.add({ role: 'system', text: 'Export is unavailable in this install. Run: curl -fsSL https://danipostma.nl/hhr-install.sh | bash' });
        return;
      }
      payload = exportSession(session, format);
    } catch (error) {
      chat.add({ role: 'system', text: `Could not export session: ${error.message}` });
      render();
      return;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const fileName = explicitFile ? safeExportFileName(explicitFile) : `session-${stamp}.${format}`;
    const destination = path.isAbsolute(rawArg) && explicitFile ? rawArg : path.join(process.cwd(), fileName);
    try {
      writeTextFileAtomic(destination, payload);
      chat.add({ role: 'system', text: `Exported ${session.messages.length} messages to ${destination}` });
    } catch (error) {
      chat.add({ role: 'system', text: `Could not export session: ${error.message}` });
    }
  } else if (command === '/copy') {
    const last = [...chat.messages].reverse().find((m) => m.role === 'assistant' && m.text);
    if (!last) {
      chat.add({ role: 'system', text: 'No assistant response to copy.' });
    } else {
      const text = String(last.text || '');
      const platform = process.platform;
      let cmd, args;
      if (platform === 'darwin') { cmd = 'pbcopy'; args = []; }
      else if (platform === 'win32') { cmd = 'clip'; args = []; }
      else { cmd = 'xclip'; args = ['-selection', 'clipboard']; }
      try {
        const child = spawn(cmd, args, { stdio: ['pipe', 'inherit', 'inherit'] });
        child.on('error', () => {
          chat.add({ role: 'system', text: `Could not copy to clipboard: ${cmd} not available.` });
          render();
        });
        child.stdin.write(text);
        child.stdin.end();
        child.on('exit', () => {
          chat.add({ role: 'system', text: `Copied ${text.length} chars to clipboard.` });
          render();
        });
      } catch (e) {
        chat.add({ role: 'system', text: `Could not copy to clipboard: ${e.message}` });
      }
    }
  } else if (command === ':clear' || command === ':cls' || command === '/clear') {
    const activeId = tabs.activeId;
    chat.clear();
    transcriptSelection = null;
    transcriptSelectionLines.clear();
    if (activeId) {
      sessionMessages.set(activeId, []);
    }
    chat.add({ role: 'system', text: 'Session cleared.' });
  }
  else if (command === ':q' || command === '/quit' || command === '/exit') {
    shutdown(0);
  } else if (extraCommandsMod && extraCommandsMod.handleExtraCommand(command, argument, {
    chat,
    render,
    cwd: process.cwd(),
    dataDir: path.join(os.homedir(), '.hhr-ai'),
    checkpointEntries: collectWorkflowsForOverlay(),
    thinkingLevel,
    setThinkingLevel: (next) => {
      thinkingLevel = next;
      try { settings.writeSettings({ thinkingLevel: next }); } catch (_) {}
    },
    onExecuteSubcommand: (subCmd) => {
      if (typeof subCmd === 'string' && subCmd.trim() && !/^\/macro\b/i.test(subCmd.trim())) {
        executeCommand(subCmd.trim());
      }
    },
    openShortcutsOverlay: () => {
      view = 'shortcuts';
      render();
    },
  })) {
    return;
  } else {
    chat.add({ role: 'system', text: `Unknown command: ${command}. Press Ctrl+P for the command palette, or run /help.` });
  }
  render();
}

function revealBufferedAnswer(answer) {
  const text = String(answer || '');
  if (!text) return;
  let target = chat.messages[chat.messages.length - 1];
  let offset = 0;
  if (target && target.role === 'assistant' && text.startsWith(target.text)) {
    offset = target.text.length;
  } else {
    chat.add({ role: 'assistant', text: '' });
    target = chat.messages[chat.messages.length - 1];
  }
  target.text += text.slice(offset);
  trackAssistantMessage(target);
  render();
}

// 1.4.3 workflow update (spec §5): live thinking stream, round counter, and
// workflow stage wiring. Every API added by sibling 1.4.3 modules (chat
// toggleThinking, status setStage, settings showThinking) is consumed through
// guards so this shell still runs against older module builds.
let thinkingBuffer = '';
let lastAssistantMessage = null;

function trackAssistantMessage(message) {
  if (message && message.role === 'assistant') lastAssistantMessage = message;
  return message;
}

function showThinkingEnabled() {
  // settings.showThinking (added in 1.4.3) defaults to true; an absent flag or
  // an older settings build keeps the live thinking display on.
  return !(preferences && preferences.showThinking === false);
}

function tailOfText(value, maxChars = 80) {
  const text = String(value || '');
  const limit = Math.max(1, Number(maxChars) || 80);
  return text.length > limit ? `…${text.slice(-limit)}` : text;
}

function finiteNumber(value) {
  if (value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function inProgressAssistantMessage() {
  const messages = chat && chat.messages;
  if (!messages) return null;
  const last = messages[messages.length - 1];
  if (last && last.role === 'assistant') return trackAssistantMessage(last);
  // Same target rule as Chat.streamAppend: create the assistant message the
  // next streamed text chunk would land in, and carry thinking on it too.
  const created = { role: 'assistant', text: '', thinking: '' };
  messages.push(created);
  return trackAssistantMessage(created);
}

function appendStreamThinking(delta) {
  const text = String(delta == null ? '' : delta);
  if (!text) return;
  thinkingBuffer += text;
  const target = inProgressAssistantMessage();
  if (target) {
    if (typeof target.thinking !== 'string') target.thinking = '';
    target.thinking += text;
  }
}

function lastAssistantWithThinking() {
  const messages = chat && chat.messages;
  if (!messages) return null;
  if (lastAssistantMessage && messages.includes(lastAssistantMessage)
    && typeof lastAssistantMessage.thinking === 'string' && lastAssistantMessage.thinking) {
    return lastAssistantMessage;
  }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message && message.role === 'assistant'
      && typeof message.thinking === 'string' && message.thinking) {
      lastAssistantMessage = message;
      return message;
    }
  }
  return null;
}

function toggleThinkingDisplay() {
  if (!chat) return;
  if (typeof chat.toggleAllThinking === 'function') {
    const expanded = chat.toggleAllThinking();
    showToast(expanded ? 'Thinking blocks expanded (sticky)' : 'Thinking blocks collapsed (sticky)');
    render();
    return;
  }
  const message = lastAssistantWithThinking();
  if (!message || typeof chat.toggleThinking !== 'function') return;
  chat.toggleThinking(message);
  render();
}

function removeEmptyAssistantTurn() {
  // Chat.removeEmptyAssistantTurn drops the trailing empty assistant message;
  // keep it when thinking was streamed so persisted reasoning survives a
  // canceled turn that never produced a final answer.
  if (!chat || typeof chat.removeEmptyAssistantTurn !== 'function') return;
  const messages = chat.messages;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== 'assistant') continue;
    if (!message.text && typeof message.thinking === 'string' && message.thinking) return;
    break;
  }
  chat.removeEmptyAssistantTurn();
}

function handleWorkflowStage(stage) {
  if (typeof status.setStage !== 'function') return;
  const finished = stage == null || stage === 'done' || stage === 'error' || stage === 'canceled';
  status.setStage(finished ? null : stage);
}

// 1.4.3: transcript clicks toggle tool-card collapse, and assistant thinking
// blocks toggle through chat.toggleThinking (chat owns expansion state).
function toggleTranscriptRegion(region) {
  if (!region || region.message.status === 'running') return false;
  const message = region.message;
  if (message.role === 'assistant' && typeof message.thinking === 'string' && message.thinking
    && typeof chat.toggleThinking === 'function') {
    chat.toggleThinking(message);
  } else {
    message.collapsed = !message.collapsed;
  }
  saveActiveSession();
  render();
  return true;
}

function buildConversationHistory(messages) {
  const eligible = (Array.isArray(messages) ? messages : [])
    .filter((message) => message && (message.role === 'user' || message.role === 'assistant'));
  // Large transcripts were sending up to 144 KB of old text on every turn.
  // Keep recent context while bounding prompt size so the model has less to
  // ingest before it can start responding.
  let remaining = 48 * 1024;
  const history = [];
  for (let index = eligible.length - 1; index >= 0 && remaining > 0; index -= 1) {
    const message = eligible[index];
    const source = String(message.text || '');
    const budget = Math.min(12 * 1024, remaining);
    const omission = '[Earlier content omitted to keep this conversation responsive.]\n';
    const content = source.length > budget
      ? budget > omission.length ? `${omission}${source.slice(-(budget - omission.length))}` : source.slice(-budget)
      : source;
    history.push({ role: message.role, content });
    remaining -= content.length;
  }
  return history.reverse();
}

async function runPrompt(displayText, prompt = displayText, options = {}) {
  if (workflowPaused) {
    // Silk 1.5.1 workflow pause (Ctrl+Z): hold incoming work until resumed.
    pendingInputs.push({ type: 'text', text: String(displayText || '') });
    chat.add({ role: 'system', text: 'Workflow is paused — prompt queued. Press Ctrl+X to resume.' });
    render();
    return;
  }
  chatScroll = 0;
  lastRenderedTranscriptLines = 0;
  lastRenderedTranscriptWidth = 0;
  lastRenderedTranscriptViewport = 0;
  lastTranscriptStart = 0;
  if (tabs.activeId && !sessionPreviews.get(tabs.activeId)) {
    sessionPreviews.set(tabs.activeId, String(displayText).replace(/\s+/g, ' ').slice(0, 120));
  }
  const activeTab = tabs && tabs.sessions.find((s) => s.id === tabs.activeId);
  if (activeTab && /^New session(?:\s+\d+)?$/i.test(String(activeTab.title || '').trim())) {
    tabs.renameSession(activeTab.id, autoSessionTitle(displayText));
  }
  checkpointStore.beginTurn(displayText);
  chat.add({ role: 'user', text: displayText });
  chat.beginAssistantTurn();
  thinkingBuffer = '';
  lastAssistantMessage = null;
  const history = buildConversationHistory(chat.messages.slice(0, -2));
  render();
  isRunning = true;
  startWorkingHeartbeat();
  chat.setActivity('Connecting to the selected model…', { label: 'hhr' });
  render();
  activeAbort = new AbortController();
  const promptSessionId = tabs.activeId;
  const turnRequestStartedAt = Date.now();
  let ttftCaptured = false;
  const markFirstToken = () => {
    if (ttftCaptured) return;
    ttftCaptured = true;
    if (promptSessionId) sessionTtft.set(promptSessionId, Math.max(1, Date.now() - turnRequestStartedAt));
  };
  try {
    const result = await agent.runTurn({
      question: prompt,
      history,
      model: selectedModel,
      provider: selectedProvider,
      mode: agentMode,
      thinkingLevel,
      readOnlyMode: options.readOnlyMode === true || agentMode === 'plan',
      workflowPlan: options.workflowPlan || null,
      onUsage: (usage) => {
        recordSessionUsage(promptSessionId, usage);
        if (tabs.activeId === promptSessionId) render();
      },
      signal: activeAbort.signal,
      onStep: (step) => {
        try {
        if (!step || typeof step !== 'object') return;
        if (step && step.phase) {
          cockpitEventLog.push({ ts: Date.now(), phase: step.phase, label: step.label || step.text || step.phase, status: step.status || 'info' });
          if (cockpitEventLog.length > COCKPIT_LOG_MAX) cockpitEventLog.shift();
          if (step.phase === 'plan' && Array.isArray(step.tasks)) {
            cockpitGraph = { request: step.request || '', tasks: step.tasks };
          }
          if (step.phase === 'evidence' || step.evidence) {
            cockpitEvidence = step.evidence || step;
          }
        }
        if (step.phase === 'error') {
          chat.add({ role: 'tool', label: 'error', text: step.text });
          chat.clearActivity();
          finalizeSessionWorkflow(promptSessionId, 'failed');
        } else if (step.phase === 'canceled') {
          for (const message of chat.messages) {
            if (message.role === 'tool' && message.status === 'running') {
              message.status = 'stopped';
              message.summary = 'Stopped';
              message.text = `${message.text || ''}\n↳ Stopped`;
              message.collapsed = false;
              if (message.startedAt) message.durationMs = Math.max(0, Date.now() - Number(message.startedAt));
            }
          }
          chat.add({ role: 'tool', label: 'stopped', text: step.text || 'Stopped by user.', status: 'stopped' });
          chat.clearActivity();
          finalizeSessionWorkflow(promptSessionId, 'paused');
        } else if (step.phase === 'tool-stream') {
          markFirstToken();
          const toolId = String(step.toolCallId || '');
          const toolName = String(step.toolName || 'write_file');
          const shortPath = step.path ? String(step.path) : '';
          const label = toolCallTitle({ name: toolName, args: shortPath ? { path: shortPath } : {} });
          let card = toolId && [...chat.messages].reverse().find((m) => m.role === 'tool' && m.toolId === toolId);
          if (!card && toolId) {
            chat.add({
              role: 'tool',
              label,
              toolName,
              text: shortPath || label,
              toolId,
              status: 'running',
              startedAt: Date.now(),
              collapsed: false,
            });
            card = chat.messages[chat.messages.length - 1];
          }
          if (card) {
            const codeLines = String(step.text || '').split('\n');
            card.label = label;
            card.toolName = toolName;
            if (shortPath) card.text = shortPath;
            card.tailPreview = true;
            if (step.done) {
              card.streamingWrite = false;
              card.collapsed = !showToolDetails;
            } else {
              card.streamingWrite = true;
              card.collapsed = false;
              card.diffLines = codeLines.map((ln) => `+${ln}`);
            }
          }
          if (!step.done) {
            chat.setActivity(`Writing ${shortPath || toolName} (${step.totalLines || 0} lines)…`, { label: toolCallTitle(toolName), state: 'streaming' });
            scheduleStreamRender();
          }
          return;
        } else if (step.phase === 'tool-output') {
          const tool = step.tool || {};
          const runningCard = tool.id && [...chat.messages].reverse().find((message) =>
            message.role === 'tool' && message.toolId === String(tool.id) && message.status === 'running');
          if (runningCard) runningCard.output = String(step.text || '');
          chat.setActivity('Command running…', { label: toolCallTitle(tool.name || 'run_command') });
          scheduleStreamRender();
          return;
        } else if (step.phase === 'subagent-progress') {
          chat.setActivity(step.text, { label: 'subagents' });
          scheduleStreamRender();
          return;
        } else if (step.phase === 'thinking') {
          markFirstToken();
          appendStreamThinking(step.delta);
          if (showThinkingEnabled() && typeof chat.setActivity === 'function') {
            const tokCount = Math.max(1, Math.ceil(thinkingBuffer.length / 4));
            chat.setActivity(`Thinking… (${tokCount} tok)`, { label: 'hhr', state: 'streaming' });
          }
          scheduleStreamRender();
          return;
        } else if (step.phase === 'round') {
          // 1.4.3: per-loop-round counter; each round starts with fresh thinking.
          thinkingBuffer = '';
          const round = finiteNumber(step.round);
          const maxToolRounds = finiteNumber(step.maxToolRounds);
          const toolCallsUsed = finiteNumber(step.toolCallsUsed);
          const maxToolCalls = finiteNumber(step.maxToolCalls);
          const parts = [];
          // Unlimited budgets arrive as Number.MAX_SAFE_INTEGER (agent.js
          // default); printing that raw number is noise, so show the plain
          // counter and keep the /cap suffix only for real opt-in caps.
          if (round != null && maxToolRounds != null && maxToolRounds !== Number.MAX_SAFE_INTEGER) parts.push(`round ${round}/${maxToolRounds}`);
          else if (round != null) parts.push(`round ${round}`);
          if (toolCallsUsed != null && maxToolCalls != null && maxToolCalls !== Number.MAX_SAFE_INTEGER) parts.push(`tools ${toolCallsUsed}/${maxToolCalls}`);
          else if (toolCallsUsed != null) parts.push(`tools ${toolCallsUsed}`);
          if (parts.length && typeof chat.setActivity === 'function') {
            chat.setActivity(parts.join(' · '), { label: 'hhr', state: 'streaming' });
          }
        } else if (step.phase === 'plan' && Array.isArray(step.steps)) {
          const steps = step.steps
            .map((s, idx) => ({
              id: String((s && s.id) || `step_${idx + 1}`),
              title: String((s && (s.title || s.name || s.id)) || '').trim(),
              toolHint: String((s && s.toolHint) || ''),
              status: (s && s.status) || 'pending',
              note: (s && s.note) || null,
            }))
            .filter((s) => s.title);
          if (steps.length) {
            const wfObj = {
              id: `session_${promptSessionId}`,
              title: String(step.summary || displayText || 'Plan').slice(0, 72),
              status: 'active',
              paused: workflowPaused,
              steps,
              updatedAt: Date.now(),
            };
            wfObj.progress = workflowViewMod.computeWorkflowProgress(wfObj);
            sessionWorkflows.set(promptSessionId, wfObj);
            workflowSourceCache.at = 0;
          }
        } else if (step.phase === 'workflow-step') {
          syncWorkflowStepStatus(promptSessionId, step);
        } else if (step.phase === 'task-step') {
          syncTaskGraphStep(promptSessionId, step);
        } else if (step.phase === 'tasks' && Array.isArray(step.tasks)) {
          const steps = step.tasks
            .map((t, idx) => ({
              id: String((t && t.id) || `task_${idx + 1}`),
              title: String((t && (t.title || t.id)) || '').trim(),
              toolHint: String((t && t.toolHint) || ''),
              status: (t && t.status) || 'pending',
              note: (t && t.note) || null,
            }))
            .filter((s) => s.title);
          if (steps.length) {
            const wfObj = {
              id: `session_${promptSessionId}`,
              title: String(displayText || 'Tasks').slice(0, 72),
              status: steps.every((s) => s.status === 'done') ? 'done' : 'active',
              paused: workflowPaused,
              steps,
              updatedAt: Date.now(),
            };
            wfObj.progress = workflowViewMod.computeWorkflowProgress(wfObj);
            sessionWorkflows.set(promptSessionId, wfObj);
            workflowSourceCache.at = 0;
          }
        } else if (step.phase === 'workflow') {
          // 1.4.3: status-bar stage chip (status.setStage added by the polish
          // module); cleared on terminal stages.
          handleWorkflowStage(step.stage);
        } else if (step.phase === 'skill') {
          chat.setActivity(step.action === 'load'
            ? `Skill loaded: ${step.name}`
            : `Skill unloaded: ${step.name}`, { label: 'skill' });
        } else if (step.phase === 'done') {
          thinkingBuffer = '';
          finalizeSessionWorkflow(promptSessionId, 'done');
        } else if (step.phase === 'tool' || step.phase === 'tool-result' || step.phase === 'tool-denied') {
          markFirstToken();
          const tool = step.tool || {};
          const card = tool.id && [...chat.messages].reverse().find((message) => message.role === 'tool' && message.toolId === String(tool.id));
          if (step.phase === 'tool') {
            chat.add({ role: 'tool', label: toolCardTitle(tool), text: describeToolCall(tool), toolId: tool.id, toolName: tool.name, status: 'running', startedAt: tool.startedAt });
          } else {
            const label = toolCardTitle(tool);
            const durMs = Math.max(0, Date.now() - (Number(card && card.startedAt) || Date.now()));
            if (promptSessionId) {
              sessionLastTool.set(promptSessionId, { label, durationMs: durMs });
              if (step.phase === 'tool-result') recordModifiedFiles(promptSessionId, tool);
            }
            const denied = step.phase === 'tool-denied' && /^Denied:/i.test(String(tool.result || ''));
            const status = step.phase === 'tool-denied' ? (denied ? 'denied' : 'failed') : 'success';
            const request = describeToolCall(tool);
            const output = String(tool.result || step.text || '');
            let resultSummary = summarizeToolResult(tool.name, output, tool.args || {});
            // prefer exact diff +/- counts when structured diffLines arrived
            if (Array.isArray(tool.diffLines) && tool.diffLines.length && ['edit_file', 'apply_patch', 'apply_multi', 'write_file'].includes(tool.name)) {
              const added = tool.diffLines.filter((l) => String(l).startsWith('+') && !String(l).startsWith('+++')).length;
              const removed = tool.diffLines.filter((l) => String(l).startsWith('-') && !String(l).startsWith('---')).length;
              const rawPath = (tool.args && tool.args.path) || tool.target || 'file';
              const displayPath = path.isAbsolute(rawPath) && rawPath.startsWith(process.cwd() + path.sep)
                ? path.relative(process.cwd(), rawPath)
                : rawPath;
              resultSummary = tool.name === 'write_file' && removed === 0
                ? `Created ${displayPath} with ${added} line${added === 1 ? '' : 's'}`
                : `Updated ${displayPath} with ${added} addition${added === 1 ? '' : 's'} and ${removed} removal${removed === 1 ? '' : 's'}`;
            }
            const verification = tool.name === 'run_command' && tool.verification;
            if (verification && ['passed', 'failed', 'not-counted'].includes(verification.status)) {
              const statusLabel = verification.status === 'not-counted' ? 'not counted' : verification.status;
              resultSummary += ` · Verification ${statusLabel}${verification.kind ? ` · ${verification.kind}` : ''}`;
            }
            const detail = request;
            if (card) {
              card.label = label;
              card.toolName = tool.name;
              card.text = detail;
              card.output = output;
              card.summary = resultSummary;
              card.status = status;
              // keep structured diffLines for 5-line inline red/green preview
              if (Array.isArray(tool.diffLines) && tool.diffLines.length) card.diffLines = tool.diffLines.slice();
              card.streamingWrite = false;
              if (tool.name === 'write_file' || tool.name === 'edit_file') card.tailPreview = true;
              card.collapsed = status === 'success' && !showToolDetails;
              card.durationMs = Math.max(0, Date.now() - (Number(card.startedAt) || Date.now()));
            } else chat.add({ role: 'tool', label, toolName: tool.name, text: detail, output, diffLines: tool.diffLines, toolId: tool.id, status, summary: resultSummary, collapsed: status === 'success' && !showToolDetails });
          }
          chat.setActivity(step.phase === 'tool'
            ? 'Tool started…'
            : 'Thinking about the tool result…', {
            label: step.phase === 'tool' ? toolCallTitle(tool.name || 'tool') : 'hhr',
          });
        } else {
          const stepTool = step.tool || {};
          const activityLabel = step.phase === 'tool-running'
            ? toolCallTitle(stepTool.name || 'tool')
            : 'hhr';
          chat.setActivity(step.text, { label: activityLabel });
        }
        render();
        } catch (stepErr) {
          try {
            const logPath = path.join(os.homedir(), '.hhr', 'last-crash.log');
            fs.appendFileSync(logPath, `[${new Date().toISOString()}] onStep error: ${stepErr && stepErr.stack ? stepErr.stack : stepErr}\n`);
          } catch (_) {}
        }
      },
      onChunk: (chunk) => {
        if (chunk) {
          markFirstToken();
          chat.clearActivity();
        }
        chat.streamAppend(chunk);
        scheduleStreamRender();
      },
      onToolCall: (action) => {
        checkpointStore.snapshotAction(action, process.cwd());
        if (toolApprovalMode === 'allow-for-run' || !isStrictApprovalRequired(action, process.cwd())) {
          return Promise.resolve(true);
        }
        return new Promise((resolve) => {
          pendingToolApproval = { action, selection: 0, regions: [], resolve };
          chat.setActivity(`Approval required · ${toolCallTitle(action.name || 'tool')}`, { label: 'hhr', state: 'waiting' });
          view = 'tool-confirm';
          input.clear();
          render();
        });
      },
    });
    if (result && result.answer) await revealBufferedAnswer(result.answer);
    lastRoute = result && result.route;
    if (!result || !result.answer) removeEmptyAssistantTurn();
  } catch (err) {
    const errMsg = (err && err.message) ? err.message : String(err || 'Unknown turn error');
    try {
      const logPath = path.join(os.homedir(), '.hhr', 'last-crash.log');
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
      fs.appendFileSync(logPath, `[${new Date().toISOString()}] runPrompt error: ${err && err.stack ? err.stack : err}\n`);
    } catch (_) {}
    chat.add({ role: 'tool', label: 'error', text: `Turn error: ${errMsg}`, status: 'failed' });
    removeEmptyAssistantTurn();
    finalizeSessionWorkflow(promptSessionId, 'failed');
  } finally {
    stopWorkingHeartbeat();
    activeAbort = null;
    isRunning = false;
    chat.clearActivity();
    try { maybeAutoCompactSession(promptSessionId); } catch (_) {}
    render();
    processPendingInput();
  }
}

function requestPromptSend(displayText, prompt = displayText, options = {}) {
  if (permissionMode === 'confirm-before-send') {
    pendingPrompt = {
      displayText,
      prompt,
      readOnlyMode: options.readOnlyMode === true,
      workflowPlan: options.workflowPlan || null,
    };
    view = 'permission-confirm';
    render();
    return;
  }
  runPrompt(displayText, prompt, options);
}

function processPendingInput() {
  if (isRunning || view === 'permission-confirm') return;
  if (workflowPaused) return; // Silk 1.5.1: paused workflow holds queued work (flushed on resume)
  const next = pendingInputs.shift();
  if (!next) return;
  setImmediate(() => {
    if (next.type === 'command') executeCommand(next.text);
    else requestUserText(next.text);
  });
}

function requestUserText(text) {
  const value = String(text || '').trim();
  if (!value) return;
  historyOverlayMod.appendPromptHistory(value);
  if (value === '$skills' || value === '$list') {
    listSkillsInChat();
    processPendingInput();
    return;
  }
  const skillMatch = value.match(/^\$([A-Za-z0-9._-]+)(?:\s+([\s\S]*))?$/);
  if (skillMatch) {
    const skill = skills.getSkill(skillMatch[1]);
    if (!skill) {
      chat.add({ role: 'system', text: `Skill “${skillMatch[1]}” was not found. Run /skills to list installed skills.` });
      render();
      processPendingInput();
      return;
    }
    const task = (skillMatch[2] || '').trim() || 'Apply this skill to the current project.';
    const instructions = skill.content.replace(/^---\s*\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim();
    const prompt = `Follow the skill instructions below for the user request.\n\n${instructions}\n\nUser request:\n${task}`;
    requestPromptSend(`$${skill.name} ${task}`, prompt);
    return;
  }
  // v2.5.0: inline @file / @dir mentions so the model gets the content in the
  // same turn (saves read_file round-trips). Display text stays as typed.
  if (value.includes('@')) {
    try {
      const expanded = require('./attach').expandMentions(value, process.cwd());
      if (expanded.attached.length || expanded.skipped.length) {
        const names = expanded.attached.map((a) => a.path + (a.clipped ? ' (clipped)' : '')).join(', ');
        const skippedNote = expanded.skipped.length
          ? ` · skipped: ${expanded.skipped.map((s) => `${s.path} (${s.reason})`).join(', ')}`
          : '';
        chat.add({ role: 'system', text: `📎 Attached ${expanded.attached.length} item(s)${names ? `: ${names}` : ''}${skippedNote}` });
      }
      if (expanded.attached.length) { requestPromptSend(value, expanded.prompt); return; }
    } catch (_) { /* fall through to the plain prompt */ }
  }
  requestPromptSend(value);
}

// summarize older turns when requested or context exceeds 70%, keeping newest 4 messages + accurate bar count
function compactConversation(sessionId, auto = false) {
  const msgs = chat && Array.isArray(chat.messages) ? chat.messages : [];
  if (msgs.length <= 4) return { ok: false, kept: msgs.length };
  const keepTail = msgs.slice(-4);
  const older = msgs.slice(0, -4);
  const summaryLines = older
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .slice(-10)
    .map((m) => `- ${m.role}: ${String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 140)}`);
  const modList = sessionModifiedFiles.get(sessionId) || [];
  const fileLine = modList.length ? [`- touched files: ${modList.slice(-8).join(', ')}`] : [];
  const compactedNote = [
    `${auto ? 'Auto-compacted' : 'Compacted'} ${older.length} earlier message(s):`,
    ...fileLine,
    ...(summaryLines.length ? summaryLines : ['- (earlier system/tool activity)']),
  ].join('\n');
  chat.messages.length = 0;
  chat.add({ role: 'system', text: compactedNote });
  for (const m of keepTail) chat.messages.push(m);
  const curUsage = sessionUsage.get(sessionId);
  if (curUsage) {
    const estChars = chat.messages.reduce((sum, m) => sum + String((m && m.text) || '').length + String((m && m.output) || '').length, 0);
    curUsage.contextTokens = Math.max(512, Math.ceil(estChars / 4));
    sessionUsage.set(sessionId, curUsage);
  }
  if (typeof chat._touch === 'function') chat._touch();
  scheduleActiveSessionSave();
  return { ok: true, kept: keepTail.length, compacted: older.length };
}

function maybeAutoCompactSession(sessionId) {
  if (!sessionId || sessionId !== tabs.activeId) return;
  const usage = sessionUsage.get(sessionId);
  const limit = 128000;
  if (!usage || !Number.isFinite(usage.contextTokens) || usage.contextTokens / limit < 0.70) return;
  const res = compactConversation(sessionId, true);
  if (res.ok) {
    const pctNow = Math.round((usage.contextTokens / limit) * 100);
    chat.add({ role: 'system', text: `↺ Auto-compacted older context at >=70% (now ~${pctNow}% · kept last ${res.kept} messages).` });
  }
}

function refreshGitOverlayState(keepSelection = true) {
  const probe = gitOverlayMod.probeGitChanges(process.cwd());
  const prevIdx = keepSelection && gitOverlayState ? (Number(gitOverlayState.selection) || 0) : 0;
  const sel = probe.items.length ? Math.max(0, Math.min(prevIdx, probe.items.length - 1)) : 0;
  const diffLines = probe.items[sel] ? gitOverlayMod.loadGitFileDiff(process.cwd(), probe.items[sel]) : [];
  gitOverlayState = {
    isRepo: probe.isRepo,
    branch: probe.branch,
    items: probe.items,
    selection: sel,
    mode: (gitOverlayState && gitOverlayState.mode) || 'files',
    commitMsg: (gitOverlayState && gitOverlayState.commitMsg) || '',
    branches: (gitOverlayState && gitOverlayState.branches) || [],
    branchSel: (gitOverlayState && gitOverlayState.branchSel) || 0,
    diffLines,
    notice: '',
  };
  global.__hhrGitCache = null;
}

function openGitOverlay() {
  gitOverlayState = null;
  refreshGitOverlayState(false);
  input.clear();
  view = 'git';
  render();
}

function openDevtoolsOverlay() {
  telemetryStore.counters.overlaysOpened += 1;
  telemetryStore.scrollOffset = 0;
  devtoolsPanelMod.recordTelemetryEvent(telemetryStore, 'ui', 'Opened DevTools overlay');
  input.clear();
  view = 'devtools';
  render();
}

function openCommandPalette() {
  telemetryStore.counters.overlaysOpened += 1;
  const recentFiles = typeof listWorkspaceFiles === 'function' ? listWorkspaceFiles().slice(0, 40) : [];
  const index = commandPaletteMod.createCommandIndex({
    commands: COMMANDS,
    recentFiles,
    usageMap: (cmdPaletteState && cmdPaletteState.usageMap) || new Map(),
  });
  cmdPaletteState = {
    index,
    usageMap: index.usageMap,
    selection: 0,
    category: 'All',
  };
  input.clear();
  view = 'cmd-palette';
  render();
}

function executePaletteChoice(item) {
  if (!item) {
    view = 'home';
    input.clear();
    render();
    return;
  }
  if (cmdPaletteState && cmdPaletteState.index) {
    commandPaletteMod.recordActionUsage(cmdPaletteState.index, item.id);
  }
  devtoolsPanelMod.recordTelemetryEvent(telemetryStore, 'cmd', `Palette -> ${item.id}`);
  view = 'home';
  input.clear();
  if (item.command) {
    executeCommand(item.command);
    return;
  }
  if (item.action === 'open-history') {
    historySearch = { selection: 0 };
    view = 'history-search';
    render();
    return;
  }
  if (item.action === 'cycle-session') {
    if (!isRunning) cycleSession();
    return;
  }
  if (item.action === 'mention-file' && item.filePath) {
    input.setValue(`@${item.filePath} `);
    render();
    return;
  }
  render();
}

function openModelsOverlay() {
  input.clear();
  const currentModels = modelChoices('');
  modelSelection = Math.max(0, currentModels.findIndex((model) => model.id === selectedModel));
  view = 'models';
  input.setModalView('models');
  loadModelCatalog(selectedProvider);
  render();
}

function applyModelChoice(chosen, typedFallback = '') {
  selectedModel = chosen ? chosen.id : (typedFallback || selectedModel);
  if (chosen && chosen.provider && chosen.supported !== false) {
    selectedProvider = chosen.provider;
  }
  savePreferences();
  view = 'home';
  input.clear();
  const details = chosen && chosen.free ? ' (free)' : '';
  setCopyNotice(`Model switched → ${selectedModel}${details}`);
  render();
}

function executeRewindChoice(indexOrId) {
  const list = checkpointStore.list();
  const target = typeof indexOrId === 'number' ? list[indexOrId] : list.find((c) => c.id === indexOrId);
  view = 'home';
  input.clear();
  if (!target) {
    setCopyNotice('No checkpoint selected.');
    render();
    return;
  }
  const outcome = checkpointStore.restore(target.id, process.cwd());
  const total = outcome.restored.length + outcome.removed.length;
  const errNote = outcome.errors.length ? ` · errors: ${outcome.errors.join(', ')}` : '';
  chat.add({ role: 'system', text: `↺ Rewound to "${target.label}": restored ${total} file(s)${errNote}.` });
  render();
}

function activeAtContext() {
  const tokenInfo = extractAtToken(input && input.value, input && input.cursor);
  if (!tokenInfo) return null;
  if (dismissedAtToken && dismissedAtToken === tokenInfo.token) return null;
  return tokenInfo;
}

function applyInlineSuggestion(chosen) {
  if (!chosen) return;
  if (chosen.kind === 'file') {
    const cps = Array.from(String(input.value || ''));
    const nextVal = `${cps.slice(0, chosen.replaceStart).join('')}@${chosen.path} ${cps.slice(chosen.replaceEnd).join('')}`;
    input.setValue(nextVal);
    dismissedAtToken = null;
  } else {
    input.setValue(`${chosen.label} `);
  }
  inlineSelection = 0;
}

function inlineSuggestionItems(query) {
  const text = String(query || '');
  if (text.startsWith('/')) {
    return filteredCommands(text).map(([command, description = '', category = ''], index) => ({
      label: command,
      detail: description,
      category,
      kind: 'command',
      index,
    }));
  }
  if (text.startsWith('$')) {
    const token = text.slice(1);
    if (!/\s/.test(token)) {
      const needle = token.toLowerCase();
      return skills.listSkills()
        .filter((skill) => skill.name.toLowerCase().includes(needle))
        .map((skill, index) => ({
          label: `$${skill.name}`,
          detail: skill.description || '',
          category: 'Skill',
          kind: 'skill',
          index,
        }));
    }
  }
  const atInfo = activeAtContext();
  if (atInfo) {
    return filterAtFiles(atInfo.needle, process.cwd(), 6).map((f, index) => ({
      label: `@${f.path}`,
      path: f.path,
      detail: '',
      kind: 'file',
      replaceStart: atInfo.start,
      replaceEnd: atInfo.end,
      index,
    }));
  }
  return [];
}

function renderInlineSuggestions(query, width, selectedIndex = 0, maxVisible = 8) {
  inlineLayoutRows = [];
  const items = inlineSuggestionItems(query);
  if (!items.length) return [];
  if (items[0].kind === 'file') {
    const atInfo = activeAtContext();
    const picker = renderFilePicker({ width, needle: atInfo ? atInfo.needle : '', items, selection: selectedIndex });
    for (const r of picker.hitRegions) {
      const item = items[r.itemIndex];
      inlineLayoutRows.push({ ...r, kind: 'file', replaceStart: item && item.replaceStart, replaceEnd: item && item.replaceEnd });
    }
    return picker.lines;
  }
  const limit = Math.max(24, Math.floor(Number(width) || 40));
  const inner = Math.max(18, limit - 4);
  const vis = Math.max(1, Math.min(items.length, Math.floor(Number(maxVisible) || 8)));
  const active = Math.max(0, Math.min(items.length - 1, Number(selectedIndex) || 0));
  const start = items.length > vis
    ? Math.min(Math.max(0, active - Math.floor(vis / 2)), items.length - vis)
    : 0;
  const slice = items.slice(start, start + vis);

  const lines = [];
  const kindTitle = items[0].kind === 'skill' ? 'SKILLS' : 'COMMANDS';
  const countLabel = items.length > vis
    ? `${start + 1}–${start + slice.length} of ${items.length}`
    : `${items.length} match${items.length === 1 ? '' : 'es'}`;
  const headerText = ` ${kindTitle} · ${countLabel} `;
  const ruleLen = Math.max(1, inner + 2 - terminalCellWidth(headerText));
  lines.push(theme.colors.border('╭') + theme.colors.accent(headerText) + theme.colors.border('─'.repeat(ruleLen) + '╮'));

  const nameCol = Math.min(16, Math.max(8, Math.floor(inner * 0.26)));
  const paintRowHighlight = typeof theme.selected === 'function'
    ? theme.selected
    : (text) => theme.colors.accent(text);
  const paintPanelSurface = typeof theme.colors.panel === 'function'
    ? theme.colors.panel
    : (text) => text;

  const fitRow = (value, cellBudget) => {
    const clipped = clipAnsiCells(value, cellBudget);
    return clipped + ' '.repeat(Math.max(0, cellBudget - terminalCellWidth(clipped)));
  };

  slice.forEach((row) => {
    const selected = row.index === active;
    const prefix = selected ? '› ' : '  ';
    const catBadge = row.category && inner >= 44 ? `[${row.category}]` : '';
    const cmdText = String(row.label).slice(0, nameCol).padEnd(nameCol);
    const fixedWidth = 2 + cmdText.length + 2 + (catBadge ? catBadge.length + 2 : 0);
    const descBudget = Math.max(0, inner - fixedWidth);
    const descRaw = String(row.detail || '').replace(/\s+/g, ' ').trim();
    const desc = descBudget > 3
      ? (descRaw.length > descBudget ? `${descRaw.slice(0, descBudget - 1)}…` : descRaw)
      : '';
    const rightGap = Math.max(1, inner - 2 - cmdText.length - (desc ? 2 + desc.length : 0) - catBadge.length);
    const plainBody = `${prefix}${cmdText}${desc ? '  ' + desc : ''}${catBadge ? ' '.repeat(rightGap) + catBadge : ''}`;
    let paintedRow;
    if (selected) {
      paintedRow = paintRowHighlight(` ${fitRow(plainBody, inner)} `);
    } else {
      const paintedCmd = theme.bold(theme.colors.fg(cmdText));
      const paintedDesc = desc ? theme.colors.dim(desc) : '';
      const paintedCat = catBadge ? theme.colors.dim(catBadge) : '';
      const rowContent = `${prefix}${paintedCmd}${desc ? '  ' + paintedDesc : ''}${catBadge ? ' '.repeat(rightGap) + paintedCat : ''}`;
      paintedRow = paintPanelSurface(` ${fitRow(rowContent, inner)} `);
    }
    inlineLayoutRows.push({ lineIndex: lines.length, itemIndex: row.index, label: row.label });
    lines.push(theme.colors.border('│') + paintedRow + theme.colors.border('│'));
  });

  const footerHint = '↑↓/wheel scroll · Tab complete · Enter run · Esc close';
  const footerTrim = terminalCellWidth(footerHint) > inner ? clipAnsiCells(footerHint, inner) : footerHint;
  const footerLine = fitRow(theme.colors.dim(footerTrim), inner);
  lines.push(theme.colors.border('╰') + ' ' + footerLine + ' ' + theme.colors.border('╯'));
  return lines;
}

// --- CC19 (R4 #22): Ctrl+R history search -----------------------------------
// Source of truth is the history store this shell already keeps: chat.messages
// (user turns, newest first, duplicates collapsed). No new store, no session
// reload — /sessions and restored sessions swap chat.messages, and the search
// follows whatever conversation is active.

function historyEntries() {
  const seen = new Set();
  const entries = [];
  const messages = chat && Array.isArray(chat.messages) ? chat.messages : [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== 'user') continue;
    const text = String(message.text == null ? '' : message.text).replace(/\s+/g, ' ').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    entries.push(text);
  }
  return entries;
}

function filterHistory(query) {
  return historyOverlayMod.filterPromptHistory(query, historyEntries());
}

function renderHistorySearch(w, h, query) {
  const center = (line) => {
    const visible = terminalCellWidth(line);
    return ' '.repeat(Math.max(0, Math.floor((w - visible) / 2))) + line;
  };
  const q = String(query == null ? '' : query).trim();
  const matches = filterHistory(q);
  const selection = historySearch
    ? Math.max(0, Math.min(historySearch.selection, Math.max(0, matches.length - 1)))
    : 0;
  const lines = [];
  lines.push(center(theme.bold(theme.colors.fg('History search'))));
  lines.push(center(renderDivider('HISTORY', Math.max(20, Math.min(56, w - 16)))));
  lines.push(center(theme.colors.dim(q
    ? `${matches.length} match${matches.length === 1 ? '' : 'es'} for “${q}”`
    : `${matches.length} message${matches.length === 1 ? '' : 's'} · type to filter`)));
  lines.push('');
  const visibleCount = Math.max(1, Math.min(matches.length, Math.max(3, h - 16)));
  const start = Math.min(Math.max(0, selection - Math.floor(visibleCount / 2)), Math.max(0, matches.length - visibleCount));
  if (start > 0) lines.push(center(theme.colors.dim('↑ earlier messages')));
  if (!matches.length) {
    lines.push(center(theme.colors.dim(q ? `No history matches “${q}”` : 'No history yet — send a message first.')));
  }
  matches.slice(start, start + visibleCount).forEach((entry, offset) => {
    const index = start + offset;
    const marker = index === selection ? '› ' : '  ';
    const row = clipAnsiCells(marker + entry, Math.max(1, w - 8));
    lines.push(center(index === selection ? theme.colors.accent(row) : theme.colors.fg(row)));
  });
  if (start + visibleCount < matches.length) lines.push(center(theme.colors.dim('↓ more matches')));
  lines.push('');
  lines.push(...renderComposer(Math.min(72, Math.max(30, w - 6)), {
    placeholder: 'Search history… (↑/↓ select · Enter use · Esc cancel)',
  }).map(center));
  lines.push('');
  lines.push(center(theme.colors.dim('Enter fills the composer with the selected message · Esc cancels')));
  return lines;
}

function padCells(text, width) {
  const clipped = clipAnsiCells(String(text == null ? '' : text), width);
  return clipped + ' '.repeat(Math.max(0, width - terminalCellWidth(clipped)));
}

// Rounded composer box: wraps the input rows in a ╭─╮ │ ╰─╯ hairline frame in
// the border token. The ❯ prompt glyph itself lives in input.js (T8); the
// shell owns the box around the input area (SPEC-160 T2).
function composerBoxLines(lines, width) {
  const inner = Math.max(1, width - 2);
  const border = theme.colors.border;
  const out = [border(`╭${'─'.repeat(inner)}╮`)];
  for (const line of lines || []) out.push(`${border('│')}${padCells(line, inner)}${border('│')}`);
  out.push(border(`╰${'─'.repeat(inner)}╯`));
  return out;
}

// GOAT-2: composer.js (when attached) renders the input area lines in place
// of input.render. Contract (composer.js): renderComposer({width, value,
// cursor, mode, hints, activityFrame, maxRows}) draws its OWN rounded box at
// exactly `width` cells — so the shell hands it the OUTER width and never
// re-boxes its output. maxRows is handed one row short so the module's
// border+hints rows land inside the exact row budget the built-in pipeline
// had. Everything else — absence, wrong shape, throws — falls back to the
// built-in rendering below.
function claudeComposerLines(width, inputOptions) {
  if (!input) return null;
  let rawCursor = 0;
  if (input.rl && input.rl.cursor != null) {
    const parsed = Number(input.rl.cursor);
    rawCursor = Number.isFinite(parsed) ? Math.floor(Math.max(0, parsed)) : 0;
  }
  const value = String(input.value || '');
  const opts = inputOptions || {};
  const budgetRows = Number.isFinite(Number(opts.maxRows)) && Number(opts.maxRows) > 0
    ? Math.max(1, Math.floor(Number(opts.maxRows)) - 1)
    : undefined;
  try {
    const rendered = renderPromptBox({
      width,
      value,
      cursor: Math.min(rawCursor, Array.from(value).length),
      blinkOn: cursorBlinkOn,
      placeholder: opts.placeholder || '',
      maxRows: budgetRows,
      hints: opts.hints,
      mode: currentPermissionModeId(),
      noColor: Boolean(process.env.NO_COLOR),
    });
    let lines = rendered && Array.isArray(rendered.lines) ? rendered.lines : null;
    if (!lines || !lines.length) return null;
    if (Number.isFinite(Number(opts.maxRows)) && Number(opts.maxRows) > 0 && lines.length > Number(opts.maxRows)) {
      lines = lines.slice(0, Math.floor(Number(opts.maxRows)));
    }
    return lines;
  } catch (_) {}
  return null;
}

function renderComposer(width, options = {}) {
  const { composerBox = true, ...inputOptions } = options || {};
  const outer = Math.max(1, Math.floor(Number(width) || 1));
  const box = composerBox && outer >= 10;
  const inner = box ? outer - 2 : outer;
  // GOAT-2: composer.js boxes itself — it only takes over the boxed path; the
  // unboxed/small-terminal path keeps the built-in renderer exactly as before.
  if (box) {
    const claude = claudeComposerLines(outer, inputOptions);
    if (claude) return claude;
  }
  const lines = input.render(inner, {
    model: gateway.modelDisplayName(selectedModel),
    provider: gateway.providerDisplayName(selectedProvider),
    ...inputOptions,
  });
  return box ? composerBoxLines(lines, outer) : lines;
}

function workingDirectoryLabel() {
  const cwd = process.cwd();
  const home = os.homedir();
  return cwd === home ? '~' : cwd.startsWith(home + path.sep) ? '~' + cwd.slice(home.length) : cwd;
}

function clipAnsiCells(value, width) {
  const text = String(value || '');
  // 1.7.1 perf (R5): a row that already fits is returned unchanged — the walk
  // below would rebuild it byte-identical, so skip it (~20x cheaper on fitting
  // rows; docs/research/performance-baseline.md §1).
  if (terminalCellWidth(text) <= width) return text;
  const clipped = terminalCellWidth(text) > width;
  const budget = Math.max(0, width - (clipped && width > 0 ? 1 : 0));
  let output = '';
  let used = 0;
  for (let index = 0; index < text.length && used < budget;) {
    const rest = text.slice(index);
    const escape = rest.match(/^\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/);
    if (escape) {
      output += escape[0];
      index += escape[0].length;
      continue;
    }
    const code = text.codePointAt(index);
    const char = String.fromCodePoint(code);
    const cells = terminalCellWidth(char);
    if (used + cells > budget) break;
    output += char;
    used += cells;
    index += char.length;
  }
  if (clipped && width > 0) output += '…\x1b[0m';
  return output;
}

// splice one floating modal row onto background row while preserving outer left/right ANSI spans
function overlayLineSlice(bgRow, startX, boxWidth, modalLine) {
  const source = String(bgRow || '');
  const endX = startX + boxWidth;
  let left = '';
  let right = '';
  let col = 0;
  for (let i = 0; i < source.length;) {
    const rest = source.slice(i);
    const esc = rest.match(/^\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/);
    if (esc) {
      if (col < startX) left += esc[0];
      else if (col >= endX) right += esc[0];
      i += esc[0].length;
      continue;
    }
    const cp = source.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const cw = terminalCellWidth(ch);
    if (col + cw <= startX) left += ch;
    else if (col >= endX) right += ch;
    col += cw;
    i += ch.length;
  }
  const leftPad = ' '.repeat(Math.max(0, startX - terminalCellWidth(stripAnsi(left))));
  return `${left}${leftPad}\x1b[39;49m${modalLine}\x1b[39;49m${right}`;
}

// build compact 3-option floating permission card centered over active transcript + sidebar
function buildApprovalOverlay(termW, termH, pending) {
  const action = pending && pending.action || {};
  const boxW = Math.min(72, Math.max(46, termW - 8));
  const inner = boxW - 4;
  const sel = Math.max(0, Math.min(2, Number(pending && pending.selection) || 0));
  const title = ` Approve risky ${safeToolDisplay(toolCallTitle(action.name || 'action'))}? `;
  const args = action.args && typeof action.args === 'object' ? action.args : {};
  const previewRaw = args.command ? `$ ${args.command}` : (action.target || args.path || action.summary || 'Action outside workspace');
  const preview = clipAnsiCells(safeToolDisplay(String(previewRaw).replace(/\s+/g, ' ')), inner);
  const options = [
    '1. Accept',
    '2. Accept & full access for this conversation',
    '3. No — tell hhr to find a different way',
  ];
  const padRight = (text, width) => {
    const s = String(text == null ? '' : text);
    return s + ' '.repeat(Math.max(0, width - terminalCellWidth(s)));
  };
  const fill = (content) => {
    const line = `│ ${padRight(clipAnsiCells(content, inner), inner)} │`;
    return theme.colors.surface ? theme.colors.surface(line) : `\x1b[48;5;235m${line}\x1b[49m`;
  };
  const topDashes = Math.max(1, boxW - 2 - terminalCellWidth(title));
  const topBorder = `${theme.colors.accent(`╭─${title}`)}${theme.colors.border(`${'─'.repeat(Math.max(0, topDashes - 1))}╮`)}`;
  const lines = [
    theme.colors.surface ? theme.colors.surface(topBorder) : topBorder,
    fill(theme.colors.warning(preview)),
    fill(''),
  ];
  const optionOffsets = [];
  for (let i = 0; i < options.length; i += 1) {
    optionOffsets.push({ choice: i + 1, rowOffset: lines.length });
    const rowText = `${i === sel ? '❯ ' : '  '}${options[i]}`;
    lines.push(fill(i === sel ? theme.colors.accent(rowText) : theme.colors.fg(rowText)));
  }
  lines.push(fill(''));
  lines.push(fill(theme.colors.dim('1-3 · ↑/↓ · Enter · Click · Esc')));
  const botBorder = theme.colors.border(`╰${'─'.repeat(Math.max(1, boxW - 2))}╯`);
  lines.push(theme.colors.surface ? theme.colors.surface(botBorder) : botBorder);
  const startY = Math.max(1, Math.min(Math.max(1, termH - lines.length - 1), Math.floor((termH - lines.length) / 2)));
  const startX = Math.max(0, Math.floor((termW - boxW) / 2));
  const regions = optionOffsets.map((o) => ({
    choice: o.choice,
    y: startY + o.rowOffset + 1,
    x1: startX + 1,
    x2: startX + boxW,
  }));
  return { startX, startY, width: boxW, lines, regions };
}

// composite floating modal (approval, /model, or /rewind) onto active frame rows
function compositeActiveOverlay(rows, w, h) {
  let overlay = null;
  if (view === 'tool-confirm' && pendingToolApproval) {
    overlay = buildApprovalOverlay(w, h, pendingToolApproval);
    pendingToolApproval.regions = overlay.regions;
  } else if (view === 'models') {
    const query = input.value.trim();
    overlay = renderModelPickerOverlay(w, h, {
      query,
      choices: modelChoices(query),
      selectedId: selectedModel,
      selection: modelSelection,
      provider: selectedProvider,
      catalogState: modelCatalogState,
    });
    modelOverlayRegions = overlay.regions;
  } else if (view === 'rewind') {
    overlay = renderRewindPickerOverlay(w, h, {
      checkpoints: checkpointStore.list(),
      selection: rewindSelection,
    });
    rewindOverlayRegions = overlay.regions;
  } else if (view === 'git' && gitOverlayState) {
    if (gitOverlayState.mode === 'commit') gitOverlayState.commitMsg = input.value;
    overlay = gitOverlayMod.renderGitOverlay(w, h, gitOverlayState);
    gitOverlayRegions = overlay.regions;
  } else if (view === 'history-search') {
    const query = input.value.trim();
    overlay = historyOverlayMod.renderHistoryOverlay(w, h, {
      query,
      matches: filterHistory(query),
      selection: historySearch ? historySearch.selection : 0,
    });
    historyOverlayRegions = overlay.regions;
  } else if (view === 'cmd-palette' && cmdPaletteState) {
    overlay = commandPaletteMod.renderCommandPaletteOverlay(w, h, {
      query: input.value.trim(),
      index: cmdPaletteState.index,
      category: cmdPaletteState.category,
      selection: cmdPaletteState.selection,
    });
    cmdPaletteRegions = overlay.regions;
  } else if (view === 'devtools') {
    const curSess = tabs.sessions.find((s) => s.id === tabs.activeId);
    overlay = devtoolsPanelMod.renderDevtoolsOverlay(w, h, {
      store: telemetryStore,
      tab: telemetryStore.activeTab,
      query: input.value.trim(),
      runtime: {
        model: selectedModel,
        provider: selectedProvider,
        sessionTitle: curSess ? curSess.title : 'main',
      },
    });
    devtoolsRegions = overlay.regions;
  } else if (view === 'update' && updateModalState) {
    const um = renderUpdateModalOverlay(w, h, rows, updateModalState);
    updateModalState.particles = um.particles;
    updateModalState.regions = um.regions;
    rows.length = 0;
    for (const r of um.frameRows) rows.push(r);
    return;
  }
  if (!overlay) return;
  for (let i = 0; i < overlay.lines.length; i += 1) {
    const targetRow = overlay.startY + i;
    if (targetRow >= 0 && targetRow < rows.length - 1) {
      rows[targetRow] = overlayLineSlice(rows[targetRow], overlay.startX, overlay.width, overlay.lines[i]);
    }
  }
}

function slicePlainCells(value, start, end) {
  const source = stripAnsi(value);
  let output = '';
  let column = 0;
  for (const char of source) {
    const width = terminalCellWidth(char);
    const next = column + width;
    if (next > start && column < end) output += char;
    column = next;
    if (column >= end) break;
  }
  return output;
}

function styleCellRange(value, start, end) {
  const source = String(value || '');
  let output = '';
  let column = 0;
  for (let index = 0; index < source.length;) {
    const rest = source.slice(index);
    const escape = rest.match(/^\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/);
    if (escape) { output += escape[0]; index += escape[0].length; continue; }
    const code = source.codePointAt(index);
    const char = String.fromCodePoint(code);
    const width = terminalCellWidth(char);
    const selected = width > 0 && column < end && column + width > start;
    output += selected ? `\x1b[7m${char}\x1b[27m` : char;
    column += width;
    index += char.length;
  }
  return output;
}

function getTranscriptSelection() {
  if (!transcriptSelection) return null;
  const { anchor, focus } = transcriptSelection;
  const forward = anchor.line < focus.line || (anchor.line === focus.line && anchor.column <= focus.column);
  const start = forward ? anchor : focus;
  const end = forward ? focus : anchor;
  if (start.line === end.line && start.column === end.column) return null;
  const lines = [];
  for (let line = start.line; line <= end.line; line += 1) {
    const raw = transcriptSelectionLines.get(line) || '';
    const from = line === start.line ? start.column : 0;
    const to = line === end.line ? end.column + 1 : terminalCellWidth(stripAnsi(raw));
    lines.push(slicePlainCells(raw, from, Math.max(from, to)).replace(/[ \t]+$/, ''));
  }
  return { start, end: { line: end.line, column: end.column + 1 }, text: lines.join('\n') };
}

function setCopyNotice(message) {
  copyNotice = String(message || '');
  if (typeof showToast === 'function') showToast(copyNotice);
  else {
    render();
    setTimeout(() => { copyNotice = ''; if (!shuttingDown) render(); }, 2600);
  }
}

async function copySelectionToClipboard() {
  const selection = getTranscriptSelection();
  if (!selection || !selection.text) return false;
  selectionClipboardText = selection.text;
  const platform = process.platform;
  const commands = platform === 'darwin'
    ? [['pbcopy', []]]
    : platform === 'win32'
      ? [['clip', []]]
      : [['wl-copy', []], ['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]];
  for (const [command, args] of commands) {
    const copied = await new Promise((resolve) => {
      let child;
      try { child = spawn(command, args, { stdio: ['pipe', 'ignore', 'ignore'] }); }
      catch (_) { resolve(false); return; }
      child.once('error', () => resolve(false));
      child.once('close', (code) => resolve(code === 0));
      child.stdin.once('error', () => {});
      child.stdin.end(selection.text);
    });
    if (copied) {
      setCopyNotice(`Copied ${selection.text.length} characters`);
      return true;
    }
  }
  const clipboardBytes = Buffer.from(selection.text, 'utf8');
  if (clipboardBytes.length <= 100_000) {
    const encoded = clipboardBytes.toString('base64');
    process.stdout.write(`\x1b]52;c;${encoded}\x07`);
    setCopyNotice(`Clipboard copy requested from terminal (${selection.text.length} characters)`);
    return true;
  }
  setCopyNotice('Clipboard unavailable. Press Ctrl+V to paste the selection here.');
  return false;
}

function updateTranscriptSelection(point) {
  if (!transcriptSelection) return;
  const focus = { line: point.line, column: point.column };
  if (focus.line !== transcriptSelection.anchor.line || focus.column !== transcriptSelection.anchor.column) {
    transcriptSelection.moved = true;
  }
  transcriptSelection.focus = focus;
  // Silk 1.5.1: drag redraws coalesce on the shared frame scheduler instead of
  // a private 16ms timer — one render per tick no matter the mouse report rate.
  requestRender();
}

function drawFrame(source, width) {
  const padRight = (text) => text + ' '.repeat(Math.max(0, width - terminalCellWidth(text)));
  const bgSample = theme.colors.bg('X');
  const bgAt = bgSample.indexOf('X');
  const bgOpen = bgAt > 0 ? bgSample.slice(0, bgAt) : '';
  const frame = source.map((line) => {
    const padded = padRight(clipAnsiCells(line, width));
    // Re-inject canvas background after any inner full reset (\x1b[0m) or bg-reset (\x1b[49m) so lighter terminal grey never bleeds through.
    const preserved = bgOpen ? padded.replace(/\x1b\[(?:0|49)m/g, (m) => m + bgOpen) : padded;
    return theme.colors.bg(preserved);
  });
  const height = frame.length;
  const sizeChanged = !previousFrame || previousFrameWidth !== width || previousFrameHeight !== height || previousFrame.length !== height;
  // Silk 1.5.1: this writer never clears the screen. Every path — including a
  // resize or the very first frame — writes changed lines in place with a
  // per-row erase, so the renderer stays a pure line-diff writer.
  let update = '';
  if (sizeChanged) {
    for (let row = 0; row < height; row += 1) update += `\x1b[${row + 1};1H\x1b[2K${frame[row]}`;
    for (let row = height; row < previousFrameHeight; row += 1) update += `\x1b[${row + 1};1H\x1b[2K`;
  } else {
    // Same-width rows are already right-padded to `width`, so skip `\x1b[2K` to eliminate border/prompt flash.
    for (let row = 0; row < height; row += 1) {
      if (frame[row] !== previousFrame[row]) update += `\x1b[${row + 1};1H${frame[row]}`;
    }
  }
  if (update) process.stdout.write(`\x1b[?2026h${update}\x1b[?2026l`);
  previousFrame = frame;
  previousFrameWidth = width;
  previousFrameHeight = height;
}

function renderPanel(lines, width) {
  if (width < 8) return lines.map((line) => clipAnsiCells(String(line).replace(/^ +/, ''), width));
  const innerWidth = Math.max(1, Math.min(width - 4, 72, Math.max(36, ...lines.map(terminalCellWidth))));
  const panelWidth = innerWidth + 4;
  const indent = ' '.repeat(Math.max(0, Math.floor((width - panelWidth) / 2)));
  const border = (text) => theme.colors.border(text);
  const output = [indent + border(`┌${'─'.repeat(innerWidth + 2)}┐`)];
  for (const source of lines) {
    const raw = String(source).replace(/^ +/, '');
    const text = clipAnsiCells(raw, innerWidth);
    const cells = terminalCellWidth(text);
    const surface = ' ' + text + ' '.repeat(Math.max(0, innerWidth - cells)) + ' ';
    output.push(indent + border('│') + (theme.colors.panel || theme.colors.surface)(surface) + border('│'));
  }
  output.push(indent + border(`└${'─'.repeat(innerWidth + 2)}┘`));
  return output;
}

// ---------------------------------------------------------------------------
// Silk 1.5.1 frame core — ONE animation scheduler (anim.js), coalesced renders
// ---------------------------------------------------------------------------
// Every animated surface (stream refresh, working heartbeat, progress engine,
// selection redraws) renders from anim.js frame ticks. The shell creates no
// animation timers of its own: multiple state changes within one tick collapse
// into a single diffed frame via frameRenderQueued.

function startFrameScheduler() {
  if (frameUnsubscribe || typeof anim.onFrame !== 'function') return;
  frameUnsubscribe = anim.onFrame(() => {
    if (shuttingDown) return;
    if (frameRenderQueued && Date.now() >= streamRenderGateUntil) {
      frameRenderQueued = false;
      render();
      return;
    }
    // Quiet provider/network waits still look alive: re-render the frame so
    // the progress engine animates. The line-diff writer makes a no-change
    // frame free, so this stays cheap even while idle-waiting.
    if (workingHeartbeatActive) render();
  });
}

function stopFrameScheduler() {
  if (frameUnsubscribe) {
    frameUnsubscribe();
    frameUnsubscribe = null;
  }
  frameRenderQueued = false;
}

// Coalesced render request: mark the frame dirty and let the scheduler emit
// exactly one render on the next tick. Falls back to a synchronous render when
// the scheduler is not armed (early boot, shutdown) or motion is off.
function requestRender() {
  if (shuttingDown) return;
  if (frameUnsubscribe && anim.getMotion() !== 'off') {
    frameRenderQueued = true;
    return;
  }
  render();
}

function startWorkingHeartbeat() {
  // A quiet provider/network wait should still look alive. The heartbeat no
  // longer owns a timer — it re-renders from the shared scheduler while a run
  // is active, so the progress engine animates on the same 80ms tick.
  workingHeartbeatActive = true;
  ensureShellProgress();
  if (shellProgress) shellProgress.start();
}

function stopWorkingHeartbeat() {
  workingHeartbeatActive = false;
  if (shellProgress) shellProgress.stop();
}

// The shell's single progress widget (progress.js, K2). It subscribes to the
// shared scheduler itself while started; the shell only feeds it state.
function ensureShellProgress() {
  if (!shellProgress && typeof createProgress === 'function') {
    const cols = Math.max(24, Math.min(56, (process.stdout.columns || 80) - 8));
    shellProgress = createProgress({ cols, label: 'HHR' });
  }
  return shellProgress;
}

function shellProgressDetail() {
  const parts = [];
  if (typeof status.getStage === 'function') {
    try {
      const stage = status.getStage();
      if (stage) parts.push(String(stage));
    } catch (_) {}
  }
  if (pendingInputs.length) parts.push(`${pendingInputs.length} queued`);
  parts.push(selectedModel);
  if (workflowPaused) parts.push('paused');
  return parts.join(' · ');
}

// Workflow source for the status bar (status.js, K4 — setWorkflowSource
// injection is this shell's job). agent.js (K12) builds transient engine
// instances per turn and auto-persists every step through the session store,
// so the freshest workflow state is discovered by reading those checkpoints
// (read-only, small TTL cache to keep the render path off the filesystem).
// Paused checkpoints surface too: pausing keeps state visible, it only stops
// advancement (workflow.js contract), and the snapshot carries `paused` so
// consumers (sidebar, status bar) can mark the frozen state.
let workflowSourceCache = { at: 0, snapshot: null };
// Per-run counters aligned with workflow.js progressOf(): failed AND skipped
// steps count as finished progress, and skipped/active/current/complete ride
// along so consumers can glyph skipped steps apart from pending ones.
function shellWorkflowProgress(steps) {
  const total = steps.length;
  let done = 0;
  let failed = 0;
  let skipped = 0;
  let active = 0;
  let current = null;
  for (const step of steps) {
    const status = step && step.status;
    if (status === 'done') done += 1;
    else if (status === 'failed') failed += 1;
    else if (status === 'skipped') skipped += 1;
    else if (status === 'active') {
      active += 1;
      if (!current) current = step.id || null;
    }
  }
  if (!current) {
    for (const step of steps) {
      if (step && step.status === 'pending') { current = step.id || null; break; }
    }
  }
  const finished = done + failed + skipped;
  return {
    total, done, failed, skipped, active, current,
    pct: total ? Math.round((finished / total) * 100) : 0,
    complete: total > 0 && finished === total,
  };
}

// Plain snapshot of one checkpoint payload, shaped like workflow.js snapshots.
function shellWorkflowSnapshot(workflow) {
  const steps = Array.isArray(workflow.steps) ? workflow.steps : [];
  return {
    id: workflow.id,
    title: workflow.title,
    status: workflow.status,
    paused: workflow.paused === true || workflow.status === 'paused',
    steps,
    progress: shellWorkflowProgress(steps),
  };
}

function shellWorkflowSource() {
  return {
    active() {
      const live = sidebarWorkflow();
      if (live && (live.status === 'active' || live.status === 'paused')) return shellWorkflowSnapshot(live);
      if (!sessionStore || typeof sessionStore.loadWorkflowCheckpoints !== 'function') return null;
      const now = Date.now();
      if (now - workflowSourceCache.at < 400) return workflowSourceCache.snapshot;
      workflowSourceCache.at = now;
      workflowSourceCache.snapshot = null;
      try {
        let best = null;
        for (const entry of sessionStore.loadWorkflowCheckpoints()) {
          const data = entry && entry.data;
          const workflow = data && typeof data === 'object' ? (data.workflow || data.data || data) : null;
          if (!workflow || (workflow.status !== 'active' && workflow.status !== 'paused')
            || !Array.isArray(workflow.steps)) continue;
          // >= so a later-listed checkpoint wins an updatedAt tie (same write
          // ms): last write wins, matching the store's upsert order and
          // workflow.js resumeLatest(). Strict > kept serving the stale
          // first-in-history state when several writes shared one millisecond.
          if (!best || Number(workflow.updatedAt || 0) >= Number(best.updatedAt || 0)) best = workflow;
        }
        if (best) workflowSourceCache.snapshot = shellWorkflowSnapshot(best);
      } catch (_) {
        workflowSourceCache.snapshot = null;
      }
      return workflowSourceCache.snapshot;
    },
  };
}

// Sidebar inputs for the sections the render loop previously never fed
// (R5: preview line, usage sparkline and workflow block were dead). All three
// helpers read shell state only — no new timers, no hidden I/O beyond the
// workflow source's existing 400ms checkpoint cache.
function sidebarLastMessage(sessionId) {
  const messages = chat && Array.isArray(chat.messages) ? chat.messages : [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || (message.role !== 'user' && message.role !== 'assistant')) continue;
    const source = typeof message.text === 'string' && message.text.trim() ? message.text : '';
    if (!source) continue;
    return source.replace(/\s+/g, ' ').trim().slice(0, 200);
  }
  return sessionPreviews.get(sessionId) || '';
}

function sidebarSparkHistory(sessionId) {
  const turns = sessionTurns.get(sessionId) || [];
  return turns.map((turn) => (Number(turn && turn.inputTokens) || 0)
    + (Number(turn && turn.outputTokens) || 0)
    + (Number(turn && turn.cacheReadTokens) || 0));
}

function sidebarWorkflow() {
  try {
    const activeId = tabs && tabs.activeId;
    if (!activeId) return null;
    const wf = sessionWorkflows.get(activeId);
    return wf && Array.isArray(wf.steps) && wf.steps.length ? wf : null;
  } catch (_) {
    return null;
  }
}

function syncWorkflowStepStatus(sessionId, stepEvent) {
  if (!sessionId || !stepEvent) return;
  const wf = sessionWorkflows.get(sessionId);
  if (!wf || !Array.isArray(wf.steps) || !wf.steps.length) return;
  if (stepEvent.taskId) wf.taskId = String(stepEvent.taskId);
  const idx = Number.isInteger(stepEvent.index)
    ? stepEvent.index
    : wf.steps.findIndex((s) => s && stepEvent.stepId && s.id === stepEvent.stepId);
  const target = wf.steps[idx];
  if (target) {
    if (stepEvent.status) target.status = stepEvent.status;
    if (stepEvent.note) target.note = String(stepEvent.note);
  }
  const prog = workflowViewMod.computeWorkflowProgress(wf);
  wf.progress = prog;
  wf.updatedAt = Date.now();
  if (prog.failed > 0 && prog.complete) wf.status = 'failed';
  else if (prog.complete) wf.status = 'done';
  else wf.status = 'active';
  workflowSourceCache.at = 0;
}

function syncTaskGraphStep(sessionId, stepEvent) {
  if (!stepEvent) return;
  if (cockpitGraph && Array.isArray(cockpitGraph.tasks)) {
    const task = cockpitGraph.tasks.find((t) => t && t.id === stepEvent.taskId);
    if (task && stepEvent.status) task.status = stepEvent.status;
  }
  const wf = sessionId ? sessionWorkflows.get(sessionId) : null;
  if (!wf || !Array.isArray(wf.steps)) return;
  const stepItem = wf.steps.find((s) => s && (s.id === stepEvent.taskId || (stepEvent.title && s.title === stepEvent.title)));
  if (stepItem) {
    const st = stepEvent.status === 'running' ? 'active' : stepEvent.status;
    if (st) stepItem.status = st;
    if (stepEvent.error || stepEvent.note) stepItem.note = String(stepEvent.error || stepEvent.note);
    wf.progress = workflowViewMod.computeWorkflowProgress(wf);
    wf.updatedAt = Date.now();
    workflowSourceCache.at = 0;
  }
}

function finalizeSessionWorkflow(sessionId, nextStatus) {
  if (!sessionId) return;
  const wf = sessionWorkflows.get(sessionId);
  if (!wf || !Array.isArray(wf.steps) || !wf.steps.length) return;
  if (nextStatus === 'done') {
    for (const s of wf.steps) {
      if (s && s.status === 'active') s.status = 'done';
    }
  } else if (nextStatus === 'paused') {
    wf.paused = true;
  }
  const prog = workflowViewMod.computeWorkflowProgress(wf);
  wf.progress = prog;
  wf.status = nextStatus === 'paused' ? 'paused' : (prog.failed > 0 ? 'failed' : (nextStatus || wf.status));
  wf.updatedAt = Date.now();
  workflowSourceCache.at = 0;
}

function collectWorkflowsForOverlay() {
  const list = [];
  const seenIds = new Set();
  const live = sidebarWorkflow();
  if (live) {
    list.push(live);
    if (live.taskId) seenIds.add(String(live.taskId));
    if (live.id) seenIds.add(String(live.id));
  }
  if (sessionStore && typeof sessionStore.loadWorkflowCheckpoints === 'function') {
    try {
      const entries = sessionStore.loadWorkflowCheckpoints().slice().reverse();
      for (const entry of entries) {
        const data = entry && entry.data;
        const wf = data && typeof data === 'object' ? (data.workflow || data.data || data) : null;
        if (!wf || !Array.isArray(wf.steps) || !wf.steps.length) continue;
        const key = String(wf.id || entry.id || wf.title || '');
        if (!key || seenIds.has(key)) continue;
        seenIds.add(key);
        list.push(wf);
        if (list.length >= 12) break;
      }
    } catch (_) {}
  }
  return list;
}

function openWorkflowOverlay() {
  const workflows = collectWorkflowsForOverlay();
  const firstWf = workflows[0] || null;
  const prog = firstWf ? workflowViewMod.computeWorkflowProgress(firstWf) : null;
  workflowOverlayState = {
    workflows,
    activeIndex: 0,
    stepSel: prog && prog.currentIndex >= 0 ? prog.currentIndex : 0,
    presetSel: 0,
    regions: [],
    panelLeft: 0,
    panelTop: 0,
  };
  input.clear();
  view = 'workflow';
  render();
}

function mutateWorkflowStep(action) {
  if (!workflowOverlayState || !workflowOverlayState.workflows.length) return;
  const wf = workflowOverlayState.workflows[workflowOverlayState.activeIndex];
  if (!wf || !Array.isArray(wf.steps) || !wf.steps.length) return;
  if (action === 'export') {
    const md = workflowViewMod.exportWorkflowMarkdown(wf);
    workflowOverlayState = null;
    view = 'home';
    chat.add({ role: 'system', text: md });
    render();
    return;
  }
  const idx = Math.max(0, Math.min(wf.steps.length - 1, Number(workflowOverlayState.stepSel) || 0));
  const target = wf.steps[idx];
  if (!target) return;

  if (action === 'skip') {
    if (target.status === 'done') {
      showToast('Step is already done.');
      return;
    }
    target.status = 'skipped';
    target.note = target.note || 'Skipped from /workflow control center';
    const prog = workflowViewMod.computeWorkflowProgress(wf);
    wf.progress = prog;
    wf.status = prog.complete ? (prog.failed > 0 ? 'failed' : 'done') : wf.status;
    wf.updatedAt = Date.now();
    if (sessionStore && typeof sessionStore.saveWorkflowCheckpoint === 'function' && wf.taskId) {
      try { sessionStore.saveWorkflowCheckpoint(wf.taskId, { workflow: wf }); } catch (_) {}
    }
    workflowSourceCache.at = 0;
    showToast(`Skipped step ${idx + 1}: ${target.title}`);
    render();
    return;
  }

  if (action === 'retry' || action === 'continue') {
    const prompt = workflowViewMod.buildContinuationPrompt(wf, action === 'retry' ? idx : -1);
    if (!prompt) {
      showToast('All workflow steps are already complete.');
      return;
    }
    if (action === 'retry') target.status = 'active';
    workflowOverlayState = null;
    view = 'home';
    setWorkflowPaused(false);
    const label = action === 'retry' ? `Retrying step ${idx + 1}: ${target.title}` : `Continuing workflow: ${wf.title}`;
    chat.add({ role: 'system', text: label });
    requestPromptSend(label, prompt);
  }
}

// GOAT-2: spinner.js (when attached) replaces the plain activity indicator's
// verb line — the progress engine's line 1 (spinner glyph + phase label) —
// with the gerund word-spinner. Tolerant of the module's export shape and of
// runtime throws; any miss returns null and the pre-wave line stays.
let gerundSpinnerInstance = null;
function gerundSpinnerVerbLine(tokens) {
  const spinner = require("./" + 'spinner');
  if (!spinner) return null;
  // Preferred contract (spinner.js): createSpinner({theme, anim}) →
  // render(frame, {elapsedMs, tokens, turnIndex}) → [verbLine, hintLine].
  // The shell takes the verb line only; the progress engine's own lines keep
  // the elapsed/detail rows so no hint is duplicated.
  let render = null;
  let fromFactory = false;
  const factory = firstModuleFunction(spinner, ['createSpinner', 'create']);
  if (factory) {
    try {
      if (!gerundSpinnerInstance) {
        gerundSpinnerInstance = factory({
          theme: theme && typeof theme === 'object' ? theme : null,
          anim: typeof anim !== 'undefined' && typeof anim.getMotion === 'function'
            ? { getMotion: () => anim.getMotion() }
            : null,
        });
      }
      render = gerundSpinnerInstance && firstModuleFunction(gerundSpinnerInstance, ['render', 'renderVerb', 'verbLine']);
      fromFactory = Boolean(render);
    } catch (_) {
      gerundSpinnerInstance = null;
    }
  }
  if (!render) render = firstModuleFunction(spinner, ['render', 'renderVerb', 'verbLine', 'spinnerLine', 'renderSpinner']);
  if (!render) return null;
  const activity = chat && chat.activity;
  const frame = anim.frame();
  const elapsedMs = activity && activity.startedAt ? Math.max(0, Date.now() - activity.startedAt) : 0;
  const turnIndex = chat && Array.isArray(chat.messages)
    ? chat.messages.reduce((sum, message) => sum + (message && message.role === 'user' ? 1 : 0), 0)
    : 0;
  const state = {
    elapsedMs,
    tokens: Number.isSafeInteger(tokens) && tokens > 0 ? tokens : null,
    turnIndex,
  };
  const context = {
    frame,
    phase: activity && activity.state === 'waiting' ? 'approval' : (activity && activity.label && activity.label !== 'hhr' ? activity.label : ''),
    label: currentWorkLabel() || 'Working',
    activityText: activity && activity.text || '',
    elapsedMs,
    turnIndex,
    cols: Math.max(24, Math.min(56, (process.stdout.columns || 80) - 8)),
  };
  // Two-arg (frame, state) first — the real shape; then tolerant fallbacks so
  // a differently-shaped sibling build still attaches.
  const attempts = fromFactory
    ? [() => render(frame, state), () => render(context)]
    : [() => render(frame, state), () => render(context), () => render({ ...context, frame })];
  for (const attempt of attempts) {
    try {
      const out = attempt();
      if (typeof out === 'string' && out.trim()) return out;
      if (Array.isArray(out) && out.length && typeof out[0] === 'string' && out[0].trim()) return out[0];
      if (out && typeof out === 'object' && typeof out.line === 'string' && out.line.trim()) return out.line;
    } catch (_) {}
  }
  return null;
}

// Feed current shell state to the progress engine and render its lines.
// Deterministic: output depends only on shell state + the scheduler frame.
function shellProgressLines() {
  const progress = ensureShellProgress();
  if (!progress) return null;
  const activity = chat && chat.activity;
  const label = activity && activity.label && activity.label !== 'hhr' ? activity.label : '';
  const phase = activity && activity.state === 'waiting' ? 'approval' : label;
  let tokensPerSec = null;
  const usage = tabs && tabs.activeId ? sessionUsage.get(tabs.activeId) : null;
  const startedAt = activity && activity.startedAt;
  if (usage && Number.isSafeInteger(usage.outputTokens) && usage.outputTokens > 0 && startedAt) {
    const seconds = Math.max(1, (Date.now() - startedAt) / 1000);
    tokensPerSec = usage.outputTokens / seconds;
  }
  try {
    progress.update({
      phase,
      label: currentWorkLabel() || 'Working',
      tokensPerSec,
      detail: progressDetailVisible ? shellProgressDetail() : '',
    });
    const lines = progress.render();
    // GOAT-2: with spinner.js attached the gerund verb line replaces the
    // plain activity line; the remaining progress lines ride along unchanged.
    if (Array.isArray(lines) && lines.length) {
      const verbLine = gerundSpinnerVerbLine(usage && Number.isSafeInteger(usage.outputTokens) ? usage.outputTokens : null);
      if (verbLine) return [verbLine, ...lines.slice(1)];
    }
    return lines;
  } catch (_) {
    return null;
  }
}

// Transcript animation options shared by clampTranscriptScroll and render().
// The braille spinner arrays are gone: the activity frame is the first glyph
// of the progress engine's render (K2), the tick is the shared frame counter,
// and the full progress lines ride along for chat.js (K3) to consume.
function transcriptAnimationOptions() {
  if (!isRunning) return { streaming: false, activityFrame: '', activityTick: anim.frame(), activityLines: null };
  const lines = shellProgressLines();
  const progress = ensureShellProgress();
  const frame = progress ? progress.frame : anim.frame();
  let activityFrame = '';
  if (Array.isArray(lines) && lines.length) {
    const plain = String(lines[0]).replace(ANSI_CONTROL, '').trim();
    if (plain) activityFrame = plain[0];
  }
  let activityLines = lines;
  // settings.progressStyle (K16): 'spinner' keeps only the status line.
  if (activityLines && preferences.progressStyle === 'spinner') activityLines = [activityLines[0]];
  return { streaming: true, activityFrame, activityTick: frame, activityLines };
}

// Silk 1.5.1 shortcut actions (definitions live in shortcuts.js, K17; the
// binding wiring is this shell's job). Actions are dispatched by stable name.
const SHORTCUT_ACTIONS = {
  'toggle-progress-detail': () => toggleProgressDetail(),
  'sidebar-collapse': () => toggleSidebarCollapse(),
  'workflow-pause': () => setWorkflowPaused(true),
  'workflow-resume': () => setWorkflowPaused(false),
};

function shortcutMatches(definition, { ctrl, shift, key, str } = {}) {
  if (!definition || !definition.key) return false;
  const parts = String(definition.key).split('+').map((part) => part.trim().toLowerCase());
  const main = parts[parts.length - 1];
  if (parts.includes('ctrl') !== Boolean(ctrl)) return false;
  if (parts.includes('shift') && !shift) return false;
  if (parts.includes('alt') || parts.includes('meta')) return false;
  const name = String(key || '').toLowerCase();
  const raw = String(str || '').toLowerCase();
  return main === name || main === raw;
}

function handleShortcutAction(event) {
  for (const [name, run] of Object.entries(SHORTCUT_ACTIONS)) {
    const definition = getShortcut(name);
    if (!definition || !shortcutMatches(definition, event)) continue;
    if (name === 'workflow-pause' && workflowPaused) continue;
    if (name === 'workflow-resume' && !workflowPaused) continue;
    run();
    return true;
  }
  return false;
}

function toggleProgressDetail() {
  progressDetailVisible = !progressDetailVisible;
  showToast(progressDetailVisible ? 'Progress detail shown' : 'Progress detail hidden');
  render();
}

function toggleSidebarCollapse() {
  sidebarCollapsed = !sidebarCollapsed;
  showToast(sidebarCollapsed ? 'Sidebar collapsed' : 'Sidebar shown');
  render();
}

function setWorkflowPaused(paused) {
  const next = Boolean(paused);
  if (next === workflowPaused) return;
  workflowPaused = next;
  // The shell owns this hold: while paused, queued and incoming work waits,
  // and the status bar shows it. workflow.js (X18) now has per-workflow
  // pause/resume/retry/skip for engine state, but the per-turn engine
  // instance lives in agent.js (K12) — this display hold stays separate.
  chat.add({
    role: 'system',
    text: next
      ? 'Workflow paused. Queued work holds until you resume (Ctrl+X).'
      : 'Workflow resumed. Queued work continues.',
  });
  render();
  if (!next) processPendingInput();
}

function showToast(message) {
  copyNotice = String(message || '');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastTimer = null;
    if (!shuttingDown) {
      copyNotice = '';
      render();
    }
  }, 2600);
  render();
}

// Context-aware shortcut list for the footer hints (shortcuts.js metadata):
// 'always' shows everywhere; 'progress' while a run is active; 'workflow'
// while a run is active or work is paused. Entries without a context keep
// the legacy conversation-only behavior inside renderShortcuts.
function activeShortcutHints() {
  return SHORTCUTS.filter((shortcut) => {
    if (!shortcut) return false;
    if (shortcut.context === 'always') return true;
    if (shortcut.context === 'progress') return isRunning;
    if (shortcut.context === 'workflow') return isRunning || workflowPaused;
    return true;
  });
}

function buildStatusLine(width) {
  const statusState = {
    gateways: ['Kilo Code'], lastRoute, version: VERSION, update: updateInfo,
    provider: gateway.providerDisplayName(selectedProvider), model: selectedModel,
    permissionMode, toolMode: toolApprovalMode, busy: isRunning,
    activity: currentWorkLabel(),
    workflowPaused,
    elapsedMs: isRunning && chat && chat.activity && chat.activity.startedAt
      ? Date.now() - chat.activity.startedAt
      : undefined,
  };
  // GOAT-2: 300 ms statusline cache — identical state inside the window
  // returns the cached row without recomputing; renderStatusBar stays the
  // direct fallback when an older status build lacks the wrapper.
  const statusLine = typeof status.renderStatusDebounced === 'function'
    ? status.renderStatusDebounced({ width, ...statusState })
    : status.renderStatusBar(width, statusState);
  const clipped = clipAnsiCells(statusLine, width);
  return theme.colors.surface(clipped + ' '.repeat(Math.max(0, width - terminalCellWidth(clipped))));
}

function scheduleStreamRender() {
  // Streaming redraws ride the shared frame scheduler. The old adaptive
  // 80-110-180ms ladder survives as a gate: the coalesced frame handler
  // renders only once the gate expires, so bursts of chunks cost one frame.
  // 1.6.1: FIRST CHUNK paints immediately (gate bypass) — the user should see
  // the first token within one frame of arrival, not 80-160ms later.
  const lastMessage = chat && chat.messages[chat.messages.length - 1];
  const responseLength = lastMessage && lastMessage.role === 'assistant' ? String(lastMessage.text || '').length : 0;
  if (responseLength === 0) {
    // First visible token: bypass the gate entirely and paint now.
    streamRenderGateUntil = 0;
    requestRender();
    return;
  }
  const delay = responseLength >= 16000 ? 180 : responseLength >= 4000 ? 110 : 80;
  const gateUntil = Date.now() + delay;
  if (gateUntil > streamRenderGateUntil) streamRenderGateUntil = gateUntil;
  requestRender();
}

function clampTranscriptScroll(offset) {
  const options = transcriptAnimationOptions();
  const totalLines = chat.lineCount(lastTranscriptWidth, options);
  return chat.scrollMetrics(lastTranscriptWidth, lastTranscriptViewport, offset, totalLines).scrollOffset;
}

function queueTranscriptWheel(key) {
  const sessionId = tabs && tabs.activeId;
  if (wheelScrollTimer && pendingWheelSessionId !== sessionId) {
    clearTimeout(wheelScrollTimer);
    wheelScrollTimer = null;
    pendingWheelDelta = 0;
    pendingWheelEvents = 0;
  }
  pendingWheelSessionId = sessionId;
  // Keep every terminal wheel report. The previous ±3-unit clamp silently
  // dropped fast mouse detents and high-rate smooth-trackpad reports.
  pendingWheelDelta += key === 'wheelup' ? 1 : -1;
  pendingWheelEvents += 1;
  if (wheelScrollTimer) return;
  wheelScrollTimer = setTimeout(() => {
    wheelScrollTimer = null;
    // Single wheel notch moves 2 lines; continuous trackpad bursts move 1 line
    // per event and clamp to ±6 lines per 16ms frame so bursts never teleport.
    const step = pendingWheelEvents === 1 ? 2 : 1;
    const rawDelta = pendingWheelDelta * step;
    const delta = Math.max(-6, Math.min(6, rawDelta));
    pendingWheelDelta = 0;
    pendingWheelEvents = 0;
    const targetSessionId = pendingWheelSessionId;
    pendingWheelSessionId = null;
    if (view === 'patchnotes' && tabs && tabs.activeId === targetSessionId) {
      // patchNotesScroll = 0 is top of document: wheeldown (-delta) scrolls down (+).
      if (scrollPatchNotes(-delta)) render();
      return;
    }
    if (view !== 'home' || !chat.messages.length || !tabs || tabs.activeId !== targetSessionId) return;
    if (!lastTranscriptWidth) lastTranscriptWidth = Math.max(20, (process.stdout.columns || 80) - 4);
    if (!lastTranscriptViewport) lastTranscriptViewport = Math.max(4, (process.stdout.rows || 24) - 6);
    const previousOffset = chatScroll;
    chatScroll = clampTranscriptScroll(chatScroll + delta);
    if (chatScroll === previousOffset) return;
    render();
  }, 16);
}

// Coalesced frame entry: guards against re-entrancy and collapses duplicate
// requests into one build. Handlers keep calling render() synchronously; the
// scheduler-driven paths go through requestRender() so multiple state changes
// in one tick produce exactly one frame.
function render() {
  if (renderInProgress) {
    frameRenderQueued = true;
    return;
  }
  renderInProgress = true;
  const t0 = process.hrtime.bigint();
  try {
    renderFrame();
  } finally {
    renderInProgress = false;
    const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
    devtoolsPanelMod.recordRenderFrameTiming(telemetryStore, elapsedMs);
  }
}

function renderFrame() {
  // The composer's readline guard must follow the app's own view state: the
  // models picker is modal, so every other view releases it.
  if (typeof input.setModalView === 'function') {
    input.setModalView(view === 'models' ? 'models' : null);
  }
  scheduleActiveSessionSave();
  const w = process.stdout.columns || 80;
  const h = process.stdout.rows || 24;
  const visibleLength = terminalCellWidth;
  const padRight = (text, width) => text + ' '.repeat(Math.max(0, width - visibleLength(text)));

  // At one or two rows there is no room for the session strip, composer, and
  // footer together. Keep a usable prompt/status view and never write past the
  // terminal's actual height; normal-size layouts continue below unchanged.
  if (h <= 2) {
    const typed = String(input && input.value || '').replace(/[\r\n]+/g, ' ');
    const compactViewPrompt = ({
      'tool-confirm': 'Approve tool? y/n',
      'permission-confirm': 'Send prompt? s/n',
      'history-search': 'History search · type to filter, Esc cancels',
      update: 'Update available? u/s',
      'whats-new': 'What is new? press o',
    })[view] || (view === 'home' ? 'Type a message' : `HHR · ${view}`);
    const prompt = typed || compactViewPrompt;
    if (h === 1) {
      drawFrame([clipAnsiCells(theme.colors.accent(`› ${prompt}`), w)], w);
    } else {
      const tabsRow = tabs ? tabs.render(w)[0] : 'HHR';
      const status = `› ${prompt} · ${selectedModel || 'HHR'}`;
      drawFrame([tabsRow, clipAnsiCells(theme.colors.accent(status), w)], w);
    }
    return;
  }

  lastSidebarStartCol = Infinity;
  if (['home', 'tool-confirm', 'models', 'rewind', 'git', 'history-search', 'update'].includes(view) && chat.messages.length > 0) {
    // R5 FIX: Ctrl+B no longer erases the sidebar — it narrows to a 4-cell
    // rail (3 content + 1 gap) that still shows the session initial, so
    // sidebar.js's collapsed mode is actually reachable from the shell.
    const hasSidebar = w >= 110;
    const sidebarWidth = hasSidebar
      ? (sidebarCollapsed ? 4 : Math.max(32, Math.floor(w * 0.3)))
      : 0;
    const mainWidth = hasSidebar ? w - sidebarWidth - 1 : w;
    const composer = renderComposer(Math.max(1, mainWidth - 2), {
      maxRows: Math.max(1, Math.min(6, h - 10)),
      // The rounded box costs two extra rows; drop it on terminals too small
      // to hold the frame plus the footer (layout math below is row-based and
      // stays intact either way).
      composerBox: h >= 8,
    });
    const transcriptWidth = Math.max(20, mainWidth - 2);
    const composerLines = h < 6 ? composer.slice(0, 1) : composer;
    const composerTop = Math.max(1, h - 1 - composerLines.length);
    const suggestions = renderInlineSuggestions(input.value, mainWidth - 4, inlineSelection, Math.max(4, Math.min(8, Math.floor((h - 8) / 2))));
    const suggestionsTop = Math.max(1, composerTop - suggestions.length);
    inlineSuggestionsTopY = suggestions.length ? suggestionsTop + 1 : 0;
    const transcriptViewport = Math.max(0, suggestionsTop - 1);
    lastTranscriptWidth = transcriptWidth;
    lastTranscriptViewport = transcriptViewport;
    // Silk 1.5.1: the spinner/progress data comes from the progress engine
    // (progress.js) driven by the shared frame scheduler — no braille arrays,
    // no independent animation loop, no extra full-frame redraws.
    const transcriptOptions = transcriptAnimationOptions();
    // A bottom-following render does not need a separate full transcript
    // measurement: renderWindow computes the same total while building the
    // visible rows. During a scrolled streaming turn we still measure once so
    // the viewport can stay anchored while the answer grows.
    const preserveScrolledPosition = isRunning && chatScroll > 0 && lastRenderedTranscriptLines > 0
      && lastRenderedTranscriptWidth === transcriptWidth
      && lastRenderedTranscriptViewport === transcriptViewport;
    const totalBeforeRender = preserveScrolledPosition
      ? chat.lineCount(transcriptWidth, transcriptOptions)
      : null;
    if (preserveScrolledPosition) {
      chatScroll += Math.max(0, totalBeforeRender - lastRenderedTranscriptLines);
    }
    lastRenderedTranscriptWidth = transcriptWidth;
    lastRenderedTranscriptViewport = transcriptViewport;
    let transcriptWindow = chat.renderWindow(transcriptWidth, {
      ...transcriptOptions,
      rows: transcriptViewport,
      scrollOffset: chatScroll,
    });
    if (chatScroll > 0 && totalBeforeRender != null && transcriptWindow.totalLines !== totalBeforeRender) {
      chatScroll += transcriptWindow.totalLines - totalBeforeRender;
      transcriptWindow = chat.renderWindow(transcriptWidth, {
        ...transcriptOptions,
        rows: transcriptViewport,
        scrollOffset: chatScroll,
      });
    }
    chatScroll = transcriptWindow.scrollOffset;
    lastRenderedTranscriptLines = transcriptWindow.totalLines;
    lastTranscriptStart = transcriptWindow.start;
    const transcript = transcriptWindow.lines;
    for (let index = 0; index < transcript.length; index += 1) {
      transcriptSelectionLines.set(transcriptWindow.start + index, transcript[index]);
    }
    const selectedRange = getTranscriptSelection();
    const displayTranscript = transcript.map((line, index) => {
      if (!selectedRange) return line;
      const absoluteLine = transcriptWindow.start + index;
      if (absoluteLine < selectedRange.start.line || absoluteLine > selectedRange.end.line) return line;
      const from = absoluteLine === selectedRange.start.line ? selectedRange.start.column : 0;
      const to = absoluteLine === selectedRange.end.line
        ? selectedRange.end.column
        : terminalCellWidth(stripAnsi(line));
      return styleCellRange(line, from, to);
    });
    const rows = [theme.colors.surface(padRight(clipAnsiCells(tabs.render(w)[0], w), w))];
    const cwd = process.cwd();
    const home = os.homedir();
    const cwdLabel = cwd.startsWith(home) ? '~' + cwd.slice(home.length) : cwd;
    const activeSession = tabs.sessions.find((session) => session.id === tabs.activeId);
    // R5 FIX: the preview line, usage sparkline and workflow block now get
    // their inputs from shell state (sidebarLastMessage/sidebarSparkHistory/
    // sidebarWorkflow); a paused workflow (engine flag or Ctrl+Z) renders the
    // `‖ paused` marker.
    const activeWorkflow = hasSidebar ? sidebarWorkflow() : null;
    if (hasSidebar && (!global.__hhrGitCache || Date.now() - global.__hhrGitCache.ts > 5000)) {
      global.__hhrGitCache = { ts: Date.now(), state: probeGitState(process.cwd()) };
    }
    lastSidebarStartCol = hasSidebar ? mainWidth : Infinity;
    const msgBreakdown = {
      user: chat.messages.filter((m) => m.role === 'user').length,
      assistant: chat.messages.filter((m) => m.role === 'assistant').length,
      tool: chat.messages.filter((m) => m.role === 'tool').length,
    };
    const sidebar = hasSidebar
      ? renderSidebar(sidebarWidth - 1, {
          height: Math.max(12, h - 2),
          scrollOffset: sidebarScrollOffset,
          hhrVersion: VERSION,
          sessionTitle: activeSession ? activeSession.title : 'New session',
          lastMessage: sidebarLastMessage(tabs.activeId),
          startedAt: sessionStartedAt,
          gateways: ['Kilo Code'],
          provider: selectedProvider,
          model: selectedModel,
          thinkingLevel,
          permissionMode: currentPermissionModeId(),
          messageCount: msgBreakdown.user + msgBreakdown.assistant,
          messageBreakdown: msgBreakdown,
          usage: sidebarSessionUsage(tabs.activeId),
          sparkHistory: sidebarSparkHistory(tabs.activeId),
          ttftMs: sessionTtft.get(tabs.activeId) || null,
          modifiedFiles: sessionModifiedFiles.get(tabs.activeId) || [],
          lastToolName: (sessionLastTool.get(tabs.activeId) || {}).label || null,
          lastToolLatencyMs: (sessionLastTool.get(tabs.activeId) || {}).durationMs,
          workflow: activeWorkflow,
          git: global.__hhrGitCache ? global.__hhrGitCache.state : null,
          cwd: process.cwd(),
          collapsed: sidebarCollapsed,
          workflowPaused: workflowPaused || Boolean(activeWorkflow && activeWorkflow.paused),
        })
      : [];
    sidebarMaxScroll = hasSidebar && sidebar ? (sidebar.maxScroll || 0) : 0;
    sidebarGitScreenRow = hasSidebar && sidebar ? (sidebar.gitViewportRow || null) : null;
    sidebarWorkflowRange = hasSidebar && sidebar ? (sidebar.workflowViewportRange || null) : null;
    if (sidebarScrollOffset > sidebarMaxScroll) sidebarScrollOffset = sidebarMaxScroll;

    for (let y = 1; y < h - 1; y += 1) {
      let left;
      if (y >= composerTop && y < composerTop + composerLines.length) left = composerLines[y - composerTop];
      else if (y >= suggestionsTop && y < composerTop) left = suggestions[y - suggestionsTop] || '';
      else left = displayTranscript[y - 1] || '';
      if (hasSidebar) {
        const side = sidebar[y - 1] || '';
        const sidePanel = theme.colors.surface(padRight(side, sidebarWidth - 1));
        rows.push(padRight(left, mainWidth - 1) + theme.colors.border('│') + sidePanel);
      } else {
        rows.push(left);
      }
    }
    // Obsidian footer (SPEC-160 T2): the status dot speaks in one accent —
    // warm while a run is active, ok-green when idle — the model name sits in
    // muted, the mode and cwd in dim. No rainbow, no extra rows.
    const footerMode = toolApprovalMode === 'allow-for-run' ? 'full access' : permissionMode === 'auto' ? 'auto' : 'confirm';
    const footerDot = isRunning ? theme.colors.accent('●') : theme.colors.green('●');
    const queuedLabel = pendingInputs.length ? `  ${theme.colors.accent(`${pendingInputs.length} queued`)}` : '';
    const scrollHint = chatScroll > 0 ? theme.colors.yellow(`↑ ${chatScroll} lines up`) : isRunning ? theme.colors.green('↓ following') : '';
    const footerLeft = footerDot
      + theme.colors.muted(` ${selectedModel}`)
      + theme.colors.dim(` · ${footerMode}`)
      + queuedLabel
      + (scrollHint ? `  ${scrollHint}` : '')
      + (copyNotice ? `  ${theme.colors.accent(copyNotice)}` : '');
    // 1.7.1: keep the version + update badge visible in the footer (the old
    // status bar carried it; the Obsidian footer dropped it — regression).
    const versionBadge = theme.colors.dim(`hhr v${VERSION}`)
      + (updateInfo && updateInfo.available
        ? theme.colors.yellow(` ↑${updateInfo.version || ''}`)
        : '');
    const footerRight = versionBadge + theme.colors.dim('  ' + cwdLabel);
    const shortcutWidth = Math.max(1, w - visibleLength(footerLeft) - visibleLength(footerRight) - 8);
    const footerCenter = renderShortcuts(shortcutWidth, { conversation: true, shortcuts: activeShortcutHints() });
    const footerPadding = Math.max(1, w - visibleLength(footerLeft) - visibleLength(footerCenter) - visibleLength(footerRight) - 4);
    const footerText = footerLeft + '  ' + ' '.repeat(footerPadding) + footerCenter + '  ' + footerRight;
    footerModelRegion = { y: h, x1: 3, x2: 2 + terminalCellWidth(selectedModel) };
    rows.push(theme.colors.surface(padRight(clipAnsiCells(footerText, w), w)));
    compositeActiveOverlay(rows, w, h);
    drawFrame(rows, w);
    return;
  }

  const content = [];
  let landingSugStartIndex = -1;
  const center = (line) => {
    const visible = terminalCellWidth(line);
    return ' '.repeat(Math.max(0, Math.floor((w - visible) / 2))) + line;
  };
  if (view === 'checking-update') {
    content.push(center(theme.bold(theme.colors.fg('⟐ hhr-ai'))));
    content.push(center(gradientRule(Math.max(12, Math.min(40, w - 12)))));
    content.push('');
    content.push(center(theme.colors.dim('Checking for updates…')));
  } else if (view === 'update' && updateInfo) {
    content.push(center(theme.bold(theme.colors.fg('⟐ hhr-ai'))));
    content.push(center(gradientRule(Math.max(12, Math.min(40, w - 12)))));
    content.push(center(theme.colors.muted('HYPER-HORIZON REASONING')));
    content.push('');
    content.push(center(theme.bold(`Version ${updateInfo.version} is available`)));
    content.push('');
    content.push(center(theme.colors.accent(' [ S ] Skip     [ U ] Update v' + updateInfo.version + ' ')));
    content.push(center(theme.colors.dim('Press S to skip or U to update and restart')));
  } else if (view === 'whats-new') {
    content.push(center(theme.bold(theme.colors.fg('⟐ hhr-ai'))));
    content.push(center(gradientRule(Math.max(12, Math.min(40, w - 12)))));
    content.push(center(theme.colors.muted('HYPER-HORIZON REASONING')));
    content.push('');
    content.push(center(theme.bold(`What's new in v${whatsNewVersion}?`)));
    content.push('');
    // Keep the [ OK ] hint on screen: clip the note list to the available
    // rows instead of overflowing past the terminal bottom.
    const noteRows = Math.max(1, h - 13);
    const notes = RELEASE_NOTES.slice(0, noteRows);
    for (const note of notes) content.push(center(theme.colors.fg('• ' + note)));
    if (RELEASE_NOTES.length > notes.length) content.push(center(theme.colors.dim(`… and ${RELEASE_NOTES.length - notes.length} more notes`)));
    content.push('');
    content.push(center(theme.colors.accent('[ OK ]')));
    content.push(center(theme.colors.dim('Press Enter or O to continue')));
  } else if (view === 'patchnotes') {
    const lines = patchNotesLines(w);
    const visibleRows = Math.max(1, h - 11);
    const maxScroll = Math.max(0, lines.length - visibleRows);
    patchNotesScroll = Math.max(0, Math.min(maxScroll, patchNotesScroll));
    const end = Math.min(lines.length, patchNotesScroll + visibleRows);
    content.push(center(theme.bold(theme.colors.fg('Patch notes'))));
    content.push('');
    content.push(...lines.slice(patchNotesScroll, end).map((line) => theme.colors.fg(line)));
    content.push('');
    content.push(center(theme.colors.dim(`${patchNotesScroll + 1}–${end} of ${lines.length} lines`)));
    content.push(center(theme.colors.accent('↑/↓ scroll   PgUp/PgDn page   Esc close')));
  } else if (view === 'updating') {
    content.push(center(theme.bold(theme.colors.fg('⟐ hhr-ai'))));
    content.push(center(gradientRule(Math.max(12, Math.min(40, w - 12)))));
    content.push('');
    content.push(center(`Updating to v${updateInfo.version} and restarting…`));
  } else if (view === 'update-error') {
    content.push(center(theme.bold(theme.colors.fg('⟐ hhr-ai'))));
    content.push(center(gradientRule(Math.max(12, Math.min(40, w - 12)))));
    content.push('');
    content.push(center(`Update to v${updateInfo.version} failed`));
    const errorWidth = Math.max(1, w - 8);
    const wrappedError = String(updateError || 'The update could not be installed.')
      .split(/\s+/)
      .reduce((lines, word) => {
        const current = lines[lines.length - 1];
        if (!current || current.length + word.length + 1 > errorWidth) lines.push(word);
        else lines[lines.length - 1] += ' ' + word;
        return lines;
      }, []);
    for (const line of wrappedError) content.push(center(theme.colors.dim(line.length > errorWidth ? line.slice(0, errorWidth - 1) + '…' : line)));
    content.push('');
    content.push(center(theme.colors.accent('[ R ] Retry     [ S ] Skip update ')));
  } else if (view === 'bugswatter') {
    const bugswatter = require('./bugswatter');
    const st = bugswatterState || { step: 'folder', sel: 0, chosenDir: null, reportOnly: false };
    const dirs = bugswatter.filterWorkspaceDirs(process.cwd(), st.step === 'folder' ? input.value : '');
    content.push(...bugswatter.renderBugswatterView({
      width: w,
      height: h,
      dirs,
      selection: st.sel,
      query: st.step === 'folder' ? input.value : '',
      step: st.step,
      chosenDir: st.chosenDir,
      focusText: st.step === 'focus' ? input.value : '',
      reportOnly: st.reportOnly,
    }));
  } else if (view === 'providers') {
    const formState = providerFormPresentation();
    content.push(...providerView.renderProviderView({
      width: w, height: h, rows: providerRows(), selection: providerSel,
      status: providerStatus, form: formState, confirmRemove: providerConfirmRemove,
    }));
    if (copyNotice) content.push(center(theme.colors.dim(copyNotice)));
  } else if (view === 'palette') {
    content.push(...renderPalette(w, paletteSelection, input.value, h - 2));
    if (paletteMessage) content.push(center(theme.colors.yellow(paletteMessage)));
  } else if (view === 'workflow') {
    if (!workflowOverlayState) {
      const workflows = collectWorkflowsForOverlay();
      workflowOverlayState = { workflows, activeIndex: 0, stepSel: 0, presetSel: 0, regions: [], panelLeft: 0, panelTop: 0 };
    }
    const wfLines = workflowViewMod.renderWorkflowView({
      workflows: workflowOverlayState.workflows,
      activeIndex: workflowOverlayState.activeIndex,
      stepSelection: workflowOverlayState.stepSel,
      presetSelection: workflowOverlayState.presetSel || 0,
      paused: workflowPaused,
      width: Math.min(w - 4, 102),
      height: Math.max(14, h - 4),
    });
    const wfPanelW = wfLines.width || Math.min(w - 4, 102);
    workflowOverlayState.panelLeft = Math.max(1, Math.floor((w - wfPanelW) / 2) + 1);
    workflowOverlayState.regions = Array.isArray(wfLines.regions) ? wfLines.regions : [];
    const clippedWf = wfLines.slice(0, Math.max(1, h - 4)).map((line) => center(clipAnsiCells(String(line), w)));
    const panelWfLines = renderPanel(clippedWf, w);
    workflowOverlayState.panelTop = Math.max(1, Math.floor((h - 2 - panelWfLines.length) / 2) + 1);
    const linesWf = [...Array(Math.max(0, Math.floor((h - 2 - panelWfLines.length) / 2))).fill(''), ...panelWfLines];
    while (linesWf.length < h - 1) linesWf.push('');
    linesWf.push(buildStatusLine(w));
    drawFrame(linesWf, w);
    return;
  } else if (view === 'shortcuts') {
    const scLines = typeof renderShortcutsOverlay === 'function'
      ? renderShortcutsOverlay(Math.min(w - 6, 92), Math.max(14, h - 6))
      : ['Shortcuts overlay unavailable. Press Esc to return.'];
    content.push(...(Array.isArray(scLines) ? scLines : String(scLines).split('\n')).slice(0, Math.max(1, h - 4)));
  } else if (view === 'graph') {
    const lines = renderTaskGraph(cockpitGraph || { request: '', tasks: [] }, Math.min(w - 4, 100));
    content.push(...(Array.isArray(lines) ? lines : String(lines).split('\n')).slice(0, Math.max(1, h - 4)));
  } else if (view === 'evidence') {
    const lines = renderEvidence(cockpitEvidence || {}, Math.min(w - 4, 100));
    content.push(...(Array.isArray(lines) ? lines : String(lines).split('\n')).slice(0, Math.max(1, h - 4)));
  } else if (view === 'timeline') {
    const lines = renderTimeline(cockpitEventLog, Math.min(w - 4, 100));
    content.push(...(Array.isArray(lines) ? lines : String(lines).split('\n')).slice(0, Math.max(1, h - 4)));
  } else if (view === 'rollback') {
    const rollbackData = cockpitEvidence && cockpitEvidence.before && cockpitEvidence.after
      ? renderCompare(cockpitEvidence.before, cockpitEvidence.after, Math.min(w - 4, 100))
      : renderRollback(cockpitEventLog, Math.min(w - 4, 100));
    content.push(...(Array.isArray(rollbackData) ? rollbackData : String(rollbackData).split('\n')).slice(0, Math.max(1, h - 4)));
  } else if (view === 'history-search') {
    // CC19 (R4 #22): Ctrl+R history search over chat.messages user turns.
    content.push(...renderHistorySearch(w, h, input.value));
  } else if (view === 'models') {
    const query = input.value.trim();
    const choices = modelChoices(query);
    // 1.7.1: palette.js renderModelPalette (LOCAL PROVIDERS group, FREE/PAID
    // badges) when present; legacy inline renderer otherwise.
    const modelPaletteMod = claudeStyleCache._modelPalette || (() => {
      try { const p = require('./palette'); claudeStyleCache._modelPalette = (p && typeof p.renderModelPalette === 'function') ? p : false; } catch (_) { claudeStyleCache._modelPalette = false; }
      return claudeStyleCache._modelPalette;
    })();
    if (modelPaletteMod) {
      try {
        const mpLines = modelPaletteMod.renderModelPalette({ width: Math.min(w - 12, 96), query, entries: choices, selectedId: selectedModel, selection: modelSelection });
        if (Array.isArray(mpLines) && mpLines.length) {
          content.push(...mpLines.slice(0, Math.max(1, h - 12)).map((line) => center(clipAnsiCells(String(line), w))));
          const statusLine0 = buildStatusLine(w);
          const panelModels0 = renderPanel(content, w);
          const centered0 = true;
          const lines0 = [...Array(Math.max(0, Math.floor((h - 2 - panelModels0.length) / 2))).fill(''), ...panelModels0];
          while (lines0.length < h - 1) lines0.push('');
          lines0.push(statusLine0);
          drawFrame(lines0, w);
          return;
        }
      } catch (_) { /* fall through to legacy panel */ }
    }
    content.push(center(theme.bold(theme.colors.fg('Choose a model'))));
    content.push(center(renderDivider('MODELS', Math.max(20, Math.min(56, w - 16)))));
    const catalogHint = modelCatalogState === 'loading'
      ? 'Loading live catalog…'
      : modelCatalogState === 'offline'
        ? 'Live catalog unavailable · showing built-in models'
        : `${choices.length} matches · ${choices.filter((model) => model.free).length} free · search name, provider, ID, or “free”`;
    content.push(center(theme.colors.dim(catalogHint)));
    content.push('');
    // Budgeted for the section divider and the boxed composer (+3 rows).
    const visibleCount = Math.max(1, Math.min(choices.length, h - 20));
    const start = Math.min(Math.max(0, modelSelection - Math.floor(visibleCount / 2)), Math.max(0, choices.length - visibleCount));
    if (start > 0) content.push(center(theme.colors.dim('↑ earlier models')));
    if (!choices.length) content.push(center(theme.colors.dim(query ? `No models match “${query}”` : 'No models available for this provider.')));
    choices.slice(start, start + visibleCount).forEach((model, offset) => {
      const index = start + offset;
      const id = model.id;
      const label = model.label || gateway.modelDisplayName(id);
      const modelText = w < 72 || label === id ? id : `${label}  (${id})`;
      // Obsidian tags: the cool accent carries provider info, ok-green marks
      // free models, dim the paid tier — status semantics, no rainbow.
      const providerBadge = String(model.provider || selectedProvider || 'kilo').toUpperCase().replace(/^KILOCODE$/, 'KILO').slice(0, 12);
      const providerTag = `  ${accent2(providerBadge)}`;
      const freeTag = model.free ? `  ${theme.colors.green('FREE')}` : `  ${theme.colors.dim('PAID')}`;
      const supportTag = model.supported === false
        ? `  ${theme.colors.yellow('NEEDS KEY')}`
        : '';
      const currentTag = id === selectedModel ? `  ${theme.colors.dim('(current)')}` : '';
      const row = `${index === modelSelection ? '› ' : '  '}${modelText}${freeTag}${providerTag}${supportTag}${currentTag}`;
      const displayRow = clipAnsiCells(row, Math.max(1, w - 8));
      content.push(center(index === modelSelection ? theme.colors.accent(displayRow) : theme.colors.fg(displayRow)));
    });
    if (start + visibleCount < choices.length) content.push(center(theme.colors.dim('↓ more models')));
    content.push('');
    content.push(...renderComposer(Math.min(72, Math.max(30, w - 6)), { placeholder: 'Search models: glm, minimax, free…' }).map(center));
    content.push('');
    content.push(center(theme.colors.dim(`Gateway: ${gateway.providerDisplayName(selectedProvider)}`)));
    content.push(center(theme.colors.dim('Type to filter   ↑/↓ select   Enter apply   Esc close')));
  } else if (view === 'permissions') {
    content.push(...renderPermissions(w, PERMISSION_MODES[permissionSelection].id));
  } else if (view === 'skills') {
    const available = skills.listSkills();
    content.push(center(theme.bold(theme.colors.fg(`Skills library (${available.length} available)`))));
    content.push(center(renderDivider('SKILLS', Math.max(20, Math.min(56, w - 16)))));
    content.push(center(theme.colors.dim('Choose a skill to inject $name into your prompt (export via /skill-export).')));
    content.push('');
    const visibleSkills = Math.max(1, Math.min(available.length, h - 10));
    const start = Math.min(Math.max(0, skillSelection - Math.floor(visibleSkills / 2)), Math.max(0, available.length - visibleSkills));
    if (start > 0) content.push(center(theme.colors.dim('↑ earlier skills')));
    available.slice(start, start + visibleSkills).forEach((skill, offset) => {
      const index = start + offset;
      const originTag = skill.builtin ? '[built-in]' : '[local]';
      let row = `${index === skillSelection ? '› ' : '  '}$${skill.name}  ${skill.description} ${originTag}`;
      const rowWidth = Math.max(1, w - 8);
      if (terminalCellWidth(row) > rowWidth) row = clipAnsiCells(row, rowWidth);
      content.push(center(index === skillSelection ? theme.colors.accent(row) : theme.colors.fg(row)));
    });
    if (start + visibleSkills < available.length) content.push(center(theme.colors.dim('↓ later skills')));
    content.push('');
    content.push(center(theme.colors.dim('↑/↓/wheel/PgUp/PgDn scroll   Enter use   Esc close')));
  } else if (view === 'tool-confirm') {
    // GOAT-2: approval.js (numbered-choice card) renders the view when
    // attached; the pre-wave Y/A/N card below stays as the fallback.
    const approvalLines = claudeApprovalViewLines(w);
    if (approvalLines) {
      content.push(...approvalLines.map((line) => center(line)));
    } else {
    const action = pendingToolApproval && pendingToolApproval.action || {};
    const toolName = safeToolDisplay(action.name || 'tool');
    const args = action.args && typeof action.args === 'object' ? action.args : {};
    content.push(center(theme.bold(theme.colors.warning('Approve computer action?'))));
    content.push(center(theme.colors.fg(toolName)));
    if (action.summary) safeToolDisplay(action.summary).split(/\r?\n/).slice(0, 10).forEach((line) => {
      content.push(center(theme.colors.dim(clipAnsiCells(line, Math.max(12, w - 12)))));
    });
    if (action.target) content.push(center(theme.colors.accent(safeToolDisplay(action.target))));
    if (typeof args.command === 'string') {
      content.push('');
      content.push(center(renderDivider('COMMAND', Math.max(16, Math.min(56, w - 12)))));
      safeToolDisplay(args.command).split(/\r?\n/).slice(0, 6).forEach((line) => {
        content.push(center(theme.colors.fg(clipAnsiCells(line, Math.max(12, w - 12)))));
      });
    }
    // GOAT-2: wordiff.js — edit requests with old/new text render as
    // word-level −/+ pairs when wordiff is attached; the plain new-text
    // preview below remains the fallback when it is not.
    const wordiffOldText = typeof args.old_text === 'string' && args.old_text ? safeToolDisplay(args.old_text) : '';
    const wordiffNewText = typeof args.new_text === 'string' && args.new_text ? safeToolDisplay(args.new_text) : '';
    if (wordiffOldText && wordiffNewText && require("./" + 'wordiff')
      && firstModuleFunction(claudeStyleCache.wordiff, ['renderHunkPair', 'hunkPair', 'renderPair', 'wordDiffPair'])) {
      const oldLines = wordiffOldText.split(/\r?\n/);
      const newLines = wordiffNewText.split(/\r?\n/);
      const rowBudget = 8;
      const pairRows = [];
      let wordiffRows = 0;
      for (let index = 0; index < Math.max(oldLines.length, newLines.length) && pairRows.length < rowBudget; index += 1) {
        const minusLine = index < oldLines.length ? `- ${oldLines[index]}` : '';
        const plusLine = index < newLines.length ? `+ ${newLines[index]}` : '';
        const pairLines = minusLine && plusLine ? claudeHunkPairLines(minusLine, plusLine) : null;
        if (pairLines) wordiffRows += 1;
        for (const line of pairLines || [minusLine, plusLine].filter(Boolean)) {
          if (pairRows.length < rowBudget) pairRows.push(line);
        }
      }
      if (wordiffRows > 0) {
        const totalRows = Math.max(oldLines.length, newLines.length);
        content.push('');
        content.push(center(renderDivider('EDIT PREVIEW', Math.max(16, Math.min(56, w - 12)))));
        pairRows.forEach((line) => {
          content.push(center(clipAnsiCells(line, Math.max(12, w - 12))));
        });
        if (totalRows > rowBudget) content.push(center(theme.colors.dim(`… ${totalRows - rowBudget} more`)));
      }
    }
    const writePreview = [args.content, args.new_text, args.new_content, args.replacement]
      .find((value) => typeof value === 'string' && value.length);
    if (writePreview) {
      content.push('');
      content.push(center(renderDivider('WRITE PREVIEW', Math.max(16, Math.min(56, w - 12)))));
      safeToolDisplay(writePreview).split(/\r?\n/).slice(0, 8).forEach((line) => {
        content.push(center(theme.colors.fg(clipAnsiCells(line, Math.max(12, w - 12)))));
      });
      if (String(writePreview).split(/\r?\n/).length > 8) content.push(center(theme.colors.dim('… preview clipped')));
    }
    content.push('');
    content.push(center(theme.colors.accent('[ Y ] Allow once   [ A ] Full access for this HHR run')));
    content.push(center(theme.colors.dim('[ N / Esc ] Deny')));
    content.push(center(theme.colors.dim('A skips future edit and command approvals until HHR exits.')));
    }
  } else if (view === 'permission-confirm') {
    content.push(center(theme.bold(theme.colors.fg('Send this prompt?'))));
    content.push(center(theme.colors.dim('HHR will send it to the selected provider.')));
    content.push('');
    const preview = String(pendingPrompt && pendingPrompt.displayText || '').split(/\s+/);
    let previewLine = '';
    const previewWidth = Math.max(12, w - 12);
    for (const word of preview) {
      const wordWidth = terminalCellWidth(word);
      if (previewLine && terminalCellWidth(previewLine) + wordWidth + 1 > previewWidth) {
        content.push(center(theme.colors.fg(previewLine)));
        previewLine = '';
      }
      const safeWord = wordWidth > previewWidth ? clipAnsiCells(word, previewWidth) : word;
      previewLine += `${previewLine ? ' ' : ''}${safeWord}`;
    }
    if (previewLine) content.push(center(theme.colors.fg(previewLine)));
    content.push('');
    content.push(center(theme.colors.accent('[ Enter / S ] Send once     [ Esc ] Cancel')));
  } else if (view === 'session-limit') {
    content.push(center(theme.bold(theme.colors.warning('Session limit reached'))));
    content.push('');
    content.push(center(theme.colors.fg(`HHR supports up to ${MAX_OPEN_SESSIONS} sessions. You currently have ${tabs.sessions.length}.`)));
    content.push(center(theme.colors.dim('Close a session before starting another. Your saved sessions are kept until you close them.')));
    content.push('');
    content.push(center(theme.colors.accent('[ S ] Open sessions')));
    content.push(center(theme.colors.warning('[ C ] Close all sessions and start fresh')));
    content.push('');
    content.push(center(theme.colors.dim('[ Esc ] Continue with the current session')));
  } else if (view === 'sessions') {
    content.push(center(theme.bold(theme.colors.fg('Open sessions'))));
    content.push(center(renderDivider('SESSIONS', Math.max(20, Math.min(56, w - 16)))));
    content.push('');
    const visibleSessions = Math.max(1, Math.min(tabs.sessions.length, h - 10));
    const start = Math.min(Math.max(0, sessionSelection - Math.floor(visibleSessions / 2)), Math.max(0, tabs.sessions.length - visibleSessions));
    if (start > 0) content.push(center(theme.colors.dim('↑ earlier sessions')));
    tabs.sessions.slice(start, start + visibleSessions).forEach((session, offset) => {
      const index = start + offset;
      const active = session.id === tabs.activeId;
      const preview = sessionPreviews.get(session.id);
      let row = `${index === sessionSelection ? '› ' : '  '}${session.title}${active ? '  · current' : ''}${preview ? `  — ${preview}` : ''}`;
      const rowWidth = Math.max(1, w - 8);
      if (terminalCellWidth(row) > rowWidth) row = clipAnsiCells(row, rowWidth);
      content.push(center(index === sessionSelection ? theme.colors.accent(row) : theme.colors.fg(row)));
    });
    if (start + visibleSessions < tabs.sessions.length) content.push(center(theme.colors.dim('↓ later sessions')));
    content.push('');
    content.push(center(theme.colors.dim('↑/↓ select   Enter switch   X close selected')));
    content.push(center(theme.colors.dim('C close all and start fresh   Esc close')));
  } else if (view === 'rename') {
    content.push(center(theme.bold(theme.colors.fg('Rename session'))));
    content.push(center(renderDivider('RENAME', Math.max(20, Math.min(56, w - 16)))));
    content.push('');
    content.push(center(theme.colors.dim('Type a short name and press Enter.')));
    content.push(...renderComposer(Math.min(72, Math.max(30, w - 6)), { placeholder: 'Session name' }).map(center));
  } else if (view === 'cost') {
    content.push(center(theme.bold(theme.colors.accent('Session cost'))));
    content.push(center(renderDivider('COST', Math.max(20, Math.min(56, w - 16)))));
    content.push('');
    {
      const usage = sessionUsage.get(tabs.activeId) || emptySessionUsage();
      const turns = sessionTurns.get(tabs.activeId) || [];
      if (!cost || typeof cost.sessionCost !== 'function') {
        chat.add({ role: 'system', text: '/cost is unavailable in this install. Run: curl -fsSL https://danipostma.nl/hhr-install.sh | bash' });
        return;
      }
      const report = cost.sessionCost({ ...usage, turns });
      const budget = Math.max(24, w - 8);
      // Keep the whole panel inside the viewport on short terminals: chrome
      // (title, divider, blanks, hint, status) needs ~8 rows around the report.
      const maxTurnRows = Math.max(0, Math.min(12, h - 11));
      for (const line of cost.renderCostReport(report, Math.min(budget, 64), { maxTurnRows })) {
        content.push(center(clipAnsiCells(line, budget)));
      }
    }
    content.push('');
    content.push(center(theme.colors.dim('Esc back')));
  } else if (view === 'onboarding') {
    // T15 first-run welcome (guarded): render its lines once; any failure
    // falls back to a minimal hero so a first-run user is never trapped in a
    // blank view. Any deliberate key dismisses and flips the settings flag.
    const mod = tryLoadOnboarding();
    let onboardingLines = null;
    if (mod && typeof mod.renderOnboarding === 'function') {
      try {
        const frame = anim && typeof anim.frame === 'function' ? anim.frame() : 0;
        // 1.7.1 (S19): pass the available height — onboarding compacts
        // (drops the banner) so all three panels fit a 24-row terminal.
        onboardingLines = mod.renderOnboarding(w, frame, { maxLines: h - 3 });
      } catch (_) {
        onboardingLines = null;
      }
    }
    if (Array.isArray(onboardingLines) && onboardingLines.length) {
      for (const line of onboardingLines.slice(0, Math.max(1, h - 3))) {
        content.push(clipAnsiCells(String(line), w));
      }
    } else {
      content.push(...renderWordmark().map(center));
      content.push(center(gradientRule(Math.max(12, Math.min(56, w - 12)))));
      content.push('');
      content.push(center(theme.colors.muted('WELCOME TO HHR')));
      content.push('');
      content.push(center(theme.colors.dim('Press Enter to start.')));
    }
  } else if (chat.messages.length === 0) {
    // Obsidian landing hero: gradient wordmark over a thin accent→accent2
    // underline rule, quiet small-caps tagline, boxed composer, then the
    // working context line. Generous blank-line spacing per SPEC-160.
    const composerWidth = Math.max(1, Math.min(72, w - 6));
    const composerIndent = Math.max(0, Math.floor((w - composerWidth) / 2));
    const wordmark = renderWordmark();
    const inlineMaxVis = Math.max(4, Math.min(8, Math.floor((h - 14) / 2)));
    const suggestionLines = renderInlineSuggestions(input.value, composerWidth - 2, inlineSelection, inlineMaxVis);
    const composerMaxRows = Math.max(1, Math.min(6, h - wordmark.length - suggestionLines.length - 9));
    content.push(...wordmark.map(center));
    content.push(center(gradientRule(Math.max(12, Math.min(composerWidth, 56)))));
    content.push('');
    content.push(center(theme.colors.muted('HYPER-HORIZON REASONING')));
    content.push('');
    const heroComposer = renderComposer(composerWidth, { maxRows: composerMaxRows, composerBox: h >= 10 });
    content.push(...heroComposer.map(center));
    landingSugStartIndex = content.length;
    content.push(...suggestionLines.map(center));
    content.push('');
    const fullPath = workingDirectoryLabel();
    const pathWidth = Math.max(6, Math.min(24, Math.floor(composerWidth * 0.36)));
    const pathLabel = terminalCellWidth(fullPath) > pathWidth
      ? `…/${path.basename(process.cwd())}`
      : fullPath;
    const hintWidth = Math.max(1, composerWidth - terminalCellWidth(pathLabel) - 3);
    const hints = renderShortcuts(hintWidth, { shortcuts: activeShortcutHints() });
    const gap = hints ? '   ' : '';
    const context = theme.colors.dim(pathLabel) + gap + hints;
    content.push(' '.repeat(composerIndent) + clipAnsiCells(context, composerWidth));
  } else {
    content.push(...chat.render(w));
    content.push(...renderComposer(Math.min(72, Math.max(30, w - 6))).map(center));
    content.push(theme.colors.dim(':q quit  :clear clear  /update  /version  /help'));
  }

  const statusLine = buildStatusLine(w);
  const panelViews = ['checking-update', 'update-error', 'updating', 'whats-new', 'patchnotes', 'skills', 'permission-confirm', 'session-limit', 'sessions', 'rename', 'cost'];
  const screenContent = panelViews.includes(view) ? renderPanel(content, w) : content;
  const centeredView = ['checking-update', 'update-error', 'updating', 'whats-new', 'patchnotes', 'palette', 'providers', 'bugswatter', 'permissions', 'skills', 'permission-confirm', 'session-limit', 'sessions', 'rename', 'onboarding', 'cost'].includes(view) || (['home', 'tool-confirm', 'models', 'rewind', 'git', 'history-search', 'update'].includes(view) && chat.messages.length === 0);
  const landingHome = ['home', 'tool-confirm', 'models', 'rewind', 'git', 'history-search', 'update'].includes(view) && chat.messages.length === 0;
  const sessionBar = landingHome
    ? theme.colors.surface(padRight(clipAnsiCells(tabs.render(w)[0], w), w))
    : null;
  const contentHeight = screenContent.length + (landingHome ? 1 : 0);
  const padTop = centeredView ? Math.max(0, Math.floor((h - 2 - contentHeight) / 2)) : 1;
  paletteTopY = padTop;
  providerTopY = padTop;
  bugswatterTopY = padTop;
  if (landingHome) {
    const sugCount = inlineSuggestionItems(input.value).length ? inlineLayoutRows.length : 0;
    inlineSuggestionsTopY = sugCount && landingSugStartIndex >= 0
      ? Math.max(1, padTop) + landingSugStartIndex + 1
      : 0;
  } else {
    inlineSuggestionsTopY = 0;
  }
  // Keep the session strip pinned to the top edge on the landing screen, as
  // in a terminal workspace, while the welcome composer remains centered.
  const lines = landingHome
    ? [sessionBar, ...Array(Math.max(0, padTop - 1)).fill(''), ...screenContent]
    : [...Array(padTop).fill(''), ...screenContent];
  while (lines.length < h - 1) lines.push('');
  lines.push(statusLine);
  footerModelRegion = { y: h, x1: 3, x2: 2 + terminalCellWidth(selectedModel) };
  compositeActiveOverlay(lines, w, h);
  drawFrame(lines, w);
}

async function main() {
  chat = new Chat();
  tabs = new Tabs();
  // GOAT-2: first guarded attach pass for the Claude-style wave modules. When
  // all four land at boot, the "Claude-style UI loaded" banner fires here;
  // modules landing later fire it from the throttled re-resolve instead.
  require("./" + 'spinner');
  maybeClaudeStyleBanner();
  const restored = sessionStore.load();
  if (restored.sessions.length) {
    tabs.sessions = restored.sessions.map(({ id, title }) => ({ id, title }));
    const numericIds = tabs.sessions.map((session) => Number((session.id.match(/^s(\d+)$/) || [])[1])).filter(Number.isFinite);
    tabs._next = Math.max(0, ...numericIds) + 1;
    for (const session of restored.sessions) {
      const messages = session.messages.map((message) => {
        if (message.role !== 'tool' || message.status !== 'running') return message;
        const startedAt = Number(message.startedAt) || Date.now();
        return { ...message, status: 'stopped', summary: 'Stopped when HHR closed', collapsed: true, durationMs: Math.max(0, Date.now() - startedAt) };
      });
      sessionMessages.set(session.id, messages);
      sessionTimes.set(session.id, new Date(session.startedAt));
      sessionPreviews.set(session.id, session.preview);
      sessionUsage.set(session.id, session.usage || emptySessionUsage());
    }
  }
  // A process restart normally starts a clean session. When the saved session
  // list is already full, stop here and let the user close or reopen sessions
  // instead of silently creating a sixth tab.
  if (!tabs.canCreateSession()) {
    const preferredId = restored.activeId && tabs.sessions.some((session) => session.id === restored.activeId)
      ? restored.activeId
      : tabs.sessions[tabs.sessions.length - 1].id;
    tabs.switch(preferredId);
    chat.messages = sessionMessages.get(preferredId) || [];
    sessionStartedAt = sessionTimes.get(preferredId) || new Date();
    view = 'session-limit';
  } else {
    const nextTitle = tabs.sessions.length ? `New session ${tabs.sessions.length + 1}` : 'New session';
    const firstSession = tabs.newSession(nextTitle);
    if (firstSession) {
      sessionStartedAt = new Date();
      sessionMessages.set(firstSession, chat.messages);
      sessionTimes.set(firstSession, sessionStartedAt);
      sessionPreviews.set(firstSession, '');
      sessionUsage.set(firstSession, emptySessionUsage());
    }
  }
  input = new Input();
  process.on('SIGINT', () => shutdown(130));
  process.on('SIGTERM', () => shutdown(143));
  enterTerminalMode();
  // Silk 1.5.1: arm the ONE shared animation scheduler (anim.js) for the whole
  // app and honor the user's animations setting (settings.js, K16).
  if (['on', 'reduced', 'off'].includes(preferences.animations)) anim.setMotion(preferences.animations);
  startFrameScheduler();
  // Status bar workflow segment (K4): the shell discovers live workflow state
  // from checkpoint persistence and injects the read-only source here.
  const workflowSource = shellWorkflowSource();
  if (workflowSource && typeof status.setWorkflowSource === 'function') status.setWorkflowSource(workflowSource);
  input.onKey(({ key, sequence, str, ctrl, shift, x, y, button }) => {
    if (ctrl && shift && key === 'c') {
      if (getTranscriptSelection()) copySelectionToClipboard();
      else setCopyNotice('Select transcript text with the mouse, then press Ctrl+Shift+C.');
      return;
    }
    if (ctrl && key === 'c') {
      if (view === 'tool-confirm') resolveToolApproval(3);
      shutdown(130);
      return;
    }
    if (ctrl && key === 'v' && selectionClipboardText) {
      input.setValue(`${input.value}${selectionClipboardText}`);
      render();
      return;
    }
    if (view === 'onboarding') {
      // First-run onboarding (T15) is modal: any deliberate key — Enter,
      // Escape, Space, or a typed character — dismisses it once and persists
      // the onboarded settings flag (T16). Everything else is swallowed so
      // shortcuts cannot act behind the welcome screen.
      if (key === 'escape' || key === 'return' || key === 'enter' || key === 'space'
        || (str && !ctrl)) {
        completeOnboarding();
      }
      return;
    }
    if (view === 'tool-confirm' && pendingToolApproval) {
      if (key === 'mouseclick' && button === 0) {
        const hit = (pendingToolApproval.regions || []).find((r) => r.y === y && x >= r.x1 && x <= r.x2);
        if (hit) resolveToolApproval(hit.choice);
        return;
      }
      if (key === 'up' || key === 'down') {
        const cur = Number(pendingToolApproval.selection) || 0;
        pendingToolApproval.selection = (cur + (key === 'down' ? 1 : 2)) % 3;
        render();
        return;
      }
      if (str === '1' || (str && /^[yY]$/.test(str))) resolveToolApproval(1);
      else if (str === '2' || (str && /^[aA]$/.test(str))) resolveToolApproval(2);
      else if (str === '3' || key === 'escape' || (str && /^[nN]$/.test(str))) resolveToolApproval(3);
      return;
    }
    if (key === 'escape' && isRunning && activeAbort) {
      activeAbort.abort();
      return;
    }
    if (key === 'mousedown' && button === 0 && view === 'home' && inlineSuggestionsTopY > 0 && inlineLayoutRows.length) {
      const rowY = y - inlineSuggestionsTopY;
      const hit = inlineLayoutRows.find((row) => row.lineIndex === rowY);
      if (hit) {
        inlineSelection = hit.itemIndex;
        if (hit.label.startsWith('/')) executeCommand(hit.label);
        else { applyInlineSuggestion(hit); render(); }
        return;
      }
    }
    if (key === 'mousedown' && button === 0 && view === 'bugswatter' && bugswatterState && bugswatterState.step === 'folder') {
      const bugswatter = require('./bugswatter');
      const rowY = y - 1 - bugswatterTopY;
      const hit = bugswatter.getBugswatterLayout().rows.find((row) => row.lineIndex === rowY);
      const dirs = bugswatter.filterWorkspaceDirs(process.cwd(), input.value);
      if (hit && dirs[hit.rowIndex]) {
        if (hit.rowIndex === bugswatterState.sel) {
          bugswatterState.chosenDir = dirs[hit.rowIndex];
          bugswatterState.step = 'focus';
          input.clear();
        } else {
          bugswatterState.sel = hit.rowIndex;
        }
        render();
      }
      return;
    }
    if (key === 'mousedown' && button === 0 && (view === 'palette' || (view === 'providers' && !providerForm))) {
      const rowY = y - 1 - (view === 'palette' ? paletteTopY : providerTopY);
      if (view === 'palette') {
        const hit = palette.getPaletteLayout().rows.find((row) => row.lineIndex === rowY);
        const matches = filteredCommands(input.value);
        if (hit && matches[hit.commandIndex]) {
          paletteSelection = hit.commandIndex;
          executeCommand(matches[hit.commandIndex][0]);
        }
      } else {
        const hit = providerView.getProviderLayout().rows.find((row) => row.lineIndex === rowY);
        if (hit) {
          if (hit.rowIndex === providerSel) activateProviderRow(hit.rowIndex);
          else { providerSel = hit.rowIndex; providerConfirmRemove = null; render(); }
        }
      }
      return;
    }
    if (key === 'mousedown') {
      if (view === 'home' && button === 0 && x >= 1 && x <= lastTranscriptWidth
        && y >= 2 && y < lastTranscriptViewport + 2) {
        const point = { line: lastTranscriptStart + y - 2, column: Math.max(0, x - 1) };
        transcriptSelectionLines.clear();
        transcriptSelection = { anchor: point, focus: point, active: true, moved: false };
        render();
      }
      return;
    }
    if (key === 'mouseup') {
      if (transcriptSelection && transcriptSelection.active) {
        const completedSelection = transcriptSelection;
        if (view === 'home' && x >= 1 && x <= lastTranscriptWidth
          && y >= 2 && y < lastTranscriptViewport + 2) {
          const point = { line: lastTranscriptStart + y - 2, column: Math.max(0, x - 1) };
          updateTranscriptSelection(point);
        }
        transcriptSelection.active = false;
        render();
        if (completedSelection.moved) {
          copySelectionToClipboard();
        } else {
          transcriptSelection = null;
          const releasedInTranscript = view === 'home' && x >= 1 && x <= lastTranscriptWidth
            && y >= 2 && y < lastTranscriptViewport + 2;
          if (releasedInTranscript) {
            const line = lastTranscriptStart + y - 2;
            const region = (chat.toolRegions || []).find((item) => item.start <= line && line < item.end);
            toggleTranscriptRegion(region);
          }
        }
      }
      return;
    }
    if (key === 'mousemove' && transcriptSelection && transcriptSelection.active && view === 'home') {
      const clampedY = Math.max(2, Math.min(lastTranscriptViewport + 1, y));
      const clampedX = Math.max(1, Math.min(lastTranscriptWidth, x));
      const outsideTop = y < 2;
      const outsideBottom = y >= lastTranscriptViewport + 2;
      if (outsideTop || outsideBottom) {
        const before = chatScroll;
        chatScroll = clampTranscriptScroll(chatScroll + (outsideTop ? 2 : -2));
        if (chatScroll !== before) render();
      }
      const line = outsideTop ? lastTranscriptStart : outsideBottom
        ? lastTranscriptStart + Math.max(0, lastTranscriptViewport - 1)
        : lastTranscriptStart + clampedY - 2;
      updateTranscriptSelection({ line, column: Math.max(0, clampedX - 1) });
      return;
    }
    if (key === 'mousemove') {
      if (shift) return;
      const nextX = view === 'home' && y === 1 ? x : null;
      if (tabs.setHover(nextX)) render();
      return;
    }
    if (key === 'mouseclick' && view === 'home' && !isRunning) {
      if (transcriptSelection && transcriptSelection.active) return;
      if (shift) return;
      const regions = tabs.hitRegions || [];
      const hit = y === 1 && (regions.find((region) => region.action === 'close' && region.start <= x && x <= region.end)
        || regions.find((region) => region.start <= x && x <= region.end));
      if (footerModelRegion && y === footerModelRegion.y && x >= footerModelRegion.x1 && x <= footerModelRegion.x2) {
        openModelsOverlay();
        return;
      }
      if (sidebarGitScreenRow != null && y === sidebarGitScreenRow && x >= lastSidebarStartCol) {
        openGitOverlay();
        return;
      }
      if (sidebarWorkflowRange && y >= sidebarWorkflowRange.start && y <= sidebarWorkflowRange.end && x >= lastSidebarStartCol) {
        openWorkflowOverlay();
        return;
      }
      if (hit) {
        if (hit.action === 'new') createSession();
        else if (hit.action === 'switch') switchSession(hit.id);
        else if (hit.action === 'close') closeSessionById(hit.id);
        else if (hit.action === 'previous' || hit.action === 'next') {
          const current = tabs.sessions.findIndex((session) => session.id === tabs.activeId);
          const delta = hit.action === 'previous' ? -1 : 1;
          const next = tabs.sessions[(current + delta + tabs.sessions.length) % tabs.sessions.length];
          if (next) switchSession(next.id);
        }
      } else if (!transcriptSelection?.moved && x <= lastTranscriptWidth && y >= 2 && y < lastTranscriptViewport + 2) {
        const transcriptLine = lastTranscriptStart + y - 2;
        const region = (chat.toolRegions || []).find((item) => item.start <= transcriptLine && transcriptLine < item.end);
        toggleTranscriptRegion(region);
      }
      return;
    }
    if (view === 'session-limit') {
      if (str && /^[sS]$/.test(str)) openSessionsFromLimit();
      else if (str && /^[cC]$/.test(str)) closeAllSessionsAndStartFresh();
      else if (key === 'escape') {
        if (tabs.activeId) { view = 'home'; render(); }
        else openSessionsFromLimit();
      }
      return;
    }
    if (ctrl && key === 'o' && view === 'home') {
      showToolDetails = !showToolDetails;
      for (const message of chat.messages) {
        if (message.role === 'tool' && message.status === 'success') message.collapsed = !showToolDetails;
      }
      saveActiveSession();
      showToast(showToolDetails ? 'Tool details expanded' : 'Tool details collapsed');
      render();
      return;
    }
    if (((ctrl && !shift && key === 'w') || sequence === '\x17') && view === 'home') {
      if (!isRunning) closeActiveSession();
      return;
    }
    if (((ctrl && !shift && key === 't') || sequence === '\x14') && view === 'home') {
      toggleThinkingDisplay();
      return;
    }
    if (ctrl && shift && key === 't' && view === 'home') {
      if (!isRunning) createSession();
      return;
    }
    if (view === 'home' && handleShortcutAction({ ctrl, shift, key, str })) {
      // Silk 1.5.1: name-dispatched shortcut actions from shortcuts.js (K17)
      // — progress detail (Ctrl+G), sidebar collapse (Ctrl+B), workflow
      // pause/resume (Ctrl+Z/X). Handlers live in SHORTCUT_ACTIONS.
      return;
    }
    if (ctrl && key === 'p' && view === 'home') {
      if (isRunning) {
        // Feedback instead of a silent no-op: the palette is home-view only.
        // Action first: the status-bar note clips long text on narrow terms.
        showToast('Press Esc to stop the task; the command palette opens after it finishes.');
        render();
        return;
      }
      input.clear();
      paletteSelection = 0;
      paletteMessage = null;
      view = 'palette';
      render();
      return;
    }
    if (ctrl && key === 'n' && view === 'home') {
      if (!isRunning) createSession();
      return;
    }
    if (ctrl && key === 'k' && view === 'home') {
      openCommandPalette();
      return;
    }
    if (ctrl && key === 'y' && view === 'home') {
      openDevtoolsOverlay();
      return;
    }
    if (ctrl && key === 'r' && view === 'home') {
      // CC19 (R4 #22): Ctrl+R opens the history search view over the session's
      // own user messages (chat.messages — the existing history store). The
      // query types into the composer; Esc cancels, Enter accepts the
      // selected entry back into the composer.
      if (isRunning) {
        showToast('Press Esc to stop the task; history search opens after it finishes.');
        render();
        return;
      }
      historySearch = { selection: 0 };
      view = 'history-search';
      input.clear();
      render();
      return;
    }
    if (((ctrl && key === 'tab') || sequence === '\x1b[1;5I') && view === 'home') {
      if (!isRunning) cycleSession();
      return;
    }
    if (view === 'patchnotes' && ['up', 'down', 'pageup', 'pagedown'].includes(key)) {
      const page = Math.max(3, Math.floor(((process.stdout.rows || 24) - 11) / 2));
      const delta = key === 'up' ? -1 : key === 'down' ? 1 : key === 'pageup' ? -page : page;
      if (scrollPatchNotes(delta)) render();
      return;
    }
    if (view === 'patchnotes' && (key === 'wheelup' || key === 'wheeldown')) {
      queueTranscriptWheel(key);
      return;
    }
    const inlineItems = view === 'home' ? inlineSuggestionItems(input.value) : [];
    if (inlineItems.length) {
      if (key === 'up' || key === 'down') {
        inlineSelection = (inlineSelection + (key === 'down' ? 1 : inlineItems.length - 1)) % inlineItems.length;
        render();
        return;
      }
      if (key === 'wheelup' || key === 'wheeldown') {
        inlineSelection = Math.max(0, Math.min(inlineItems.length - 1, inlineSelection + (key === 'wheeldown' ? 1 : -1)));
        render();
        return;
      }
      if (key === 'pageup' || key === 'pagedown') {
        inlineSelection = Math.max(0, Math.min(inlineItems.length - 1, inlineSelection + (key === 'pagedown' ? 6 : -6)));
        render();
        return;
      }
      if (key === 'tab' && !ctrl) {
        const chosen = inlineItems[Math.max(0, Math.min(inlineItems.length - 1, inlineSelection))];
        if (chosen) {
          applyInlineSuggestion(chosen);
          render();
          return;
        }
      }
      if (key === 'escape') {
        if (inlineItems[0].kind === 'file') {
          const atInfo = activeAtContext();
          dismissedAtToken = atInfo ? atInfo.token : '@';
        } else {
          input.clear();
        }
        inlineSelection = 0;
        render();
        return;
      }
    }
    if (view === 'home' && key === 'escape' && !isRunning && !input.value) {
      const nowEsc = Date.now();
      if (nowEsc - lastHomeEscAt <= 650) {
        lastHomeEscAt = 0;
        rewindSelection = 0;
        view = 'rewind';
        render();
      } else {
        lastHomeEscAt = nowEsc;
      }
      return;
    }
    if (view === 'home' && chat.messages.length && (key === 'pageup' || key === 'pagedown')) {
      const rows = process.stdout.rows || 24;
      const step = Math.max(3, Math.floor(rows / 2));
      const requestedOffset = chatScroll + (key === 'pageup' ? step : -step);
      chatScroll = clampTranscriptScroll(requestedOffset);
      render();
      return;
    }
    if (view === 'home' && (key === 'wheelup' || key === 'wheeldown')) {
      if (!sidebarCollapsed && Number.isFinite(lastSidebarStartCol) && x >= lastSidebarStartCol) {
        const delta = key === 'wheeldown' ? 2 : -2;
        const nextOffset = Math.max(0, Math.min(sidebarMaxScroll, sidebarScrollOffset + delta));
        if (nextOffset !== sidebarScrollOffset) {
          sidebarScrollOffset = nextOffset;
          render();
        }
        return;
      }
      if (chat.messages.length && x <= lastTranscriptWidth && y >= 2 && y < lastTranscriptViewport + 2) {
        const line = lastTranscriptStart + y - 2;
        const region = (chat.toolRegions || []).find((item) => item.start <= line && line < item.end);
        const msg = region && region.message;
        if (msg && msg._diffMaxScroll > 0 && msg.collapsed === false) {
          const cur = Number(msg.diffScrollOffset) || 0;
          const next = Math.max(0, Math.min(msg._diffMaxScroll, cur + (key === 'wheeldown' ? 2 : -2)));
          if (next !== cur) {
            msg.diffScrollOffset = next;
            if (typeof chat._touch === 'function') chat._touch();
            render();
            return;
          }
        }
      }
      if (chat.messages.length) {
        queueTranscriptWheel(key);
        return;
      }
    }
    if (view === 'history-search' && (key === 'up' || key === 'down')) {
      // CC19: move through the currently filtered entries (wraps).
      const count = filterHistory().length;
      if (count && historySearch) {
        historySearch.selection = (historySearch.selection + (key === 'down' ? 1 : count - 1)) % count;
      }
      render();
      return;
    }
    if (view === 'history-search' && key === 'escape') {
      historySearch = null;
      view = 'home';
      input.clear();
      render();
      return;
    }
    if (view === 'history-search' && ((str && !ctrl) || key === 'backspace')) {
      // Incremental filter: readline already applied the character/backspace
      // to input.value; reset to the top match and repaint.
      if (historySearch) historySearch.selection = 0;
      render();
      return;
    }
    if (view === 'cmd-palette' && cmdPaletteState) {
      if (key === 'escape') {
        cmdPaletteState = null;
        view = 'home';
        input.clear();
        render();
        return;
      }
      if (key === 'tab' && !ctrl) {
        const cats = commandPaletteMod.listPaletteCategories(cmdPaletteState.index);
        const curIdx = cats.indexOf(cmdPaletteState.category);
        cmdPaletteState.category = cats[(curIdx + 1) % cats.length];
        cmdPaletteState.selection = 0;
        render();
        return;
      }
      if (key === 'up' || key === 'down' || key === 'wheelup' || key === 'wheeldown') {
        const ranked = commandPaletteMod.rankPaletteActions(cmdPaletteState.index, input.value.trim(), cmdPaletteState.category);
        if (ranked.length) {
          const step = (key === 'down' || key === 'wheeldown') ? 1 : ranked.length - 1;
          cmdPaletteState.selection = (cmdPaletteState.selection + step) % ranked.length;
        }
        render();
        return;
      }
      if ((str && !ctrl) || key === 'backspace') {
        cmdPaletteState.selection = 0;
        render();
        return;
      }
    }
    if (view === 'devtools') {
      const tabIds = devtoolsPanelMod.DEVTOOLS_TABS.map((t) => t.id);
      if (key === 'escape') {
        view = 'home';
        input.clear();
        render();
        return;
      }
      if (key === 'tab' || key === 'right' || key === 'left') {
        const idx = Math.max(0, tabIds.indexOf(telemetryStore.activeTab));
        const next = key === 'left' ? (idx + tabIds.length - 1) % tabIds.length : (idx + 1) % tabIds.length;
        telemetryStore.activeTab = tabIds[next];
        telemetryStore.scrollOffset = 0;
        render();
        return;
      }
      if (str && ['1', '2', '3', '4'].includes(str) && !ctrl) {
        telemetryStore.activeTab = tabIds[Number(str) - 1] || 'overview';
        telemetryStore.scrollOffset = 0;
        if (telemetryStore.activeTab === 'events') input.clear();
        render();
        return;
      }
      if (telemetryStore.activeTab === 'events' && (key === 'up' || key === 'down' || key === 'wheelup' || key === 'wheeldown')) {
        const delta = (key === 'down' || key === 'wheeldown') ? 1 : -1;
        telemetryStore.scrollOffset = Math.max(0, (telemetryStore.scrollOffset || 0) + delta);
        render();
        return;
      }
      if (telemetryStore.activeTab !== 'events' && str === 'c' && !ctrl) {
        telemetryStore.events.length = 0;
        devtoolsPanelMod.recordTelemetryEvent(telemetryStore, 'ui', 'Cleared event stream');
        render();
        return;
      }
      if (telemetryStore.activeTab !== 'events' && str === 'r' && !ctrl) {
        render();
        return;
      }
      if (telemetryStore.activeTab === 'events' && ((str && !ctrl) || key === 'backspace')) {
        telemetryStore.scrollOffset = 0;
        render();
        return;
      }
    }
    if (view === 'bugswatter' && bugswatterState) {
      const bugswatter = require('./bugswatter');
      if (key === 'escape') {
        if (bugswatterState.step === 'focus') {
          bugswatterState.step = 'folder';
          bugswatterState.chosenDir = null;
          input.clear();
          render();
        } else {
          bugswatterState = null;
          view = 'home';
          input.clear();
          render();
        }
        return;
      }
      if (key === 'tab' && !ctrl) {
        bugswatterState.reportOnly = !bugswatterState.reportOnly;
        render();
        return;
      }
      if (bugswatterState.step === 'folder') {
        const dirs = bugswatter.filterWorkspaceDirs(process.cwd(), input.value);
        if (['up', 'down', 'wheelup', 'wheeldown', 'pageup', 'pagedown'].includes(key)) {
          const down = key === 'down' || key === 'wheeldown' || key === 'pagedown';
          const step = key === 'pageup' || key === 'pagedown' ? 5 : 1;
          if (dirs.length) {
            bugswatterState.sel = key.startsWith('wheel') || key.startsWith('page')
              ? Math.max(0, Math.min(dirs.length - 1, bugswatterState.sel + (down ? step : -step)))
              : (bugswatterState.sel + (down ? 1 : dirs.length - 1)) % dirs.length;
          }
          render();
          return;
        }
        if ((str && !ctrl) || key === 'backspace') {
          bugswatterState.sel = 0;
          render();
          return;
        }
      } else if ((str && !ctrl) || key === 'backspace') {
        render();
        return;
      }
    }
    if (view === 'providers' && handleProvidersKey({ key, str, ctrl })) return;
    if (view === 'palette' && (key === 'wheelup' || key === 'wheeldown')) {
      const matches = filteredCommands(input.value);
      if (matches.length) paletteSelection = Math.max(0, Math.min(matches.length - 1, paletteSelection + (key === 'wheeldown' ? 1 : -1)));
      render();
      return;
    }
    if (view === 'palette' && (key === 'pageup' || key === 'pagedown' || key === 'home' || key === 'end')) {
      const matches = filteredCommands(input.value);
      const page = Math.max(3, (process.stdout.rows || 24) - 12);
      if (matches.length) {
        paletteSelection = key === 'home' ? 0 : key === 'end' ? matches.length - 1
          : Math.max(0, Math.min(matches.length - 1, paletteSelection + (key === 'pagedown' ? page : -page)));
      }
      render();
      return;
    }
    if (view === 'palette' && key === 'up') {
      const matches = filteredCommands(input.value);
      paletteSelection = matches.length ? (paletteSelection + matches.length - 1) % matches.length : 0;
      paletteMessage = null;
      render();
      return;
    }
    if (view === 'palette' && key === 'down') {
      const matches = filteredCommands(input.value);
      paletteSelection = matches.length ? (paletteSelection + 1) % matches.length : 0;
      paletteMessage = null;
      render();
      return;
    }
    if ((view === 'palette' || view === 'graph' || view === 'evidence' || view === 'timeline' || view === 'rollback') && key === 'escape') {
      view = 'home';
      input.clear();
      render();
      return;
    }
    if (view === 'palette' && ((str && !ctrl) || key === 'backspace')) {
      paletteMessage = null;
      const query = input.value.trim().toLowerCase();
      paletteSelection = 0;
      if (query && filteredCommands(query).length === 0) paletteMessage = `No command matches “${query}”`;
      render();
      return;
    }
    if (view === 'home' && ((str && !ctrl) || key === 'backspace')) {
      inlineSelection = 0;
      dismissedAtToken = null;
      cursorBlinkOn = true;
    }
    if (view === 'models' && key === 'mouseclick' && button === 0) {
      const hit = (modelOverlayRegions || []).find((r) => r.y === y && x >= r.x1 && x <= r.x2);
      if (hit) {
        const choices = modelChoices(input.value);
        applyModelChoice(choices[hit.index], '');
      }
      return;
    }
    if (view === 'cmd-palette' && cmdPaletteState && key === 'mouseclick' && button === 0) {
      const hit = (cmdPaletteRegions || []).find((r) => y === r.y && x >= r.x1 && x <= r.x2);
      if (hit && hit.item) {
        executePaletteChoice(hit.item);
        return;
      }
    }
    if (view === 'devtools' && key === 'mouseclick' && button === 0) {
      const hit = (devtoolsRegions || []).find((r) => y === r.y && x >= r.x1 && x <= r.x2);
      if (hit && hit.tab) {
        telemetryStore.activeTab = hit.tab;
        telemetryStore.scrollOffset = 0;
        render();
        return;
      }
    }
    if (view === 'history-search' && key === 'mouseclick' && button === 0) {
      const hit = (historyOverlayRegions || []).find((r) => r.y === y && x >= r.x1 && x <= r.x2);
      if (hit) {
        const matches = filterHistory(input.value.trim());
        const chosen = matches[hit.index];
        historySearch = null;
        view = 'home';
        input.setValue(chosen || '');
        render();
      }
      return;
    }
    if (view === 'git' && gitOverlayState) {
      if (key === 'escape') {
        if (gitOverlayState.mode !== 'files') {
          gitOverlayState.mode = 'files';
          gitOverlayState.notice = '';
          input.clear();
          render();
        } else {
          gitOverlayState = null;
          view = 'home';
          input.clear();
          render();
        }
        return;
      }
      if (gitOverlayState.mode === 'commit') {
        render();
        return;
      }
      if (gitOverlayState.mode === 'branch') {
        const brs = gitOverlayState.branches || [];
        if (key === 'up' || key === 'down') {
          if (brs.length) gitOverlayState.branchSel = (gitOverlayState.branchSel + (key === 'down' ? 1 : brs.length - 1)) % brs.length;
          input.clear();
          render();
          return;
        }
        if (key === 'mouseclick' && button === 0) {
          const hit = (gitOverlayRegions || []).find((r) => r.kind === 'branch' && r.y === y && x >= r.x1 && x <= r.x2);
          if (hit && brs[hit.index]) {
            const res = gitOverlayMod.checkoutGitBranch(process.cwd(), brs[hit.index]);
            gitOverlayState.mode = 'files';
            refreshGitOverlayState(false);
            gitOverlayState.notice = res.ok ? `Switched to ${res.branch}` : res.error;
            render();
          }
          return;
        }
      } else {
        const items = gitOverlayState.items || [];
        if (key === 'up' || key === 'down') {
          if (items.length) {
            gitOverlayState.selection = (gitOverlayState.selection + (key === 'down' ? 1 : items.length - 1)) % items.length;
            gitOverlayState.diffLines = gitOverlayMod.loadGitFileDiff(process.cwd(), items[gitOverlayState.selection]);
          }
          input.clear();
          render();
          return;
        }
        if (key === 'space' && items.length) {
          const res = gitOverlayMod.toggleStageFile(process.cwd(), items[gitOverlayState.selection]);
          refreshGitOverlayState(true);
          gitOverlayState.notice = res.ok ? `${res.action}: ${res.path}` : res.error;
          input.clear();
          render();
          return;
        }
        if (str === 'c' && !ctrl) {
          gitOverlayState.mode = 'commit';
          gitOverlayState.commitMsg = '';
          gitOverlayState.notice = '';
          input.clear();
          render();
          return;
        }
        if (str === 'b' && !ctrl) {
          gitOverlayState.branches = gitOverlayMod.listGitBranches(process.cwd());
          gitOverlayState.branchSel = Math.max(0, gitOverlayState.branches.indexOf(gitOverlayState.branch));
          gitOverlayState.mode = 'branch';
          gitOverlayState.notice = '';
          input.clear();
          render();
          return;
        }
        if (key === 'mouseclick' && button === 0) {
          const hit = (gitOverlayRegions || []).find((r) => r.kind === 'file' && r.y === y && x >= r.x1 && x <= r.x2);
          if (hit && items[hit.index]) {
            gitOverlayState.selection = hit.index;
            gitOverlayState.diffLines = gitOverlayMod.loadGitFileDiff(process.cwd(), items[hit.index]);
            render();
          }
          return;
        }
      }
      if (str && !ctrl) { input.clear(); return; }
      return;
    }
    if (view === 'workflow') {
      if (!workflowOverlayState) {
        view = 'home';
        render();
        return;
      }
      const wfs = workflowOverlayState.workflows || [];
      const activeWf = wfs[workflowOverlayState.activeIndex] || null;
      const stepCount = activeWf && Array.isArray(activeWf.steps) ? activeWf.steps.length : 0;
      if (key === 'escape') {
        workflowOverlayState = null;
        view = 'home';
        input.clear();
        render();
        return;
      }
      if (!activeWf) {
        const presetList = workflowViewMod.WORKFLOW_PRESETS || [];
        if ((key === 'up' || key === 'down' || key === 'wheelup' || key === 'wheeldown') && presetList.length > 0) {
          const down = key === 'down' || key === 'wheeldown';
          const cur = Number(workflowOverlayState.presetSel) || 0;
          workflowOverlayState.presetSel = (cur + (down ? 1 : presetList.length - 1)) % presetList.length;
          render();
          return;
        }
        if (key === 'return' && presetList.length > 0) {
          const chosen = presetList[Math.max(0, Math.min(presetList.length - 1, Number(workflowOverlayState.presetSel) || 0))];
          workflowOverlayState = null;
          view = 'home';
          input.setValue(`/workflow ${chosen.id} `);
          render();
          return;
        }
        const presetIdx = str && /^[1-9]$/.test(str) ? Number(str) - 1 : -1;
        if (presetIdx >= 0 && presetList[presetIdx]) {
          const chosen = presetList[presetIdx];
          workflowOverlayState = null;
          view = 'home';
          input.setValue(`/workflow ${chosen.id} `);
          render();
          return;
        }
        if (key === 'mouseclick' && button === 0) {
          const relY = y - workflowOverlayState.panelTop;
          const hit = (workflowOverlayState.regions || []).find((r) => r.kind === 'preset' && r.row === relY);
          if (hit) {
            workflowOverlayState = null;
            view = 'home';
            input.setValue(`/workflow ${hit.preset} `);
            render();
            return;
          }
        }
      } else {
        if ((key === 'left' || str === '[') && wfs.length > 1) {
          workflowOverlayState.activeIndex = (workflowOverlayState.activeIndex + wfs.length - 1) % wfs.length;
          const prog = workflowViewMod.computeWorkflowProgress(wfs[workflowOverlayState.activeIndex]);
          workflowOverlayState.stepSel = prog.currentIndex >= 0 ? prog.currentIndex : 0;
          render();
          return;
        }
        if ((key === 'right' || str === ']') && wfs.length > 1) {
          workflowOverlayState.activeIndex = (workflowOverlayState.activeIndex + 1) % wfs.length;
          const prog = workflowViewMod.computeWorkflowProgress(wfs[workflowOverlayState.activeIndex]);
          workflowOverlayState.stepSel = prog.currentIndex >= 0 ? prog.currentIndex : 0;
          render();
          return;
        }
        if ((key === 'up' || key === 'down' || key === 'wheelup' || key === 'wheeldown') && stepCount > 0) {
          const down = key === 'down' || key === 'wheeldown';
          workflowOverlayState.stepSel = (workflowOverlayState.stepSel + (down ? 1 : stepCount - 1)) % stepCount;
          render();
          return;
        }
        if (key === 'mouseclick' && button === 0) {
          const relY = y - workflowOverlayState.panelTop;
          const relX = x - workflowOverlayState.panelLeft;
          const hit = (workflowOverlayState.regions || []).find((r) => r.row === relY && (r.kind === 'step' || (relX >= r.x1 && relX <= r.x2)));
          if (hit) {
            if (hit.kind === 'step') {
              workflowOverlayState.stepSel = hit.index;
              render();
              return;
            }
            if (hit.kind === 'action') {
              if (hit.action === 'close') { workflowOverlayState = null; view = 'home'; render(); return; }
              if (hit.action === 'pause') { setWorkflowPaused(!workflowPaused); render(); return; }
              if (hit.action === 'continue') { mutateWorkflowStep('continue'); return; }
              if (hit.action === 'retry') { mutateWorkflowStep('retry'); return; }
              if (hit.action === 'skip') { mutateWorkflowStep('skip'); return; }
              if (hit.action === 'export') { mutateWorkflowStep('export'); return; }
              if (hit.action === 'graph') { workflowOverlayState = null; view = 'graph'; render(); return; }
              if (hit.action === 'timeline') { workflowOverlayState = null; view = 'timeline'; render(); return; }
            }
          }
          return;
        }
        if (str && /^[pP]$/.test(str) || key === 'space') { setWorkflowPaused(!workflowPaused); render(); return; }
        if (str && /^[cC]$/.test(str)) { mutateWorkflowStep('continue'); return; }
        if (str && /^[rR]$/.test(str)) { mutateWorkflowStep('retry'); return; }
        if (str && /^[sS]$/.test(str)) { mutateWorkflowStep('skip'); return; }
        if (str && /^[xX]$/.test(str)) { mutateWorkflowStep('export'); return; }
        if (str && /^[eE]$/.test(str)) { workflowOverlayState = null; view = 'evidence'; render(); return; }
      }
      if (str && /^[gG]$/.test(str)) { workflowOverlayState = null; view = 'graph'; render(); return; }
      if (str && /^[tT]$/.test(str)) { workflowOverlayState = null; view = 'timeline'; render(); return; }
      return;
    }
    if (view === 'shortcuts') {
      if (key === 'escape' || key === 'return' || (str && /^[qQ]$/.test(str))) {
        view = 'home';
        render();
        return;
      }
      return;
    }
    if (view === 'rewind') {
      const list = checkpointStore.list();
      if (key === 'escape') { view = 'home'; input.clear(); render(); return; }
      if (key === 'up' || key === 'down') {
        if (list.length) rewindSelection = (rewindSelection + (key === 'down' ? 1 : list.length - 1)) % list.length;
        render();
        return;
      }
      if (str && /^[1-9]$/.test(str)) {
        executeRewindChoice(Number(str) - 1);
        return;
      }
      if (key === 'mouseclick' && button === 0) {
        const hit = (rewindOverlayRegions || []).find((r) => r.y === y && x >= r.x1 && x <= r.x2);
        if (hit) executeRewindChoice(hit.id);
        return;
      }
    }
    if (view === 'models' && ['up', 'down', 'wheelup', 'wheeldown', 'pageup', 'pagedown'].includes(key)) {
      const choices = modelChoices(input.value);
      const step = key === 'pageup' || key === 'pagedown' ? 6 : 1;
      const down = key === 'down' || key === 'wheeldown' || key === 'pagedown';
      if (choices.length) {
        modelSelection = key.startsWith('wheel') || key.startsWith('page')
          ? Math.max(0, Math.min(choices.length - 1, modelSelection + (down ? step : -step)))
          : (modelSelection + (down ? 1 : choices.length - 1)) % choices.length;
      }
      render();
      return;
    }
    if (view === 'models' && ((str && !ctrl) || key === 'backspace')) {
      // Typing filters the picker in the modal itself; the composer must stay
      // empty so the slash menu cannot re-open behind the overlay.
      modelSelection = 0;
      input.clear();
      render();
      return;
    }
    if (view === 'models' && (key === 'home' || key === 'end')) {
      const choices = modelChoices(input.value);
      if (choices.length) {
        modelSelection = key === 'home' ? 0 : choices.length - 1;
        render();
      }
      return;
    }
    if (view === 'models' && (key === 'return' || key === 'enter')) {
      const query = input.value.trim();
      const choices = modelChoices(query);
      const exact = query ? choices.find((model) => model.id.toLowerCase() === query.toLowerCase()) : null;
      applyModelChoice(exact || choices[modelSelection], query);
      return;
    }
    if (view === 'permissions' && ['up', 'down', 'wheelup', 'wheeldown'].includes(key)) {
      const down = key === 'down' || key === 'wheeldown';
      permissionSelection = key.startsWith('wheel')
        ? Math.max(0, Math.min(PERMISSION_MODES.length - 1, permissionSelection + (down ? 1 : -1)))
        : (permissionSelection + (down ? 1 : PERMISSION_MODES.length - 1)) % PERMISSION_MODES.length;
      input.clear();
      render();
      return;
    }
    if (view === 'skills' && ['up', 'down', 'wheelup', 'wheeldown', 'pageup', 'pagedown'].includes(key)) {
      const count = skills.listSkills().length;
      const down = key === 'down' || key === 'wheeldown' || key === 'pagedown';
      const step = key === 'pageup' || key === 'pagedown' ? 6 : 1;
      if (count) {
        skillSelection = key.startsWith('wheel') || key.startsWith('page')
          ? Math.max(0, Math.min(count - 1, skillSelection + (down ? step : -step)))
          : (skillSelection + (down ? 1 : count - 1)) % count;
      }
      input.clear();
      render();
      return;
    }
    if (view === 'sessions' && ['up', 'down', 'wheelup', 'wheeldown'].includes(key)) {
      const count = tabs.sessions.length;
      const down = key === 'down' || key === 'wheeldown';
      if (count) {
        sessionSelection = key.startsWith('wheel')
          ? Math.max(0, Math.min(count - 1, sessionSelection + (down ? 1 : -1)))
          : (sessionSelection + (down ? 1 : count - 1)) % count;
      }
      input.clear();
      render();
      return;
    }
    if (view === 'sessions' && (key === 'delete' || str && /^[xX]$/.test(str))) {
      closeSelectedSession();
      input.clear();
      return;
    }
    if (view === 'sessions' && str && /^[cC]$/.test(str)) {
      closeAllSessionsAndStartFresh();
      return;
    }
    if (view === 'permission-confirm' && (key === 'escape' || (str && /^n$/i.test(str)))) {
      pendingPrompt = null;
      view = 'home';
      input.clear();
      render();
      processPendingInput();
      return;
    }
    if (view === 'permission-confirm' && str && /^[sS]$/.test(str)) {
      const pending = pendingPrompt;
      pendingPrompt = null;
      view = 'home';
      input.clear();
      if (pending) runPrompt(pending.displayText, pending.prompt, pending);
      return;
    }
    if (view === 'sessions' && key === 'escape') {
      view = tabs.canCreateSession() ? 'home' : 'session-limit';
      input.clear();
      render();
      return;
    }
    if (['models', 'permissions', 'skills', 'rename', 'cost'].includes(view) && key === 'escape') {
      view = 'home';
      input.clear();
      render();
      return;
    }
    if (view === 'models') {
      // The picker is modal: swallow anything the branches above did not claim
      // (arrows reaching prompt history, stray Enter, shortcuts) so keystrokes
      // can never leak into the composer behind the overlay.
      return;
    }
    if (view === 'update' && updateModalState) {
      if (updateModalState.updating) return;
      if (key === 'up' || key === 'down' || key === 'left' || key === 'right') {
        updateModalState.selection = updateModalState.selection === 0 ? 1 : 0;
        input.clear();
        render();
        return;
      }
      if (key === 'mouseclick' && button === 0) {
        const hit = (updateModalState.regions || []).find((r) => r.y === y && x >= r.x1 && x <= r.x2);
        if (hit) chooseUpdate(hit.index === 0 ? '1' : '2');
        return;
      }
      if (str === '1' || (str && /^u$/i.test(str))) { input.clear(); chooseUpdate('1'); return; }
      if (str === '2' || key === 'escape' || (str && /^s$/i.test(str))) { input.clear(); chooseUpdate('2'); return; }
    } else if (view === 'update-error' && str && /^[rs]$/i.test(str)) {
      input.clear();
      if (str.toLowerCase() === 'r') performUpdate();
      else skipUpdate();
    } else if (view === 'whats-new' && str && /^o$/i.test(str)) {
      input.clear();
      acknowledgeWhatsNew();
    } else if (view === 'whats-new' && key === 'escape') {
      input.clear();
      acknowledgeWhatsNew();
    } else if (view === 'patchnotes' && key === 'escape') {
      input.clear();
      view = 'home';
      render();
    } else {
      render();
    }
  });
  process.stdout.on('resize', render);
  input.onSubmit(async (line) => {
    const paletteQuery = input.value;
    const historyQuery = input.value;
    input.clear();
    const t = (line || '').trim();
    if (view === 'bugswatter' && bugswatterState) {
      const bugswatter = require('./bugswatter');
      if (bugswatterState.step === 'folder') {
        const dirs = bugswatter.filterWorkspaceDirs(process.cwd(), t);
        const picked = dirs[bugswatterState.sel] || dirs[0];
        if (!picked) {
          showToast('No matching folder — edit search or Esc');
          render();
          return;
        }
        bugswatterState.chosenDir = picked;
        bugswatterState.step = 'focus';
        render();
        return;
      }
      const chosen = bugswatterState.chosenDir || { abs: process.cwd(), rel: '.' };
      const reportOnly = Boolean(bugswatterState.reportOnly);
      bugswatterState = null;
      view = 'home';
      runBugswatterSweep({
        bugswatter,
        targetDir: chosen.abs,
        targetRel: chosen.rel,
        focus: t,
        reportOnly,
      });
      return;
    }
    if (view === 'providers') {
      if (providerForm) submitProviderForm(line);
      else activateProviderRow(providerSel);
      return;
    }
    if (view === 'session-limit') {
      if (/^c(?:lose all)?$/i.test(t)) closeAllSessionsAndStartFresh();
      else openSessionsFromLimit();
      return;
    }
    if (view === 'cost') {
      // The cost panel is read-only: Enter dismisses, unless the submitted
      // line is itself a command (e.g. /cost again to refresh, or :q).
      if (!/[\r\n]/.test(t) && /^(?:\/|:)/.test(t)) { executeCommand(t); return; }
      view = 'home';
      render();
      return;
    }
    if (view === 'patchnotes') {
      view = 'home';
      render();
      return;
    }
    if (view === 'tool-confirm' && pendingToolApproval) {
      if (!t) resolveToolApproval((Number(pendingToolApproval.selection) || 0) + 1);
      else if (/^[1y]|^yes$/i.test(t)) resolveToolApproval(1);
      else if (/^[2a]|^all/i.test(t)) resolveToolApproval(2);
      else resolveToolApproval(3);
      return;
    }
    if (view === 'permission-confirm') {
      const pending = pendingPrompt;
      pendingPrompt = null;
      if (pending && (!t || /^s(?:end)?$/i.test(t))) {
        view = 'home';
        await runPrompt(pending.displayText, pending.prompt, pending);
      } else {
        view = 'home';
        render();
        processPendingInput();
      }
      return;
    }
    if (view === 'history-search') {
      // CC19: Enter accepts the selected history entry into the composer
      // (non-destructive — a second Enter sends it, matching the palette's
      // fill-then-commit split). Empty result set just closes the view.
      const matches = filterHistory(t || historyQuery);
      const selection = historySearch ? historySearch.selection : 0;
      const chosen = matches.length ? matches[Math.min(selection, matches.length - 1)] : null;
      historySearch = null;
      view = 'home';
      if (chosen) input.setValue(chosen);
      render();
      return;
    }
    if (view === 'cmd-palette' && cmdPaletteState) {
      const ranked = commandPaletteMod.rankPaletteActions(cmdPaletteState.index, t || input.value.trim(), cmdPaletteState.category);
      const picked = ranked[cmdPaletteState.selection] ? ranked[cmdPaletteState.selection].item : (ranked[0] ? ranked[0].item : null);
      executePaletteChoice(picked);
      return;
    }
    if (view === 'devtools') {
      view = 'home';
      input.clear();
      render();
      return;
    }
    if (view === 'palette') {
      if (t) {
        const matches = filteredCommands(t.toLowerCase());
        const match = matches.find(([command]) => command.toLowerCase().startsWith(t.toLowerCase()));
        if (!match) {
          paletteMessage = `No command matches “${t}”`;
          render();
          return;
        }
        executeCommand(match[0]);
        return;
      }
      const matches = filteredCommands(paletteQuery);
      const selected = matches[paletteSelection] && matches[paletteSelection][0];
      if (selected) executeCommand(selected);
      else {
        view = 'home';
        render();
      }
      return;
    }
    if (view === 'update') { await chooseUpdate(t); return; }
    if (view === 'whats-new') { acknowledgeWhatsNew(); return; }
    if (view === 'models') {
      const choices = modelChoices(t);
      const exact = choices.find((model) => model.id.toLowerCase() === t.toLowerCase());
      applyModelChoice(exact || choices[modelSelection], t);
      return;
    }
    if (view === 'git' && gitOverlayState) {
      if (gitOverlayState.mode === 'commit') {
        const res = gitOverlayMod.runGitCommit(process.cwd(), t);
        gitOverlayState.mode = 'files';
        input.clear();
        refreshGitOverlayState(false);
        gitOverlayState.notice = res.ok ? 'Committed changes cleanly.' : res.error;
        render();
      } else if (gitOverlayState.mode === 'branch') {
        const chosen = (gitOverlayState.branches || [])[gitOverlayState.branchSel];
        const res = gitOverlayMod.checkoutGitBranch(process.cwd(), chosen);
        gitOverlayState.mode = 'files';
        input.clear();
        refreshGitOverlayState(false);
        gitOverlayState.notice = res.ok ? `Switched to ${res.branch}` : res.error;
        render();
      }
      return;
    }
    if (view === 'workflow') {
      if (workflowOverlayState && Array.isArray(workflowOverlayState.workflows) && workflowOverlayState.workflows.length) {
        mutateWorkflowStep('continue');
      } else {
        workflowOverlayState = null;
        view = 'home';
        render();
      }
      return;
    }
    if (view === 'rewind') {
      executeRewindChoice(rewindSelection);
      return;
    }
    if (view === 'home') {
      const activeFiles = inlineSuggestionItems(input.value);
      if (activeFiles.length && activeFiles[0].kind === 'file') {
        applyInlineSuggestion(activeFiles[Math.max(0, Math.min(activeFiles.length - 1, inlineSelection))]);
        render();
        return;
      }
    }
    if (view === 'permissions') {
      const selected = applyPermissionMode(PERMISSION_MODES[permissionSelection].id);
      view = 'home';
      chat.add({ role: 'system', text: selected.id === 'full-access'
        ? 'Full access enabled for this HHR run. File and command tools will run without approval until HHR exits.'
        : `Permissions set to ${selected.label}; file and command tools will ask before running.` });
      render();
      return;
    }
    if (view === 'skills') {
      const skill = skills.listSkills()[skillSelection];
      view = 'home';
      if (skill) input.setValue(`$${skill.name} `);
      render();
      return;
    }
    if (view === 'sessions') {
      const session = tabs.sessions[sessionSelection];
      if (session) {
        saveActiveSession();
        tabs.switch(session.id);
        chat.messages = sessionMessages.get(session.id) || [];
        sessionStartedAt = sessionTimes.get(session.id) || new Date();
        chatScroll = 0;
        lastRenderedTranscriptLines = 0;
        lastRenderedTranscriptWidth = 0;
        lastRenderedTranscriptViewport = 0;
        lastTranscriptStart = 0;
      }
      view = 'home';
      render();
      return;
    }
    if (view === 'rename') {
      if (t && tabs.renameSession(tabs.activeId, t)) {
        chat.add({ role: 'system', text: `Session renamed to “${t}”.` });
      }
      view = 'home';
      render();
      return;
    }
    if (isRunning) {
      if (t) {
        const command = /^(?:\/|:)/.test(t) || ['help', 'update', 'upgrade', 'quit', 'exit'].includes(t.toLowerCase());
        pendingInputs.push({ type: command ? 'command' : 'text', text: t });
      }
      render();
      return;
    }
    if (!t) return;
    if (t === 'quit' || t === 'exit') { shutdown(0); }
    if (t === 'update' || t === 'upgrade') { executeCommand('/update'); return; }
    if (t === 'help' || t === '?') { executeCommand('/help'); return; }
    if (!/[\r\n]/.test(t) && /^(?:\/|:)/.test(t)) {
      if (t.startsWith('/') && !/\s/.test(t)) {
        const matches = filteredCommands(t);
        const selected = matches[inlineSelection] || matches[0];
        executeCommand(selected ? selected[0] : t);
      } else {
        executeCommand(t);
      }
      return;
    }

    requestUserText(t);
  });
  if (process.stdout.isTTY) {
    cursorBlinkTimer = setInterval(() => {
      if (shuttingDown || view !== 'home' || isRunning) return;
      cursorBlinkOn = !cursorBlinkOn;
      render();
    }, 530);
    if (cursorBlinkTimer && typeof cursorBlinkTimer.unref === 'function') cursorBlinkTimer.unref();
  }
  whatsNewVersion = readWhatsNew();
  if (whatsNewVersion && view !== 'session-limit') view = 'whats-new';
  // First-run onboarding (T15 wiring): show it immediately when the module is
  // already on disk, otherwise poll for up to 6 minutes while T15 lands. It
  // only ever takes over a pristine home view, never update/whats-new flows.
  startOnboardingPoll();
  maybeShowOnboarding();
  render();
  setImmediate(async () => {
    loadModelCatalog(selectedProvider);
    try {
      const [remote, manifestCheck] = await Promise.all([
        update.checkUpdate(VERSION).catch(() => null),
        cliUpdater.runCliUpdate({ checkOnly: true, quiet: true }).catch(() => null),
      ]);
      const hasStrictRemote = Boolean(remote && remote.available && !remote.refresh && remote.version !== preferences.skippedVersion);
      const hasManifest = Boolean(manifestCheck && manifestCheck.updateAvailable && manifestCheck.commitHash !== preferences.skippedCommit);
      if (!hasStrictRemote && !hasManifest) return;
      if (hasStrictRemote) updateInfo = remote;
      if (!whatsNewVersion && view === 'home' && !isRunning && chat.messages.length === 0 && !input.value) {
        openUpdateModal({
          nextVersion: (hasStrictRemote && remote.version) || (manifestCheck && manifestCheck.version) || VERSION,
          commitHash: (manifestCheck && manifestCheck.commitHash) || '',
          delta: manifestCheck && manifestCheck.delta ? manifestCheck.delta : null,
        });
      }
    } catch (_) {}
  });
}

function start() { main().catch((e) => { restoreTerminal(); console.error(e); shutdown(1); }); }

module.exports = { start, main, isStrictApprovalRequired, autoSessionTitle, toolCardTitle, prepareTtyForRelaunch };
module.exports.default = { start };
if (require.main === module) start();
