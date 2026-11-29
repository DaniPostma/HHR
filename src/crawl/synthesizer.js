'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { crawlSlug, crawlStorageDir } = require('./seed-resolver');

function fingerprintText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function classifyTopic(blockText, pageTitle, currentHeading) {
  const src = `${currentHeading || ''} ${blockText || ''} ${pageTitle || ''}`.toLowerCase();
  if (/overview|introduction|what is|definition|summary|history|background/.test(src)) return 'Overview & Core Concepts';
  if (/architecture|design|mechanism|how it works|protocol|algorithm|method|implementation/.test(src)) return 'Architecture & Mechanics';
  if (/application|use case|example|benchmark|performance|comparison|limitation|challenge/.test(src)) return 'Applications, Benchmarks & Limits';
  if (/security|risk|privacy|safety|compliance|vulnerab/.test(src)) return 'Security & Reliability';
  if (blockText && blockText.startsWith('```')) return 'Code & Technical Snippets';
  if (blockText && blockText.startsWith('| ')) return 'Structured Data & Tables';
  return 'Key Findings & Details';
}

function safePageFileName(index, url) {
  let host = 'page';
  try { host = new URL(url).hostname.replace(/[^a-z0-9.-]+/gi, '-'); } catch {}
  return `${String(index).padStart(2, '0')}-${host.slice(0, 48)}.md`;
}

function displayPathShort(absPath) {
  const home = require('node:os').homedir();
  return absPath.startsWith(home) ? `~${absPath.slice(home.length)}` : absPath;
}

