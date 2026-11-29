'use strict';

const os = require('node:os');
const path = require('node:path');
const { isBlockedLocalHost } = require('../web/entities');
const { searchDuckDuckGo } = require('../web/ddg-html');
const { searchOpenApis } = require('../web/open-apis');

const CRAWL_UA = 'Mozilla/5.0 (compatible; hhr-crawl/3.3; +https://danipostma.nl/hhr)';

function looksLikeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || /\s/.test(s)) return false;
  if (/^https?:\/\//i.test(s)) return true;
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z]{2,})+(?:\/[^\s]*)?$/i.test(s);
}

function normalizeHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const candidate = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(candidate);
    if (!/^https?:$/.test(u.protocol)) return '';
    if (isBlockedLocalHost(u.hostname)) return '';
    u.hash = '';
    return u.href;
  } catch {
    return '';
  }
}

function crawlSlug(target) {
  const cleaned = String(target || 'crawl')
    .replace(/^https?:\/\//i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'crawl';
}

function crawlStorageDir(slug) {
  const root = process.env.HHR_CRAWL_DIR
    ? path.resolve(process.env.HHR_CRAWL_DIR)
    : path.join(os.homedir(), '.local', 'share', 'hhr-ai', 'crawls');
  return path.join(root, crawlSlug(slug));
}

async function resolveCrawlTarget(target, options = {}) {
  const raw = String(target || '').trim();
  if (!raw) throw new Error('A URL or search query is required.');
  const maxSeeds = Math.max(1, Math.min(12, Number(options.maxSeeds) || 6));

  if (looksLikeUrl(raw)) {
    const normalized = normalizeHttpUrl(raw);
    if (!normalized) throw new Error(`Invalid or blocked URL target: ${raw}`);
    return {
      ok: true,
      mode: 'url',
      query: raw,
      slug: crawlSlug(raw),
      sources: ['direct-url'],
      seeds: [{ url: normalized, title: raw, snippet: '' }],
      seedUrls: [normalized],
    };
  }

  if (process.env.HHR_NO_NETWORK === '1') {
    throw new Error('Network disabled (HHR_NO_NETWORK=1) — cannot resolve search query seeds.');
  }

  const seen = new Set();
  const seeds = [];
  const sources = [];
  const pushSeed = (item) => {
    const url = normalizeHttpUrl(item && item.url);
    if (!url || seen.has(url)) return;
    seen.add(url);
    seeds.push({
      url,
      title: String((item && item.title) || url).trim(),
      snippet: String((item && item.snippet) || '').trim(),
    });
  };

  const withTimeout = (p, ms) => Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error('search timeout')), ms)),
  ]);

  const [ddgRes, openRes] = await Promise.allSettled([
    withTimeout(searchDuckDuckGo(raw, maxSeeds, CRAWL_UA), 4500),
    withTimeout(searchOpenApis(raw, maxSeeds, CRAWL_UA), 4500),
  ]);

  if (ddgRes.status === 'fulfilled' && Array.isArray(ddgRes.value) && ddgRes.value.length) {
    sources.push('duckduckgo');
    for (const r of ddgRes.value) pushSeed(r);
  }
  if (openRes.status === 'fulfilled' && openRes.value && Array.isArray(openRes.value.results) && openRes.value.results.length) {
    for (const s of openRes.value.sources || []) {
      if (!sources.includes(s)) sources.push(s);
    }
    for (const r of openRes.value.results) pushSeed(r);
  }

  const trimmedSeeds = seeds.slice(0, maxSeeds);
  if (!trimmedSeeds.length) {
    throw new Error(`No seed URLs resolved for query "${raw}".`);
  }

  return {
    ok: true,
    mode: 'query',
    query: raw,
    slug: crawlSlug(raw),
    sources,
    seeds: trimmedSeeds,
    seedUrls: trimmedSeeds.map((s) => s.url),
  };
}

module.exports = {
  CRAWL_UA,
  looksLikeUrl,
  normalizeHttpUrl,
  crawlSlug,
  crawlStorageDir,
  resolveCrawlTarget,
};
