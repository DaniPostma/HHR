# HHR Web Search & Fetch Stack (`src/web/`)

Modular HTTP search, HTML-to-text, SSRF protection, and fallback open-API clients backing `src/websearch.js`.

## Modules

- `entities.js` — `decodeEntities`, `stripTags`, `htmlToText`, `isBlockedLocalHost`, `isAntiBotChallenge`, `timedFetch`.
- `paid-providers.js` — `readConfiguredKeys`, `searchSearxng` (`SEARXNG_URL`), `searchTavily` (`TAVILY_API_KEY`), `searchBrave` (`BRAVE_API_KEY`).
- `ddg-html.js` — `parseDuckDuckGo`, `searchDuckDuckGo` (with anti-bot detection).
- `open-apis.js` — `searchOpenApis` aggregating `searchDuckDuckGoApi`, `searchWikipedia`, `searchStackExchange`, and `searchHackerNews`.

See [DevTools & Code Intelligence](../../docs/devtools-and-intelligence.md).
