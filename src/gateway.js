'use strict';

let hyperHorizonModule = null;
try { hyperHorizonModule = require('./reasoning/hyper-horizon'); } catch (_) { hyperHorizonModule = null; }

const { headerValue, parseCapacityHeaders, noteCapacity, lastCapacity, parseRetryAfterMs: parseRetryAfterMsWith } = require('./gateway/headers');
const { extractDelta, createSseParser, sseErrorDetail } = require('./gateway/sse-parser');
const { safeJsonParseObject, extractResponseText, extractMessageThinking, responseToolCalls, usageCount, normalizeUsage } = require('./gateway/message-normalizer');
const { requestFailureMessage, networkFailureMessage } = require('./gateway/error-messages');

// The implicit thinking level used when the caller passes none and the user has
// not stored one: reasoning-capable providers keep hyper (settings.DEFAULTS),
// providers without reasoning support fall back to the normal budget instead of
// reserving hyper's 32k+ of output tokens they cannot use.
const REASONING_CAPABLE_PROVIDERS = new Set(['kilocode', 'kilo', 'openrouter', 'deepseek']);
function defaultThinkingLevelForActiveProvider() {
  const stored = settingsModule && typeof settingsModule.readSettings === 'function'
    ? (settingsModule.readSettings() || {}).thinkingLevel
    : '';
  return stored || (REASONING_CAPABLE_PROVIDERS.has(activeProviderId()) ? 'hyper' : 'normal');
}

function isReasoningCapableProvider(providerId) {
  return REASONING_CAPABLE_PROVIDERS.has(String(providerId || '').trim().toLowerCase());
}

// Custom provider base URLs are frequently pasted with the resource path
// already attached (…/v1, …/v1/models, trailing slashes). Appending "/models"
// blindly produced duplicated segments such as /v1/models/models, which made
// the model picker fall back to an empty curated list for custom providers.
function buildModelListUrl(baseUrl) {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) return '';
  const withoutEndpoint = base
    .replace(/\/(?:chat\/completions|completions|messages|models)$/i, '')
    .replace(/\/+$/, '');
  return `${withoutEndpoint}/models`;
}

function buildCandidateModelListUrls(baseUrl) {
  const primary = buildModelListUrl(baseUrl);
  if (!primary) return [];
  const urls = [primary];
  const root = primary.replace(/\/models$/i, '');
  if (!/\/(?:v\d+|api)(?:\/|$)/i.test(root)) {
    urls.push(`${root}/v1/models`);
  }
  return urls;
}

function resolveEffectiveThinkingLevel(overrideLevel) {
  let raw = overrideLevel || process.env.HHR_THINKING_LEVEL || '';
  if (!raw && settingsModule && typeof settingsModule.readSettings === 'function') {
    try { raw = settingsModule.readSettings().thinkingLevel || ''; } catch (_) {}
  }
  const fallback = defaultThinkingLevelForActiveProvider();
  return hyperHorizonModule ? hyperHorizonModule.normalizeThinkingLevel(raw, fallback) : (String(raw || fallback).toLowerCase());
}

const KILOCODE_URL = 'https://ai-gateway.kilo.ai/api/v1/chat/completions';
const KILOCODE_MODEL_LIST_URL = 'https://ai-gateway.kilo.ai/api/v1/models';
const DEFAULT_MODEL = process.env.HHR_MODEL || 'kilo-auto/free';
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const MODEL_FETCH_TIMEOUT_MS = 2500;
// UPSTREAMS (additive): user-provided OpenAI-compatible base URLs registered
// as additional providers; chat calls matching an upstream model route there
// over the same SSE streaming path as the hosted gateway.
const LOCAL_ROUTE = 'local';
// Streaming watchdogs. REQUEST_TIMEOUT_MS is an *idle* timeout, not a hard
// request cap: every byte from upstream — data frames and SSE comment
// keepalive frames (": ping") alike — re-arms it, so a long generation keeps
// streaming for as long as the upstream keeps producing while a stalled
// connection is still reaped quickly. MAX_STREAM_TOTAL_MS is an absolute
// backstop so a server that emits keepalives forever cannot pin a request
// open indefinitely. Both are overridable for tests and diagnostics.
const REQUEST_TIMEOUT_MS = 45000;
const MAX_STREAM_TOTAL_MS = 15 * 60 * 1000;
// Bounded error-diagnostics capture for SSE bodies, which are parsed
// incrementally and never buffered in full (see sendModelRequest).
const STREAM_DIAGNOSTIC_CHARS = 4096;

function positiveIntEnv(name, fallback) {
  const raw = Number(process.env[name]);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : fallback;
}
const STREAM_IDLE_TIMEOUT_MS = positiveIntEnv('HHR_STREAM_IDLE_TIMEOUT_MS', REQUEST_TIMEOUT_MS);
const STREAM_TOTAL_TIMEOUT_MS = positiveIntEnv('HHR_STREAM_TOTAL_TIMEOUT_MS', MAX_STREAM_TOTAL_MS);
const MAX_RESPONSE_CHARS = 5 * 1024 * 1024;

// --- Model failover (R4 gap: retry + fallback on transient failures) --------
// Transient failures — HTTP 429/5xx, network errors, and watchdog timeouts
// that fired BEFORE the first byte reached the consumer — are retried on the
// same model with exponential backoff (FAILOVER_RETRY_DELAYS_MS, honoring an
// upstream Retry-After header capped at RETRY_AFTER_CAP_MS), then the chain
// fails over to the next candidate model (see failoverCandidates). Failover
// never happens mid-stream: once the first byte is delivered the watchdogs
// own the stream and a failure surfaces as a stream error exactly as before.
// Both knobs are env-overridable for tests and diagnostics, like the
// watchdog constants above.
function positiveIntListEnv(name, fallback) {
  const raw = String(process.env[name] || '').split(',').map((value) => Number(value.trim()))
    .filter((value) => Number.isSafeInteger(value) && value > 0);
  return raw.length ? raw : fallback;
}
const FAILOVER_RETRY_DELAYS_MS = positiveIntListEnv('HHR_FAILOVER_RETRY_DELAYS_MS', [500, 1500]);
const FAILOVER_MAX_ATTEMPTS = FAILOVER_RETRY_DELAYS_MS.length + 1; // initial try + 2 retries
const RETRY_AFTER_CAP_MS = positiveIntEnv('HHR_FAILOVER_RETRY_AFTER_CAP_MS', 10 * 1000);

// --- Atlas 1.5.5 A13 hookup (additive, guarded) -----------------------------
// router.js (A8) and context.js (A7) land in parallel and may be absent; the
// gateway must boot and serve requests unchanged without them. Every hook
// below degrades to a no-op: requires are guarded, calls are wrapped, and any
// failure leaves the legacy behavior (and the message text) exactly as before.
let routerModule = null;
try { routerModule = require('./router'); } catch (_) { routerModule = null; }
let contextModule = null;
try { contextModule = require('./context'); } catch (_) { contextModule = null; }
let providersModule = null;
try { providersModule = require('./providers'); } catch (_) { providersModule = null; }
let settingsModule = null;
try { settingsModule = require('./settings'); } catch (_) { settingsModule = null; }
let dxn1kaggle = null;
try { dxn1kaggle = require('./dxn1kaggle'); } catch (_) { dxn1kaggle = null; }
let routerInstance = null;
let contextInstance = null;

function activeProviderId(providerOverride = null) {
  const direct = String(providerOverride || '').trim().toLowerCase();
  if (direct) return direct;
  const envProv = String(process.env.HHR_PROVIDER || '').trim().toLowerCase();
  if (envProv) return envProv;
  if (settingsModule && typeof settingsModule.readSettings === 'function') {
    try {
      const cfg = settingsModule.readSettings();
      if (cfg && typeof cfg.provider === 'string' && cfg.provider.trim()) {
        return cfg.provider.trim().toLowerCase();
      }
    } catch (_) {}
  }
  return 'kilocode';
}

function getRouter() {
  if (routerInstance) return routerInstance;
  if (routerModule && typeof routerModule.createRouter === 'function') {
    try { routerInstance = routerModule.createRouter(); } catch (_) { routerInstance = null; }
  }
  return routerInstance;
}

// Accept either a createContext() instance (A7 contract) or a bare
// compressToolResult(text, maxChars) export, so context.js stays compatible
// whichever export shape lands.
function getToolResultCompressor() {
  if (contextModule && typeof contextModule.compressToolResult === 'function') {
    return (text, maxChars) => contextModule.compressToolResult(text, maxChars);
  }
  if (contextModule && typeof contextModule.createContext === 'function' && !contextInstance) {
    try { contextInstance = contextModule.createContext({}); } catch (_) { contextInstance = null; }
  }
  if (contextInstance && typeof contextInstance.compressToolResult === 'function') {
    return (text, maxChars) => contextInstance.compressToolResult(text, maxChars);
  }
  return null;
}

// Tier label derived from the requested model: free-tier models report
// 'free', everything that requires an API key reports 'paid'. Passed verbatim
// to router.record({tier, ...}) so the per-tier measurement stays honest.
function tierForModel(model) {
  try { return modelMetadata(model).free ? 'free' : 'paid'; } catch (_) { return 'paid'; }
}

function recordChatCall({ model, startedAt, success }) {
  const router = getRouter();
  if (!router || typeof router.record !== 'function') return;
  try {
    router.record({
      tier: tierForModel(model),
      latencyMs: Math.max(0, Date.now() - startedAt),
      success: Boolean(success),
    });
  } catch (_) { /* measurement must never break a chat call */ }
}

function routerReport() {
  const router = getRouter();
  if (!router || typeof router.report !== 'function') return null;
  try { return router.report() || null; } catch (_) { return null; }
}

// A18: remaining free-tier capacity, when the upstream reports it. Only
// headers actually present produce a snapshot; absent fields stay null so the
// status bar never invents limits. X-Gateway-Remaining is the primary signal;
// standard rate-limit headers are accepted as a fallback.
function parseRetryAfterMs(headers) {
  return parseRetryAfterMsWith(headers, RETRY_AFTER_CAP_MS);
}

// Context compression (A7/A13): older oversized tool results are compressed to
// a head/tail summary via context.js. The newest tool result and every result
// below the threshold stay verbatim; if context.js is absent or compression
// fails, the original text is sent unchanged (errors stay verbatim).
const TOOL_RESULT_COMPRESS_MIN_CHARS = 8 * 1024;
const TOOL_RESULT_COMPRESS_TARGET_CHARS = 2 * 1024;

