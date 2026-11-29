'use strict';

// deterministic model tier router + domain complexity profiler + session failure-fatigue escalations
// DO NOT change TIERS strings or suggestTier()/explainTier() contracts or agent.js routing breaks
const TIERS = Object.freeze({
  base: 'DXN1-base',
  pro: 'DXN1-pro',
  ultra: 'DXN1-ultra',
  max: 'DXN1-MAX',
});

const TIER_LADDER = [TIERS.base, TIERS.pro, TIERS.ultra, TIERS.max];
const LENGTH_THRESHOLD = 400;

// original core signals kept intact so existing scoreQuestion() & tierForScore() callers behave identically
const SIGNALS = Object.freeze([
  { key: 'multi-file', score: 2, pattern: /\brefactor\w*\b|\bacross\b|\ball\s+files\b/i },
  { key: 'test', score: 1, pattern: /\btests?\b|\btesting\b|\bverify\b|\bverif(?:ies|ied|ying|ication)\b/i },
  { key: 'architecture', score: 2, pattern: /\bdesign(?:s|ed|ing)?\b|\barchitect(?:ure|ures|ural|s)?\b|\bmigrat(?:e|es|ed|ing|ion|ions)\b/i },
]);

const EXPLICIT_PATTERNS = Object.freeze([
  /\bDXN1[-_ ]?(base|pro|ultra|max)\b/i,
  /\b(base|pro|ultra|max)[ -]?(?:tier|model)\b/i,
  /\b(?:tier|model)\s*[:=]\s*(base|pro|ultra|max)\b/i,
]);

// deeper domain & risk weights used by profileRequestComplexity() and adaptive policy routing
const DOMAIN_SIGNAL_TABLE = [
  { key: 'concurrency', weight: 3, re: /\b(?:race\s+condition|deadlock|mutex|atomic|async|promise\.all|worker_threads|stream|tty|raw\s*mode|backpressure)\b/i },
  { key: 'compiler-ast', weight: 3, re: /\b(?:ast|parser|lexer|tokenizer|bytecode|vm|compiler|state\s+machine|grammar|lsp|json-rpc)\b/i },
  { key: 'security-auth', weight: 3, re: /\b(?:auth|oauth|jwt|csrf|xss|sql\s*injection|sanitize|redact|encrypt|hmac|permission|sandbox)\b/i },
  { key: 'database-tx', weight: 2, re: /\b(?:schema|migration|rollback|transaction|atomic|deadlock|index|sql|checkpoint)\b/i },
  { key: 'perf-memory', weight: 2, re: /\b(?:latency|memory\s*leak|o\(n\^2\)|profiling|throttle|debounce|coalesce|fps|60fps|flicker)\b/i },
  { key: 'debug-crash', weight: 2, re: /\b(?:segfault|stack\s*trace|typeerror|referenceerror|econnrefused|enoent|freeze|hang|crash|regression)\b/i },
  { key: 'ui-tui', weight: 1, re: /\b(?:modal|overlay|sidebar|scroll|ansi|viewport|click|hit-box|clip|wrap|diff)\b/i },
  { key: 'trivial-doc', weight: -2, re: /\b(?:typo|readme|comment|rename\s+var|format|whitespace|hello|what\s+is)\b/i },
];

// common file extension / path hints inside prompt text — signals cross-stack vs single-file scope
const FILE_REF_RE = /(?:^|[\s(`'"])([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.(?:js|ts|tsx|jsx|py|rs|go|c|cpp|h|json|sh|css|html|md))(?=$|[\s)`'",:;])/g;

function mentionedTier(question) {
  const text = String(question || '');
  for (const pattern of EXPLICIT_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      const tier = TIERS[String(match[1] || '').toLowerCase()];
      if (tier) return tier;
    }
  }
  return null;
}

function scoreQuestion(question) {
  const text = String(question || '');
  const signals = {
    length: text.length > LENGTH_THRESHOLD,
    'multi-file': false,
    test: false,
    architecture: false,
  };
  let score = signals.length ? 1 : 0;
  for (const signal of SIGNALS) {
    if (signal.pattern.test(text)) {
      signals[signal.key] = true;
      score += signal.score;
    }
  }
  return { score, signals };
}

function tierForScore(score) {
  const value = Number(score);
  if (!Number.isFinite(value) || value <= 1) return TIERS.base;
  if (value <= 3) return TIERS.pro;
  if (value <= 5) return TIERS.ultra;
  return TIERS.max;
}

function explainTier(question) {
  const explicit = mentionedTier(question);
  if (explicit) {
    return { tier: explicit, score: null, signals: null, reason: `explicit tier mention: ${explicit}` };
  }
  const { score, signals } = scoreQuestion(question);
  const active = Object.keys(signals).filter((key) => signals[key]);
  return {
    tier: tierForScore(score),
    score,
    signals,
    reason: `complexity score ${score}${active.length ? ` (${active.join(', ')})` : ''}`,
  };
}

function suggestTier(question, opts) {
  const requested = opts && typeof opts === 'object' ? String(opts.tier || '') : '';
  if (Object.values(TIERS).includes(requested)) return requested;
  return explainTier(question).tier;
}

// deep structural scanner counting pasted code fences, stack frames, mentioned file paths, and numbered steps
function analyzePromptStructure(question) {
  const text = String(question == null ? '' : question);
  const lines = text.split(/\r?\n/);
  let codeFenceBlocks = 0;
  let codeLines = 0;
  let inFence = false;
  let stackFrames = 0;
  let numberedSteps = 0;
  let questionMarks = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed.startsWith('```')) {
      if (!inFence) codeFenceBlocks += 1;
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      codeLines += 1;
      continue;
    }
    if (/^\s*at\s+.+\(.+:\d+:\d+\)/.test(raw) || /^\s*File\s+"[^"]+",\s+line\s+\d+/.test(raw)) {
      stackFrames += 1;
    }
    if (/^\s*(?:\d+[.)]|[-*])\s+\S/.test(raw)) {
      numberedSteps += 1;
    }
    for (let c = 0; c < raw.length; c++) {
      if (raw[c] === '?') questionMarks += 1;
    }
  }

  const fileRefs = [];
  const seenFiles = new Set();
  FILE_REF_RE.lastIndex = 0;
  let match;
  while ((match = FILE_REF_RE.exec(text)) !== null) {
    const p = match[1];
    if (p && !seenFiles.has(p)) {
      seenFiles.add(p);
      fileRefs.push(p);
    }
  }

  return {
    chars: text.length,
    lineCount: lines.length,
    codeFenceBlocks,
    codeLines,
    stackFrames,
    numberedSteps,
    questionMarks,
    referencedFiles: fileRefs,
  };
}

