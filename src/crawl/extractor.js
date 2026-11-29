'use strict';

const { decodeEntities } = require('../web/entities');
const { normalizeHttpUrl } = require('./seed-resolver');

const TAG_RE = /<(?:[^>"']|"[^"]*"|'[^']*')*>/g;

function stripTags(html) {
  return decodeEntities(String(html || '').replace(TAG_RE, ' '))
    .replace(/\s*\[\s*edit\s*\]\s*/gi, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

function extractTitle(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? stripTags(m[1]).slice(0, 240) : '';
}

function extractDescription(html) {
  const m = /<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["'][^>]*>/i.exec(html)
    || /<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["'][^>]*>/i.exec(html);
  return m ? decodeEntities(m[1]).trim().slice(0, 500) : '';
}

function extractOutboundLinks(html, baseUrl, maxLinks = 40) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null && out.length < maxLinks) {
    const rawHref = decodeEntities(m[1]).trim();
    if (!rawHref || rawHref.startsWith('#') || /^(?:javascript|mailto|tel|data):/i.test(rawHref)) continue;
    let abs = '';
    try { abs = new URL(rawHref, baseUrl).href; } catch { abs = ''; }
    const norm = normalizeHttpUrl(abs);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    const label = stripTags(m[2]).slice(0, 140);
    if (label.length < 2) continue;
    out.push({ url: norm, text: label });
  }
  return out;
}

function formatTableBlock(tableHtml) {
  const rows = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rm;
  while ((rm = rowRe.exec(tableHtml)) !== null && rows.length < 24) {
    const cells = [];
    const cellRe = /<(t[hd])\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let cm;
    while ((cm = cellRe.exec(rm[1])) !== null && cells.length < 10) {
      cells.push(stripTags(cm[2]).replace(/\|/g, '\\|').slice(0, 80));
    }
    if (cells.length) rows.push(cells);
  }
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const normRow = (r) => `| ${Array.from({ length: width }, (_, i) => r[i] || '').join(' | ')} |`;
  const lines = [normRow(rows[0]), `| ${Array.from({ length: width }, () => '---').join(' | ')} |`];
  for (const r of rows.slice(1)) lines.push(normRow(r));
  return lines.join('\n');
}

function htmlToMarkdown(rawHtml, baseUrl = 'https://example.com/') {
  const raw = String(rawHtml || '');
  const title = extractTitle(raw);
  const description = extractDescription(raw);
  const links = extractOutboundLinks(raw, baseUrl);

  let clean = raw
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|iframe|nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  const codeBlocks = [];
  clean = clean.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
    const code = decodeEntities(inner.replace(/<[^>]+>/g, '')).trim().slice(0, 1600);
    if (!code) return '\n';
    const token = `\n@@HHR_CODE_${codeBlocks.length}@@\n`;
    codeBlocks.push(`\`\`\`\n${code}\n\`\`\``);
    return token;
  });

  const tables = [];
  clean = clean.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (tbl) => {
    const md = formatTableBlock(tbl);
    if (!md) return '\n';
    const token = `\n@@HHR_TBL_${tables.length}@@\n`;
    tables.push(md);
    return token;
  });

  clean = clean
    .replace(/<h1\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/h1>/gi, (_, t) => `\n# ${stripTags(t)}\n`)
    .replace(/<h2\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/h2>/gi, (_, t) => `\n## ${stripTags(t)}\n`)
    .replace(/<h3\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/h3>/gi, (_, t) => `\n### ${stripTags(t)}\n`)
    .replace(/<li\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/li>/gi, (_, t) => {
      const txt = stripTags(t);
      return txt ? `\n- ${txt}\n` : '\n';
    })
    .replace(/<\/(p|div|section|article|blockquote|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(TAG_RE, ' ');

  let md = decodeEntities(clean)
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  codeBlocks.forEach((blk, idx) => { md = md.replace(`@@HHR_CODE_${idx}@@`, blk); });
  tables.forEach((tbl, idx) => { md = md.replace(`@@HHR_TBL_${idx}@@`, tbl); });

  const blocks = [];
  for (const chunk of md.split(/\n{2,}/)) {
    const line = chunk.trim();
    if (!line) continue;
    const isHeading = /^#{1,3}\s/.test(line);
    const kind = isHeading ? 'heading'
      : line.startsWith('```') ? 'code'
        : line.startsWith('| ') ? 'table'
          : line.startsWith('- ') ? 'list'
            : 'paragraph';
    if (kind === 'paragraph' && line.length < 35) continue;
    blocks.push({ kind, text: line.slice(0, 1800) });
    if (blocks.length >= 90) break;
  }

  return {
    url: baseUrl,
    title: title || baseUrl,
    description,
    markdown: md.slice(0, 24000),
    blocks,
    links,
    wordCount: md ? md.split(/\s+/).length : 0,
  };
}

module.exports = {
  extractTitle,
  extractDescription,
  extractOutboundLinks,
  htmlToMarkdown,
};