function compressOversizedToolResults(normalized) {
  if (!Array.isArray(normalized) || normalized.length < 2) return normalized;
  const compressor = getToolResultCompressor();
  if (!compressor) return normalized;
  let lastToolIndex = -1;
  for (let i = normalized.length - 1; i >= 0; i -= 1) {
    if (normalized[i] && normalized[i].role === 'tool') { lastToolIndex = i; break; }
  }
  if (lastToolIndex < 0) return normalized;
  return normalized.map((message, index) => {
    if (!message || message.role !== 'tool' || index === lastToolIndex) return message;
    const original = typeof message.content === 'string' ? message.content : '';
    if (original.length < TOOL_RESULT_COMPRESS_MIN_CHARS) return message;
    let compressed = null;
    try { compressed = compressor(original, TOOL_RESULT_COMPRESS_TARGET_CHARS); } catch (_) { compressed = null; }
    if (typeof compressed === 'string' && compressed && compressed.length < original.length) {
      return { ...message, content: compressed };
    }
    return message;
  });
}

const KILO_FREE_FALLBACK = [
  { id: 'kilo-auto/free', name: 'Auto Free', isFree: true },
  { id: 'nvidia/nemotron-3.5-super-vl:free', name: 'NVIDIA: Nemotron 3.5 Super VL (free)', isFree: true },
  { id: 'nvidia/nemotron-3.5-lightning:free', name: 'NVIDIA: Nemotron 3.5 Lightning (free)', isFree: true },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'NVIDIA: Nemotron 3 Ultra (free)', isFree: true },
  { id: 'reflection/beam-free', name: 'Reflection: Beam (free)', isFree: true },
  { id: 'recursive/flint-v1.0:free', name: 'Recursive: Flint (free)', isFree: true },
];
const FREE_MODELS = new Set(KILO_FREE_FALLBACK.map((model) => model.id));

// Failover chain for one chat call (R4 model-failover gap): the requested
// model first, then the Kilo free pool in slot order (kilo-auto/free
// alternates slots at the head of KILO_FREE_FALLBACK). The router store
// measures tiers only — no per-model pool stats exist in this tree — so the
// documented fallback order applies: primary model → kilo-auto/free →
// remaining Kilo free models. UPSTREAMS primaries ride the same chain: an
// explicit `local:…` id routes to its upstream (resolveRoute) while the Kilo
// free pool stays at the tail — spec order local → Kilo free.
function failoverCandidates(primary, providerOverride = null) {
  const chain = [];
  const push = (id) => {
    const value = String(id || '').trim();
    if (value && !chain.includes(value)) chain.push(value);
  };
  push(primary);
  const resolved = resolveRoute(primary, providerOverride);
  // Only fall back to Kilo free pool when routing through Kilo Code or legacy
  // UPSTREAMS local routes. Explicit providers (Anthropic, OpenAI, Gemini,
  // OpenRouter, Ollama, custom providers, etc.) retry on their own endpoint
  // and never silently leak requests to Kilo Code.
  if (resolved.route === 'kilocode' || resolved.route === LOCAL_ROUTE) {
    for (const entry of KILO_FREE_FALLBACK) push(entry.id);
  }
  return chain;
}

let cachedKiloModels = null;
let kiloModelsExpiresAt = 0;
let kiloModelsRequest = null;
const knownKiloModelIds = new Set(KILO_FREE_FALLBACK.map((model) => model.id));

const PROVIDER_METADATA = Object.freeze({
  kilocode: {
    id: 'kilocode',
    label: 'Kilo Code',
    description: 'Route model requests through the Kilo Code gateway.',
    routes: ['kilocode'],
    endpoint: KILOCODE_URL,
  },
  local: {
    id: 'local',
    label: 'Local upstreams',
    description: 'OpenAI-compatible endpoints from UPSTREAMS (Ollama / LM Studio / any local server).',
    routes: ['local'],
    endpoint: null,
  },
});

// --- UPSTREAMS (additive): user-provided OpenAI-compatible endpoints --------
// UPSTREAMS is a comma-separated list of OpenAI-compatible base URLs, e.g.
//   UPSTREAMS=http://localhost:11434/v1        (Ollama)
//   UPSTREAMS=http://localhost:1234/v1        (LM Studio)
// Each upstream is registered as an additional provider alongside Kilo Code:
// its /models catalog is merged into modelCatalog() (per-model source:'local',
// free:true), and a chat call whose model id matches an upstream model —
// exactly, or with an upstream prefix like `local:llama3` / `local2:mistral`
// — routes to that upstream over the same SSE streaming path. Boot stays
// offline-first: nothing is fetched until the first catalog request, every
// upstream fetch carries its own 2.5s timeout, and failures degrade silently
// to the unchanged Kilo catalog. Loopback requests bypass any global proxy
// dispatcher so they never leave the machine.

const UPSTREAM_MODEL_PREFIX = /^local(\d*):/i;

function parseUpstreamList(raw) {
  return String(raw || '')
    .split(',')
    .map((value) => value.trim().replace(/\/+$/, ''))
    .filter((value) => /^https?:\/\//i.test(value));
}

let upstreamCache = { raw: null, entries: [] };

function configuredUpstreams() {
  const raw = String(process.env.UPSTREAMS || '').trim();
  if (!raw) return [];
  if (upstreamCache.raw === raw) return upstreamCache.entries;
  const entries = parseUpstreamList(raw).map((base, index) => ({
    base,
    // The first upstream keeps the plain `local:` prefix; extra upstreams get
    // `local2:`, `local3:`… so explicit ids stay unambiguous.
    prefix: index === 0 ? 'local:' : `local${index + 1}:`,
    models: null, // Map<id, model> once a catalog fetch succeeds
    expiresAt: 0,
    request: null, // in-flight fetch guard
  }));
  upstreamCache = { raw, entries };
  return entries;
}

function listUpstreams() {
  return configuredUpstreams().map((entry) => ({ base: entry.base, prefix: entry.prefix, provider: 'local' }));
}

function isLoopbackUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return host === 'localhost' || host.endsWith('.localhost') || host === '::1'
      || host === '0.0.0.0' || /^127(?:\.\d{1,3}){3}$/.test(host);
  } catch (_) {
    return false;
  }
}

// A direct (proxy-free) dispatcher for loopback upstreams. Node's own fetch
// already ignores HTTP(S)_PROXY unless a global dispatcher was installed; a
// private undici Agent pins the direct path even then. Guarded require: when
// the bundled undici cannot be loaded, plain fetch is used as before (still
// proxy-free by default).
let directDispatcher = null;
let directDispatcherChecked = false;
function getDirectDispatcher() {
  if (!directDispatcherChecked) {
    directDispatcherChecked = true;
    try {
      const undici = require('undici');
      if (undici && typeof undici.Agent === 'function') directDispatcher = new undici.Agent();
    } catch (_) { directDispatcher = null; }
  }
  return directDispatcher;
}

// `local:llama3` / `local2:llama3` → { entryIndex, model }; plain ids → null.
function stripLocalPrefix(id) {
  const match = /^local(\d*)\s*:\s*(.+)$/i.exec(String(id || '').trim());
  if (!match || !match[2].trim()) return null;
  const index = match[1] ? Number(match[1]) - 1 : 0;
  return { entryIndex: Number.isSafeInteger(index) && index >= 0 ? index : 0, model: match[2].trim() };
}

// Exact-id match against fetched upstream catalogs; the first configured
// upstream that knows an id serves it. Known Kilo ids never hijack: the
// DEFAULT_MODEL and the whole Kilo catalog keep routing to the hosted gateway
// even if a local server happens to mirror an id.
function upstreamForModel(id) {
  const wanted = String(id || '').trim();
  if (!wanted || knownKiloModelIds.has(wanted)) return null;
  for (const entry of configuredUpstreams()) {
    if (entry.models && entry.models.has(wanted)) return entry;
  }
  return null;
}

function isLocalModelId(id) {
  return UPSTREAM_MODEL_PREFIX.test(String(id || '')) || Boolean(upstreamForModel(id));
}

