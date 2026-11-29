'use strict';

async function runSearchCli(args) {
  const websearch = require('../websearch');
  let maxResults = 6;
  const queryParts = [];
  for (let i = 1; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--json') continue;
    if (a === '--max' && args[i + 1]) maxResults = Number(args[++i]) || 6;
    else if (a.startsWith('--max=')) maxResults = Number(a.slice(6)) || 6;
    else queryParts.push(a);
  }
  const query = queryParts.join(' ').trim();
  if (!query) {
    console.error('Usage: hhr search <query> [--json] [--max <n>]');
    process.exit(1);
  }
  const res = await websearch.webSearch({ query, max_results: maxResults });
  if (args.includes('--json')) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    console.log(res.content);
  }
  process.exit(res.ok ? 0 : 1);
}

module.exports = { runSearchCli };
