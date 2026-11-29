#include "syntax_highlight.hpp"

namespace hhr_gui {

const std::string& syntax_highlight_css() {
  static const std::string css = R"CSS(
  .code-card {
    background: var(--code-bg); border: 1px solid var(--border); border-radius: 12px;
    margin: 10px 0 14px; overflow: hidden;
  }
  .code-head {
    background: var(--code-head); padding: 6px 12px; display: flex; justify-content: space-between; align-items: center;
    border-bottom: 1px solid rgba(255,255,255,.08); font-family: var(--mono); font-size: 11.5px; color: #a8a49b;
  }
  .copy-btn {
    background: transparent; border: none; color: #a8a49b; cursor: pointer; font-family: var(--ui);
    font-size: 11.5px; padding: 2px 7px; border-radius: 6px; display: inline-flex; align-items: center; gap: 5px;
  }
  .copy-btn:hover { background: rgba(255,255,255,.08); color: #ffffff; }
  .code-card pre {
    margin: 0; padding: 12px 14px; overflow-x: auto; font-family: var(--mono); font-size: 12.5px; line-height: 1.5; color: var(--code-fg);
  }
  .tok-kw { color: #8aa4ff; } .tok-str { color: #96d19e; } .tok-cm { color: #7e8494; font-style: italic; } .tok-num { color: #e2be7d; }
)CSS";
  return css;
}

const std::string& syntax_highlight_js() {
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
)JS";
  return js;
}

} // namespace hhr_gui