// full domain + structural + session-fatigue router computing a detailed escalation breakdown
function profileRequestComplexity(question, context = {}) {
  const text = String(question == null ? '' : question);
  const explicit = mentionedTier(text);
  const baseExplain = scoreQuestion(text);
  const struct = analyzePromptStructure(text);
  const matchedDomains = [];
  let domainDelta = 0;

  for (let i = 0; i < DOMAIN_SIGNAL_TABLE.length; i++) {
    const item = DOMAIN_SIGNAL_TABLE[i];
    if (item.re.test(text)) {
      matchedDomains.push({ key: item.key, weight: item.weight });
      domainDelta += item.weight;
    }
  }

  let structuralDelta = 0;
  if (struct.referencedFiles.length >= 3) structuralDelta += 2;
  else if (struct.referencedFiles.length === 2) structuralDelta += 1;
  if (struct.stackFrames >= 2) structuralDelta += 1;
  if (struct.numberedSteps >= 3) structuralDelta += 1;
  if (struct.codeLines >= 40) structuralDelta += 1;

  // failure fatigue: recent verification/tool failures push one tier higher so weak models don't loop forever
  const recentFailures = Math.max(0, Math.floor(Number(context.recentFailures) || 0));
  const repairRounds = Math.max(0, Math.floor(Number(context.repairRounds) || 0));
  const fatigueDelta = Math.min(3, recentFailures + repairRounds);

  const totalScore = baseExplain.score + domainDelta + structuralDelta + fatigueDelta;
  let recommendedTier = explicit || tierForScore(totalScore);

  // quota guard: step down cleanly when top tier quota is exhausted unless explicit pin exists
  const exhausted = context && Array.isArray(context.exhaustedTiers) ? new Set(context.exhaustedTiers) : new Set();
  let downgradedFrom = null;
  if (!explicit && exhausted.has(recommendedTier)) {
    const startIdx = TIER_LADDER.indexOf(recommendedTier);
    for (let i = startIdx - 1; i >= 0; i--) {
      if (!exhausted.has(TIER_LADDER[i])) {
        downgradedFrom = recommendedTier;
        recommendedTier = TIER_LADDER[i];
        break;
      }
    }
  }

  return {
    tier: recommendedTier,
    explicit: Boolean(explicit),
    totalScore,
    baseScore: baseExplain.score,
    domainDelta,
    structuralDelta,
    fatigueDelta,
    downgradedFrom,
    matchedDomains,
    structure: struct,
  };
}

// stateful rolling routing policy tracking real turn outcomes + latency per tier to calibrate future routing
class RoutingPolicyEngine {
  constructor(options = {}) {
    this.statsByTier = new Map();
    for (let i = 0; i < TIER_LADDER.length; i++) {
      this.statsByTier.set(TIER_LADDER[i], {
        tier: TIER_LADDER[i],
        requests: 0,
        successes: 0,
        failures: 0,
        avgLatencyMs: 0,
        cooldownUntil: 0,
      });
    }
    this.history = [];
    this.maxHistory = Math.max(10, Math.floor(Number(options.maxHistory) || 100));
    this.cooldownMs = Math.max(1000, Math.floor(Number(options.cooldownMs) || 30000));
  }

