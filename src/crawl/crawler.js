'use strict';

const { timedFetch, isBlockedLocalHost, isAntiBotChallenge } = require('../web/entities');
const { CRAWL_UA, normalizeHttpUrl, resolveCrawlTarget, crawlStorageDir } = require('./seed-resolver');
const { htmlToMarkdown } = require('./extractor');
const { synthesizeCrawlReport } = require('./synthesizer');

const FETCH_TIMEOUT_MS = 10000;

function extractPageLinks(links, currentUrl, maxDepth, currentDepth, seen, queue, sameOriginOnly, seedHosts) {
  if (currentDepth >= maxDepth) return;
  for (const link of links || []) {
    const nextUrl = normalizeHttpUrl(link && link.url);
    if (!nextUrl || seen.has(nextUrl)) continue;
    let host = '';
    try { host = new URL(nextUrl).hostname; } catch { continue; }
    if (isBlockedLocalHost(host)) continue;
    if (sameOriginOnly && !seedHosts.has(host)) continue;
    seen.add(nextUrl);
    queue.push({ url: nextUrl, depth: currentDepth + 1, referrer: currentUrl });
  }
}

async function fetchAndExtractPage(url) {
  const startedAt = new Date().toISOString();
  const res = await timedFetch(url, {
    headers: {
      'User-Agent': CRAWL_UA,
      Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
    },
  }, FETCH_TIMEOUT_MS);

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const type = String(res.headers.get('content-type') || '');
  if (!/text\/|json|xml|xhtml/i.test(type)) {
    throw new Error(`Unsupported content-type: ${type || 'binary'}`);
  }
  const raw = await res.text();
  if (/html|xhtml/i.test(type) || !type) {
    const parsed = htmlToMarkdown(raw, url);
    if (isAntiBotChallenge(raw, parsed.markdown)) {
      throw new Error('Blocked by anti-bot challenge');
    }
    return { ...parsed, fetchedAt: startedAt };
  }
  const plain = String(raw || '').trim().slice(0, 20000);
  return {
    url,
    title: url,
    description: '',
    markdown: plain,
    blocks: plain ? [{ kind: 'paragraph', text: plain.slice(0, 1200) }] : [],
    links: [],
    wordCount: plain ? plain.split(/\s+/).length : 0,
    fetchedAt: startedAt,
  };
}

async function runHeadlessCrawl(options = {}) {
  const target = String(options.target || '').trim();
  if (!target) throw new Error('A URL or search query is required.');
  const maxPages = Math.max(1, Math.min(24, Number(options.maxPages) || 6));
  const maxDepth = Math.max(0, Math.min(3, Number(options.maxDepth) ?? 1));
  const sameOriginOnly = options.sameOrigin === true;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};

  onProgress({ phase: 'resolve', target });
  const resolved = await resolveCrawlTarget(target, { maxSeeds: Math.min(maxPages, 6) });
  const outDir = options.outDir || crawlStorageDir(resolved.slug);

  const seedHosts = new Set(resolved.seedUrls.map((u) => {
    try { return new URL(u).hostname; } catch { return ''; }
  }).filter(Boolean));

  const seen = new Set(resolved.seedUrls);
  const queue = resolved.seedUrls.map((url) => ({ url, depth: 0, referrer: null }));
  const pages = [];
  const errors = [];

  while (queue.length > 0 && pages.length < maxPages) {
    const item = queue.shift();
    onProgress({
      phase: 'fetch',
      url: item.url,
      crawled: pages.length,
      queued: queue.length + 1,
      maxPages,
    });
    try {
      const page = await fetchAndExtractPage(item.url);
      pages.push(page);
      onProgress({
        phase: 'extracted',
        url: page.url,
        title: page.title,
        blocks: page.blocks.length,
        crawled: pages.length,
        queued: queue.length,
      });
      extractPageLinks(page.links, page.url, maxDepth, item.depth, seen, queue, sameOriginOnly, seedHosts);
    } catch (err) {
      errors.push({ url: item.url, error: (err && err.message) || String(err) });
      onProgress({
        phase: 'error',
        url: item.url,
        error: (err && err.message) || String(err),
        crawled: pages.length,
        queued: queue.length,
      });
    }
  }

  const synth = synthesizeCrawlReport({
    target,
    mode: resolved.mode,
    slug: resolved.slug,
    outDir,
    pages,
  });

  return {
    ...synth,
    mode: resolved.mode,
    sources: resolved.sources,
    errors,
    crawledCount: pages.length,
  };
}

module.exports = {
  extractPageLinks,
  fetchAndExtractPage,
  runHeadlessCrawl,
};
