#include "markdown_parser.hpp"

namespace hhr_gui {

const std::string& markdown_parser_css() {
  static const std::string css = R"CSS(
  .prose { color: var(--fg-soft); font-size: 14.5px; line-height: 1.68; word-break: break-word; }
  .prose h1, .prose h2, .prose h3 { color: var(--fg); margin: 16px 0 6px; line-height: 1.3; font-weight: 600; }
  .prose h1 { font-size: 17px; } .prose h2 { font-size: 15.5px; } .prose h3 { font-size: 14px; }
  .prose p { margin: 0 0 10px; }
  .prose ul, .prose ol { margin: 4px 0 11px; padding-left: 22px; }
  .prose li { margin-bottom: 4px; }
  .prose blockquote {
    margin: 8px 0 12px; padding: 6px 12px; border-left: 3px solid var(--accent-border);
    background: var(--pill-bg); border-radius: 0 8px 8px 0; color: var(--fg-soft);
  }
  .prose hr { border: none; border-top: 1px solid var(--border); margin: 14px 0; }
  .prose table { width: 100%; border-collapse: collapse; margin: 10px 0 14px; font-size: 13px; }
  .prose th, .prose td { border: 1px solid var(--border); padding: 6px 10px; text-align: left; }
  .prose th { background: var(--pill-bg); color: var(--fg); font-weight: 600; }
  .prose strong { color: var(--fg); font-weight: 600; }
  .prose em { font-style: italic; }
  .prose a { color: var(--accent); text-decoration: underline; text-underline-offset: 2px; }
  .prose code.inline {
    font-family: var(--mono); font-size: 12.5px; padding: 1.5px 6px; border-radius: 5px;
    background: var(--inline-code-bg); color: var(--inline-code-fg);
  }
  .stream-caret {
    display: inline-block; width: 7px; height: 14px; background: var(--accent);
    vertical-align: text-bottom; margin-left: 2px; border-radius: 2px; animation: pulse .9s infinite;
  }
)CSS";
  return css;
}

const std::string& markdown_parser_js() {
  static const std::string js = R"JS(
  function inlineMd(line) {
    let s = escHtml(line);
    s = s.replace(/`([^`]+)`/g, '<code class="inline">$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
    return s;
  }

  function renderMarkdown(mdText, streaming = false) {
    const src = String(mdText || '');
    const parts = src.split(/```([A-Za-z0-9_+-]*)\n([\s\S]*?)```/g);
    let html = '';
    for (let i = 0; i < parts.length; i += 3) {
      const prose = parts[i] || '';
      if (prose.trim()) {
        const blocks = prose.trim().split(/\n{2,}/);
        for (const blk of blocks) {
          const lines = blk.split('\n');
          if (lines.length === 1 && /^---+$/.test(lines[0].trim())) {
            html += '<hr>';
          } else if (/^#{1,3}\s+/.test(lines[0]) && lines.length === 1) {
            const lvl = Math.min(3, lines[0].match(/^#+/)[0].length);
            html += `<h${lvl}>${inlineMd(lines[0].replace(/^#+\s+/, ''))}</h${lvl}>`;
          } else if (lines.every((l) => /^\s*>\s?/.test(l))) {
            html += `<blockquote>${lines.map((l) => inlineMd(l.replace(/^\s*>\s?/, ''))).join('<br>')}</blockquote>`;
          } else if (lines.length >= 2 && lines[0].includes('|') && /^\|?[\s:|-]+\|?$/.test(lines[1].trim())) {
            const splitRow = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => inlineMd(c.trim()));
            const headers = splitRow(lines[0]);
            const bodyRows = lines.slice(2).map(splitRow);
            html += `<table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${bodyRows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
          } else if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
            html += '<ul>' + lines.map((l) => `<li>${inlineMd(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('') + '</ul>';
          } else if (lines.every((l) => /^\s*\d+\.\s+/.test(l))) {
            html += '<ol>' + lines.map((l) => `<li>${inlineMd(l.replace(/^\s*\d+\.\s+/, ''))}</li>`).join('') + '</ol>';
          } else {
            html += `<p>${lines.map(inlineMd).join('<br>')}</p>`;
          }
        }
      }
      if (i + 2 < parts.length) {
        const lang = (parts[i + 1] || 'code').trim();
        const code = (parts[i + 2] || '').replace(/\n$/, '');
        const b64 = btoa(unescape(encodeURIComponent(code)));
        html += `<div class="code-card"><div class="code-head"><span>${escHtml(lang)}</span><button class="copy-btn" data-b64="${b64}" onclick="window.__hhrCopy(this)">${ICON_COPY} Copy</button></div><pre>${highlightCode(code, lang)}</pre></div>`;
      }
    }
    if (streaming) html += '<span class="stream-caret"></span>';
    return `<div class="prose">${html}</div>`;
  }
)JS";
  return js;
}

} // namespace hhr_gui