// Where a requested model id should be served from. Never throws, never
// fetches: resolves (1) legacy UPSTREAMS (`local:…` or fetched local model),
// (2) explicit `provider:model` prefix (e.g. `anthropic:claude-sonnet-4-5`),
// (3) explicit `providerOverride` or active configured provider in settings,
// (4) fallback to Kilo Code.
function resolveRoute(modelId, providerOverride = null) {
  const requested = String(modelId || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const entries = configuredUpstreams();
  if (entries.length) {
    const prefixed = stripLocalPrefix(requested);
    if (prefixed) {
      const entry = entries[Math.min(prefixed.entryIndex, entries.length - 1)];
      return {
        route: LOCAL_ROUTE,
        providerId: LOCAL_ROUTE,
        provider: null,
        protocol: 'openai-chat-completions',
        url: `${entry.base}/chat/completions`,
        model: prefixed.model,
        label: 'Local upstream',
      };
    }
    const entry = upstreamForModel(requested);
    if (entry) {
      return {
        route: LOCAL_ROUTE,
        providerId: LOCAL_ROUTE,
        provider: null,
        protocol: 'openai-chat-completions',
        url: `${entry.base}/chat/completions`,
        model: requested,
        label: 'Local upstream',
      };
    }
  }
  if (providersModule) {
    const explicit = providersModule.parseProviderPrefixedModel(requested);
    if (explicit && explicit.provider) {
      const p = explicit.provider;
      return {
        route: p.id,
        providerId: p.id,
        provider: p,
        protocol: p.protocol || 'openai-chat-completions',
        url: providersModule.endpointForProvider(p),
        model: explicit.model,
        label: p.label || p.id,
      };
    }
    const pid = activeProviderId(providerOverride);
    if (pid && pid !== 'kilocode' && pid !== LOCAL_ROUTE) {
      const p = providersModule.getProvider(pid);
      if (p) {
        const chosenModel = (requested === DEFAULT_MODEL && p.defaultModel) ? p.defaultModel : requested;
        return {
          route: p.id,
          providerId: p.id,
          provider: p,
          protocol: p.protocol || 'openai-chat-completions',
          url: providersModule.endpointForProvider(p),
          model: chosenModel,
          label: p.label || p.id,
        };
      }
    }
  }
  const kiloProvider = providersModule ? providersModule.getProvider('kilocode') : null;
  return {
    route: 'kilocode',
    providerId: 'kilocode',
    provider: kiloProvider,
    protocol: 'openai-chat-completions',
    url: KILOCODE_URL,
    model: requested,
    label: 'Kilo Code',
  };
}

// Fetch one upstream's /models catalog. 2.5s timeout each, offline-tolerant:
// any failure returns [] and leaves the entry uncached so the next catalog
// request retries. Success caches per entry with the shared model TTL.
async function fetchUpstreamModels(entry) {
  if (entry.models && Date.now() < entry.expiresAt) {
    return Array.from(entry.models.values());
  }
  if (entry.request) return entry.request;
  entry.request = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MODEL_FETCH_TIMEOUT_MS);
    try {
      const init = { signal: controller.signal, cache: 'no-store' };
      if (isLoopbackUrl(entry.base)) {
        const dispatcher = getDirectDispatcher();
        if (dispatcher) init.dispatcher = dispatcher;
      }
      const response = await fetch(`${entry.base}/models`, init);
      if (!response.ok) throw new Error(`upstream ${entry.base} catalog returned ${response.status}`);
      const payload = await response.json();
      const list = Array.isArray(payload && payload.data) ? payload.data : (Array.isArray(payload) ? payload : []);
      const models = new Map();
      for (const item of list) {
        const id = item && typeof item.id === 'string' ? String(item.id).trim() : '';
        if (!id || !/^[a-zA-Z0-9~][a-zA-Z0-9._:/-]{0,159}$/.test(id) || models.has(id)) continue;
        models.set(id, {
          id,
          label: String(item.name || id),
          provider: 'local',
          apiType: 'openai-chat-completions',
          protocol: 'openai-chat-completions',
          source: 'local',
          free: true,
          supported: true,
          supportNote: 'Local upstream (UPSTREAMS); runs on your machine.',
          requiresApiKey: false,
          contextLength: Number(item.context_length) || null,
          description: typeof item.description === 'string' ? item.description : '',
        });
      }
      entry.models = models;
      entry.expiresAt = Date.now() + MODEL_CACHE_TTL_MS;
      return Array.from(models.values());
    } catch (_) {
      return []; // offline / not running / bad payload — never breaks the catalog
    } finally {
      clearTimeout(timeout);
      entry.request = null;
    }
  })();
  return entry.request;
}

function configuredModels(current = DEFAULT_MODEL, providerId = null) {
  const values = String(process.env.HHR_MODELS || '').split(',').map((value) => value.trim()).filter(Boolean);
  const active = String(providerId || activeProviderId() || 'kilocode').trim().toLowerCase();
  if (active !== 'kilocode' && active !== 'kilo') {
    const prov = providersModule ? providersModule.getProvider(active) : null;
    const curated = prov && Array.isArray(prov.curatedModels) ? prov.curatedModels.map((m) => m.id).filter(Boolean) : [];
    const isKiloFallback = KILO_FREE_FALLBACK.some((k) => k.id === current);
    const seed = current && (!isKiloFallback || (prov && prov.defaultModel === current)) ? [current] : [];
    return Array.from(new Set([...seed, ...values, ...curated].filter(Boolean)));
  }
  return Array.from(new Set([current, ...values, ...KILO_FREE_FALLBACK.map((model) => model.id)].filter(Boolean)));
}

function modelDisplayName(model) {
  const id = String(model || DEFAULT_MODEL);
  if (id === 'kilo-auto/free') return 'Kilo Auto Free';
  const isFree = /(?:^|[-/:])free$/i.test(id);
  const fallback = id.replace(/(?::free|-free)$/i, '').split(/[/:]/).pop();
  return fallback
    .replace(/[-_]+/g, ' ')
    .replace(/\b([a-z])/g, (letter) => letter.toUpperCase()) + (isFree ? ' Free' : '');
}

function hasKiloKey() {
  return Boolean(process.env.HHR_KILOCODE_API_KEY || process.env.KILOCODE_API_KEY || process.env.KILO_API_KEY);
}

function modelMetadata(model) {
  const id = String(model || DEFAULT_MODEL);
  // UPSTREAMS: explicit local ids (`local:llama3`) and plain ids served by a
  // fetched upstream catalog are local, free and key-less.
  if (isLocalModelId(id)) {
    return {
      id,
      label: modelDisplayName(id),
      free: true,
      apiType: 'openai-chat-completions',
      protocol: 'openai-chat-completions',
      provider: 'local',
      configured: false,
      supported: true,
      supportNote: 'Local upstream (UPSTREAMS); runs on your machine.',
      requiresApiKey: false,
    };
  }
  const free = FREE_MODELS.has(id) || /(?:^|[-/:])free$/i.test(id);
  return {
    id,
    label: modelDisplayName(id),
    free,
    apiType: 'openai-chat-completions',
    protocol: 'openai-chat-completions',
    provider: 'kilocode',
    configured: !knownKiloModelIds.has(id),
    supported: free || hasKiloKey(),
    supportNote: free ? 'Kilo free tier; may be rate-limited.' : hasKiloKey() ? '' : 'Requires KILO_API_KEY.',
    requiresApiKey: !free,
  };
}

async function fetchKiloModels() {
  if (cachedKiloModels && Date.now() < kiloModelsExpiresAt) {
    return { models: cachedKiloModels, source: 'live' };
  }
  if (kiloModelsRequest) return kiloModelsRequest;
  kiloModelsRequest = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MODEL_FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(KILOCODE_MODEL_LIST_URL, {
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`Kilo model catalog returned ${response.status}`);
      const payload = await response.json();
      const models = Array.isArray(payload && payload.data)
        ? payload.data.filter((item) => item && typeof item.id === 'string' &&
          /^[a-zA-Z0-9~][a-zA-Z0-9._:/-]{0,159}$/.test(item.id))
          .map((item) => {
            const id = String(item.id);
            const free = item.isFree === true || /(?:^|[-/:])free$/i.test(id);
            knownKiloModelIds.add(id);
            return {
              ...modelMetadata(id),
              id,
              label: String(item.name || modelDisplayName(id)),
              provider: 'kilocode',
              apiType: 'openai-chat-completions',
              protocol: 'openai-chat-completions',
              free,
              supported: free || hasKiloKey(),
              supportNote: free ? 'Kilo free tier; may be rate-limited.' : hasKiloKey() ? '' : 'Requires KILO_API_KEY.',
              pricing: item.pricing || null,
              contextLength: Number(item.context_length || item.top_provider && item.top_provider.context_length) || null,
              description: typeof item.description === 'string' ? item.description : '',
              requiresApiKey: !free,
            };
          })
        : [];
      if (!models.length) throw new Error('Kilo model catalog was empty');
      cachedKiloModels = models;
      kiloModelsExpiresAt = Date.now() + MODEL_CACHE_TTL_MS;
      return { models, source: 'live' };
    } catch (_) {
      const models = KILO_FREE_FALLBACK.map((item) => ({
        ...modelMetadata(item.id),
        ...item,
        provider: 'kilocode',
        apiType: 'openai-chat-completions',
        protocol: 'openai-chat-completions',
        free: true,
        supported: true,
        supportNote: 'Kilo free tier; may be rate-limited.',
        requiresApiKey: false,
      }));
      return { models, source: 'fallback' };
    } finally {
      clearTimeout(timeout);
      kiloModelsRequest = null;
    }
  })();
  return kiloModelsRequest;
}

const providerModelCache = new Map();

function invalidateProviderModelCache(providerId = null) {
  if (!providerId) {
    providerModelCache.clear();
    return;
  }
  const id = String(providerId).trim().toLowerCase();
  if (id) providerModelCache.delete(id);
}

async function fetchProviderModels(provider) {
  if (!provider || !provider.baseUrl) return { models: [], source: 'fallback' };
  const cached = providerModelCache.get(provider.id);
  if (cached && Date.now() < cached.expiresAt) {
    return { models: cached.models, source: cached.source };
  }
  const keyInfo = providersModule ? providersModule.resolveProviderApiKey(provider.id) : { key: '' };
  const hasKey = Boolean(keyInfo.key);
  const curated = Array.isArray(provider.curatedModels) ? provider.curatedModels : [];
  if (provider.id === 'dxn1kaggle' && dxn1kaggle && !dxn1kaggle.getBaseUrl()) {
    const fallbackOnly = curated.map((item) => ({
      id: item.id,
      label: item.label || item.id,
      provider: provider.id,
      apiType: provider.protocol || 'openai-chat-completions',
      protocol: provider.protocol || 'openai-chat-completions',
      source: provider.id,
      free: true,
      supported: true,
      supportNote: 'Plug & play via logged-in kaggle CLI (auto-boots on prompt or /provider start dxn1kaggle).',
      contextLength: item.contextLength || 8192,
      description: '',
      requiresApiKey: false,
    }));
    return { models: fallbackOnly, source: 'fallback' };
  }
  const toModelEntry = (id, item = {}) => {
    const cleanId = String(id || '').trim();
    const isFree = item.free === true || item.isFree === true || Boolean(provider.local) || Boolean(provider.kaggleManaged) || /(?:^|[-/:])free$/i.test(cleanId);
    const requiresApiKey = !provider.local && !isFree;
    return {
      id: cleanId,
      label: String(item.label || item.name || modelDisplayName(cleanId)),
      provider: provider.id,
      apiType: provider.protocol || 'openai-chat-completions',
      protocol: provider.protocol || 'openai-chat-completions',
      source: provider.id,
      free: isFree,
      supported: !requiresApiKey || hasKey,
      supportNote: requiresApiKey && !hasKey
        ? `Requires API key. Run /provider key ${provider.id} <key>.`
        : (provider.local ? `${provider.label} local model.` : ''),
      contextLength: Number(item.context_length || item.contextLength) || null,
      description: typeof item.description === 'string' ? item.description : '',
      requiresApiKey,
    };
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), MODEL_FETCH_TIMEOUT_MS);
  try {
    const headers = providersModule ? providersModule.buildAuthHeaders(provider, keyInfo.key) : {};
    delete headers['Content-Type'];
    const candidateUrls = buildCandidateModelListUrls(provider.baseUrl);
    const init = { headers, signal: controller.signal, cache: 'no-store' };
    if (isLoopbackUrl(provider.baseUrl)) {
      const dispatcher = getDirectDispatcher();
      if (dispatcher) init.dispatcher = dispatcher;
    }
    let payload = null;
    let lastStatus = 0;
    for (let i = 0; i < candidateUrls.length; i += 1) {
      const response = await fetch(candidateUrls[i], init);
      lastStatus = response.status;
      if (response.ok) {
        payload = await response.json();
        break;
      }
      if (response.status !== 404 && response.status !== 405) break;
    }
    if (!payload) throw new Error(`${provider.label} /models returned ${lastStatus}`);
    const rawList = Array.isArray(payload && payload.data)
      ? payload.data
      : (Array.isArray(payload && payload.models)
        ? payload.models
        : (Array.isArray(payload && payload.items)
          ? payload.items
          : (Array.isArray(payload && payload.result)
            ? payload.result
            : (Array.isArray(payload) ? payload : []))));
    const seen = new Set();
    const models = [];
    for (const item of rawList) {
      const rawId = typeof item === 'string' ? item : (item && (item.id || item.name || item.model)) || '';
      const id = String(rawId).trim();
      if (!id || !/^[a-zA-Z0-9~@][a-zA-Z0-9._:/+@ -]{0,199}$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      models.push(toModelEntry(id, typeof item === 'object' && item ? item : { id }));
    }
    for (const item of curated) {
      if (item && item.id && !seen.has(item.id)) {
        seen.add(item.id);
        models.push(toModelEntry(item.id, item));
      }
    }
    if (models.length) {
      providerModelCache.set(provider.id, { models, source: 'live', expiresAt: Date.now() + MODEL_CACHE_TTL_MS });
      return { models, source: 'live' };
    }
  } catch (_) {
    // Offline or provider doesn't expose /models without auth -> fall back to curated list
  } finally {
    clearTimeout(timeout);
  }
  const fallback = curated.map((item) => toModelEntry(item.id, item));
  if (!fallback.length && provider.defaultModel) {
    fallback.push(toModelEntry(provider.defaultModel, { label: provider.defaultModel }));
  }
  return { models: fallback, source: 'fallback' };
}

