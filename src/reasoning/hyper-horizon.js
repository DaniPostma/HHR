'use strict';

// Hyper-Horizon Reasoning engine: cognitive complexity analysis, multi-horizon
// reasoning directives, provider thinking budgets, <think> tag stream splitting,
// and per-turn reasoning trace telemetry.

const VALID_THINKING_LEVELS = Object.freeze(['fast', 'balanced', 'deep', 'hyper']);

const THINKING_LEVELS = Object.freeze({
  fast: {
    id: 'fast',
    label: 'Fast',
    openaiReasoningEffort: 'low',
    anthropicBudgetTokens: 0,
    maxTokens: 4096,
    horizons: 1,
    allowCritique: false,
    summary: 'Low-latency response with single-pass sanity check',
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    openaiReasoningEffort: 'medium',
    anthropicBudgetTokens: 4096,
    maxTokens: 8192,
    horizons: 3,
    allowCritique: false,
    summary: 'Medium reasoning effort + edge-case & verification planning',
  },
  deep: {
    id: 'deep',
    label: 'Deep',
    openaiReasoningEffort: 'high',
    anthropicBudgetTokens: 16384,
    maxTokens: 32768,
    horizons: 4,
    allowCritique: true,
    summary: 'High reasoning effort + failure-tree & multi-alternative evaluation',
  },
  hyper: {
    id: 'hyper',
    label: 'Hyper-Horizon',
    openaiReasoningEffort: 'high',
    anthropicBudgetTokens: 32768,
    maxTokens: 65536,
    horizons: 6,
    allowCritique: true,
    summary: 'Maximum 6-horizon deliberation, edge-case adversarial check & high token headroom',
  },
});

const RISK_DOMAINS = [
  { id: 'security', re: /\b(?:auth|token|jwt|session|secret|password|sql|xss|csrf|inject|sandbox|permission|crypto|encrypt)\b/i, label: 'Security & trust boundaries' },
  { id: 'concurrency', re: /\b(?:async|await|promise|race|lock|mutex|stream|socket|worker|parallel|queue|deadlock|retry)\b/i, label: 'Concurrency & ordering' },
  { id: 'architecture', re: /\b(?:refactor|architect|migrate|schema|contract|interface|pipeline|scheduler|router|plugin|state)\b/i, label: 'System architecture & invariants' },
  { id: 'debugging', re: /\b(?:bug|crash|fail|broken|hang|freeze|leak|regression|exception|undefined|nan|corrupt|flaky)\b/i, label: 'Root-cause diagnosis' },
  { id: 'algorithms', re: /\b(?:graph|dag|tree|sort|search|parse|ast|complexity|optimize|cache|index|regex)\b/i, label: 'Algorithmic correctness & bounds' },
  { id: 'ui_design', re: /\b(?:tkinter|gui|ui|ux|visual|stunning|beautiful|polish|layout|theme|palette|canvas|dashboard|widget|animation|chart|app)\b/i, label: 'Visual hierarchy, layout & UX polish' },
  { id: 'greenfield', re: /\b(?:make|build|create|implement|design|from scratch|full|complete)\b/i, label: 'End-to-end architecture & completeness' },
];

let lastTurnTrace = null;

function normalizeThinkingLevel(value, fallback = 'hyper') {
  const clean = String(value || '').trim().toLowerCase();
  if (VALID_THINKING_LEVELS.includes(clean)) return clean;
  if (clean === 'max' || clean === 'ultra' || clean === 'extreme') return 'hyper';
  if (clean === 'high' || clean === 'thorough') return 'deep';
  if (clean === 'medium' || clean === 'med' || clean === 'standard') return 'balanced';
  if (clean === 'low' || clean === 'quick' || clean === 'off') return 'fast';
  return VALID_THINKING_LEVELS.includes(fallback) ? fallback : 'hyper';
}

function getThinkingSpec(level) {
  const norm = normalizeThinkingLevel(level);
  return THINKING_LEVELS[norm];
}

/**
 * Analyze a user prompt across risk & cognitive dimensions so HHR allocates appropriate horizons.
 * @param {string} question
 * @param {{mode?: string, historyLength?: number}} [opts]
 * @returns {{complexityScore: number, domains: Array<{id: string, label: string}>, recommendedHorizons: number, multiFileLikely: boolean, highStakes: boolean}}
 */
function analyzePromptHorizon(question, opts = {}) {
  const q = String(question || '').trim();
  const domains = [];
  for (const dom of RISK_DOMAINS) {
    if (dom.re.test(q)) domains.push({ id: dom.id, label: dom.label });
  }

  let complexityScore = 1;
  if (q.length > 120) complexityScore += 1;
  if (q.length > 350) complexityScore += 1;
  complexityScore += Math.min(4, domains.length);
  if (/\b(?:why|how|design|compare|every|all|across|end-to-end|10x|deep|careful)\b/i.test(q)) complexityScore += 1;
  if (opts.mode === 'architect' || opts.mode === 'review') complexityScore += 1;
  if (Number(opts.historyLength) >= 6) complexityScore += 1;

  const multiFileLikely = /\b(?:across|all files|codebase|architecture|refactor|wire|integrate|end-to-end|subsystem)\b/i.test(q) || domains.length >= 2;
  const highStakes = domains.some((d) => d.id === 'security' || d.id === 'concurrency') || complexityScore >= 5;
  const recommendedHorizons = Math.min(6, Math.max(2, complexityScore));

  return {
    complexityScore,
    domains,
    recommendedHorizons,
    multiFileLikely,
    highStakes,
  };
}

