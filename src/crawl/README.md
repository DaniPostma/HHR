# HHR Live Web Crawler (`src/crawl/`)

Multi-host web crawler, HTML-to-Markdown extractor, deduplicated report synthesizer, and interactive WebKitGTK6 UI powering `hhr --crawl`.

## Modules

- `seed-resolver.js` — Resolves direct URLs or search topics concurrently via DuckDuckGo HTML and Open APIs (`4.5s` timeout), blocks local/private hosts, and manages archive directories under `~/.local/share/hhr-ai/crawls/<slug>/` (or `$HHR_CRAWL_DIR`).
- `crawler.js` — Bounded BFS crawler (`runHeadlessCrawl`, `fetchAndExtractPage`, `extractPageLinks`) honoring `--max-pages` (default `6`), `--depth` (default `1`), and `--same-origin`.
- `extractor.js` — Extracts page title, description, outbound links, and clean Markdown (capped at 24k chars/page).
- `synthesizer.js` — Fingerprints findings, buckets topics, and compiles `report.md` (`synthesizeCrawlReport`).
- `live-overlay.js` — In-page DOM inspection and progress overlay script injected into the WebKitGTK6 browser view during `--gui` crawls.
- `report-view.js` — Interactive Markdown report HTML viewer (`buildCrawlReportHtml`) with follow-up Q&A cards (`crawl_followup`).

See [Workbenches & GUIs](../../docs/workbenches-and-gui.md) and [CLI & Commands](../../docs/cli-and-commands.md).
