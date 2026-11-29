'use strict';

const { stripTags, timedFetch } = require('./entities');

let settingsMod = null;
try { settingsMod = require('../settings'); } catch (_) { settingsMod = null; }

function readConfiguredKeys() {
  const cfg = settingsMod && typeof settingsMod.readSettings === 'function' ? settingsMod.readSettings() : {};
  const keys = (cfg && cfg.providerKeys && typeof cfg.providerKeys === 'object') ? cfg.providerKeys : {};
  return {
    searxngUrl: String(process.env.SEARXNG_URL || keys.searxngUrl || '').trim(),
    tavilyKey: String(process.env.TAVILY_API_KEY || keys.tavily || '').trim(),
    braveKey: String(process.env.BRAVE_API_KEY || keys.brave || '').trim(),
  };
}

async function searchSearxng(query, max, baseUrl, ua) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  const res = await timedFetch(`${base}/search?format=json&q=${encodeURIComponent(query)}`, { headers: { 'User-Agent': ua } });
  if (!res.ok) throw new Error(`SearXNG returned HTTP ${res.status}`);
  const data = await res.json();
  return (data.results || []).slice(0, max).map((r) => ({ title: String(r.title || ''), url: String(r.url || ''), snippet: String(r.content || '') }));
}

async function searchTavily(query, max, apiKey) {
  const res = await timedFetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ query, max_results: max }),
  });
  if (!res.ok) throw new Error(`Tavily returned HTTP ${res.status}`);
  const data = await res.json();
  return (data.results || []).slice(0, max).map((r) => ({ title: String(r.title || ''), url: String(r.url || ''), snippet: String(r.content || '') }));
}

async function searchBrave(query, max, apiKey) {
  const res = await timedFetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${max}`, {
    headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey },
  });
  if (!res.ok) throw new Error(`Brave Search returned HTTP ${res.status}`);
  const data = await res.json();
  return ((data.web && data.web.results) || []).slice(0, max).map((r) => ({ title: String(r.title || ''), url: String(r.url || ''), snippet: stripTags(r.description || '') }));
}

module.exports = {
  readConfiguredKeys,
  searchSearxng,
  searchTavily,
  searchBrave,
};