/**
 * Build the compact Hyper-Horizon Reasoning system directive injected into the turn.
 * Keeps instructions high-signal without bloating context.
 * @param {{level?: string, analysis?: object, mode?: string}} [options]
 * @returns {string}
 */
function buildHorizonSystemDirective(options = {}) {
  const level = normalizeThinkingLevel(options.level || 'hyper');
  if (level === 'fast') {
    return 'Reasoning policy (Fast): think concisely first, verify concrete files before claiming facts, and answer directly.';
  }

  const spec = getThinkingSpec(level);
  const analysis = options.analysis || analyzePromptHorizon('', { mode: options.mode });
  const domainLine = analysis.domains.length
    ? `Active risk surfaces detected: ${analysis.domains.map((d) => d.label).join('; ')}.`
    : 'Evaluate implicit invariants, failure modes, and side effects carefully.';

  const phases = [
    '1) Decode exact user goal, implicit assumptions, and possible typos (e.g. "/home/Downloads" when $HOME is "/home/<user>" -> resolve to "$HOME/Downloads" immediately) BEFORE calling any tool.',
    '2) Do NOT fire a 20-token stub thought just to probe a path. Spend deep, thorough internal reasoning upfront designing the complete architecture, visual layout/palette/motion (for UI/apps), data flow, and edge cases before your first write/bash call.',
    '3) Trace failure tree & edge cases: permission boundaries, ENOENT paths, null/empty inputs, async/order races, backward compatibility, and error recovery.',
    '4) Weigh at least two competing implementations internally; pick the cleanest, richest, most cohesive design.',
  ];
  if (spec.horizons >= 4) {
    phases.push('5) Batch minimal, high-signal read/diagnostic tool calls together; never extrapolate unread code or unverified test output.');
  }
  if (spec.horizons >= 5) {
    phases.push('6) Check cross-module ripple effects (callers, schemas, exports, tests, CLI UX) and run an adversarial pre-mortem before finalizing.');
  }

  return [
    `Hyper-Horizon Reasoning (${spec.label} · ${spec.horizons} horizons): DO DEEP, EXHAUSTIVE INTERNAL DELIBERATION before committing to tool mutations or emitting your final response.`,
    domainLine,
    ...phases,
    'Keep the final user-facing answer crisp and evidence-backed; do all sprawling exploration cleanly inside internal reasoning.',
  ].join(' ');
}

/**
 * Build a bounded post-draft self-critique refinement prompt for deep/hyper turns.
 * @param {{question: string, draftAnswer: string, analysis?: object}} params
 * @returns {string}
 */
function buildCritiquePrompt({ question, draftAnswer, analysis }) {
  const domText = analysis && analysis.domains && analysis.domains.length
    ? `Focus areas: ${analysis.domains.map((d) => d.label).join(', ')}. `
    : '';
  return [
    'INTERNAL HYPER-HORIZON ADVERSARIAL REVIEW (never mention this review framing to the user).',
    domText + 'Re-examine your draft response against the user request and observed workspace facts:',
    `- Original question: ${String(question || '').slice(0, 600)}`,
    `- Draft answer summary: ${String(draftAnswer || '').slice(0, 1200)}`,
    'Check for: (a) missed edge cases or logical gaps, (b) overstated or unverified file/test claims, (c) missing nuance that makes the answer genuinely 10x more accurate or actionable.',
    'If the draft is already optimal and verified, return it tightened cleanly; otherwise output the improved final response directly.',
  ].join('\n');
}

/**
 * Stateful streaming parser separating <think> / <thinking> / <reasoning> blocks from visible text,
 * even when tags split cleanly across SSE chunk boundaries.
 * @param {(delta: string) => void} onThinking
 * @param {(delta: string) => void} onText
 * @returns {{push: (chunk: string) => void, end: () => void}}
 */
