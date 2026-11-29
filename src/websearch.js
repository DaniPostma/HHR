'use strict';

// HHR web search + page fetch coordinator.
// Delegates cleanly to src/web/{entities,paid-providers,ddg-html,open-apis}.js.

const { htmlToText, isBlockedLocalHost, isAntiBotChallenge, timedFetch } = require('./web/entities');
const { readConfiguredKeys, searchSearxng, searchTavily, searchBrave } = require('./web/paid-providers');
const { parseDuckDuckGo, searchDuckDuckGo } = require('./web/ddg-html');
const { searchOpenApis } = require('./web/open-apis');

const FETCH_TIMEOUT_MS = 10000;
const MAX_PAGE_CHARS = 12000;
const UA = 'Mozilla/5.0 (compatible; hhr-agent/3.2; +https://danipostma.nl/hhr)';

function networkDisabled() {
  return process.env.HHR_NO_NETWORK === '1';
}

async function webSearch(args = {}) {
  const query = String(args.query || '').trim();
  const max = Math.max(1, Math.min(10, Math.floor(Number(args.max_results)) || 6));
  if (!query) return { ok: false, content: 'web_search needs a non-empty query.' };
  if (networkDisabled()) return { ok: false, content: 'Web search is disabled (HHR_NO_NETWORK=1).' };

  const cfg = readConfiguredKeys();
  let backend = 'duckduckgo';
  let run = (q, m) => searchDuckDuckGo(q, m, UA);
  if (cfg.searxngUrl) { backend = 'searxng'; run = (q, m) => searchSearxng(q, m, cfg.searxngUrl, UA); }
  else if (cfg.tavilyKey) { backend = 'tavily'; run = (q, m) => searchTavily(q, m, cfg.tavilyKey); }
  else if (cfg.braveKey) { backend = 'brave'; run = (q, m) => searchBrave(q, m, cfg.braveKey); }

  let results = [];
  let note = '';
  try {
    results = await run(query, max);
  } catch (error) {
    const reason = error && error.name === 'AbortError' ? 'timed out' : (error && error.message) || String(error);
    if (backend === 'duckduckgo') {
      const open = await searchOpenApis(query, max, UA);
      if (open.results.length > 0) {
        results = open.results;
        backend = `open-apis (${open.sources.join(', ')})`;
        if (error && error.blocked) note = 'DuckDuckGo HTML showed a bot-check; used open public JSON APIs instead.';
      } else {
        return { ok: false, content: `Web search failed (${backend}): ${reason}` };
      }
    } else {
      return { ok: false, content: `Web search failed (${backend}): ${reason}` };
    }
  }

  if (!results.length && backend === 'duckduckgo') {
    const open = await searchOpenApis(query, max, UA);
    if (open.results.length > 0) {
      results = open.results;
      backend = `open-apis (${open.sources.join(', ')})`;
    }
  }

  if (!results.length) return { ok: true, content: `No web results for "${query}" (backend: ${backend}). Try different keywords.` };
  const lines = [`Web results for "${query}" (backend: ${backend}):`, ...(note ? [note, ''] : [''])];
  results.forEach((r, i) => {
    lines.push(`${i + 1}. ${r.title || r.url}`);
    lines.push(`   ${r.url}`);
    if (r.snippet) lines.push(`   ${r.snippet.slice(0, 300)}`);
  });
  lines.push('', 'Use fetch_url on a result to read the full page. Cite the URLs you rely on.');
  return { ok: true, content: lines.join('\n') };
}

async function fetchUrl(args = {}) {
  const raw = String(args.url || '').trim();
  if (networkDisabled()) return { ok: false, content: 'Fetching URLs is disabled (HHR_NO_NETWORK=1).' };
  let parsed;
  try { parsed = new URL(raw); } catch (_) { return { ok: false, content: `Invalid URL: ${raw}` }; }
  if (!/^https?:$/.test(parsed.protocol)) return { ok: false, content: 'fetch_url only supports http(s) URLs.' };
  if (isBlockedLocalHost(parsed.hostname)) {
    return { ok: false, content: 'fetch_url does not fetch local or private-network addresses.' };
  }
  try {
    const res = await timedFetch(parsed.href, { headers: { 'User-Agent': UA, Accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5' } }, FETCH_TIMEOUT_MS);
    if (!res.ok) return { ok: false, content: `Fetch failed: HTTP ${res.status} for ${parsed.href}` };
    const type = String(res.headers.get('content-type') || '');
    if (!/text\/|json|xml/i.test(type)) return { ok: false, content: `Unsupported content type (${type || 'unknown'}) at ${parsed.href}.` };
    const body = await res.text();
    const text = /html/i.test(type) ? htmlToText(body) : body;
    if (/html/i.test(type) && isAntiBotChallenge(body, text)) {
      return { ok: false, content: `Fetch blocked by an anti-bot or CAPTCHA gate at ${parsed.href}; no page content could be retrieved.` };
    }
    const clipped = text.length > MAX_PAGE_CHARS ? `${text.slice(0, MAX_PAGE_CHARS)}\n… [truncated ${text.length - MAX_PAGE_CHARS} chars]` : text;
    return { ok: true, content: `Source: ${parsed.href}\n\n${clipped}` };
  } catch (error) {
    const reason = error && error.name === 'AbortError' ? 'timed out' : (error && error.message) || String(error);
    return { ok: false, content: `Fetch failed: ${reason}` };
  }
}

module.exports = { webSearch, fetchUrl, parseDuckDuckGo, htmlToText, searchOpenApis };