async function modelCatalog(provider = null) {
  const targetProviderId = String(provider || activeProviderId() || 'kilocode').trim().toLowerCase();
  if (targetProviderId !== 'kilocode' && targetProviderId !== 'local' && providersModule) {
    const prov = providersModule.getProvider(targetProviderId);
    if (prov) {
      return fetchProviderModels(prov);
    }
  }

  const result = await fetchKiloModels();
  const models = [...result.models];
  for (const id of configuredModels()) {
    if (models.some((model) => model.id === id)) continue;
    models.push({ ...modelMetadata(id), id, provider: 'kilocode' });
  }
  // UPSTREAMS merge (additive, lazy, offline-tolerant): every configured
  // upstream gets one short-timeout /models fetch (2.5s each, in parallel);
  // failures degrade silently, Kilo entries stay intact, and a model id
  // listed twice keeps its first listing — matching routing, where the first
  // configured upstream that knows an id serves it. modelCatalog('local')
  // returns just the upstream models for provider-specific pickers.
  const entries = configuredUpstreams();
  const upstreamLists = await Promise.all(entries.map((entry) => fetchUpstreamModels(entry)));
  const localModels = [];
  const seenLocalIds = new Set();
  entries.forEach((entry, index) => {
    for (const model of upstreamLists[index] || []) {
      if (models.some((existing) => existing.id === model.id) || seenLocalIds.has(model.id)) continue;
      seenLocalIds.add(model.id);
      models.push(model);
      localModels.push(model);
    }
  });
  if (targetProviderId === 'local') {
    const live = entries.some((entry) => entry.models && entry.models.size > 0);
    return { models: localModels, source: live ? 'live' : 'fallback' };
  }
  return { models, source: result.source };
}

