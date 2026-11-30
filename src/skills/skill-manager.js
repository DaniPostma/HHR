'use strict';

let skillsMod = null;
try { skillsMod = require('../skills'); } catch (_) { skillsMod = null; }
let builtinSkillsMod = null;
try { builtinSkillsMod = require('../builtin-skills'); } catch (_) { builtinSkillsMod = null; }

function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text || '').length / 4));
}

function listAvailableSkills({ cwd = process.cwd() } = {}) {
  if (skillsMod && typeof skillsMod.listSkills === 'function') {
    return skillsMod.listSkills({ cwd, includeBuiltin: true });
  }
  if (builtinSkillsMod && typeof builtinSkillsMod.listBuiltinSkills === 'function') {
    return builtinSkillsMod.listBuiltinSkills();
  }
  return [];
}

function resolveSkillEntry(name, { cwd = process.cwd() } = {}) {
  const clean = String(name || '').trim();
  if (!clean) return null;
  if (skillsMod && typeof skillsMod.loadSkill === 'function') {
    const found = skillsMod.loadSkill(clean, { cwd, includeBuiltin: true });
    if (found) return found;
  }
  if (builtinSkillsMod && typeof builtinSkillsMod.getBuiltinSkill === 'function') {
    return builtinSkillsMod.getBuiltinSkill(clean);
  }
  return null;
}

/**
 * Per-turn / per-session dynamic skill runtime supporting on-demand loading
 * and explicit unloading so only relevant skill guidance occupies context.
 */