  recordOutcome(tier, ok, latencyMs = 0, nowMs = Date.now()) {
    const key = Object.values(TIERS).includes(tier) ? tier : TIERS.base;
    const entry = this.statsByTier.get(key);
    if (!entry) return null;
    entry.requests += 1;
    if (ok) {
      entry.successes += 1;
      entry.cooldownUntil = 0;
    } else {
      entry.failures += 1;
      // trip brief cooldown after 2+ consecutive poor failure ratio so broken routes rotate automatically
      const failRatio = entry.failures / Math.max(1, entry.requests);
      if (entry.failures >= 2 && failRatio >= 0.5) {
        entry.cooldownUntil = nowMs + this.cooldownMs;
      }
    }
    if (Number.isFinite(Number(latencyMs)) && Number(latencyMs) > 0) {
      entry.avgLatencyMs = entry.requests === 1
        ? Math.round(Number(latencyMs))
        : Math.round(entry.avgLatencyMs * 0.7 + Number(latencyMs) * 0.3);
    }
    this.history.push({ ts: nowMs, tier: key, ok: Boolean(ok), latencyMs: Math.round(Number(latencyMs) || 0) });
    if (this.history.length > this.maxHistory) this.history.shift();
    return { ...entry };
  }

  // filters out tiers currently cooling down and chooses the best calibrated tier for this question
  route(question, context = {}, nowMs = Date.now()) {
    const cooling = [];
    for (const [tier, st] of this.statsByTier.entries()) {
      if (st.cooldownUntil > nowMs) cooling.push(tier);
    }
    const baseExhausted = Array.isArray(context.exhaustedTiers) ? context.exhaustedTiers : [];
    const mergedExhausted = Array.from(new Set(baseExhausted.concat(cooling)));
    const verdict = profileRequestComplexity(question, { ...context, exhaustedTiers: mergedExhausted });

    // if history shows 2+ recent consecutive failures on base/pro, auto-bump one rung when not explicitly pinned
    if (!verdict.explicit && this.history.length >= 2) {
      const tail = this.history.slice(-2);
      if (tail.every((h) => !h.ok && h.tier === verdict.tier)) {
        const idx = TIER_LADDER.indexOf(verdict.tier);
        if (idx >= 0 && idx + 1 < TIER_LADDER.length) {
          const bumped = TIER_LADDER[idx + 1];
          if (!mergedExhausted.includes(bumped)) {
            verdict.escalatedFrom = verdict.tier;
            verdict.tier = bumped;
          }
        }
      }
    }
    return verdict;
  }

  summarySnapshot() {
    const tiers = [];
    for (const st of this.statsByTier.values()) tiers.push({ ...st });
    return { totalDecisions: this.history.length, tiers };
  }
}

// comparative scorer used by tests & /doctor to inspect tier separation across sample questions
function compareQuestionTiers(questions) {
  const list = Array.isArray(questions) ? questions : [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const q = String(list[i] || '');
    const prof = profileRequestComplexity(q);
    out.push({
      questionPreview: q.slice(0, 60),
      tier: prof.tier,
      totalScore: prof.totalScore,
      domains: prof.matchedDomains.map((d) => d.key),
    });
  }
  return out;
}

// capability metadata per HHR tier (tool-calling reliability, context headroom, expected speed, thinking support)
const MODEL_CAPABILITY_MATRIX = {
  [TIERS.base]: {
    tier: TIERS.base,
    rank: 0,
    contextWindow: 65536,
    supportsTools: true,
    supportsReasoning: false,
    expectedTokensPerSec: 140,
    recommendedMaxRounds: 12,
    strengths: ['quick-edits', 'typo-fixes', 'simple-cli', 'qa'],
  },
  [TIERS.pro]: {
    tier: TIERS.pro,
    rank: 1,
    contextWindow: 128000,
    supportsTools: true,
    supportsReasoning: true,
    expectedTokensPerSec: 95,
    recommendedMaxRounds: 24,
    strengths: ['feature-work', 'debugging', 'unit-tests', 'single-module-refactor'],
  },
  [TIERS.ultra]: {
    tier: TIERS.ultra,
    rank: 2,
    contextWindow: 200000,
    supportsTools: true,
    supportsReasoning: true,
    expectedTokensPerSec: 65,
    recommendedMaxRounds: 40,
    strengths: ['multi-file-refactor', 'concurrency', 'compiler-ast', 'security-audit'],
  },
  [TIERS.max]: {
    tier: TIERS.max,
    rank: 3,
    contextWindow: 256000,
    supportsTools: true,
    supportsReasoning: true,
    expectedTokensPerSec: 45,
    recommendedMaxRounds: 60,
    strengths: ['architecture', 'migration', 'complex-repair-ladder', 'deep-diagnosis'],
  },
};

