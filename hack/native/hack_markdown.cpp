#include "hack_markdown.hpp"

namespace hhr_hack {

const std::string& hack_markdown_css() {
  static const std::string css = R"CSS(
  .prose { color: var(--fg-soft); font-size: 14px; line-height: 1.65; word-break: break-word; }
  .prose h1, .prose h2, .prose h3 { color: var(--fg); margin: 14px 0 6px; line-height: 1.3; font-weight: 600; }
  .prose h1 { font-size: 16.5px; } .prose h2 { font-size: 15px; } .prose h3 { font-size: 13.5px; }
  .prose p { margin: 0 0 9px; }
  .prose ul, .prose ol { margin: 4px 0 10px; padding-left: 20px; }
  .prose li { margin-bottom: 4px; }
  .prose blockquote {
    margin: 8px 0 10px; padding: 6px 12px; border-left: 3px solid var(--accent-border);
    background: var(--pill-bg); border-radius: 0 8px 8px 0; color: var(--fg-soft);
  }
  .prose hr { border: none; border-top: 1px solid var(--border); margin: 12px 0; }
  .prose table { width: 100%; border-collapse: collapse; margin: 8px 0 12px; font-size: 12.5px; }
  .prose th, .prose td { border: 1px solid var(--border); padding: 5px 9px; text-align: left; }
  .prose th { background: var(--pill-bg); color: var(--fg); font-weight: 600; }
  .prose strong { color: var(--fg); font-weight: 600; }
  .prose em { font-style: italic; }
  .prose a { color: var(--sky); text-decoration: underline; text-underline-offset: 2px; }
  .prose code.inline {
    font-family: var(--mono); font-size: 12px; padding: 1.5px 6px; border-radius: 5px;
    background: var(--inline-code-bg); color: var(--inline-code-fg);
  }
  .stream-caret {
    display: inline-block; width: 7px; height: 14px; background: var(--accent);
    vertical-align: text-bottom; margin-left: 2px; border-radius: 2px; animation: pulse .9s infinite;
  }
  .code-card {
    background: var(--code-bg); border: 1px solid var(--border); border-radius: 10px;
    margin: 8px 0 12px; overflow: hidden;
  }
  .code-head {
    background: var(--code-head); padding: 5px 11px; display: flex; justify-content: space-between; align-items: center;
    border-bottom: 1px solid rgba(255,255,255,.08); font-family: var(--mono); font-size: 11px; color: #a8a49b;
  }
  .copy-btn {
    background: transparent; border: none; color: #a8a49b; cursor: pointer; font-family: var(--ui);
    font-size: 11px; padding: 2px 7px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px;
  }
  .copy-btn:hover { background: rgba(255,255,255,.08); color: #ffffff; }
  .code-card pre {
    margin: 0; padding: 10px 12px; overflow-x: auto; font-family: var(--mono); font-size: 12px; line-height: 1.5; color: var(--code-fg);
  }
  .tok-kw { color: #8aa4ff; } .tok-str { color: #96d19e; } .tok-cm { color: #7e8494; font-style: italic; } .tok-num { color: #e2be7d; }
)CSS";
  return css;
}

const std::string& hack_markdown_js() {
  static const std::string js = R"JS(
  const CODE_KEYWORDS = new Set([
    'const', 'let', 'var', 'function', 'async', 'await', 'return', 'if', 'else', 'for', 'while',
    'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'new', 'class',
    'extends', 'import', 'from', 'export', 'default', 'require', 'module', 'def', 'fn', 'pub',
    'struct', 'impl', 'enum', 'match', 'type', 'interface', 'true', 'false', 'null', 'undefined',
    'void', 'auto', 'using', 'namespace', 'include', 'int', 'double', 'bool', 'char', 'std',
  ]);

  function langFromTitle(title) {
    const m = /\.([a-z0-9]+)$/i.exec(String(title || '').trim());
    if (!m) return '';
    const ext = m[1].toLowerCase();
    return ({ mjs: 'js', cjs: 'js', jsx: 'js', tsx: 'ts', sh: 'bash', yml: 'yaml', hpp: 'cpp', h: 'cpp', cc: 'cpp' })[ext] || ext;
  }

  function highlightCodeLine(rawLine, lang = '') {
    const s = String(rawLine == null ? '' : rawLine);
    const trimmed = s.trim();
    const l = String(lang || '').toLowerCase();
    if (trimmed.startsWith('//') || ((l === 'py' || l === 'python' || l === 'sh' || l === 'bash' || l === 'yaml') && trimmed.startsWith('#'))) {
      return `<span class="tok-cm">${escHtml(s)}</span>`;
    }
    let out = '';
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === "'" || ch === '"' || ch === '`') {
        let j = i + 1;
        while (j < s.length) {
          if (s[j] === '\\') { j += 2; continue; }
          if (s[j] === ch) { j++; break; }
          j++;
        }
        out += `<span class="tok-str">${escHtml(s.slice(i, j))}</span>`;
        i = j;
        continue;
      }
      if (ch === '/' && s[i + 1] === '/') {
        out += `<span class="tok-cm">${escHtml(s.slice(i))}</span>`;
        break;
      }
      if (/[A-Za-z_$]/.test(ch)) {
        let j = i + 1;
        while (j < s.length && /[A-Za-z0-9_$]/.test(s[j])) j++;
        const word = s.slice(i, j);
        out += CODE_KEYWORDS.has(word) ? `<span class="tok-kw">${escHtml(word)}</span>` : escHtml(word);
        i = j;
        continue;
      }
      if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(s[i - 1]))) {
        let j = i + 1;
        while (j < s.length && /[0-9.xXa-fA-F_]/.test(s[j])) j++;
        out += `<span class="tok-num">${escHtml(s.slice(i, j))}</span>`;
        i = j;
        continue;
      }
      out += escHtml(ch);
      i++;
    }
    return out;
  }

  function highlightCode(code, lang = '') {
    return String(code == null ? '' : code).split(/\r?\n/).map((line) => highlightCodeLine(line, lang)).join('\n');
  }

  window.__hhrHackCopy = (btn) => {
    try {
      const text = decodeURIComponent(escape(atob(btn.getAttribute('data-b64') || '')));
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
      const prev = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = prev || 'Copy'; }, 1200);
    } catch (_) {}
  };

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
        html += `<div class="code-card"><div class="code-head"><span>${escHtml(lang)}</span><button class="copy-btn" data-b64="${b64}" onclick="window.__hhrHackCopy(this)">Copy</button></div><pre>${highlightCode(code, lang)}</pre></div>`;
      }
    }
    if (streaming) html += '<span class="stream-caret"></span>';
    return `<div class="prose">${html}</div>`;
  }
)JS";
  return js;
}

} // namespace hhr_hack
