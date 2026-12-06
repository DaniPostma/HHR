'use strict';

// ============================================================================
// HHR 2.0 ("Horizon") — Multi-Provider & Custom Provider Registry
// Supports built-in flagship providers (Kilo Code, Anthropic, OpenAI, Gemini,
// OpenRouter, DeepSeek, Groq, Ollama, LM Studio) + arbitrary user-defined
// OpenAI-compatible and Anthropic-compatible custom providers persisted in
// ~/.hhr/config.json (mode 0600).
// ============================================================================

let dxn1kaggle = null;
try { dxn1kaggle = require('./dxn1kaggle'); } catch (_) { dxn1kaggle = null; }

const BUILTIN_PROVIDERS = Object.freeze({
  kilocode: Object.freeze({
    id: 'kilocode',
    label: 'Kilo Code',
    description: 'Kilo Code gateway — free and paid models out of the box.',
    baseUrl: 'https://ai-gateway.kilo.ai/api/v1',
    protocol: 'openai-chat-completions',
    apiKeyEnvs: ['HHR_KILOCODE_API_KEY', 'KILOCODE_API_KEY', 'KILO_API_KEY'],
    defaultModel: 'kilo-auto/free',
    supportsFree: true,
    builtin: true,
    curatedModels: [
      { id: 'kilo-auto/free', label: 'Kilo Auto Free', free: true },
      { id: 'nvidia/nemotron-3.5-super-vl:free', label: 'NVIDIA Nemotron 3.5 Super VL (free)', free: true },
      { id: 'nvidia/nemotron-3.5-lightning:free', label: 'NVIDIA Nemotron 3.5 Lightning (free)', free: true },
      { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'NVIDIA Nemotron 3 Ultra (free)', free: true },
    ],
  }),
  anthropic: Object.freeze({
    id: 'anthropic',
    label: 'Anthropic',
    description: 'Native Anthropic Messages API (Claude 4 Sonnet, Opus, Haiku) with thinking & tool use.',
    baseUrl: 'https://api.anthropic.com/v1',
    protocol: 'anthropic-messages',
    apiKeyEnvs: ['ANTHROPIC_API_KEY', 'HHR_ANTHROPIC_API_KEY'],
    defaultModel: 'claude-sonnet-4-20250514',
    supportsFree: false,
    builtin: true,
    curatedModels: [
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4', free: false, contextLength: 200000 },
      { id: 'claude-opus-4-20250514', label: 'Claude Opus 4', free: false, contextLength: 200000 },
      { id: 'claude-3-7-sonnet-20250219', label: 'Claude 3.7 Sonnet', free: false, contextLength: 200000 },
      { id: 'claude-3-5-haiku-20241022', label: 'Claude 3.5 Haiku', free: false, contextLength: 200000 },
    ],
  }),
  openai: Object.freeze({
    id: 'openai',
    label: 'OpenAI',
    description: 'OpenAI Chat Completions API (GPT-4.1, o3, o4-mini, GPT-4o).',
    baseUrl: 'https://api.openai.com/v1',
    protocol: 'openai-chat-completions',
    apiKeyEnvs: ['OPENAI_API_KEY', 'HHR_OPENAI_API_KEY'],
    defaultModel: 'gpt-4.1',
    supportsFree: false,
    builtin: true,
    curatedModels: [
      { id: 'gpt-4.1', label: 'GPT-4.1', free: false, contextLength: 1047576 },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini', free: false, contextLength: 1047576 },
      { id: 'o3', label: 'o3', free: false, contextLength: 200000 },
      { id: 'o4-mini', label: 'o4-mini', free: false, contextLength: 200000 },
      { id: 'gpt-4o', label: 'GPT-4o', free: false, contextLength: 128000 },
    ],
  }),
  gemini: Object.freeze({
    id: 'gemini',
    label: 'Google Gemini',
    description: 'Google Gemini OpenAI-compatible endpoint (Gemini 2.5 Pro / Flash).',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    protocol: 'openai-chat-completions',
    apiKeyEnvs: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'HHR_GEMINI_API_KEY'],
    defaultModel: 'gemini-2.5-pro',
    supportsFree: false,
    builtin: true,
    curatedModels: [
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', free: false, contextLength: 1048576 },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', free: false, contextLength: 1048576 },
      { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', free: false, contextLength: 1048576 },
    ],
  }),
  openrouter: Object.freeze({
    id: 'openrouter',
    label: 'OpenRouter',
    description: 'Unified gateway to 300+ models via openrouter.ai.',
    baseUrl: 'https://openrouter.ai/api/v1',
    protocol: 'openai-chat-completions',
    apiKeyEnvs: ['OPENROUTER_API_KEY', 'HHR_OPENROUTER_API_KEY'],
    defaultModel: 'anthropic/claude-sonnet-4',
    supportsFree: true,
    builtin: true,
    curatedModels: [
      { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4 (OpenRouter)', free: false },
      { id: 'openai/gpt-4.1', label: 'GPT-4.1 (OpenRouter)', free: false },
      { id: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro (OpenRouter)', free: false },
      { id: 'deepseek/deepseek-chat-v3-0324:free', label: 'DeepSeek V3 (free)', free: true },
    ],
  }),
  deepseek: Object.freeze({
    id: 'deepseek',
    label: 'DeepSeek',
    description: 'DeepSeek V3 & R1 reasoning API.',
    baseUrl: 'https://api.deepseek.com/v1',
    protocol: 'openai-chat-completions',
    apiKeyEnvs: ['DEEPSEEK_API_KEY', 'HHR_DEEPSEEK_API_KEY'],
    defaultModel: 'deepseek-chat',
    supportsFree: false,
    builtin: true,
    curatedModels: [
      { id: 'deepseek-chat', label: 'DeepSeek V3 (Chat)', free: false, contextLength: 128000 },
      { id: 'deepseek-reasoner', label: 'DeepSeek R1 (Reasoner)', free: false, contextLength: 128000 },
    ],
  }),
  groq: Object.freeze({
    id: 'groq',
    label: 'Groq',
    description: 'Ultra-low-latency LPU inference via api.groq.com.',
    baseUrl: 'https://api.groq.com/openai/v1',
    protocol: 'openai-chat-completions',
    apiKeyEnvs: ['GROQ_API_KEY', 'HHR_GROQ_API_KEY'],
    defaultModel: 'llama-3.3-70b-versatile',
    supportsFree: false,
    builtin: true,
    curatedModels: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile', free: false, contextLength: 128000 },
      { id: 'qwen-qwq-32b', label: 'Qwen QwQ 32B', free: false, contextLength: 128000 },
    ],
  }),
  ollama: Object.freeze({
    id: 'ollama',
    label: 'Ollama (Local)',
    description: 'Local Ollama server at localhost:11434 — zero API key, 100% private.',
    baseUrl: process.env.OLLAMA_HOST ? `${String(process.env.OLLAMA_HOST).replace(/\/+$/, '')}/v1` : 'http://localhost:11434/v1',
    protocol: 'openai-chat-completions',
    apiKeyEnvs: ['OLLAMA_API_KEY'],
    defaultModel: 'qwen2.5-coder:14b',
    supportsFree: true,
    local: true,
    builtin: true,
    curatedModels: [
      { id: 'qwen2.5-coder:14b', label: 'Qwen 2.5 Coder 14B (Ollama)', free: true },
      { id: 'qwen2.5-coder:32b', label: 'Qwen 2.5 Coder 32B (Ollama)', free: true },
      { id: 'deepseek-r1:14b', label: 'DeepSeek R1 14B (Ollama)', free: true },
      { id: 'llama3.3:latest', label: 'Llama 3.3 (Ollama)', free: true },
    ],
  }),
  lmstudio: Object.freeze({
    id: 'lmstudio',
    label: 'LM Studio (Local)',
    description: 'Local LM Studio server at localhost:1234 — zero API key, 100% private.',
    baseUrl: 'http://localhost:1234/v1',
    protocol: 'openai-chat-completions',
    apiKeyEnvs: ['LMSTUDIO_API_KEY'],
    defaultModel: 'local-model',
    supportsFree: true,
    local: true,
    builtin: true,
    curatedModels: [
      { id: 'local-model', label: 'Active LM Studio Model', free: true },
    ],
  }),
  dxn1kaggle: Object.freeze({
    id: 'dxn1kaggle',
    label: 'DXN1 Kaggle (Gemma 4 E4B Q4)',
    description: 'Plug & play 2× T4 Kaggle GPU llama.cpp server (Gemma 4 E4B Q4_K_M via kaggle CLI).',
    baseUrl: 'https://dxn1kaggle.local/v1',
    protocol: 'openai-chat-completions',
    apiKeyEnvs: ['DXN1_KAGGLE_API_KEY'],
    defaultModel: 'google/gemma-4-E4B-it-Q4_K_M',
    supportsFree: true,
    kaggleManaged: true,
    builtin: true,
    curatedModels: [
      { id: 'google/gemma-4-E4B-it-Q4_K_M', label: 'Gemma 4 E4B Q4_K_M (Kaggle T4 · Free)', free: true, contextLength: 16384 },
    ],
  }),
});