// fine-grained engineering intent patterns to distinguish hotfixes, greenfield, migration, audit, perf, and docs
const INTENT_TAXONOMY_RULES = [
  { intent: 'debugging', scoreWeight: 2, keywords: /\b(?:fix|fixes|fixed|debug|debugging|bug|bugs|broken|crash|error|fail|failing|exception|trace|regression|glitch|hang|freeze|race)\b/i },
  { intent: 'refactoring', scoreWeight: 2, keywords: /\b(?:refactor|cleanup|clean\s+up|extract|split|dedup|simplify|decouple|reorganize)\b/i },
  { intent: 'architecture', scoreWeight: 3, keywords: /\b(?:architect|design|system|pipeline|state\s+machine|protocol|orchestrat|scheduler|compiler)\b/i },
  { intent: 'migration', scoreWeight: 3, keywords: /\b(?:migrate|migration|upgrade|port|rewrite|convert|deprecate|backward\s*compat)\b/i },
  { intent: 'security-audit', scoreWeight: 3, keywords: /\b(?:security|audit|vulnerability|xss|sqli|csrf|auth|token|secret|redact|sandbox|bypass)\b/i },
  { intent: 'performance', scoreWeight: 2, keywords: /\b(?:perf|performance|slow|lag|fps|latency|optimize|cache|memory\s+leak|throttle|debounce|batch)\b/i },
  { intent: 'testing', scoreWeight: 1, keywords: /\b(?:tests?|testing|specs?|assert|coverage|verify|lint|smoke|e2e|regression\s+test)\b/i },
  { intent: 'greenfield', scoreWeight: 2, keywords: /\b(?:build|create|implement|add\s+new|scaffold|feature|modal|overlay|command)\b/i },
  { intent: 'documentation', scoreWeight: -1, keywords: /\b(?:doc|docs|readme|comment|explain|what\s+does|summarize|describe)\b/i },
];

// computes multi-label intent vector + dominant intent + confidence margin for finer routing
function classifyEngineeringIntent(question) {
  const text = String(question == null ? '' : question);
  const scores = {};
  const matched = [];

  for (let i = 0; i < INTENT_TAXONOMY_RULES.length; i++) {
    const rule = INTENT_TAXONOMY_RULES[i];
    const globalRe = new RegExp(rule.keywords.source, 'gi');
    const hits = text.match(globalRe) || [];
    if (hits.length > 0) {
      const val = hits.length + Math.max(0, rule.scoreWeight);
      scores[rule.intent] = val;
      matched.push({ intent: rule.intent, hits: hits.length, weight: val });
    }
  }

  matched.sort((a, b) => b.weight - a.weight);
  const primary = matched[0] ? matched[0].intent : 'general';
  const secondary = matched[1] ? matched[1].intent : null;
  const topW = matched[0] ? matched[0].weight : 0;
  const secondW = matched[1] ? matched[1].weight : 0;
  const confidence = topW > 0 ? Number(Math.min(1, (topW - secondW * 0.4) / (topW + 2)).toFixed(2)) : 0.25;

  return { primary, secondary, confidence, matched, scores };
}

// predicts budget requirements (estimated tool rounds, context tokens, timeout ms, verification risk) before dispatching turn
function estimateExecutionBudget(question, context = {}) {
  const profile = profileRequestComplexity(question, context);
  const intent = classifyEngineeringIntent(question);
  const caps = MODEL_CAPABILITY_MATRIX[profile.tier] || MODEL_CAPABILITY_MATRIX[TIERS.base];
  const fileCount = Math.max(1, profile.structure.referencedFiles.length);
  const stepCount = Math.max(1, profile.structure.numberedSteps);

  const estimatedToolRounds = Math.min(
    caps.recommendedMaxRounds,
    Math.max(2, Math.round(2 + fileCount * 1.8 + stepCount * 1.4 + Math.max(0, profile.domainDelta) * 0.9))
  );
  const estimatedPromptTokens = Math.min(
    caps.contextWindow,
    Math.round(1400 + (profile.structure.chars / 3.6) + (fileCount * 1800))
  );
  const timeoutBudgetMs = Math.min(900000, Math.max(30000, estimatedToolRounds * 12000));
  const needsVerificationGate = ['debugging', 'refactoring', 'architecture', 'migration', 'security-audit', 'performance', 'greenfield'].includes(intent.primary);

  return {
    tier: profile.tier,
    intent: intent.primary,
    intentConfidence: intent.confidence,
    totalScore: profile.totalScore,
    estimatedToolRounds,
    estimatedPromptTokens,
    timeoutBudgetMs,
    needsVerificationGate,
    capabilities: caps,
  };
}

// resolves ordered fallback chain when primary tier is unavailable, rate-limited, or lacks a needed capability
function resolveFallbackLadder(preferredTier, constraints = {}) {
  const requireTools = constraints.requireTools !== false;
  const requireReasoning = Boolean(constraints.requireReasoning);
  const minContext = Math.max(0, Math.floor(Number(constraints.minContextWindow) || 0));
  const exhausted = new Set(Array.isArray(constraints.exhaustedTiers) ? constraints.exhaustedTiers : []);

  const candidates = [];
  for (let i = 0; i < TIER_LADDER.length; i++) {
    const t = TIER_LADDER[i];
    const caps = MODEL_CAPABILITY_MATRIX[t];
    if (!caps || exhausted.has(t)) continue;
    if (requireTools && !caps.supportsTools) continue;
    if (requireReasoning && !caps.supportsReasoning) continue;
    if (minContext > 0 && caps.contextWindow < minContext) continue;
    candidates.push(t);
  }
  if (!candidates.length) return [];

  // place preferredTier first if eligible, then closest higher tier first, then lower tiers
  const prefCaps = MODEL_CAPABILITY_MATRIX[preferredTier];
  const prefRank = prefCaps ? prefCaps.rank : 0;
  candidates.sort((a, b) => {
    if (a === preferredTier) return -1;
    if (b === preferredTier) return 1;
    const ra = MODEL_CAPABILITY_MATRIX[a].rank;
    const rb = MODEL_CAPABILITY_MATRIX[b].rank;
    const aUp = ra >= prefRank;
    const bUp = rb >= prefRank;
    if (aUp !== bUp) return aUp ? -1 : 1;
    return Math.abs(ra - prefRank) - Math.abs(rb - prefRank);
  });
  return candidates;
}

