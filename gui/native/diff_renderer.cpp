#include "diff_renderer.hpp"

namespace hhr_gui {

const std::string& diff_renderer_css() {
  static const std::string css = R"CSS(
  .diff-stats-pill {
    font-family: var(--mono); font-size: 11px; padding: 1px 7px; border-radius: 999px;
    background: var(--pill-bg); border: 1px solid var(--border); display: inline-flex; gap: 5px;
  }
  .diff-stats-pill .st-add { color: #22863a; font-weight: 600; }
  .diff-stats-pill .st-del { color: #cb2431; font-weight: 600; }
  html[data-theme="dark"] .diff-stats-pill .st-add { color: #6ee7b7; }
  html[data-theme="dark"] .diff-stats-pill .st-del { color: #fca5a5; }

  .diff-view {
    border-top: 1px solid var(--border); background: var(--diff-bg); color: var(--diff-fg);
    font-family: var(--mono); font-size: 12px; line-height: 1.55; overflow-x: auto;
  }
  .diff-row {
    display: flex; align-items: stretch; min-width: max-content; width: 100%; padding: 0 10px 0 0;
  }
  .diff-row.add { background: var(--diff-add-bg); }
  .diff-row.del { background: var(--diff-del-bg); }
  .diff-row.meta { background: var(--diff-meta-bg); color: var(--diff-meta-fg); }
  .diff-row.divider { color: var(--muted); font-style: italic; padding: 3px 12px; background: var(--diff-foot-bg); }
  .diff-gutter {
    user-select: none; flex-shrink: 0; width: 54px; padding: 0 8px 0 6px; text-align: right;
    color: var(--diff-gutter-fg); font-size: 11px; border-right: 1px solid var(--border);
    display: inline-flex; justify-content: flex-end; gap: 5px;
  }
  .diff-row.add .diff-gutter { color: var(--diff-add-fg); background: var(--diff-add-gutter); font-weight: 600; }
  .diff-row.del .diff-gutter { color: var(--diff-del-fg); background: var(--diff-del-gutter); font-weight: 600; }
  .diff-code { padding: 0 10px; white-space: pre; flex: 1; }
  .diff-view .tok-kw { color: var(--diff-kw); }
  .diff-view .tok-str { color: var(--diff-str); }
  .diff-view .tok-cm { color: var(--diff-cm); }
  .diff-view .tok-num { color: var(--diff-num); }
  .diff-foot {
    padding: 5px 12px; font-family: var(--ui); font-size: 11.5px; color: var(--diff-foot-fg);
    background: var(--diff-foot-bg); border-top: 1px solid var(--border);
    display: flex; justify-content: space-between; align-items: center; cursor: pointer;
  }
  .diff-foot:hover { color: var(--fg); }
)CSS";
  return css;
}

const std::string& diff_renderer_js() {
  static const std::string js = R"JS(
  function annotateDiffLines(lines) {
    let oldLn = 1;
    let newLn = 1;
    return lines.map((raw) => {
      const s = String(raw || '');
      const hunk = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(s);
      if (hunk) {
        oldLn = Math.max(0, Number(hunk[1]) || 0);
        newLn = Math.max(0, Number(hunk[2]) || 0);
        return { raw: s, kind: 'meta', lineNum: null };
      }
      if (s.startsWith('+++') || s.startsWith('---')) return { raw: s, kind: 'meta', lineNum: null };
      if (s.startsWith('-')) return { raw: s, kind: 'del', lineNum: Math.max(1, oldLn++) };
      if (s.startsWith('+')) return { raw: s, kind: 'add', lineNum: Math.max(1, newLn++) };
      const lineNum = Math.max(1, newLn);
      newLn += 1;
      oldLn += 1;
      return { raw: s, kind: 'ctx', lineNum };
    });
  }

  function renderDiffHtml(diffLines, fileTitle, expanded = false) {
    const lang = langFromTitle(fileTitle);
    const annotated = annotateDiffLines(diffLines);
    const pool = annotated.filter((e) => e.kind !== 'meta' && (e.raw !== '' || e.lineNum != null));
    const source = pool.length ? pool : annotated;
    let added = 0;
    let removed = 0;
    for (const r of diffLines) {
      const l = String(r || '');
      if (l.startsWith('+') && !l.startsWith('+++')) added += 1;
      else if (l.startsWith('-') && !l.startsWith('---')) removed += 1;
    }

    let visible = source;
    let collapsedTruncated = 0;
    if (!expanded && source.length > 10) {
      const firstChange = source.findIndex((e) => e.kind === 'add' || e.kind === 'del');
      const startIdx = firstChange > 1 ? firstChange - 1 : 0;
      const slice = source.slice(startIdx, startIdx + 7);
      const delRows = source.filter((e) => e.kind === 'del');
      const addRows = source.filter((e) => e.kind === 'add');
      if (delRows.length && addRows.length && (!slice.some((e) => e.kind === 'del') || !slice.some((e) => e.kind === 'add'))) {
        const headDel = delRows.slice(0, 3);
        const hiddenDel = delRows.length - headDel.length;
        const headAdd = addRows.slice(0, 4);
        visible = [...headDel];
        if (hiddenDel > 0) visible.push({ kind: 'divider', text: `… -${hiddenDel} more removed line${hiddenDel === 1 ? '' : 's'}` });
        visible.push(...headAdd);
        collapsedTruncated = Math.max(0, source.length - headDel.length - headAdd.length);
      } else {
        visible = slice;
        collapsedTruncated = Math.max(0, source.length - (startIdx + slice.length));
      }
    }

    const rowsHtml = visible.map((entry) => {
      if (entry.kind === 'divider') {
        return `<div class="diff-row divider">${escHtml(entry.text)}</div>`;
      }
      if (entry.kind === 'meta') {
        return `<div class="diff-row meta"><span class="diff-gutter"></span><span class="diff-code">${escHtml(entry.raw)}</span></div>`;
      }
      const sign = entry.kind === 'add' ? '+' : entry.kind === 'del' ? '-' : ' ';
      const numStr = entry.lineNum != null ? String(entry.lineNum) : '';
      const codeHtml = highlightCodeLine(entry.raw.slice(1), lang);
      return `<div class="diff-row ${entry.kind}"><span class="diff-gutter"><span>${numStr}</span><span>${sign}</span></span><span class="diff-code">${codeHtml}</span></div>`;
    }).join('');

    const footHtml = source.length > 10
      ? `<div class="diff-foot" data-diff-toggle="1"><span>${expanded ? `Showing all ${source.length} lines · click to collapse` : `… ${collapsedTruncated} more lines · click to expand full diff`}</span><span>${expanded ? 'Collapse' : 'Expand'}</span></div>`
      : '';

    return {
      added,
      removed,
      html: `<div class="diff-view">${rowsHtml}${footHtml}</div>`,
    };
  }
)JS";
  return js;
}

} // namespace hhr_gui