function searchModelCatalog(models, query = '') {
  const entries = Array.isArray(models) ? models : [];
  const terms = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return entries;
  return entries.filter((model) => {
    const haystack = [model.id, model.label, model.provider, model.apiType, model.free ? 'free' : 'paid']
      .join(' ').toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

function providerMetadata(providerId = 'kilocode') {
  const id = String(providerId || 'kilocode').trim().toLowerCase();
  if (providersModule) {
    const p = providersModule.getProvider(id);
    if (p) {
      return {
        id: p.id,
        label: p.label,
        description: p.description,
        routes: [p.id],
        protocol: p.protocol,
        baseUrl: p.baseUrl,
        endpoint: providersModule.endpointForProvider(p),
        builtin: Boolean(p.builtin),
      };
    }
  }
  return PROVIDER_METADATA[id] || PROVIDER_METADATA.kilocode;
}

function providerDisplayName(providerId = 'kilocode') {
  const meta = providerMetadata(providerId);
  return meta && meta.label ? meta.label : 'Kilo Code';
}

function normalizeMessages(messages, prompt) {
  const input = Array.isArray(messages) ? messages : [];
  const normalized = input.flatMap((message) => {
    if (!message || !['system', 'user', 'assistant', 'tool'].includes(message.role)) return [];
    const content = typeof message.content === 'string'
      ? message.content
      : typeof message.text === 'string'
        ? message.text
        : '';
    if (message.role === 'tool') {
      return typeof message.tool_call_id === 'string'
        ? [{ role: 'tool', content, tool_call_id: message.tool_call_id }]
        : [];
    }
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      const seenToolCallIds = new Set();
      const toolCalls = message.tool_calls.filter((call) => call && call.function && typeof call.function.name === 'string')
        .map((call, index) => {
          // The chat-completions API requires each assistant tool call to have
          // a non-empty ID. Imported or hand-built histories can omit IDs (or
          // repeat one), so repair them before sending the conversation.
          let id = String(call.id || '').trim();
          if (!id || seenToolCallIds.has(id)) id = `hhr_history_${index}`;
          while (seenToolCallIds.has(id)) id += '_';
          seenToolCallIds.add(id);
          return {
            id,
            type: 'function',
            function: {
              name: call.function.name,
              arguments: typeof call.function.arguments === 'string' ? call.function.arguments : JSON.stringify(call.function.arguments || {}),
            },
          };
        });
      if (content || toolCalls.length) return [{ role: 'assistant', content: content || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) }];
      return [];
    }
    return content ? [{ role: message.role, content }] : [];
  });
  const lastUser = normalized.slice().reverse().find((message) => message.role === 'user');
  const currentPrompt = String(prompt == null ? '' : prompt);
  if (currentPrompt && (!lastUser || lastUser.content !== currentPrompt)) normalized.push({ role: 'user', content: currentPrompt });
  if (!normalized.some((message) => message.role === 'system')) {
    normalized.unshift({ role: 'system', content: 'You are a helpful assistant.' });
  }
  // A13 context compression: shrink oversized older tool results before the
  // history goes upstream. Newest tool result stays verbatim; failures and a
  // missing context.js leave every message exactly as assembled above.
  return compressOversizedToolResults(normalized);
}

// Convert OpenAI-normalized conversation + tools into Anthropic Messages API body.
// clamp requested max_tokens to known per-provider / per-model hard limits so 128k never 400s
function clampMaxOutputTokens(requested, modelId = '', providerId = '') {
  const req = Math.max(256, Math.floor(Number(requested) || 32768));
  const envCap = Number.parseInt(process.env.HHR_MAX_OUTPUT_TOKENS ?? '', 10);
  const m = String(modelId || '').toLowerCase();
  const p = String(providerId || '').toLowerCase();
  let cap = 131072;
  if (p === 'dxn1kaggle') cap = 2048;
  else if (/deepseek-reasoner/.test(m)) cap = 65536;
  else if (/deepseek-chat|deepseek-v3/.test(m)) cap = 32768;
  else if (m.includes('gemini') || p.includes('gemini') || p.includes('google')) cap = 65536;
  else if (/claude-3-5|claude-3\.5|haiku/.test(m)) cap = 8192;
  else if (/claude-.*4[.-]6/.test(m)) cap = 128000;
  else if (/claude-/.test(m) || p === 'anthropic') cap = 64000;
  else if (/gpt-4o|gpt-4-turbo/.test(m)) cap = 16384;
  else if (/gpt-4\.1/.test(m)) cap = 32768;
  else if (/\b(?:o1|o3|o4|gpt-5)\b/.test(m)) cap = 100000;
  else if (/deepseek|qwen|llama|mistral/.test(m) || /groq|together|fireworks|cerebras|nvidia/.test(p)) cap = 65536;
  if (Number.isFinite(envCap) && envCap >= 256) cap = Math.min(cap, envCap);
  return Math.min(req, cap);
}

function buildAnthropicBody({ model, providerId = 'anthropic', conversation, tools, toolChoice = 'auto', thinkingLevel, omitThinking = false }) {
  const effThink = resolveEffectiveThinkingLevel(thinkingLevel);
  const thinkSpec = hyperHorizonModule ? hyperHorizonModule.getThinkingSpec(effThink) : null;
  const enableAnthropicThink = Boolean(
    !omitThinking
    && thinkSpec
    && thinkSpec.anthropicBudgetTokens > 0
    && toolChoice !== 'required',
  );
  const systemParts = [];
  const rawMessages = [];

  const pushRole = (role, blocks) => {
    if (!blocks.length) return;
    const prev = rawMessages[rawMessages.length - 1];
    if (prev && prev.role === role) {
      prev.content = prev.content.concat(blocks);
    } else {
      rawMessages.push({ role, content: blocks });
    }
  };

  for (const msg of conversation) {
    if (!msg) continue;
    if (msg.role === 'system') {
      if (msg.content) systemParts.push(String(msg.content));
      continue;
    }
    if (msg.role === 'user') {
      if (msg.content) pushRole('user', [{ type: 'text', text: String(msg.content) }]);
      continue;
    }
    if (msg.role === 'assistant') {
      const blocks = [];
      if (msg.content) blocks.push({ type: 'text', text: String(msg.content) });
      if (Array.isArray(msg.tool_calls)) {
        for (const call of msg.tool_calls) {
          if (!call || !call.function || !call.function.name) continue;
          blocks.push({
            type: 'tool_use',
            id: String(call.id || `toolu_${Math.random().toString(36).slice(2, 10)}`),
            name: String(call.function.name),
            input: safeJsonParseObject(call.function.arguments),
          });
        }
      }
      pushRole('assistant', blocks);
      continue;
    }
    if (msg.role === 'tool') {
      pushRole('user', [{
        type: 'tool_result',
        tool_use_id: String(msg.tool_call_id || 'toolu_0'),
        content: String(msg.content || ''),
      }]);
    }
  }

  if (!rawMessages.length || rawMessages[0].role !== 'user') {
    rawMessages.unshift({ role: 'user', content: [{ type: 'text', text: 'Continue.' }] });
  }

  const baseMaxTokens = Array.isArray(tools) && tools.length ? 131072 : 32768;
  const rawMaxTokens = enableAnthropicThink
    ? Math.max(baseMaxTokens, thinkSpec.maxTokens, thinkSpec.anthropicBudgetTokens + 4096)
    : baseMaxTokens;
  const maxTokens = clampMaxOutputTokens(rawMaxTokens, model, providerId);
  // mark the latest prior turn block as an ephemeral prompt-cache checkpoint to cut cache-read tokens
  if (rawMessages.length >= 2) {
    const cpMsg = rawMessages[rawMessages.length - 2];
    if (cpMsg && Array.isArray(cpMsg.content) && cpMsg.content.length) {
      const lastBlock = cpMsg.content[cpMsg.content.length - 1];
      if (lastBlock && typeof lastBlock === 'object') {
        lastBlock.cache_control = { type: 'ephemeral' };
      }
    }
  }
  const body = {
    model,
    max_tokens: maxTokens,
    stream: true,
    messages: rawMessages,
  };
  if (enableAnthropicThink) {
    body.thinking = { type: 'enabled', budget_tokens: thinkSpec.anthropicBudgetTokens };
  }
  if (systemParts.length) {
    body.system = [{
      type: 'text',
      text: systemParts.join('\n\n'),
      cache_control: { type: 'ephemeral' },
    }];
  }
  if (Array.isArray(tools) && tools.length && toolChoice !== 'none') {
    body.tools = tools
      .filter((t) => t && t.function && t.function.name)
      .map((t) => ({
        name: String(t.function.name),
        description: String(t.function.description || ''),
        input_schema: t.function.parameters && typeof t.function.parameters === 'object'
          ? t.function.parameters
          : { type: 'object', properties: {} },
      }));
    if (body.tools.length) {
      body.tools[body.tools.length - 1].cache_control = { type: 'ephemeral' };
    }
    if (toolChoice === 'required') body.tool_choice = { type: 'any' };
    else if (toolChoice === 'auto') body.tool_choice = { type: 'auto' };
  }
  return body;
}

function buildModelRequest({ model, provider = null, prompt, messages, tools, toolChoice = 'auto', thinkingLevel, omitReasoningEffort = false, useMaxCompletionTokens = false }) {
  const id = String(model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const conversation = normalizeMessages(messages, prompt);
  try {
    const wg = require('./workflow-guard');
    if (wg && typeof wg.sanitizeToolCallPairs === 'function') wg.sanitizeToolCallPairs(conversation);
  } catch (_) {}
  const route = resolveRoute(id, provider);
  const protocol = route.protocol || 'openai-chat-completions';
  const effThink = resolveEffectiveThinkingLevel(thinkingLevel);
  const thinkSpec = hyperHorizonModule ? hyperHorizonModule.getThinkingSpec(effThink) : null;

  let headers;
  if (route.provider && providersModule) {
    const keyInfo = providersModule.resolveProviderApiKey(route.provider.id);
    headers = providersModule.buildAuthHeaders(route.provider, keyInfo.key);
  } else {
    headers = { 'Content-Type': 'application/json', 'User-Agent': 'hhr-tui/2.0.0' };
    if (route.route === LOCAL_ROUTE) {
      const upstreamKey = process.env.UPSTREAM_API_KEY || process.env.UPSTREAMS_API_KEY;
      if (upstreamKey) headers.Authorization = `Bearer ${upstreamKey}`;
    } else {
      const key = process.env.HHR_KILOCODE_API_KEY || process.env.KILOCODE_API_KEY || process.env.KILO_API_KEY;
      if (key) headers.Authorization = `Bearer ${key}`;
    }
  }

  let body;
  if (protocol === 'anthropic-messages') {
    body = buildAnthropicBody({ model: route.model, providerId: route.providerId || route.route, conversation, tools, toolChoice, thinkingLevel: effThink, omitThinking: omitReasoningEffort });
  } else {
    const hasTools = Array.isArray(tools) && tools.length > 0;
    const reasoningProvider = isReasoningCapableProvider(route.providerId || route.route);
    let maxTokens;
    if (hasTools) {
      // Tool arguments often contain real code or patches; generous headroom
      // avoids truncated JSON while a reasoning provider still thinks deeply.
      maxTokens = 131072;
    } else if (thinkSpec && reasoningProvider) {
      maxTokens = Math.max(32768, thinkSpec.maxTokens);
    } else {
      maxTokens = 32768;
    }
    if (thinkSpec && effThink === 'hyper') maxTokens = Math.max(maxTokens, thinkSpec.maxTokens);
    maxTokens = clampMaxOutputTokens(maxTokens, route.model, route.providerId || route.route);
    if (route.providerId === 'dxn1kaggle') {
      const rawChars = JSON.stringify(conversation).length + (Array.isArray(tools) ? JSON.stringify(tools).length : 0);
      const estPromptTokens = Math.ceil(rawChars / 3.2);
      maxTokens = Math.max(256, Math.min(2048, 16000 - estPromptTokens));
    }
    const wantsMaxCompletionTokens = Boolean(
      useMaxCompletionTokens
      || ((route.providerId || route.route) === 'openai' && /^(?:o1|o3|o4|gpt-5)\b/i.test(String(route.model || ''))),
    );
    body = {
      model: route.model,
      messages: conversation,
      // Tool arguments often contain real code or patches; generous token headroom
      // avoids truncated JSON and lets reasoning models think deeply.
      ...(wantsMaxCompletionTokens ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
      stream: true,
    };
    if (!omitReasoningEffort && route.providerId !== 'dxn1kaggle' && effThink !== 'fast') {
      const effort = (thinkSpec && thinkSpec.openaiReasoningEffort) || 'high';
      body.reasoning_effort = effort;
      if (route.route === 'kilocode' || /openrouter|kilo/i.test(String(route.url || ''))) {
        body.reasoning = { effort, exclude: false };
      }
    }
    if (Array.isArray(tools) && tools.length) {
      body.tools = tools;
      body.tool_choice = toolChoice;
    }
  }

  return {
    route: route.route,
    providerId: route.providerId || route.route,
    url: route.url,
    // Human-readable provider name used by errors/watchdogs; 'Kilo Code' on
    // the legacy route keeps every existing message byte-identical.
    label: route.label,
    headers,
    body,
    apiType: protocol,
    // Loopback upstreams pin a direct (proxy-free) connection so localhost
    // requests never leave the machine.
    direct: isLoopbackUrl(route.url),
  };
}

function decodeJsonStringSlice(src, quoteOpenIndex) {
  let out = '';
  let i = quoteOpenIndex + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"') return { complete: true, value: out, endIndex: i };
    if (ch === '\\') {
      if (i + 1 >= src.length) return { complete: false, value: out, endIndex: src.length };
      const esc = src[i + 1];
      if (esc === 'n') out += '\n';
      else if (esc === 'r') out += '\r';
      else if (esc === 't') out += '\t';
      else if (esc === '"' || esc === '\\' || esc === '/') out += esc;
      else if (esc === 'b') out += '\b';
      else if (esc === 'f') out += '\f';
      else if (esc === 'u') {
        if (i + 5 >= src.length) return { complete: false, value: out, endIndex: src.length };
        const hex = src.slice(i + 2, i + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          const code = parseInt(hex, 16);
          // Avoid leaving a dangling high surrogate if the low surrogate hasn't arrived yet.
          if (code >= 0xD800 && code <= 0xDBFF && i + 6 >= src.length) {
            return { complete: false, value: out, endIndex: src.length };
          }
          out += String.fromCharCode(code);
          i += 6;
          continue;
        }
        out += esc;
      } else {
        out += esc;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return { complete: false, value: out, endIndex: src.length };
}

// Incrementally decodes a top-level JSON object string property from an
// incomplete tool-arguments buffer without matching inside nested string values.
function extractPartialJsonStringField(rawArgs, fieldNames) {
  const src = String(rawArgs || '');
  const names = new Set((Array.isArray(fieldNames) ? fieldNames : [fieldNames]).map(String));
  if (!src || !names.size) return { found: false, complete: false, value: '' };

  let depth = 0;
  let expectingKey = false;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i += 1; continue; }
    if (ch === '{') {
      depth += 1;
      expectingKey = depth === 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      expectingKey = false;
      i += 1;
      continue;
    }
    if (ch === '[') {
      depth += 1;
      expectingKey = false;
      i += 1;
      continue;
    }
    if (ch === ']') {
      depth = Math.max(0, depth - 1);
      expectingKey = false;
      i += 1;
      continue;
    }
    if (ch === ',' && depth === 1) {
      expectingKey = true;
      i += 1;
      continue;
    }
    if (ch === '"') {
      const parsed = decodeJsonStringSlice(src, i);
      if (depth === 1 && expectingKey && parsed.complete) {
        let j = parsed.endIndex + 1;
        while (j < src.length && /\s/.test(src[j])) j += 1;
        if (src[j] === ':') {
          j += 1;
          while (j < src.length && /\s/.test(src[j])) j += 1;
          if (names.has(parsed.value) && src[j] === '"') {
            const val = decodeJsonStringSlice(src, j);
            return { found: true, complete: val.complete, value: val.value };
          }
          expectingKey = false;
          i = parsed.endIndex + 1;
          continue;
        }
      }
      if (!parsed.complete) break;
      expectingKey = false;
      i = parsed.endIndex + 1;
      continue;
    }
    if (depth === 1) expectingKey = false;
    i += 1;
  }
  return { found: false, complete: false, value: '' };
}

const STREAMABLE_WRITE_TOOLS = new Set(['write_file', 'edit_file', 'replace_file_content']);

function emitToolDeltaIfChanged(current, key, onToolDelta, deltaState) {
  if (typeof onToolDelta !== 'function' || !current || !current.function) return;
  const toolName = String(current.function.name || '');
  if (!STREAMABLE_WRITE_TOOLS.has(toolName)) return;
  const rawArgs = String(current.function.arguments || '');
  if (!rawArgs) return;
  const pathRes = extractPartialJsonStringField(rawArgs, ['path', 'Path', 'file', 'target_file']);
  const textFields = toolName === 'write_file'
    ? ['content', 'Content']
    : ['new_text', 'new_string', 'replacement', 'Replacement', 'content'];
  const textRes = extractPartialJsonStringField(rawArgs, textFields);
  if (!pathRes.found && !textRes.found) return;
  const id = String(current.id || key || 'tool_0');
  const prev = deltaState.get(id) || { path: '', len: 0 };
  const nextPath = pathRes.found ? pathRes.value : prev.path;
  const nextText = textRes.found ? textRes.value : '';
  if (nextText.length <= prev.len && nextPath === prev.path) return;
  const delta = nextText.slice(prev.len);
  deltaState.set(id, { path: nextPath, len: nextText.length });
  try {
    onToolDelta({
      toolCallId: id,
      toolName,
      path: nextPath,
      text: nextText,
      delta,
      totalLines: nextText ? nextText.split('\n').length : 0,
      done: false,
    });
  } catch (_) {}
}

function mergeUsageSnapshot(prev, next) {
  if (!next || typeof next !== 'object') return prev;
  if (!prev || typeof prev !== 'object') return next;
  const pick = (a, b) => (b != null ? b : a);
  const merged = {
    inputTokens: pick(prev.inputTokens, next.inputTokens),
    outputTokens: pick(prev.outputTokens, next.outputTokens),
    cacheReadTokens: pick(prev.cacheReadTokens, next.cacheReadTokens),
    cacheWriteTokens: pick(prev.cacheWriteTokens, next.cacheWriteTokens),
    reasoningTokens: pick(prev.reasoningTokens, next.reasoningTokens),
    predictedTokens: pick(prev.predictedTokens, next.predictedTokens),
    rejectedPredictedTokens: pick(prev.rejectedPredictedTokens, next.rejectedPredictedTokens),
    predictionPercent: null,
  };
  if (merged.predictedTokens != null && merged.rejectedPredictedTokens != null) {
    const total = merged.predictedTokens + merged.rejectedPredictedTokens;
    merged.predictionPercent = total > 0 ? (merged.predictedTokens / total) * 100 : null;
  } else {
    merged.predictionPercent = pick(prev.predictionPercent, next.predictionPercent);
  }
  return merged;
}

async function sendModelRequest(request, model, onChunk, signal, onThinking, onToolDelta) {
  const controller = new AbortController();
  const providerLabel = request.label || 'Kilo Code'; // UPSTREAMS: per-route provider name for messages.
  const startedAt = Date.now(); // 1.7.1 perf (R5): ttfb reference point.
  let timedOut = false;
  let timeoutMessage = '';
  let streamedText = '';
  let rawBody = '';
  let diagnostics = '';
  let diagnosticsTail = '';
  let responseChars = 0;
  let reader = null;
  let streamDone = false;
  let eventStream = false;
  let usage = null;
  let streamedThinking = '';
  let capacity = null;
  let ttfbMs = null; // 1.7.1 perf (R5): ms to the first content chunk; null before it.
  let firstOutputAt = null; // First output token timestamp (text, thinking, or tool_call) for accurate t/s
  const toolDeltaState = new Map();
  const noteFirstOutput = () => { if (firstOutputAt === null) firstOutputAt = Date.now(); };
  const streamedToolCalls = new Map();
  // "First byte" for failover (R4 gap): any content, thinking, or tool-call
  // delta that already reached the consumer. Once true the request is
  // mid-stream — no retry and no failover; the watchdogs own it and a failure
  // surfaces as a stream error exactly as before.
  const hasReachedFirstByte = () => streamedText.length > 0 || streamedThinking.length > 0 || streamedToolCalls.size > 0;
  const emitThinking = (delta) => {
    if (typeof delta !== 'string' || !delta) return;
    noteFirstOutput();
    streamedThinking += delta;
    if (typeof onThinking === 'function') {
      try { onThinking(delta); } catch (_) {}
    }
  };
  const emitVisibleText = (text) => {
    if (!text) return;
    noteFirstOutput();
    // 1.7.1 perf (R5): first-chunk site — record time-to-first-token once.
    if (ttfbMs === null) ttfbMs = Math.max(0, Date.now() - startedAt);
    streamedText += text;
    if (typeof onChunk === 'function') {
      try { onChunk(text); } catch (_) {}
    }
  };
  const thinkTagParser = hyperHorizonModule && typeof hyperHorizonModule.createThinkTagStreamParser === 'function'
    ? hyperHorizonModule.createThinkTagStreamParser(emitThinking, emitVisibleText)
    : null;
  const emitChunk = (text) => {
    if (!text) return;
    if (thinkTagParser) thinkTagParser.push(text);
    else emitVisibleText(text);
  };
  const isAnthropic = request.apiType === 'anthropic-messages';
  const sse = createSseParser(emitChunk, undefined, (event) => {
    if (!event || typeof event !== 'object') return;
    if (isAnthropic) {
      if (event.type === 'message_start' && event.message && event.message.usage) {
        const u = normalizeUsage(event.message.usage);
        if (u) usage = mergeUsageSnapshot(usage, u);
        return;
      }
      if (event.type === 'message_delta' && event.usage) {
        const next = normalizeUsage(event.usage);
        if (next) usage = mergeUsageSnapshot(usage, next);
        return;
      }
      if (event.type === 'content_block_start' && event.content_block && event.content_block.type === 'tool_use') {
        noteFirstOutput();
        const idx = Number.isInteger(event.index) ? event.index : streamedToolCalls.size;
        const block = event.content_block;
        streamedToolCalls.set(String(idx), {
          index: idx,
          id: String(block.id || `toolu_${idx}`),
          type: 'function',
          function: {
            name: String(block.name || ''),
            arguments: block.input && typeof block.input === 'object' && Object.keys(block.input).length
              ? JSON.stringify(block.input)
              : '',
          },
        });
        return;
      }
      if (event.type === 'content_block_delta' && event.delta) {
        const d = event.delta;
        if (d.type === 'text_delta' && typeof d.text === 'string') {
          emitChunk(d.text);
        } else if (d.type === 'thinking_delta' && typeof d.thinking === 'string') {
          emitThinking(d.thinking);
        } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
          noteFirstOutput();
          const idx = Number.isInteger(event.index) ? event.index : Math.max(0, streamedToolCalls.size - 1);
          const current = streamedToolCalls.get(String(idx));
          if (current) {
            current.function.arguments += d.partial_json;
            emitToolDeltaIfChanged(current, String(idx), onToolDelta, toolDeltaState);
          }
        }
        return;
      }
      return;
    }

    if (event.type === 'response.reasoning_summary_text.delta' && typeof event.delta === 'string') {
      emitThinking(event.delta);
      return;
    }
    if (event.type === 'response.output_item.added' && event.item && event.item.type === 'function_call') {
      noteFirstOutput();
      const idx = Number.isInteger(event.output_index) ? event.output_index : streamedToolCalls.size;
      const key = String(event.item.id || idx);
      streamedToolCalls.set(key, {
        index: idx,
        id: String(event.item.call_id || event.item.id || `call_${idx}`),
        type: 'function',
        function: {
          name: String(event.item.name || ''),
          arguments: typeof event.item.arguments === 'string' ? event.item.arguments : '',
        },
      });
      return;
    }
    if (event.type === 'response.function_call_arguments.delta' && typeof event.delta === 'string') {
      noteFirstOutput();
      const key = String(event.item_id || event.output_index || Math.max(0, streamedToolCalls.size - 1));
      const current = streamedToolCalls.get(key);
      if (current) {
        current.function.arguments += event.delta;
        emitToolDeltaIfChanged(current, key, onToolDelta, toolDeltaState);
      }
      return;
    }
    if (event.type === 'response.completed' && event.response && event.response.usage) {
      usage = mergeUsageSnapshot(usage, normalizeUsage(event.response.usage));
      return;
    }

    if (event.usage && typeof event.usage === 'object') usage = mergeUsageSnapshot(usage, normalizeUsage(event.usage));
    const delta = event.choices && event.choices[0] && event.choices[0].delta;
    if (delta && typeof delta === 'object') {
      if (typeof delta.reasoning_content === 'string') emitThinking(delta.reasoning_content);
      if (typeof delta.reasoning === 'string') emitThinking(delta.reasoning);
      if (typeof delta.thinking === 'string') emitThinking(delta.thinking);
      if (Array.isArray(delta.reasoning_details)) {
        for (const rd of delta.reasoning_details) {
          if (!rd || typeof rd !== 'object') continue;
          if (typeof rd.text === 'string' && rd.text) emitThinking(rd.text);
          else if (typeof rd.summary === 'string' && rd.summary) emitThinking(rd.summary);
        }
      }
    }
    const deltas = event.choices && event.choices[0] && event.choices[0].delta && event.choices[0].delta.tool_calls;
    if (!Array.isArray(deltas)) return;
    noteFirstOutput();
    for (const delta of deltas) {
      if (!delta || typeof delta !== 'object') continue;
      const index = Number.isInteger(delta.index) ? delta.index : null;
      const id = typeof delta.id === 'string' ? delta.id : '';
      const key = index == null ? (id || `call_${streamedToolCalls.size}`) : String(index);
      const current = streamedToolCalls.get(key) || {
        index: index == null ? streamedToolCalls.size : index,
        id,
        type: 'function',
        function: { name: '', arguments: '' },
      };
      if (id) current.id = id;
      if (delta.type) current.type = delta.type;
      const fn = delta.function || {};
      if (typeof fn.name === 'string') current.function.name += fn.name;
      if (typeof fn.arguments === 'string') current.function.arguments += fn.arguments;
      streamedToolCalls.set(key, current);
      emitToolDeltaIfChanged(current, key, onToolDelta, toolDeltaState);
    }
  });

  // Watchdogs. The idle watchdog is re-armed on every upstream byte, so it
  // fires only when the connection truly stalls (no data frames and no SSE
  // comment keepalives). The total watchdog is an absolute backstop against
  // servers that stream keepalives forever without ever answering.
  let idleTimer = null;
  const abortByWatchdog = (message) => {
    timedOut = true;
    timeoutMessage = message;
    controller.abort();
  };
  const armIdleWatchdog = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      abortByWatchdog(`${providerLabel} connection went idle for ${STREAM_IDLE_TIMEOUT_MS / 1000} seconds. Resend, or try /model to pick another tier.`);
    }, STREAM_IDLE_TIMEOUT_MS);
  };
  const noteActivity = () => armIdleWatchdog();
  const totalTimer = setTimeout(() => {
    abortByWatchdog(`${providerLabel} request exceeded its total time limit (${Math.round(STREAM_TOTAL_TIMEOUT_MS / 1000)}s). Resend, or try /model to pick another tier.`);
  }, STREAM_TOTAL_TIMEOUT_MS);
  armIdleWatchdog();
  const onAbort = () => controller.abort();
  if (signal && typeof signal.addEventListener === 'function') {
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  }

  try {
    const init = {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: controller.signal,
    };
    // Loopback upstreams pin a direct (proxy-free) connection so requests to
    // localhost never leave the machine, even under a global proxy dispatcher.
    if (request.direct) {
      const dispatcher = getDirectDispatcher();
      if (dispatcher) init.dispatcher = dispatcher;
    }
    const response = await fetch(request.url, init);
    noteActivity();
    // A18 capacity transparency: remember what the upstream reports about
    // remaining free-tier capacity so the status bar and /health can surface
    // it; null when the upstream sends no capacity headers.
    capacity = parseCapacityHeaders(response.headers);
    noteCapacity(capacity);
    const contentType = String(response.headers && response.headers.get && response.headers.get('content-type') || '');
    // Gateways do not always label SSE bodies correctly, so the first chunk
    // of the body is probed too before deciding how to buffer the stream.
    eventStream = /text\/event-stream/i.test(contentType);
    reader = response.body && response.body.getReader ? response.body.getReader() : null;
    const decoder = new TextDecoder();
    let probed = eventStream;
    // Backpressure-safe pump: exactly one read is in flight, and every chunk
    // is fully handed to the SSE parser and the onChunk consumer before the
    // next read is issued. Nothing buffers between the socket and the
    // consumer, so the first token surfaces the instant it arrives (0 lag)
    // and a slow consumer slows the reads instead of growing an unbounded
    // queue. Fully consuming (or explicitly canceling) the body also lets
    // undici return the socket to its pool for connection reuse.
    const acceptChunk = (chunk) => {
      noteActivity();
      if (!chunk) return;
      responseChars += chunk.length;
      if (responseChars > MAX_RESPONSE_CHARS) {
        const sizeError = new Error(`${providerLabel} response exceeded the size limit.`);
        sizeError.permanent = true; // deterministic: retry/failover cannot fix it
        throw sizeError;
      }
      if (!probed) {
        probed = true;
        if (/^\s*(?::|event:|data:|id:|retry:)/.test(chunk)) eventStream = true;
      }
      if (eventStream) {
        // SSE is parsed incrementally; keep a bounded head + rolling tail for
        // error diagnostics instead of buffering the whole stream in memory.
        if (diagnostics.length < STREAM_DIAGNOSTIC_CHARS) {
          diagnostics += chunk.slice(0, STREAM_DIAGNOSTIC_CHARS - diagnostics.length);
        } else {
          diagnosticsTail = (diagnosticsTail + chunk).slice(-STREAM_DIAGNOSTIC_CHARS);
        }
      } else {
        rawBody += chunk;
      }
      sse.push(chunk);
    };
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) { streamDone = true; break; }
        acceptChunk(decoder.decode(value, { stream: true }));
      }
      const tail = decoder.decode();
      if (tail) acceptChunk(tail);
    } else {
      rawBody = await response.text();
      noteActivity();
      if (rawBody.length > MAX_RESPONSE_CHARS) {
        const sizeError = new Error(`${providerLabel} response exceeded the size limit.`);
        sizeError.permanent = true; // deterministic: retry/failover cannot fix it
        throw sizeError;
      }
      sse.push(rawBody);
    }

    if (signal && signal.aborted) {
      return { ok: false, text: '', toolCalls: [], route: null, canceled: true, error: 'Canceled', usage, thinking: streamedThinking, capacity, ttfbMs, status: response.status, firstByte: hasReachedFirstByte() };
    }

    const streamState = sse.end();
    if (thinkTagParser) thinkTagParser.end();
    let parsed = null;
    try { parsed = JSON.parse(rawBody); } catch (_) {}
    if (!parsed && eventStream && diagnostics) {
      // A gateway that labels the response as event-stream but answers with
      // a single JSON document (usually an error) must stay readable.
      try { parsed = JSON.parse(diagnostics.trim()); } catch (_) {}
    }
    if (!usage && parsed && parsed.usage) usage = normalizeUsage(parsed.usage);
    let parsedThinking = extractMessageThinking(parsed);
    let responseText = streamedText || extractResponseText(parsed);
    if (!streamedText && responseText && hyperHorizonModule && typeof hyperHorizonModule.extractThinkBlocks === 'function') {
      const splitRes = hyperHorizonModule.extractThinkBlocks(responseText);
      if (splitRes.thinking) {
        parsedThinking = parsedThinking ? `${parsedThinking}\n${splitRes.thinking}` : splitRes.thinking;
        responseText = splitRes.text;
      }
    }
    let toolCalls = Array.from(streamedToolCalls.values()).sort((a, b) => a.index - b.index)
      .filter((call) => call.function && call.function.name)
      .map(({ id, type, function: fn }, index) => ({ id: id || `call_${index}`, type: type || 'function', function: fn }));
    if (!toolCalls.length && parsed) toolCalls = responseToolCalls(parsed);
    if (usage && Number.isFinite(usage.outputTokens) && usage.outputTokens > 0) {
      const elapsedMs = Math.max(100, Date.now() - startedAt);
      const streamMs = firstOutputAt != null ? Math.max(0, Date.now() - firstOutputAt) : 0;
      const genMs = streamMs >= 250 ? streamMs : elapsedMs;
      usage = { ...usage, tokensPerSec: Number((usage.outputTokens / (genMs / 1000)).toFixed(1)) };
    }
    if (response.ok && !streamState.failure && (responseText || toolCalls.length)) {
      return { ok: true, text: responseText, toolCalls, route: request.route, error: '', usage, thinking: streamedThinking || parsedThinking, capacity, ttfbMs, status: response.status, firstByte: hasReachedFirstByte() };
    }

    const isEventStream = eventStream || /(?:^|\r?\n)data:/.test(rawBody);
    let detail = '';
    if (parsed && parsed.error) detail = parsed.error.message || String(parsed.error);
    else if (parsed && typeof parsed.message === 'string') detail = parsed.message;
    else if (isEventStream) {
      const combinedSse = diagnosticsTail ? `${diagnostics}\n\n${diagnosticsTail}` : (diagnostics + rawBody);
      detail = sseErrorDetail(combinedSse);
    } else detail = String(rawBody || '').trim().slice(0, 800);
    return {
      ok: false,
      text: streamedText,
      toolCalls,
      route: streamedText ? request.route : null,
      error: streamState.failure || requestFailureMessage(response.status, detail, model, providerLabel, request.providerId || request.route),
      usage,
      thinking: streamedThinking || parsedThinking,
      capacity,
      ttfbMs,
      // Failover classification (R4 gap): the HTTP status drives the retry /
      // failover decision; retryAfterMs carries an upstream Retry-After
      // suggestion (already capped); firstByte freezes mid-stream failures.
      status: response.status,
      retryAfterMs: parseRetryAfterMs(response.headers),
      firstByte: hasReachedFirstByte(),
    };
  } catch (error) {
    if (signal && signal.aborted) {
      return { ok: false, text: streamedText, toolCalls: [], route: null, canceled: true, error: 'Canceled', usage, thinking: streamedThinking, capacity, ttfbMs, status: 0, firstByte: hasReachedFirstByte() };
    }
    return {
      ok: false,
      text: streamedText,
      route: streamedText ? request.route : null,
      error: timedOut
        ? (timeoutMessage || `${providerLabel} request timed out. Resend, or try /model to pick another tier.`)
        : networkFailureMessage(providerLabel, error),
      usage,
      thinking: streamedThinking,
      capacity,
      ttfbMs,
      // No HTTP status here: 0 marks a network-level failure or a watchdog
      // timeout. `transient` says which (watchdog timeouts and fetch/network
      // errors retry; deterministic errors like the size limit do not).
      status: 0,
      transient: timedOut || !(error && error.permanent === true),
      firstByte: hasReachedFirstByte(),
    };
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(totalTimer);
    if (reader) {
      if (!streamDone) {
        try { await reader.cancel(); } catch (_) {}
      }
      try { reader.releaseLock(); } catch (_) {}
    }
    if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', onAbort);
  }
}