// formats one-line telemetry badge for debug /status or agent route step events
function formatRoutingTelemetry(verdict) {
  const v = verdict && typeof verdict === 'object' ? verdict : {};
  const tier = v.tier || TIERS.base;
  const bits = [`tier=${tier}`];
  if (v.totalScore != null) bits.push(`score=${v.totalScore}`);
  if (v.intent) bits.push(`intent=${v.intent}`);
  if (v.escalatedFrom) bits.push(`escalated-from=${v.escalatedFrom}`);
  if (v.downgradedFrom) bits.push(`downgraded-from=${v.downgradedFrom}`);
  return bits.join(' · ');
}

// advises context-window compaction & history retention limits dynamically per selected tier
function adviseContextWindowBudget(selectedTier, stats = {}) {
  const caps = MODEL_CAPABILITY_MATRIX[selectedTier] || MODEL_CAPABILITY_MATRIX[TIERS.base];
  const usedTokens = Math.max(0, Math.floor(Number(stats.usedTokens) || 0));
  const attachedTokens = Math.max(0, Math.floor(Number(stats.attachedTokens) || 0));
  const historyMessages = Math.max(0, Math.floor(Number(stats.historyMessages) || 0));
  const totalProjected = usedTokens + attachedTokens;
  const utilization = caps.contextWindow > 0 ? totalProjected / caps.contextWindow : 0;

  let action = 'keep';
  if (utilization >= 0.85) action = 'summarize-compact';
  else if (utilization >= 0.65) action = 'clear-old-tool-results';
  else if (historyMessages >= 40) action = 'trim-tail';

  const nextBigger = utilization >= 0.85
    ? resolveFallbackLadder(TIER_LADDER[Math.min(TIER_LADDER.length - 1, caps.rank + 1)], { minContextWindow: totalProjected })[0] || null
    : null;

  return {
    tier: caps.tier,
    contextWindow: caps.contextWindow,
    totalProjected,
    utilizationPct: Number((utilization * 100).toFixed(1)),
    action,
    suggestedHigherContextTier: nextBigger,
    safeHistoryKeep: action === 'summarize-compact' ? 6 : action === 'clear-old-tool-results' ? 14 : historyMessages,
  };
}

// golden calibration fixtures validating routing separation across trivial, mid, hard, and explicit overrides
const CALIBRATION_CASES = [
  { label: 'trivial-typo', question: 'fix typo in readme', expectedMinRank: 0, expectedMaxRank: 1 },
  { label: 'unit-test-add', question: 'add unit tests and verify assertions for parser.js', expectedMinRank: 0, expectedMaxRank: 2 },
  { label: 'multi-file-refactor', question: 'refactor state sync across src/app.js and src/chat.js and src/ui/sidebar.js and verify tests', expectedMinRank: 2, expectedMaxRank: 3 },
  { label: 'compiler-architecture', question: 'architect a bytecode VM compiler, LSP JSON-RPC multiplexer, AST repair pipeline, and transaction rollback across all files', expectedMinRank: 2, expectedMaxRank: 3 },
  { label: 'explicit-ultra', question: 'use DXN1-ultra tier for this quick check', expectedExact: TIERS.ultra },
  { label: 'explicit-base', question: 'tier: base please inspect hello world', expectedExact: TIERS.base },
];

function evaluateRoutingCalibration() {
  const results = [];
  let passed = 0;
  for (let i = 0; i < CALIBRATION_CASES.length; i++) {
    const c = CALIBRATION_CASES[i];
    const prof = profileRequestComplexity(c.question);
    const caps = MODEL_CAPABILITY_MATRIX[prof.tier] || MODEL_CAPABILITY_MATRIX[TIERS.base];
    const ok = c.expectedExact
      ? prof.tier === c.expectedExact
      : (caps.rank >= c.expectedMinRank && caps.rank <= c.expectedMaxRank);
    if (ok) passed += 1;
    results.push({ label: c.label, tier: prof.tier, score: prof.totalScore, ok });
  }
  return {
    ok: passed === CALIBRATION_CASES.length,
    passed,
    total: CALIBRATION_CASES.length,
    results,
  };
}

// top-level orchestrated decision combining PolicyEngine + Complexity + Budget + ContextPressure + FallbackLadder
class AdaptiveTurnRouter {
  constructor(options = {}) {
    this.policy = options.policy instanceof RoutingPolicyEngine ? options.policy : new RoutingPolicyEngine(options);
    this.auditLog = [];
    this.maxAudit = Math.max(20, Math.floor(Number(options.maxAudit) || 200));
  }

