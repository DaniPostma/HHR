#include "tool_cards.hpp"

namespace hhr_gui {

const std::string& tool_cards_css() {
  static const std::string css = R"CSS(
  .tool-list { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
  .tool-card {
    border: 1px solid var(--border); border-radius: 11px; background: var(--chip-bg);
    overflow: hidden; transition: border-color .15s;
  }
  .tool-card.running { border-color: var(--accent-border); }
  .tool-card.fail { border-color: rgba(197, 48, 48, 0.35); }
  .tool-card-head {
    padding: 7px 11px; display: flex; align-items: center; justify-content: space-between; gap: 10px;
    cursor: pointer; user-select: none; font-size: 12.5px;
  }
  .tool-card-head:hover { background: var(--hover); }
  .tool-card-left { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }
  .tool-state-icon { width: 16px; height: 16px; display: grid; place-items: center; flex-shrink: 0; font-size: 12px; font-weight: 700; }
  .tool-state-icon.running { color: var(--accent); animation: pulse 1s infinite ease-in-out; }
  .tool-state-icon.ok { color: var(--ok); }
  .tool-state-icon.fail { color: var(--bad); }
  .tool-name-tag { font-family: var(--mono); font-size: 11.5px; font-weight: 600; color: var(--fg); flex-shrink: 0; }
  .tool-sum-text { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12px; display: flex; align-items: center; }
  .tool-card-right { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; font-size: 11.5px; color: var(--muted); }
  .tool-out-body {
    display: none; border-top: 1px solid var(--border); background: var(--code-bg); color: var(--code-fg);
    padding: 9px 12px; margin: 0; font-family: var(--mono); font-size: 11.5px; line-height: 1.48;
    max-height: 220px; overflow: auto; white-space: pre-wrap; word-break: break-word;
  }
  .tool-card.expanded .tool-out-body { display: block; }
)CSS";
  return css;
}

const std::string& tool_cards_js() {
  static const std::string js = R"JS(
  function renderRecDiff(rec) {
    if (!rec || !rec.diffLines) return;
    const d = renderDiffHtml(rec.diffLines, rec.targetTitle, rec.diffExpanded);
    rec.diffSlot.innerHTML = d.html;
    const toggle = rec.diffSlot.querySelector('[data-diff-toggle]');
    if (toggle) {
      toggle.onclick = (e) => {
        e.stopPropagation();
        rec.diffExpanded = !rec.diffExpanded;
        renderRecDiff(rec);
      };
    }
    const durTag = rec.rightEl.querySelector('[data-dur]') ? rec.rightEl.querySelector('[data-dur]').outerHTML : (rec.rightEl.textContent ? `<span data-dur>${escHtml(rec.rightEl.textContent)}</span>` : '');
    rec.rightEl.innerHTML = `<span class="diff-stats-pill"><span class="st-add">+${d.added}</span><span class="st-del">-${d.removed}</span></span>${durTag}`;
  }

  const GUI_TOOL_RENDERERS = {
    edit_file: renderEditFileTool,
    write_file: renderEditFileTool,
    apply_patch: renderEditFileTool,
    apply_multi: renderEditFileTool,
    web_search: renderWebFetchTool,
    fetch_url: renderWebFetchTool,
    run_command: renderBashTool,
    bash: renderBashTool,
    read_file: renderFileReadTool,
    list_files: renderFileReadTool,
    find_files: renderFileReadTool,
    search_files: renderFileReadTool,
    symbol_refs: renderFileReadTool,
    code_map: renderFileReadTool,
    spawn_subagents: renderSubagentTool,
    task_state: renderSubagentTool,
    check_ports: renderDevtoolsTool,
    inspect_deps: renderDevtoolsTool,
    analyze_complexity: renderDevtoolsTool,
    scan_security: renderDevtoolsTool,
    diff_risk: renderDevtoolsTool,
  };

  function renderGenericGuiTool(rec, tool) {
    if (typeof tool.appendOutput === 'string' && tool.appendOutput) {
      rec.hasOutput = true;
      rec.outBody.textContent += tool.appendOutput;
      rec.card.classList.add('expanded');
    } else if (typeof tool.result === 'string' && tool.result && !Array.isArray(tool.diffLines)) {
      rec.hasOutput = true;
      rec.outBody.textContent = tool.result;
    }
  }

  function upsertToolCard(turnUi, tool, status = 'running') {
    if (!turnUi || !tool) return null;
    turnUi.toolsEl.style.display = 'flex';
    const idKey = String(tool.id || `${tool.name}_${turnUi.toolCards.size}`);
    let rec = turnUi.toolCards.get(idKey);
    if (!rec) {
      const card = document.createElement('div');
      card.className = 'tool-card';
      card.innerHTML = `
        <div class="tool-card-head">
          <div class="tool-card-left">
            <span class="tool-state-icon"></span>
            <span class="tool-name-tag"></span>
            <span class="tool-sum-text"></span>
          </div>
          <div class="tool-card-right"></div>
        </div>
        <div class="tool-diff-slot"></div>
        <pre class="tool-out-body"></pre>`;
      card.querySelector('.tool-card-head').onclick = () => {
        if (rec.hasDiff) {
          rec.diffExpanded = !rec.diffExpanded;
          renderRecDiff(rec);
        } else if (rec.hasOutput) {
          card.classList.toggle('expanded');
        }
      };
      turnUi.toolsEl.appendChild(card);
      rec = {
        id: idKey,
        card,
        iconEl: card.querySelector('.tool-state-icon'),
        nameEl: card.querySelector('.tool-name-tag'),
        sumEl: card.querySelector('.tool-sum-text'),
        rightEl: card.querySelector('.tool-card-right'),
        diffSlot: card.querySelector('.tool-diff-slot'),
        outBody: card.querySelector('.tool-out-body'),
        hasDiff: false,
        hasOutput: false,
        diffExpanded: false,
        diffLines: null,
        targetTitle: '',
      };
      turnUi.toolCards.set(idKey, rec);
    }

    const cleanName = String(tool.name || 'tool');
    const sumText = String(tool.summary || tool.target || '');
    rec.nameEl.textContent = cleanName;
    rec.sumEl.textContent = sumText;
    rec.card.classList.toggle('running', status === 'running');
    rec.card.classList.toggle('fail', status === 'fail');

    if (status === 'running') {
      rec.iconEl.className = 'tool-state-icon running';
      rec.iconEl.textContent = '●';
      rec.rightEl.innerHTML = '<span>running…</span>';
    } else if (status === 'fail') {
      rec.iconEl.className = 'tool-state-icon fail';
      rec.iconEl.textContent = '✕';
      rec.rightEl.innerHTML = `<span>${tool.durationMs ? `${tool.durationMs}ms` : 'failed'}</span>`;
    } else {
      rec.iconEl.className = 'tool-state-icon ok';
      rec.iconEl.textContent = '✓';
      const dur = tool.durationMs ? (tool.durationMs >= 1000 ? `${(tool.durationMs / 1000).toFixed(1)}s` : `${tool.durationMs}ms`) : '';
      rec.rightEl.innerHTML = dur ? `<span>${dur}</span>` : '';
    }

    const renderer = GUI_TOOL_RENDERERS[cleanName] || (Array.isArray(tool.diffLines) ? renderEditFileTool : renderGenericGuiTool);
    renderer(rec, tool);
    return rec;
  }
)JS";
  return js;
}

} // namespace hhr_gui