const VALID_PROTOCOLS = new Set(['openai-chat-completions', 'anthropic-messages']);

function normalizeProtocol(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'anthropic' || value === 'anthropic-messages' || value === 'claude') {
    return 'anthropic-messages';
  }
  return 'openai-chat-completions';
}

function normalizeProviderId(raw) {
  return String(raw || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 48);
}

function normalizeBaseUrl(raw) {
  const text = String(raw || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(text)) return '';
  return text;
}

function maskKey(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••';
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

function readSettingsSafe() {
  try {
    const settings = require('./settings');
    if (settings && typeof settings.readSettings === 'function') return settings.readSettings();
  } catch (_) {}
  return {};
}

function sanitizeCustomProvider(id, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cleanId = normalizeProviderId(id || raw.id);
  if (!cleanId) return null;
  const baseUrl = normalizeBaseUrl(raw.baseUrl || raw.url);
  if (!baseUrl) return null;
  const protocol = VALID_PROTOCOLS.has(raw.protocol) ? raw.protocol : normalizeProtocol(raw.protocol);
  const label = String(raw.label || cleanId).trim().slice(0, 64) || cleanId;
  const defaultModel = String(raw.defaultModel || '').trim().slice(0, 160);
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
  const apiKeyEnv = typeof raw.apiKeyEnv === 'string' && /^[A-Z_][A-Z0-9_]{0,63}$/.test(raw.apiKeyEnv.trim())
    ? raw.apiKeyEnv.trim()
    : '';
  const headers = {};
  if (raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)) {
    for (const [k, v] of Object.entries(raw.headers)) {
      const hk = String(k || '').trim();
      const hv = String(v == null ? '' : v).trim();
      if (hk && hv && /^[a-zA-Z0-9-]+$/.test(hk)) headers[hk] = hv;
    }
  }
  return {
    id: cleanId,
    label,
    description: String(raw.description || `Custom ${protocol === 'anthropic-messages' ? 'Anthropic' : 'OpenAI-compatible'} provider (${baseUrl})`).slice(0, 200),
    baseUrl,
    protocol,
    apiKey,
    apiKeyEnv,
    apiKeyEnvs: apiKeyEnv ? [apiKeyEnv] : [],
    defaultModel,
    headers,
    supportsFree: /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])/i.test(baseUrl),
    local: /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])/i.test(baseUrl),
    builtin: false,
    curatedModels: defaultModel ? [{ id: defaultModel, label: defaultModel, free: false }] : [],
  };
}