  planTurnRoute(question, context = {}, nowMs = Date.now()) {
    const decision = this.policy.route(question, context, nowMs);
    const budget = estimateExecutionBudget(question, context);
    const pressure = adviseContextWindowBudget(decision.tier, context.contextStats || {});
    const ladder = resolveFallbackLadder(decision.tier, {
      requireTools: context.requireTools !== false,
      requireReasoning: budget.totalScore >= 3 || context.requireReasoning === true,
      minContextWindow: Number(context.minContextWindow) || 0,
      exhaustedTiers: context.exhaustedTiers || [],
    });

    const chosenTier = ladder[0] || decision.tier;
    const record = {
      ts: nowMs,
      tier: chosenTier,
      primaryRecommended: decision.tier,
      ladder,
      budget,
      pressure,
      telemetry: formatRoutingTelemetry({ ...decision, ...budget, tier: chosenTier }),
    };
    this.auditLog.push(record);
    if (this.auditLog.length > this.maxAudit) this.auditLog.shift();
    return record;
  }

  recordTurnResult(tier, ok, latencyMs = 0, nowMs = Date.now()) {
    return this.policy.recordOutcome(tier, ok, latencyMs, nowMs);
  }

  getAuditSummary() {
    const byTier = {};
    for (let i = 0; i < this.auditLog.length; i++) {
      const t = this.auditLog[i].tier;
      byTier[t] = (byTier[t] || 0) + 1;
    }
    return {
      routedTurns: this.auditLog.length,
      tierDistribution: byTier,
      policyStats: this.policy.summarySnapshot(),
      recent: this.auditLog.slice(-5),
    };
  }
}

// tracks multi-turn trajectory across conversation turns to spot scope creep or stuck retry spirals early
class MultiTurnTrajectoryAnalyzer {
  constructor(maxTurns = 48) {
    this.maxTurns = Math.max(8, Math.floor(Number(maxTurns) || 48));
    this.turns = [];
  }

  recordTurn(entry = {}) {
    const question = String(entry.question || '');
    const prof = profileRequestComplexity(question, entry.context || {});
    const intent = classifyEngineeringIntent(question);
    const snapshot = {
      index: this.turns.length + 1,
      ts: Number(entry.ts) || Date.now(),
      tier: entry.actualTier || prof.tier,
      recommendedTier: prof.tier,
      score: prof.totalScore,
      intent: intent.primary,
      verified: entry.verified !== false,
      toolRounds: Math.max(0, Math.floor(Number(entry.toolRounds) || 0)),
      latencyMs: Math.max(0, Math.floor(Number(entry.latencyMs) || 0)),
    };
    this.turns.push(snapshot);
    if (this.turns.length > this.maxTurns) this.turns.shift();
    return snapshot;
  }

  detectTrends() {
    if (!this.turns.length) {
      return { trend: 'idle', scopeCreep: false, repeatFailures: 0, recommendedFloor: TIERS.base };
    }
    let repeatFailures = 0;
    for (let i = this.turns.length - 1; i >= 0; i--) {
      if (!this.turns[i].verified) repeatFailures += 1;
      else break;
    }
    let risingScore = false;
    if (this.turns.length >= 3) {
      const a = this.turns[this.turns.length - 3].score;
      const b = this.turns[this.turns.length - 2].score;
      const c = this.turns[this.turns.length - 1].score;
      if (a <= b && b <= c && c - a >= 2) risingScore = true;
    }
    let recommendedFloor = TIERS.base;
    if (repeatFailures >= 2 || risingScore) recommendedFloor = TIERS.pro;
    if (repeatFailures >= 3) recommendedFloor = TIERS.ultra;
    return {
      trend: repeatFailures >= 2 ? 'escalating-failures' : risingScore ? 'rising-complexity' : 'steady',
      scopeCreep: risingScore,
      repeatFailures,
      recommendedFloor,
    };
  }
}

// quantitative speed-vs-capability tradeoff estimator across all four HHR tiers
function computeTierTradeoffTable(question, context = {}) {
  const budget = estimateExecutionBudget(question, context);
  const rows = [];
  for (let i = 0; i < TIER_LADDER.length; i++) {
    const tier = TIER_LADDER[i];
    const caps = MODEL_CAPABILITY_MATRIX[tier];
    const estGenTokens = budget.estimatedToolRounds * 420;
    const estSeconds = Number((estGenTokens / Math.max(10, caps.expectedTokensPerSec)).toFixed(1));
    const headRoom = caps.contextWindow - budget.estimatedPromptTokens;
    const suitable = headRoom >= 8000 && (!budget.needsVerificationGate || caps.rank >= 0);
    rows.push({
      tier,
      rank: caps.rank,
      contextWindow: caps.contextWindow,
      headroomTokens: headRoom,
      estimatedSeconds: estSeconds,
      supportsReasoning: caps.supportsReasoning,
      suitable,
      selected: tier === budget.tier,
    });
  }
  return {
    selectedTier: budget.tier,
    intent: budget.intent,
    estimatedToolRounds: budget.estimatedToolRounds,
    rows,
  };
}