function createSkillRuntime({ cwd = process.cwd(), maxActive = 2 } = {}) {
  const active = new Map();
  const limit = Math.max(1, Math.min(2, Math.floor(Number(maxActive) || 2)));
  const stats = { loads: 0, unloads: 0, autoEvictions: 0, tokensReclaimed: 0 };

  function activeList() {
    return Array.from(active.values()).map((entry) => ({
      name: entry.name,
      description: entry.description,
      category: entry.category,
      reason: entry.reason,
      estimatedTokens: entry.estimatedTokens,
      loadedAt: entry.loadedAt,
      idleRounds: entry.idleRounds || 0,
    }));
  }

  function listCatalog() {
    return listAvailableSkills({ cwd }).map((entry) => {
      const loaded = active.get(entry.name);
      return {
        name: entry.name,
        description: entry.description,
        category: entry.category || (entry.builtin ? 'Built-in' : 'Local'),
        builtin: Boolean(entry.builtin),
        loaded: Boolean(loaded),
        estimatedTokens: loaded ? loaded.estimatedTokens : null,
      };
    });
  }

  function formatCatalogPrompt() {
    const catalog = listCatalog();
    if (!catalog.length) return '';
    const lines = [
      'Dynamic Skills Registry (load_skill / unload_skill):',
      'Call load_skill({ name, reason }) only when a task genuinely needs that domain checklist or patterns, and call unload_skill({ name, summary }) when finished with that subtask to reclaim context tokens.',
      'Available skills:',
    ];
    for (const s of catalog) {
      const status = s.loaded ? '[LOADED]' : '[available]';
      lines.push(`- ${s.name} ${status}: ${s.description}`);
    }
    return lines.join('\n');
  }

  function load(name, reason = '') {
    const key = String(name || '').trim();
    if (!key) {
      return { ok: false, error: 'Skill name cannot be empty.' };
    }
    if (active.has(key)) {
      const existing = active.get(key);
      return {
        ok: true,
        alreadyLoaded: true,
        action: 'load',
        name: existing.name,
        description: existing.description,
        category: existing.category,
        reason: existing.reason,
        estimatedTokens: existing.estimatedTokens,
        evicted: [],
        activeSkills: activeList(),
        content: `Skill "${existing.name}" is already loaded (~${existing.estimatedTokens} tokens). Use unload_skill when finished with it.`,
      };
    }

    const entry = resolveSkillEntry(key, { cwd });
    if (!entry || !entry.content) {
      const avail = listAvailableSkills({ cwd }).slice(0, 12).map((s) => s.name).join(', ');
      return {
        ok: false,
        action: 'load',
        name: key,
        error: `Skill "${key}" not found.${avail ? ` Available skills: ${avail}` : ''}`,
      };
    }

    const evicted = [];
    while (active.size >= limit) {
      const oldestKey = active.keys().next().value;
      const oldest = active.get(oldestKey);
      active.delete(oldestKey);
      if (oldest) evicted.push({ name: oldest.name, tokensFreed: oldest.estimatedTokens });
    }

    const body = String(entry.content);
    const est = estimateTokens(body);
    const record = {
      name: entry.name,
      description: entry.description || '',
      category: entry.category || (entry.builtin ? 'Built-in' : 'Local'),
      reason: String(reason || '').trim(),
      estimatedTokens: est,
      loadedAt: Date.now(),
      idleRounds: 0,
      body,
    };
    active.set(entry.name, record);
    stats.loads += 1;
    for (const ev of evicted) {
      stats.unloads += 1;
      stats.autoEvictions += 1;
      stats.tokensReclaimed += ev.tokensFreed || 0;
    }

    return {
      ok: true,
      alreadyLoaded: false,
      action: 'load',
      name: record.name,
      description: record.description,
      category: record.category,
      reason: record.reason,
      estimatedTokens: est,
      evicted,
      activeSkills: activeList(),
      skillBody: body,
      content: [
        `Loaded skill "${record.name}" (~${est} tokens active in context).`,
        evicted.length ? `Auto-unloaded LRU skill(s): ${evicted.map((e) => e.name).join(', ')}.` : '',
        '',
        body,
      ].filter(Boolean).join('\n'),
    };
  }

  function unload(name, summary = '') {
    const key = String(name || '').trim();
    if (!key) {
      return { ok: false, error: 'Skill name cannot be empty.' };
    }
    const existing = active.get(key);
    if (!existing) {
      return {
        ok: false,
        action: 'unload',
        name: key,
        error: `Skill "${key}" is not currently loaded. Active skills: ${active.size ? Array.from(active.keys()).join(', ') : 'none'}.`,
      };
    }
    active.delete(key);
    stats.unloads += 1;
    stats.tokensReclaimed += existing.estimatedTokens || 0;
    return {
      ok: true,
      action: 'unload',
      name: existing.name,
      summary: String(summary || '').trim(),
      tokensFreed: existing.estimatedTokens,
      activeSkills: activeList(),
      content: `Unloaded skill "${existing.name}" (reclaimed ~${existing.estimatedTokens} context tokens).${summary ? ` Notes: ${summary}` : ''}`,
    };
  }

  function tickRound(ttlRounds = 3, touchedNames = []) {
    const touched = new Set(Array.isArray(touchedNames) ? touchedNames : []);
    const evicted = [];
    for (const [key, rec] of active.entries()) {
      if (touched.has(key)) {
        rec.idleRounds = 0;
        continue;
      }
      rec.idleRounds = (rec.idleRounds || 0) + 1;
      if (rec.idleRounds >= ttlRounds) {
        active.delete(key);
        stats.unloads += 1;
        stats.autoEvictions += 1;
        stats.tokensReclaimed += rec.estimatedTokens || 0;
        evicted.push({ name: rec.name, tokensFreed: rec.estimatedTokens || 0 });
      }
    }
    return evicted;
  }

  function matchForIntent(text) {
    const q = String(text || '').toLowerCase();
    if (!q) return [];
    const catalog = listCatalog();
    const hits = [];
    for (const entry of catalog) {
      if (entry.loaded) continue;
      const nameTok = entry.name.toLowerCase().replace(/[-_]/g, ' ');
      const words = `${nameTok} ${String(entry.description || '').toLowerCase()}`.split(/\W+/).filter((w) => w.length >= 4);
      let score = 0;
      if (q.includes(entry.name.toLowerCase())) score += 5;
      for (const w of words) {
        if (q.includes(w)) score += 1;
      }
      if (score >= 3) hits.push({ name: entry.name, score });
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, 1).map((h) => h.name);
  }

  function getStats() {
    return {
      ...stats,
      activeCount: active.size,
      activeNames: Array.from(active.keys()),
      activeTokens: Array.from(active.values()).reduce((sum, s) => sum + (s.estimatedTokens || 0), 0),
    };
  }

  function buildActiveSkillMessages() {
    const out = [];
    for (const s of active.values()) {
      out.push({
        role: 'system',
        _hhrSkillName: s.name,
        content: `ACTIVE SKILL [${s.name}]:\n${s.body}`,
      });
    }
    return out;
  }

  return {
    load,
    unload,
    tickRound,
    matchForIntent,
    getStats,
    activeList,
    listCatalog,
    formatCatalogPrompt,
    buildActiveSkillMessages,
  };
}

module.exports = {
  createSkillRuntime,
  listAvailableSkills,
  resolveSkillEntry,
  estimateTokens,
};