function getAllProviders(settingsOverride = null) {
  const cfg = settingsOverride || readSettingsSafe();
  const map = new Map();
  for (const [id, meta] of Object.entries(BUILTIN_PROVIDERS)) {
    if (id === 'dxn1kaggle' && dxn1kaggle) {
      const liveBase = dxn1kaggle.getBaseUrl();
      map.set(id, { ...meta, baseUrl: liveBase || meta.baseUrl });
    } else {
      map.set(id, { ...meta });
    }
  }
  const custom = cfg && cfg.customProviders && typeof cfg.customProviders === 'object'
    ? cfg.customProviders
    : {};
  for (const [id, raw] of Object.entries(custom)) {
    const clean = sanitizeCustomProvider(id, raw);
    if (clean) map.set(clean.id, clean);
  }
  return map;
}

function getProvider(providerId, settingsOverride = null) {
  const id = normalizeProviderId(providerId) || 'kilocode';
  const all = getAllProviders(settingsOverride);
  return all.get(id) || null;
}

function listProviders(settingsOverride = null) {
  const cfg = settingsOverride || readSettingsSafe();
  const activeId = normalizeProviderId(cfg && cfg.provider) || 'kilocode';
  const all = getAllProviders(cfg);
  return Array.from(all.values()).map((provider) => {
    const keyInfo = resolveProviderApiKey(provider.id, cfg);
    return {
      ...provider,
      active: provider.id === activeId,
      hasKey: Boolean(keyInfo.key),
      keySource: keyInfo.source,
      maskedKey: maskKey(keyInfo.key),
    };
  });
}