// formats multi-line routing & budget breakdown suitable for /doctor diagnostics or trace logging
function formatDetailedRoutingReport(question, context = {}) {
  const profile = profileRequestComplexity(question, context);
  const intent = classifyEngineeringIntent(question);
  const budget = estimateExecutionBudget(question, context);
  const tradeoff = computeTierTradeoffTable(question, context);
  const lines = [
    `Autosel Route: ${profile.tier} (score=${profile.totalScore}, explicit=${profile.explicit})`,
    `Intent: ${intent.primary} (confidence=${intent.confidence}${intent.secondary ? `, secondary=${intent.secondary}` : ''})`,
    `Breakdown: base=${profile.baseScore} + domain=${profile.domainDelta} + struct=${profile.structuralDelta} + fatigue=${profile.fatigueDelta}`,
    `Domains: ${profile.matchedDomains.map((d) => `${d.key}(${d.weight > 0 ? '+' : ''}${d.weight})`).join(', ') || 'none'}`,
    `Structure: ${profile.structure.chars}c, ${profile.structure.lineCount}L, files=${profile.structure.referencedFiles.length}, stackFrames=${profile.structure.stackFrames}`,
    `Budget: ~${budget.estimatedToolRounds} rounds, ~${budget.estimatedPromptTokens} prompt tok, timeout=${Math.round(budget.timeoutBudgetMs / 1000)}s`,
    `Alternatives: ${tradeoff.rows.map((r) => `${r.tier}:${r.estimatedSeconds}s`).join(' | ')}`,
  ];
  return { profile, intent, budget, tradeoff, lines };
}

// computes per-language & tooling difficulty modifiers from mentioned files and shell commands inside prompt
const EXTENSION_COMPLEXITY_HINTS = {
  '.rs': { lang: 'rust', bonus: 2, note: 'borrow checker / lifetimes' },
  '.cpp': { lang: 'cpp', bonus: 2, note: 'manual memory / templates' },
  '.c': { lang: 'c', bonus: 2, note: 'pointers / UB safety' },
  '.ts': { lang: 'typescript', bonus: 1, note: 'type-level constraints' },
  '.tsx': { lang: 'typescript-react', bonus: 1, note: 'hooks + strict types' },
  '.py': { lang: 'python', bonus: 0, note: 'dynamic scripting' },
  '.js': { lang: 'javascript', bonus: 0, note: 'Node/browser runtime' },
  '.sql': { lang: 'sql', bonus: 1, note: 'relational migrations/queries' },
  '.sh': { lang: 'shell', bonus: 1, note: 'quoting & exit-code traps' },
  '.md': { lang: 'markdown', bonus: -1, note: 'documentation prose' },
};

// checks referenced file extensions & embedded error snippets to refine tier bonus deterministically
function inspectReferencedLanguageRisk(fileList) {
  const files = Array.isArray(fileList) ? fileList : [];
  const langs = [];
  const seen = new Set();
  let bonus = 0;

  for (let i = 0; i < files.length; i++) {
    const p = String(files[i] || '').toLowerCase();
    const dot = p.lastIndexOf('.');
    if (dot === -1) continue;
    const ext = p.slice(dot);
    const info = EXTENSION_COMPLEXITY_HINTS[ext];
    if (!info) continue;
    if (!seen.has(info.lang)) {
      seen.add(info.lang);
      langs.push(info.lang);
      bonus += info.bonus;
    }
  }
  return { langs, bonus: Math.max(-1, Math.min(3, bonus)) };
}

// detects conflicting user constraints (e.g. "be instant/fast" + "architect entire distributed engine") and explains tradeoff
function resolveSpeedVsDepthConflict(question, context = {}) {
  const text = String(question == null ? '' : question);
  const wantsSpeed = /\b(?:quick|fast|brief|short|instant|asap|tldr|tiny)\b/i.test(text);
  const prof = profileRequestComplexity(text, context);
  const langRisk = inspectReferencedLanguageRisk(prof.structure.referencedFiles);
  let effectiveTier = prof.tier;
  let resolution = 'balanced';

  if (wantsSpeed && !prof.explicit && prof.totalScore <= 3) {
    const idx = TIER_LADDER.indexOf(prof.tier);
    if (idx > 0) {
      effectiveTier = TIER_LADDER[idx - 1];
      resolution = 'speed-preferred-downgrade';
    }
  } else if (langRisk.bonus >= 2 && !prof.explicit) {
    const idx = TIER_LADDER.indexOf(prof.tier);
    if (idx >= 0 && idx + 1 < TIER_LADDER.length) {
      effectiveTier = TIER_LADDER[idx + 1];
      resolution = 'systems-language-upgrade';
    }
  }
  return {
    recommendedTier: effectiveTier,
    baselineTier: prof.tier,
    wantsSpeed,
    languageRisk: langRisk,
    resolution,
  };
}

// persists/loads serialized RoutingPolicyEngine telemetry cleanly without crashing on malformed JSON
function exportRouterPolicyState(router) {
  if (!router) return '{}';
  const summary = router instanceof AdaptiveTurnRouter
    ? router.getAuditSummary()
    : (router instanceof RoutingPolicyEngine ? router.summarySnapshot() : {});
  return JSON.stringify({ version: 1, savedAt: Date.now(), summary }, null, 2);
}