// One upstream attempt of a chat call: build the request for the candidate
// model, send it, and record the measurement (one record per real upstream
// call, so retries and failovers show up honestly in the router stats).
async function attemptChatCall({ model, build, buildOpts, onChunk, signal, onThinking, onToolDelta }) {
  const request = build(model, buildOpts);
  const startedAt = Date.now();
  const result = await sendModelRequest(request, model, onChunk, signal, onThinking, onToolDelta);
  // A13 router hookup: one measurement per upstream attempt, tier derived
  // from the candidate model. Failures of the router module are swallowed above.
  recordChatCall({ model, startedAt, success: Boolean(result && result.ok) });
  return result;
}

// Backoff sleep that wakes early when the caller aborts (Ctrl+C must never
// wait out a Retry-After or backoff delay).
function sleepFailoverDelay(ms, signal) {
  return new Promise((resolve) => {
    if (!(Number(ms) > 0)) { resolve(); return; }
    let timer = null;
    const finish = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', finish);
      }
      resolve();
    };
    timer = setTimeout(finish, ms);
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', finish, { once: true });
      if (signal.aborted) finish();
    }
  });
}

// Transient-failure classifier for one attempt result (R4 gap): HTTP 429/5xx,
// network errors, and watchdog timeouts that fired before the first byte.
// Cancellations, non-transient errors (401/403/404, size limits, SSE parse
// failures on a 200), and anything mid-stream never retry and never fail over.
function isTransientFailure(result) {
  if (!result || result.ok || result.canceled || result.firstByte) return false;
  const status = Number(result.status || 0);
  if (status === 429 || (status >= 500 && status < 600)) return true;
  if (status === 408) return true; // request timeout: transient by definition
  if (!status) return result.transient === true; // network error / pre-stream watchdog timeout
  return false;
}