function resolveProviderApiKey(providerId, settingsOverride = null) {
  const cfg = settingsOverride || readSettingsSafe();
  const provider = getProvider(providerId, cfg);
  if (!provider) return { key: '', source: 'none' };

  // 1. Environment variables take precedence
  const envs = Array.isArray(provider.apiKeyEnvs) ? provider.apiKeyEnvs : [];
  for (const envName of envs) {
    const val = String(process.env[envName] || '').trim();
    if (val) return { key: val, source: `env:${envName}` };
  }
  // Generic custom provider env pattern: HHR_PROVIDER_<ID>_API_KEY
  const autoEnv = `HHR_PROVIDER_${provider.id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_API_KEY`;
  if (process.env[autoEnv] && String(process.env[autoEnv]).trim()) {
    return { key: String(process.env[autoEnv]).trim(), source: `env:${autoEnv}` };
  }

  // 2. Stored per-provider key in ~/.hhr/config.json
  if (cfg && cfg.providerKeys && typeof cfg.providerKeys[provider.id] === 'string' && cfg.providerKeys[provider.id].trim()) {
    return { key: cfg.providerKeys[provider.id].trim(), source: 'config' };
  }

  // 3. Inline apiKey on custom provider entry
  if (typeof provider.apiKey === 'string' && provider.apiKey.trim()) {
    return { key: provider.apiKey.trim(), source: 'custom-config' };
  }

  // 4. Managed Kaggle tunnel token (~/.hhr/dxn1kaggle.json or ~/modal_ai/config.json)
  if (provider.id === 'dxn1kaggle' && dxn1kaggle) {
    const kTok = dxn1kaggle.getToken();
    if (kTok) return { key: kTok, source: 'dxn1kaggle' };
  }

  return { key: '', source: 'none' };
}

// Parse explicit `provider:model` prefix when the prefix matches a known provider.
// Preserves `local:` / `local2:` for legacy UPSTREAMS and ignores colons inside
// model tags like `nvidia/nemotron:free` or `qwen2.5-coder:14b`.
function parseProviderPrefixedModel(modelId, settingsOverride = null) {
  const raw = String(modelId || '').trim();
  const idx = raw.indexOf(':');
  if (idx <= 0) return null;
  const prefix = normalizeProviderId(raw.slice(0, idx));
  const rest = raw.slice(idx + 1).trim();
  if (!prefix || !rest || /^local\d*$/i.test(prefix)) return null;
  const provider = getProvider(prefix, settingsOverride);
  if (!provider) return null;
  return { provider, model: rest };
}

function endpointForProvider(provider) {
  if (!provider || !provider.baseUrl) return '';
  if (provider.protocol === 'anthropic-messages') {
    return `${provider.baseUrl}/messages`;
  }
  return `${provider.baseUrl}/chat/completions`;
}