function importRouterPolicyState(rawJson) {
  const engine = new RoutingPolicyEngine();
  let parsed = null;
  try {
    parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
  } catch (_) {
    return { ok: false, engine };
  }
  const policyStats = parsed && parsed.summary && (parsed.summary.policyStats || parsed.summary);
  const tiers = policyStats && Array.isArray(policyStats.tiers) ? policyStats.tiers : [];
  for (let i = 0; i < tiers.length; i++) {
    const row = tiers[i];
    if (!row || !row.tier || !engine.statsByTier.has(row.tier)) continue;
    const dst = engine.statsByTier.get(row.tier);
    dst.requests = Math.max(0, Math.floor(Number(row.requests) || 0));
    dst.successes = Math.max(0, Math.floor(Number(row.successes) || 0));
    dst.failures = Math.max(0, Math.floor(Number(row.failures) || 0));
    dst.avgLatencyMs = Math.max(0, Math.floor(Number(row.avgLatencyMs) || 0));
  }
  return { ok: true, engine };
}

// sanity batch checking monotone complexity ordering across increasingly complex sample prompts
function verifyMonotonicTierOrdering() {
  const ladder = [
    suggestTier('hi'),
    suggestTier('add unit test verification and fix small error in parser.js'),
    suggestTier('refactor architecture across all files and design migration with verification'),
  ];
  const r0 = MODEL_CAPABILITY_MATRIX[ladder[0]].rank;
  const r1 = MODEL_CAPABILITY_MATRIX[ladder[1]].rank;
  const r2 = MODEL_CAPABILITY_MATRIX[ladder[2]].rank;
  return { ok: r0 <= r1 && r1 <= r2 && r2 > r0, ladder };
}

function runAutoselSelfCheck() {
  const simple = suggestTier('fix typo in README');
  const complex = profileRequestComplexity('Architect an async compiler AST + LSP JSON-RPC state machine with transaction rollback across src/app.js and src/agent.js and verify tests');
  const engine = new RoutingPolicyEngine();
  engine.recordOutcome(TIERS.base, false, 900, 1000);
  engine.recordOutcome(TIERS.base, false, 950, 1100);
  const routed = engine.route('simple edit', {}, 1200);
  const budget = estimateExecutionBudget('Debug async race condition in src/agent.js and src/tools.js and run tests');
  const ladder = resolveFallbackLadder(TIERS.pro, { requireReasoning: true, exhaustedTiers: [TIERS.pro] });
  const tel = formatRoutingTelemetry({ ...budget, ...routed });
  const cal = evaluateRoutingCalibration();
  const adaptive = new AdaptiveTurnRouter();
  const plan = adaptive.planTurnRoute('Refactor compiler lexer across src/indexer.js and src/ast-repair.js', { contextStats: { usedTokens: 58000, attachedTokens: 12000 } });
  const traj = new MultiTurnTrajectoryAnalyzer();
  traj.recordTurn({ question: 'fix typo', verified: false });
  traj.recordTurn({ question: 'refactor parser', verified: false });
  const trends = traj.detectTrends();
  const report = formatDetailedRoutingReport('Architect async LSP state machine across src/app.js and src/agent.js');
  const mono = verifyMonotonicTierOrdering();
  const speedDepth = resolveSpeedVsDepthConflict('quickly fix memory ownership bug in src/main.rs');
  const exported = exportRouterPolicyState(adaptive);
  const imported = importRouterPolicyState(exported);
  return {
    ok: simple === TIERS.base
      && (complex.tier === TIERS.ultra || complex.tier === TIERS.max)
      && Boolean(routed.tier)
      && budget.needsVerificationGate === true
      && ladder[0] === TIERS.ultra
      && tel.includes('tier=')
      && cal.ok === true
      && Boolean(plan.tier) && plan.ladder.length >= 1
      && trends.repeatFailures === 2 && report.lines.length >= 6
      && mono.ok === true
      && speedDepth.languageRisk.langs.includes('rust')
      && imported.ok === true,
    simple,
    complexTier: complex.tier,
    complexScore: complex.totalScore,
    ladder,
    calibration: `${cal.passed}/${cal.total}`,
  };
}

module.exports = {
  suggestTier,
  explainTier,
  scoreQuestion,
  tierForScore,
  mentionedTier,
  analyzePromptStructure,
  profileRequestComplexity,
  classifyEngineeringIntent,
  estimateExecutionBudget,
  resolveFallbackLadder,
  formatRoutingTelemetry,
  adviseContextWindowBudget,
  evaluateRoutingCalibration,
  computeTierTradeoffTable,
  formatDetailedRoutingReport,
  inspectReferencedLanguageRisk,
  resolveSpeedVsDepthConflict,
  exportRouterPolicyState,
  importRouterPolicyState,
  verifyMonotonicTierOrdering,
  RoutingPolicyEngine,
  AdaptiveTurnRouter,
  MultiTurnTrajectoryAnalyzer,
  compareQuestionTiers,
  runAutoselSelfCheck,
  TIERS,
  TIER_LADDER,
  MODEL_CAPABILITY_MATRIX,
  DOMAIN_SIGNAL_TABLE,
  INTENT_TAXONOMY_RULES,
  EXTENSION_COMPLEXITY_HINTS,
  CALIBRATION_CASES,
};