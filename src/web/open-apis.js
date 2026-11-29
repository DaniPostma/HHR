'use strict';

const { decodeEntities, stripTags, timedFetch } = require('./entities');

async function searchDuckDuckGoApi(query, max, ua) {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const res = await timedFetch(url, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
  if (!res.ok) return [];
  const data = await res.json();
  const out = [];
  if (data.AbstractURL && (data.AbstractText || data.Heading)) {
    out.push({ title: data.Heading || data.AbstractSource || query, url: data.AbstractURL, snippet: data.AbstractText || '' });
  }
  const collect = (items) => {
    for (const item of items || []) {
      if (out.length >= max) break;
      if (Array.isArray(item.Topics)) { collect(item.Topics); continue; }
      if (item.FirstURL && item.Text) {
        out.push({ title: item.Text.split(' - ')[0].slice(0, 90), url: item.FirstURL, snippet: item.Text });
      }
    }
  };
  collect(data.Results);
  collect(data.RelatedTopics);
  return out.slice(0, max);
}

async function searchWikipedia(query, max, ua) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&utf8=&format=json&srlimit=${max}`;
  const res = await timedFetch(url, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
  if (!res.ok) return [];
  const data = await res.json();
  const list = (data && data.query && data.query.search) || [];
  return list.slice(0, max).map((item) => ({
    title: `${item.title} — Wikipedia`,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(item.title || '').replace(/\s+/g, '_'))}`,
    snippet: stripTags(item.snippet || ''),
  }));
}

async function searchStackExchange(query, max, ua) {
  const url = `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=${encodeURIComponent(query)}&site=stackoverflow&pagesize=${max}`;
  const res = await timedFetch(url, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
  if (!res.ok) return [];
  const data = await res.json();
  return ((data && data.items) || []).slice(0, max).map((item) => ({
    title: decodeEntities(item.title || ''),
    url: String(item.link || ''),
    snippet: Array.isArray(item.tags) ? `Tags: ${item.tags.join(', ')} (score: ${item.score || 0})` : '',
  })).filter((r) => r.url);
}

async function searchHackerNews(query, max, ua) {
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=${max}`;
  const res = await timedFetch(url, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
  if (!res.ok) return [];
  const data = await res.json();
  return ((data && data.hits) || []).slice(0, max).map((hit) => ({
    title: String(hit.title || hit.story_title || ''),
    url: String(hit.url || (hit.objectID ? `https://news.ycombinator.com/item?id=${hit.objectID}` : '')),
    snippet: stripTags(hit.story_text || hit.comment_text || (hit.points ? `${hit.points} points on HN` : '')),
  })).filter((r) => r.url && r.title);
}

async function searchOpenApis(query, max, ua) {
  const providers = [
    ['ddg-api', searchDuckDuckGoApi],
    ['wikipedia', searchWikipedia],
    ['stackoverflow', searchStackExchange],
    ['hn', searchHackerNews],
  ];
  const settled = await Promise.allSettled(providers.map(([, fn]) => fn(query, max, ua)));
  const buckets = [];
  const usedSources = [];
  settled.forEach((entry, idx) => {
    if (entry.status === 'fulfilled' && Array.isArray(entry.value) && entry.value.length > 0) {
      usedSources.push(providers[idx][0]);
      buckets.push(entry.value);
    }
  });

  const merged = [];
  const seen = new Set();
  for (let round = 0; merged.length < max && buckets.length > 0; round += 1) {
    let pushedThisRound = false;
    for (const list of buckets) {
      if (merged.length >= max) break;
      const item = list[round];
      if (!item || !item.url || seen.has(item.url)) continue;
      seen.add(item.url);
      merged.push(item);
      pushedThisRound = true;
    }
    if (!pushedThisRound && round >= max) break;
  }
  return { results: merged.slice(0, max), sources: usedSources };
}

module.exports = {
  searchDuckDuckGoApi,
  searchWikipedia,
  searchStackExchange,
  searchHackerNews,
  searchOpenApis,
};
