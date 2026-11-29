'use strict';

const { decodeEntities, stripTags, timedFetch } = require('./entities');

function parseDuckDuckGo(html, max) {
  const results = [];
  const blocks = String(html).split(/<div[^>]+class="[^"]*result__body[^"]*"/i).slice(1);
  for (const block of blocks) {
    const link = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!link) continue;
    let url = decodeEntities(link[1]);
    const redirect = /[?&]uddg=([^&]+)/.exec(url);
    if (redirect) { try { url = decodeURIComponent(redirect[1]); } catch (_) { /* keep raw */ } }
    if (url.startsWith('//')) url = `https:${url}`;
    const snip = /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(block)
      || /<div[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block);
    results.push({ title: stripTags(link[2]), url, snippet: snip ? stripTags(snip[1]) : '' });
    if (results.length >= max) break;
  }
  return results;
}

async function searchDuckDuckGo(query, max, ua) {
  const res = await timedFetch('https://html.duckduckgo.com/html/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': ua },
    body: `q=${encodeURIComponent(query)}`,
  });
  const html = await res.text();
  const results = parseDuckDuckGo(html, max);
  if (!results.length) {
    if (res.status === 202 || /anomaly|captcha|unusual traffic|are you a human/i.test(html)) {
      const error = new Error('DuckDuckGo showed a bot-check, so no results were returned.');
      error.blocked = true;
      throw error;
    }
    if (!res.ok) throw new Error(`DuckDuckGo returned HTTP ${res.status}`);
  }
  return results;
}

module.exports = { parseDuckDuckGo, searchDuckDuckGo };