function synthesizeCrawlReport(options = {}) {
  const target = String(options.target || 'crawl').trim();
  const slug = options.slug || crawlSlug(target);
  const outDir = options.outDir || crawlStorageDir(slug);
  const pages = Array.isArray(options.pages) ? options.pages.filter((p) => p && p.url) : [];
  const createdAt = options.createdAt || new Date().toISOString();

  const seenFingerprints = new Set();
  const topicBuckets = new Map();
  const sourceIndex = new Map();

  pages.forEach((p, idx) => {
    sourceIndex.set(p.url, idx + 1);
  });

  for (const page of pages) {
    const srcNum = sourceIndex.get(page.url) || 1;
    let activeHeading = '';
    const blocks = Array.isArray(page.blocks) ? page.blocks : [];
    for (const blk of blocks) {
      if (!blk || !blk.text) continue;
      const text = String(blk.text).trim();
      if (blk.kind === 'heading') {
        activeHeading = text.replace(/^#{1,3}\s+/, '').replace(/\s*\[\s*edit\s*\]\s*/gi, '').replace(/\s+/g, ' ').trim();
        continue;
      }
      if (text.length < 30 && blk.kind !== 'code' && blk.kind !== 'table') continue;
      const fp = fingerprintText(text);
      if (!fp || seenFingerprints.has(fp)) continue;
      seenFingerprints.add(fp);

      const topic = classifyTopic(text, page.title, activeHeading);
      if (!topicBuckets.has(topic)) topicBuckets.set(topic, []);
      const bucket = topicBuckets.get(topic);
      if (bucket.length < 10) {
        bucket.push({
          heading: activeHeading,
          text: text.length > 520 && blk.kind === 'paragraph' ? `${text.slice(0, 517)}...` : text,
          kind: blk.kind || 'paragraph',
          sourceNum: srcNum,
          sourceUrl: page.url,
          sourceTitle: page.title || page.url,
        });
      }
    }
  }

  const hosts = [...new Set(pages.map((p) => { try { return new URL(p.url).hostname; } catch { return ''; } }).filter(Boolean))];
  const totalWords = pages.reduce((acc, p) => acc + (Number(p.wordCount) || 0), 0);
  const topicNames = [...topicBuckets.keys()];

  const lines = [
    `# Crawl Report: ${target}`,
    '',
    `> Synthesized by HHR Crawler · ${pages.length} page${pages.length === 1 ? '' : 's'} · ${hosts.length} host${hosts.length === 1 ? '' : 's'} · ${totalWords.toLocaleString()} words indexed · ${createdAt}`,
    '',
    '## Executive Summary',
    '',
    pages.length > 0
      ? `Crawled **${pages.length} live page${pages.length === 1 ? '' : 's'}** across **${hosts.join(', ') || 'web sources'}** for target \`${target}\`. Consolidated **${seenFingerprints.size} deduplicated findings** across **${topicNames.length || 1} topic area${topicNames.length === 1 ? '' : 's'}** (${topicNames.join(', ') || 'General Summary'}).`
      : `No extractable page content was captured for target \`${target}\`.`,
    '',
  ];

  if (pages.length > 0 && topicBuckets.size === 0) {
    lines.push('## Key Findings', '');
    pages.forEach((p, idx) => {
      const snip = String(p.description || p.markdown || '').trim().slice(0, 400);
      if (snip) lines.push(`- **${p.title || p.url}:** ${snip} [[${idx + 1}](${p.url})]`);
    });
    lines.push('');
  } else {
    const orderedTopics = [
      'Overview & Core Concepts',
      'Architecture & Mechanics',
      'Applications, Benchmarks & Limits',
      'Security & Reliability',
      'Structured Data & Tables',
      'Code & Technical Snippets',
      'Key Findings & Details',
    ].filter((name) => topicBuckets.has(name));

    for (const topic of orderedTopics) {
      lines.push(`## ${topic}`, '');
      for (const item of topicBuckets.get(topic)) {
        const cite = `[[${item.sourceNum}](${item.sourceUrl})]`;
        if (item.kind === 'code' || item.kind === 'table') {
          const prefix = item.heading ? `**${item.heading}** ` : '';
          lines.push(`${prefix}${cite}:`, '', item.text, '');
        } else {
          const lead = item.heading && item.heading.toLowerCase() !== topic.toLowerCase()
            ? `**${item.heading}:** `
            : '';
          const body = item.text.replace(/^-\s+/, '');
          lines.push(`- ${lead}${body} ${cite}`);
        }
      }
      lines.push('');
    }
  }

  lines.push('## Sources & Captured Pages', '');
  lines.push('| # | Title | URL | Words | Timestamp |');
  lines.push('| --- | --- | --- | ---: | --- |');
  pages.forEach((p, idx) => {
    const title = String(p.title || p.url).replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 90);
    const ts = p.fetchedAt || createdAt;
    lines.push(`| ${idx + 1} | ${title} | [${p.url}](${p.url}) | ${Number(p.wordCount) || 0} | ${ts} |`);
  });

  const reportPath = path.join(outDir, 'report.md');
  lines.push('', `**Local Archive:** \`${displayPathShort(reportPath)}\``, '');

  const reportMarkdown = lines.join('\n');

  // Persist raw pages, index.json, and unified report.md
  const pagesDir = path.join(outDir, 'pages');
  fs.mkdirSync(pagesDir, { recursive: true });
  const savedPages = pages.map((p, idx) => {
    const fileName = safePageFileName(idx + 1, p.url);
    const pagePath = path.join(pagesDir, fileName);
    const body = [
      `# ${p.title || p.url}`,
      '',
      `Source: ${p.url}`,
      `Captured: ${p.fetchedAt || createdAt}`,
      '',
      p.markdown || (Array.isArray(p.blocks) ? p.blocks.map((b) => b.text).join('\n\n') : ''),
      '',
    ].join('\n');
    fs.writeFileSync(pagePath, body, 'utf8');
    return {
      index: idx + 1,
      url: p.url,
      title: p.title || p.url,
      wordCount: Number(p.wordCount) || 0,
      fetchedAt: p.fetchedAt || createdAt,
      file: `pages/${fileName}`,
    };
  });

  const indexPayload = {
    version: 1,
    target,
    mode: options.mode || 'url',
    slug,
    createdAt,
    reportPath,
    pageCount: savedPages.length,
    findingCount: seenFingerprints.size,
    pages: savedPages,
  };
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(indexPayload, null, 2) + '\n', 'utf8');
  fs.writeFileSync(reportPath, reportMarkdown, 'utf8');

  return {
    ok: true,
    slug,
    outDir,
    reportPath,
    displayReportPath: displayPathShort(reportPath),
    reportMarkdown,
    findingCount: seenFingerprints.size,
    pages: savedPages,
    topics: [...topicBuckets.entries()].map(([name, items]) => ({ name, items })),
  };
}

module.exports = {
  fingerprintText,
  classifyTopic,
  synthesizeCrawlReport,
};
