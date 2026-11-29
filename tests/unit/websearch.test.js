'use strict';

const assert = require('node:assert');
const websearch = require('../../src/websearch');

async function runWebsearchUnitTests() {
  // 1. Offline guard
  const prevNoNet = process.env.HHR_NO_NETWORK;
  process.env.HHR_NO_NETWORK = '1';
  const offSearch = await websearch.webSearch({ query: 'oauth2' });
  assert.strictEqual(offSearch.ok, false);
  assert.ok(offSearch.content.includes('HHR_NO_NETWORK=1'));
  const offFetch = await websearch.fetchUrl({ url: 'https://example.com' });
  assert.strictEqual(offFetch.ok, false);
  process.env.HHR_NO_NETWORK = prevNoNet || '';
  if (!prevNoNet) delete process.env.HHR_NO_NETWORK;

  // 2. DuckDuckGo parser & HTML text cleanup
  const parsed = websearch.parseDuckDuckGo(
    '<div class="result__body"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs">Example Docs</a><a class="result__snippet">Sample &amp; docs</a></div>',
    5,
  );
  assert.strictEqual(parsed.length, 1);
  assert.strictEqual(parsed[0].url, 'https://example.com/docs');
  assert.strictEqual(parsed[0].snippet, 'Sample & docs');

  // 3. Fallback to open JSON APIs when DuckDuckGo returns HTTP 202 bot-check (without bypassing DDG)
  const origFetch = global.fetch;
  try {
    global.fetch = async (url) => {
      const s = String(url);
      if (s.includes('html.duckduckgo.com')) {
        return { ok: false, status: 202, text: async () => 'Please solve anomaly bot check' };
      }
      if (s.includes('en.wikipedia.org')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ query: { search: [{ title: 'OAuth', snippet: 'Open <b>authorization</b> standard' }] } }),
        };
      }
      if (s.includes('api.duckduckgo.com')) {
        return { ok: true, status: 200, json: async () => ({ AbstractURL: '', RelatedTopics: [] }) };
      }
      if (s.includes('api.stackexchange.com')) {
        return { ok: true, status: 200, json: async () => ({ items: [] }) };
      }
      if (s.includes('hn.algolia.com')) {
        return { ok: true, status: 200, json: async () => ({ hits: [{ title: 'HN OAuth', url: 'https://news.ycombinator.com/item?id=1', points: 42 }] }) };
      }
      return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
    };

    const res = await websearch.webSearch({ query: 'oauth', max_results: 4 });
    assert.strictEqual(res.ok, true);
    assert.ok(res.content.includes('open-apis'));
    assert.ok(res.content.includes('https://en.wikipedia.org/wiki/OAuth'));
    assert.ok(res.content.includes('https://news.ycombinator.com/item?id=1'));

    // 4. Localhost blocking & anti-bot detection in fetchUrl
    const localBlocked = await websearch.fetchUrl({ url: 'http://127.0.0.1:8080/admin' });
    assert.strictEqual(localBlocked.ok, false);
    assert.ok(localBlocked.content.includes('local or private-network'));

    global.fetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'text/html' },
      text: async () => '<html><body>Please verify you are human (cf-browser-verification)</body></html>',
    });
    const gated = await websearch.fetchUrl({ url: 'https://example.org/protected' });
    assert.strictEqual(gated.ok, false);
    assert.ok(gated.content.includes('anti-bot or CAPTCHA'));
  } finally {
    global.fetch = origFetch;
  }

  return { ok: true };
}

module.exports = { runWebsearchUnitTests };
