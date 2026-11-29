const fs = require('fs');
const os = require('os');
const path = require('path');

let providersModule = null;
try { providersModule = require('./providers'); } catch (_) { providersModule = null; }

const SETTINGS_PATH = path.join(os.homedir(), '.hhr', 'config.json');
function getSettingsPath() {
  const home = process.env.HOME || os.homedir();
  return path.join(home, '.hhr', 'config.json');
}
const VALID_MODES = ['build', 'plan', 'review', 'architect'];
const VALID_GROUNDING = ['strict', 'standard', 'off'];
const VALID_THINKING_LEVELS = ['fast', 'balanced', 'deep', 'hyper'];

const DEFAULTS = Object.freeze({
  model: process.env.HHR_MODEL || 'kilo-auto/free',
  provider: process.env.HHR_PROVIDER || 'kilocode',
  permissionMode: 'auto',
  skippedVersion: '',
  showThinking: true,
  thinkingLevel: 'hyper',
  animations: 'on',
  progressStyle: 'auto',
  workflowAutonomy: 'ask',
  onboarded: false,
  theme: 'obsidian',
  maxToolRounds: 0,
  maxToolCalls: 0,
  confirmDestructive: true,
  hooks: {},
  // HHR 2.0 ("Horizon"): multi-provider registry, workflow mode, grounding
  mode: 'build',
  grounding: 'strict',
  customProviders: {},
  providerKeys: {},
});

function sanitizeHooks(value, fallback) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : (fallback || {});
  const hooks = {};
  for (const point of ['beforeTool', 'afterTool', 'afterVerify']) {
    const list = Array.isArray(source[point]) ? source[point] : [];
    const clean = [];
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const command = typeof entry.command === 'string' ? entry.command.trim() : '';
      if (!command) continue;
      const match = typeof entry.match === 'string' && entry.match.trim() ? entry.match.trim() : '*';
      clean.push({ match, command });
    }
    hooks[point] = clean;
  }
  return hooks;
}

function sanitizeCustomProviders(value, fallback) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : (fallback || {});
  const out = {};
  for (const [id, raw] of Object.entries(source)) {
    if (providersModule && typeof providersModule.sanitizeCustomProvider === 'function') {
      const clean = providersModule.sanitizeCustomProvider(id, raw);
      if (clean) {
        out[clean.id] = {
          id: clean.id,
          label: clean.label,
          baseUrl: clean.baseUrl,
          protocol: clean.protocol,
          ...(clean.apiKey ? { apiKey: clean.apiKey } : {}),
          ...(clean.apiKeyEnv ? { apiKeyEnv: clean.apiKeyEnv } : {}),
          ...(clean.defaultModel ? { defaultModel: clean.defaultModel } : {}),
          ...(clean.headers && Object.keys(clean.headers).length ? { headers: clean.headers } : {}),
        };
      }
    } else if (raw && typeof raw === 'object' && typeof raw.baseUrl === 'string' && /^https?:\/\//i.test(raw.baseUrl)) {
      const cleanId = String(id || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 48);
      if (cleanId) out[cleanId] = { ...raw, id: cleanId };
    }
  }
  return out;
}

function sanitizeProviderKeys(value, fallback) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : (fallback || {});
  const out = {};
  for (const [id, key] of Object.entries(source)) {
    const cleanId = String(id || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 48);
    const cleanKey = typeof key === 'string' ? key.trim() : '';
    if (cleanId && cleanKey) out[cleanId] = cleanKey;
  }
  return out;
}

function sanitizeProviderId(value, customProviders, fallback) {
  const clean = String(value || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 48);
  if (!clean) return fallback;
  if (providersModule && providersModule.BUILTIN_PROVIDERS && providersModule.BUILTIN_PROVIDERS[clean]) return clean;
  if (customProviders && customProviders[clean]) return clean;
  if (clean === 'local' || clean === 'kilocode') return clean;
  return fallback;
}

function readSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(getSettingsPath(), 'utf8'));
    const customProviders = sanitizeCustomProviders(parsed.customProviders, DEFAULTS.customProviders);
    const providerKeys = sanitizeProviderKeys(parsed.providerKeys, DEFAULTS.providerKeys);
    const provider = sanitizeProviderId(parsed.provider, customProviders, DEFAULTS.provider);
    return {
      model: typeof parsed.model === 'string' && parsed.model.trim()
        ? parsed.model.trim()
        : DEFAULTS.model,
      provider,
      permissionMode: ['auto', 'confirm-before-send'].includes(parsed.permissionMode) ? parsed.permissionMode : DEFAULTS.permissionMode,
      skippedVersion: typeof parsed.skippedVersion === 'string' ? parsed.skippedVersion : '',
      showThinking: typeof parsed.showThinking === 'boolean' ? parsed.showThinking : DEFAULTS.showThinking,
      thinkingLevel: VALID_THINKING_LEVELS.includes(parsed.thinkingLevel) ? parsed.thinkingLevel : DEFAULTS.thinkingLevel,
      animations: ['on', 'reduced', 'off'].includes(parsed.animations) ? parsed.animations : DEFAULTS.animations,
      progressStyle: ['auto', 'bar', 'spinner'].includes(parsed.progressStyle) ? parsed.progressStyle : DEFAULTS.progressStyle,
      workflowAutonomy: ['ask', 'auto'].includes(parsed.workflowAutonomy) ? parsed.workflowAutonomy : DEFAULTS.workflowAutonomy,
      onboarded: typeof parsed.onboarded === 'boolean' ? parsed.onboarded : DEFAULTS.onboarded,
      theme: ['obsidian'].includes(parsed.theme) ? parsed.theme : DEFAULTS.theme,
      maxToolRounds: typeof parsed.maxToolRounds === 'number' && Number.isInteger(parsed.maxToolRounds) && parsed.maxToolRounds >= 0 ? parsed.maxToolRounds : DEFAULTS.maxToolRounds,
      maxToolCalls: typeof parsed.maxToolCalls === 'number' && Number.isInteger(parsed.maxToolCalls) && parsed.maxToolCalls >= 0 ? parsed.maxToolCalls : DEFAULTS.maxToolCalls,
      confirmDestructive: typeof parsed.confirmDestructive === 'boolean' ? parsed.confirmDestructive : DEFAULTS.confirmDestructive,
      hooks: sanitizeHooks(parsed.hooks, DEFAULTS.hooks),
      mode: VALID_MODES.includes(parsed.mode) ? parsed.mode : DEFAULTS.mode,
      grounding: VALID_GROUNDING.includes(parsed.grounding) ? parsed.grounding : DEFAULTS.grounding,
      customProviders,
      providerKeys,
    };
  } catch (_) {
    return {
      ...DEFAULTS,
      hooks: sanitizeHooks({}, DEFAULTS.hooks),
      customProviders: {},
      providerKeys: {},
    };
  }
}

function writeSettings(settings = {}) {
  const current = readSettings();
  const customProviders = settings.customProviders !== undefined
    ? sanitizeCustomProviders(settings.customProviders, current.customProviders)
    : current.customProviders;
  const providerKeys = settings.providerKeys !== undefined
    ? sanitizeProviderKeys(settings.providerKeys, current.providerKeys)
    : current.providerKeys;
  const provider = settings.provider !== undefined
    ? sanitizeProviderId(settings.provider, customProviders, current.provider)
    : current.provider;

  const next = {
    model: typeof settings.model === 'string' && settings.model.trim() ? settings.model.trim() : current.model,
    provider,
    permissionMode: ['auto', 'confirm-before-send'].includes(settings.permissionMode) ? settings.permissionMode : current.permissionMode,
    skippedVersion: typeof settings.skippedVersion === 'string' ? settings.skippedVersion : current.skippedVersion,
    showThinking: typeof settings.showThinking === 'boolean' ? settings.showThinking : current.showThinking,
    thinkingLevel: VALID_THINKING_LEVELS.includes(settings.thinkingLevel) ? settings.thinkingLevel : current.thinkingLevel,
    animations: ['on', 'reduced', 'off'].includes(settings.animations) ? settings.animations : current.animations,
    progressStyle: ['auto', 'bar', 'spinner'].includes(settings.progressStyle) ? settings.progressStyle : current.progressStyle,
    workflowAutonomy: ['ask', 'auto'].includes(settings.workflowAutonomy) ? settings.workflowAutonomy : current.workflowAutonomy,
    onboarded: typeof settings.onboarded === 'boolean' ? settings.onboarded : current.onboarded,
    theme: ['obsidian'].includes(settings.theme) ? settings.theme : current.theme,
    maxToolRounds: typeof settings.maxToolRounds === 'number' && Number.isInteger(settings.maxToolRounds) && settings.maxToolRounds >= 0 ? settings.maxToolRounds : current.maxToolRounds,
    maxToolCalls: typeof settings.maxToolCalls === 'number' && Number.isInteger(settings.maxToolCalls) && settings.maxToolCalls >= 0 ? settings.maxToolCalls : current.maxToolCalls,
    confirmDestructive: typeof settings.confirmDestructive === 'boolean' ? settings.confirmDestructive : current.confirmDestructive,
    hooks: settings.hooks !== undefined ? sanitizeHooks(settings.hooks, current.hooks) : current.hooks,
    mode: VALID_MODES.includes(settings.mode) ? settings.mode : current.mode,
    grounding: VALID_GROUNDING.includes(settings.grounding) ? settings.grounding : current.grounding,
    customProviders,
    providerKeys,
  };
  try {
    const targetPath = getSettingsPath();
    fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 });
    const temp = `${targetPath}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temp, targetPath);
    return next;
  } catch (_) {
    return current;
  }
}

module.exports = { DEFAULTS, VALID_MODES, VALID_GROUNDING, VALID_THINKING_LEVELS, SETTINGS_PATH, readSettings, writeSettings };