// Run one chat call with retry + model failover (R4 gap). Per candidate: the
// initial attempt plus up to FAILOVER_RETRY_DELAYS_MS.length retries with
// exponential backoff (or the upstream's Retry-After suggestion, capped at
// RETRY_AFTER_CAP_MS). When a candidate's retries are exhausted the chain
// moves to the next model and onFailover({phase:'failover', from, to,
// attempt, reason}) fires so the UI can show a dim note. Success,
// cancellation, non-transient failures, and any failure after the first
// streamed byte return immediately — mid-stream errors stay stream errors
// owned by the watchdogs.
async function sendWithFailover({ model, provider = null, build, onChunk, onThinking, onToolDelta, onFailover, signal }) {
  const chain = failoverCandidates(model, provider);
  const emitFailover = (from, to, attempt, reason) => {
    if (typeof onFailover !== 'function') return;
    try { onFailover({ phase: 'failover', from, to, attempt, reason: String(reason || '') }); } catch (_) {}
  };
  const canceledResult = () => ({ ok: false, text: '', toolCalls: [], route: null, canceled: true, error: 'Canceled', usage: null, thinking: '', capacity: null, ttfbMs: null, status: 0, firstByte: false });
  let last = null;
  for (let index = 0; index < chain.length; index += 1) {
    const candidate = chain[index];
    for (let attempt = 1; attempt <= FAILOVER_MAX_ATTEMPTS; attempt += 1) {
      if (signal && signal.aborted) return canceledResult();
      if (attempt > 1) {
        const backoff = FAILOVER_RETRY_DELAYS_MS[attempt - 2]
          != null ? FAILOVER_RETRY_DELAYS_MS[attempt - 2] : FAILOVER_RETRY_DELAYS_MS[FAILOVER_RETRY_DELAYS_MS.length - 1] || 0;
        const waitMs = last && last.retryAfterMs != null ? last.retryAfterMs : backoff;
        await sleepFailoverDelay(waitMs, signal);
        if (signal && signal.aborted) return canceledResult();
      }
      let retryOpts = {};
      let result = await attemptChatCall({ model: candidate, build, onChunk, signal, onThinking, onToolDelta });
      for (let compatTry = 0; compatTry < 2; compatTry += 1) {
        if (!result || result.ok || result.canceled || result.firstByte || Number(result.status) !== 400) break;
        const errText = String(result.error || '');
        const wantsNoReason = !retryOpts.omitReasoningEffort && /\b(?:reasoning_effort|reasoning|thinking)\b/i.test(errText);
        const wantsMaxComp = !retryOpts.useMaxCompletionTokens && /\bmax_tokens\b.*\bmax_completion_tokens\b|\bmax_completion_tokens\b/i.test(errText);
        if (!wantsNoReason && !wantsMaxComp) break;
        retryOpts = {
          ...retryOpts,
          ...(wantsNoReason ? { omitReasoningEffort: true } : {}),
          ...(wantsMaxComp ? { useMaxCompletionTokens: true } : {}),
        };
        result = await attemptChatCall({
          model: candidate,
          build,
          buildOpts: retryOpts,
          onChunk,
          signal,
          onThinking,
          onToolDelta,
        });
      }
      last = result;
      // Transient failure with attempts left: retry the same candidate.
      // Anything else (success, cancel, non-transient, mid-stream) returns.
      if (!result || result.ok || result.canceled || !isTransientFailure(result)) return result;
    }
    // Retries exhausted for this candidate: fall over to the next one.
    const next = chain[index + 1];
    if (next) emitFailover(candidate, next, FAILOVER_MAX_ATTEMPTS, last && last.error);
  }
  return last;
}