function createThinkTagStreamParser(onThinking, onText) {
  const emitThink = typeof onThinking === 'function' ? onThinking : () => {};
  const emitText = typeof onText === 'function' ? onText : () => {};
  const OPEN_TAGS = ['<think>', '<thinking>', '<reasoning>'];
  const CLOSE_TAGS = ['</think>', '</thinking>', '</reasoning>'];

  let inThink = false;
  let activeCloseTag = '</think>';
  let buffer = '';

  const maxTailForPartialTag = (text, tags) => {
    const lower = text.toLowerCase();
    let keep = 0;
    for (const tag of tags) {
      for (let len = tag.length - 1; len >= 1; len -= 1) {
        if (lower.endsWith(tag.slice(0, len))) {
          if (len > keep) keep = len;
          break;
        }
      }
    }
    return keep;
  };

  const drain = (flushAll = false) => {
    while (buffer.length > 0) {
      const lower = buffer.toLowerCase();
      if (!inThink) {
        let earliestIdx = -1;
        let matchedOpen = '';
        for (let i = 0; i < OPEN_TAGS.length; i += 1) {
          const idx = lower.indexOf(OPEN_TAGS[i]);
          if (idx !== -1 && (earliestIdx === -1 || idx < earliestIdx)) {
            earliestIdx = idx;
            matchedOpen = OPEN_TAGS[i];
          }
        }
        if (earliestIdx !== -1) {
          if (earliestIdx > 0) emitText(buffer.slice(0, earliestIdx));
          buffer = buffer.slice(earliestIdx + matchedOpen.length);
          inThink = true;
          activeCloseTag = `</${matchedOpen.slice(1)}`;
          continue;
        }
        const hold = flushAll ? 0 : maxTailForPartialTag(buffer, OPEN_TAGS);
        const emitLen = buffer.length - hold;
        if (emitLen > 0) {
          emitText(buffer.slice(0, emitLen));
          buffer = buffer.slice(emitLen);
        }
        break;
      } else {
        const closeIdx = lower.indexOf(activeCloseTag);
        if (closeIdx !== -1) {
          if (closeIdx > 0) emitThink(buffer.slice(0, closeIdx));
          buffer = buffer.slice(closeIdx + activeCloseTag.length);
          inThink = false;
          continue;
        }
        const hold = flushAll ? 0 : maxTailForPartialTag(buffer, CLOSE_TAGS);
        const emitLen = buffer.length - hold;
        if (emitLen > 0) {
          emitThink(buffer.slice(0, emitLen));
          buffer = buffer.slice(emitLen);
        }
        break;
      }
    }
  };

  return {
    push(chunk) {
      if (typeof chunk !== 'string' || !chunk) return;
      buffer += chunk;
      drain(false);
    },
    end() {
      drain(true);
    },
  };
}

/**
 * Non-streaming extractor for <think>/<thinking>/<reasoning> blocks in complete text.
 * @param {string} rawText
 * @returns {{text: string, thinking: string}}
 */
function extractThinkBlocks(rawText) {
  let thinking = '';
  let text = '';
  const parser = createThinkTagStreamParser(
    (d) => { thinking += d; },
    (d) => { text += d; },
  );
  parser.push(String(rawText || ''));
  parser.end();
  return { text: text.trimStart(), thinking: thinking.trim() };
}

function recordTurnTrace(trace) {
  if (!trace || typeof trace !== 'object') return null;
  lastTurnTrace = {
    ts: Date.now(),
    level: normalizeThinkingLevel(trace.level || 'hyper'),
    horizons: Number(trace.horizons) || 0,
    complexityScore: Number(trace.complexityScore) || 0,
    domains: Array.isArray(trace.domains) ? trace.domains : [],
    thinkingChars: Number(trace.thinkingChars) || 0,
    rounds: Number(trace.rounds) || 0,
    toolCalls: Number(trace.toolCalls) || 0,
    critiqueRan: Boolean(trace.critiqueRan),
    durationMs: Number(trace.durationMs) || 0,
    preview: String(trace.preview || '').slice(0, 400),
  };
  return lastTurnTrace;
}

function getLastTurnTrace() {
  return lastTurnTrace;
}

function formatThinkingTraceReport(trace = lastTurnTrace) {
  if (!trace) {
    return 'No Hyper-Horizon reasoning trace recorded yet in this process. Send a prompt first or switch levels via `/think <fast|balanced|deep|hyper>`.';
  }
  const spec = getThinkingSpec(trace.level);
  const domains = trace.domains && trace.domains.length
    ? trace.domains.map((d) => d.label || d.id).join(', ')
    : 'general engineering';
  const lines = [
    `Hyper-Horizon Trace — Level: ${spec.label} (${trace.horizons} horizons · complexity ${trace.complexityScore})`,
    `  • Risk Domains: ${domains}`,
    `  • Reasoning Output: ${trace.thinkingChars} chars across ${trace.rounds} round(s), ${trace.toolCalls} tool call(s), ${trace.durationMs}ms`,
    `  • Adversarial Critique Pass: ${trace.critiqueRan ? 'ran' : 'not needed'}`,
  ];
  if (trace.preview) {
    lines.push('');
    lines.push('Thinking Preview:');
    lines.push(`  ${trace.preview.replace(/\s+/g, ' ').slice(0, 320)}`);
  }
  return lines.join('\n');
}

module.exports = {
  VALID_THINKING_LEVELS,
  THINKING_LEVELS,
  normalizeThinkingLevel,
  getThinkingSpec,
  analyzePromptHorizon,
  buildHorizonSystemDirective,
  buildCritiquePrompt,
  createThinkTagStreamParser,
  extractThinkBlocks,
  recordTurnTrace,
  getLastTurnTrace,
  formatThinkingTraceReport,
};