function buildAuthHeaders(provider, apiKey) {
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'hhr-tui/2.0.0',
  };
  if (provider && provider.headers && typeof provider.headers === 'object') {
    Object.assign(headers, provider.headers);
  }
  if (provider && provider.protocol === 'anthropic-messages') {
    if (apiKey) headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = headers['anthropic-version'] || '2023-06-01';
  } else {
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    if (provider && provider.id === 'openrouter') {
      headers['HTTP-Referer'] = headers['HTTP-Referer'] || 'https://danipostma.nl/hhr';
      headers['X-Title'] = headers['X-Title'] || 'HHR Terminal Agent';
    }
  }
  return headers;
}

async function testProviderConnection(providerId, settingsOverride = null) {
  const cfg = settingsOverride || readSettingsSafe();
  let provider = getProvider(providerId, cfg);
  if (!provider) {
    return { ok: false, providerId, error: `Unknown provider "${providerId}".` };
  }
  if (provider.id === 'dxn1kaggle' && dxn1kaggle) {
    const curBase = dxn1kaggle.getBaseUrl();
    const curPing = curBase ? await dxn1kaggle.pingEndpoint(dxn1kaggle.getEndpoint(), dxn1kaggle.getToken(), 2000) : { ok: false };
    if (!curPing.ok) {
      const attached = await dxn1kaggle.attachIfRunning();
      if (attached.ok) {
        provider = getProvider('dxn1kaggle', cfg);
      } else {
        const slug = await dxn1kaggle.resolveKernelSlug();
        const hint = !slug
          ? 'Kaggle CLI not logged in (~/.kaggle/kaggle.json or credentials.json missing).'
          : `${attached.error || 'Kaggle server offline'} (${slug}). Run /provider start dxn1kaggle or send a prompt to auto-boot.`;
        return { ok: false, providerId: 'dxn1kaggle', label: provider.label, baseUrl: provider.baseUrl, latencyMs: 0, error: hint };
      }
    }
  }
  const { key, source } = resolveProviderApiKey(provider.id, cfg);
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const root = String(provider.baseUrl || '').trim().replace(/\/+$/, '')
      .replace(/\/(?:chat\/completions|completions|messages|models)$/i, '')
      .replace(/\/+$/, '');
    const candidates = [`${root}/models`];
    if (!/\/(?:v\d+|api)(?:\/|$)/i.test(root)) candidates.push(`${root}/v1/models`);
    const headers = buildAuthHeaders(provider, key);
    delete headers['Content-Type'];
    let res = null;
    for (let i = 0; i < candidates.length; i += 1) {
      res = await fetch(candidates[i], { method: 'GET', headers, signal: controller.signal, cache: 'no-store' });
      if (res.ok || (res.status !== 404 && res.status !== 405)) break;
    }
    const latencyMs = Date.now() - started;
    if (res && res.ok) {
      let count = null;
      try {
        const data = await res.json();
        const list = Array.isArray(data && data.data)
          ? data.data
          : (Array.isArray(data && data.models) ? data.models : (Array.isArray(data) ? data : null));
        if (list) count = list.length;
      } catch (_) {}
      return {
        ok: true,
        providerId: provider.id,
        label: provider.label,
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        latencyMs,
        modelCount: count,
        keySource: source,
        status: res.status,
      };
    }
    return {
      ok: false,
      providerId: provider.id,
      label: provider.label,
      baseUrl: provider.baseUrl,
      latencyMs,
      status: res.status,
      error: res.status === 401 || res.status === 403
        ? `Authentication rejected (HTTP ${res.status}). Set API key with: /provider key ${provider.id} <your-key>`
        : `Endpoint returned HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      providerId: provider.id,
      label: provider.label,
      baseUrl: provider.baseUrl,
      latencyMs: Date.now() - started,
      error: err && err.name === 'AbortError'
        ? 'Timed out after 4s'
        : String((err && err.message) || err || 'Connection failed'),
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  BUILTIN_PROVIDERS,
  VALID_PROTOCOLS,
  normalizeProtocol,
  normalizeProviderId,
  normalizeBaseUrl,
  maskKey,
  sanitizeCustomProvider,
  getAllProviders,
  getProvider,
  listProviders,
  resolveProviderApiKey,
  parseProviderPrefixedModel,
  endpointForProvider,
  buildAuthHeaders,
  testProviderConnection,
};