async function maybeEnsureKaggle(selectedModel, provider, { onThinking, signal } = {}) {
  if (!dxn1kaggle) return null;
  const route = resolveRoute(selectedModel, provider);
  if (!route || route.providerId !== 'dxn1kaggle') return null;
  return dxn1kaggle.ensureConnected({
    pushIfMissing: true,
    onProgress: (msg) => {
      if (typeof onThinking === 'function') onThinking(`${msg}\n`);
    },
    signal,
  });
}

async function ask({ prompt, messages, onChunk, model = DEFAULT_MODEL, provider = null, thinkingLevel, signal, onThinking, onToolDelta, onFailover }) {
  const selectedModel = String(model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  try {
    await maybeEnsureKaggle(selectedModel, provider, { onThinking, signal });
  } catch (err) {
    if (signal && signal.aborted) {
      return { text: '', route: null, canceled: true, error: null, usage: null, thinking: '', capacity: null, ttfbMs: null };
    }
    return { text: '', route: 'dxn1kaggle', error: String((err && err.message) || err), usage: null, thinking: '', capacity: null, ttfbMs: null };
  }
  const build = (candidateModel, opts = {}) => buildModelRequest({
    model: candidateModel,
    provider,
    prompt,
    messages,
    thinkingLevel,
    omitReasoningEffort: Boolean(opts && opts.omitReasoningEffort),
    useMaxCompletionTokens: Boolean(opts && opts.useMaxCompletionTokens),
  });
  // Retry + failover (R4 gap): transient failures retry the same model with
  // backoff, then walk the candidate chain; onFailover (optional) reports each
  // transition for the UI. Offline-first is preserved — only actual request
  // failures retry, and the result mapping below is unchanged.
  const result = await sendWithFailover({ model: selectedModel, provider, build, onChunk, onThinking, onToolDelta, onFailover, signal });
  if (result.canceled) return { text: '', route: null, canceled: true, error: null, usage: result.usage || null, thinking: result.thinking || '', capacity: result.capacity || null, ttfbMs: result.ttfbMs == null ? null : result.ttfbMs };
  if (!result.ok || !result.text) {
    // 1.7.1 perf (R5) conflict-retry: `request` is out of scope since the R4
    // failover split; the inner error is already provider-labeled, and the
    // fallback pairs the legacy label with a next-action hint.
    return { text: '', route: null, error: result.error || (result.route === 'local' ? 'Local upstream returned no response. Check that the upstream is running and reachable, then resend, or try /model to pick another route.' : 'Kilo Code returned no response. Check your connection; free-tier routes may be busy. Resend, or try /model to pick another tier.'), usage: result.usage || null, thinking: result.thinking || '', capacity: result.capacity || null, ttfbMs: result.ttfbMs == null ? null : result.ttfbMs };
  }
  return { text: result.text, route: result.route || 'kilocode', error: null, usage: result.usage || null, thinking: result.thinking || '', capacity: result.capacity || null, ttfbMs: result.ttfbMs == null ? null : result.ttfbMs };
}

async function askWithTools({ messages, tools, onChunk, model = DEFAULT_MODEL, provider = null, toolChoice = 'auto', thinkingLevel, signal, onThinking, onToolDelta, onFailover }) {
  const selectedModel = String(model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  try {
    await maybeEnsureKaggle(selectedModel, provider, { onThinking, signal });
  } catch (err) {
    if (signal && signal.aborted) {
      return { text: '', toolCalls: [], route: null, canceled: true, error: null, usage: null, thinking: '', capacity: null, ttfbMs: null };
    }
    return { text: '', toolCalls: [], route: 'dxn1kaggle', error: String((err && err.message) || err), usage: null, thinking: '', capacity: null, ttfbMs: null };
  }
  const build = (candidateModel, opts = {}) => buildModelRequest({
    model: candidateModel,
    provider,
    messages,
    tools,
    toolChoice,
    thinkingLevel,
    omitReasoningEffort: Boolean(opts && opts.omitReasoningEffort),
    useMaxCompletionTokens: Boolean(opts && opts.useMaxCompletionTokens),
  });
  // Retry + failover (R4 gap): same policy as ask() above; the result mapping
  // below is unchanged from the single-attempt behavior.
  const result = await sendWithFailover({ model: selectedModel, provider, build, onChunk, onThinking, onToolDelta, onFailover, signal });
  if (result.canceled) return { text: '', toolCalls: [], route: null, canceled: true, error: null, usage: result.usage || null, thinking: result.thinking || '', capacity: result.capacity || null, ttfbMs: result.ttfbMs == null ? null : result.ttfbMs };
  if (!result.ok) {
    // 1.7.1 perf (R5) conflict-retry: same out-of-scope `request` fix as ask().
    return { text: result.text || '', toolCalls: result.toolCalls || [], route: result.route || null, error: result.error || (result.route === 'local' ? 'Local upstream returned no response. Check that the upstream is running and reachable, then resend, or try /model to pick another route.' : 'Kilo Code returned no response. Check your connection; free-tier routes may be busy. Resend, or try /model to pick another tier.'), usage: result.usage || null, thinking: result.thinking || '', capacity: result.capacity || null, ttfbMs: result.ttfbMs == null ? null : result.ttfbMs };
  }
  return { text: result.text || '', toolCalls: result.toolCalls || [], route: result.route || 'kilocode', error: null, usage: result.usage || null, thinking: result.thinking || '', capacity: result.capacity || null, ttfbMs: result.ttfbMs == null ? null : result.ttfbMs };
}

function listProviders(settingsOverride = null) {
  return providersModule ? providersModule.listProviders(settingsOverride) : [];
}

function getProvider(providerId, settingsOverride = null) {
  return providersModule ? providersModule.getProvider(providerId, settingsOverride) : null;
}

async function testProviderConnection(providerId, settingsOverride = null) {
  if (!providersModule) return { ok: false, providerId, error: 'Providers module unavailable.' };
  return providersModule.testProviderConnection(providerId, settingsOverride);
}

module.exports = {
  ask,
  askWithTools,
  buildModelRequest,
  buildAnthropicBody,
  extractResponseText,
  createSseParser,
  DEFAULT_MODEL,
  BUILTIN_MODELS: KILO_FREE_FALLBACK.map((model) => model.id),
  configuredModels,
  modelCatalog,
  invalidateProviderModelCache,
  buildModelListUrl,
  searchModelCatalog,
  modelDisplayName,
  providerDisplayName,
  modelMetadata,
  providerMetadata,
  // A13/A18 additions: guarded router hookup + capacity transparency. Both
  // return null when the sibling modules or the upstream provide nothing.
  routerReport,
  lastCapacity,
  tierForModel,
  // UPSTREAMS additions: registry introspection + route resolution. Both are
  // read-only; neither performs any network I/O.
  listUpstreams,
  resolveRoute,
  // Horizon 2.0 multi-provider + custom provider registry
  activeProviderId,
  listProviders,
  getProvider,
  testProviderConnection,
  extractPartialJsonStringField,
  sendWithFailover,
};
