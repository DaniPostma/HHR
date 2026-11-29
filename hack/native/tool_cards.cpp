#include "tool_cards.hpp"

namespace hhr_hack {

const std::string& tool_cards_css() {
  static const std::string css = R"CSS(
  .tool-list { display: flex; flex-direction: column; gap: 7px; margin-bottom: 10px; }
  .tool-card {
    border: 1px solid var(--border); border-radius: 10px; background: var(--chip-bg);
    overflow: hidden; transition: border-color .15s;
  }
  .tool-card.running { border-color: var(--accent-border); }
  .tool-card.fail { border-color: var(--crimson-border); }
  .tool-card-head {
    padding: 6px 10px; display: flex; align-items: center; justify-content: space-between; gap: 10px;
    cursor: pointer; user-select: none; font-size: 12px;
  }
  .tool-card-head:hover { background: var(--hover); }
  .tool-card-left { display: flex; align-items: center; gap: 7px; min-width: 0; flex: 1; }
  .tool-state-icon { width: 15px; height: 15px; display: grid; place-items: center; flex-shrink: 0; font-size: 11.5px; font-weight: 700; }
  .tool-state-icon.running { color: var(--accent); animation: pulse 1s infinite ease-in-out; }
  .tool-state-icon.ok { color: var(--ok); }
  .tool-state-icon.fail { color: var(--bad); }
  .tool-name-tag { font-family: var(--mono); font-size: 11px; font-weight: 600; color: var(--fg); flex-shrink: 0; }
  .tool-sum-text { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 11.5px; display: flex; align-items: center; }
  .tool-card-right { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; font-size: 11px; color: var(--muted); }
  .tool-out-body {
    display: none; border-top: 1px solid var(--border); background: var(--code-bg); color: var(--fg-soft);
    padding: 8px 11px; margin: 0; font-family: var(--mono); font-size: 11.5px; line-height: 1.48;
    max-height: 220px; overflow: auto; white-space: pre-wrap; word-break: break-word;
  }
  .tool-card.expanded .tool-out-body { display: block; }
)CSS";
  return css;
}

const std::string& tool_cards_js() {
  static const std::string js = R"JS(
  const TOOL_RENDERERS = {
    edit_file: renderEditFileTool,
    write_file: renderEditFileTool,
    apply_patch: renderEditFileTool,
    apply_multi: renderEditFileTool,
    web_search: renderWebFetchTool,
    fetch_url: renderWebFetchTool,
    hack_http_probe: renderWebFetchTool,
    run_command: renderBashTool,
    bash: renderBashTool,
    read_file: renderFileReadTool,
    list_files: renderFileReadTool,
    find_files: renderFileReadTool,
    search_files: renderFileReadTool,
    symbol_refs: renderFileReadTool,
    code_map: renderFileReadTool,
    scan_security: renderSecAuditTool,
    check_ports: renderSecAuditTool,
    inspect_deps: renderSecAuditTool,
    diff_risk: renderSecAuditTool,
    analyze_complexity: renderSecAuditTool,
  };

  function renderGenericTool(rec, tool) {
    if (typeof tool.appendOutput === 'string' && tool.appendOutput) {
      rec.hasOutput = true;
      rec.outBody.textContent += tool.appendOutput;
      rec.card.classList.add('expanded');
    } else if (typeof tool.result === 'string' && tool.result) {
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
        if (rec.hasDiff && rec.lastTool) {
          rec.diffExpanded = !rec.diffExpanded;
          renderEditFileTool(rec, rec.lastTool);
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
        lastTool: null,
      };
      turnUi.toolCards.set(idKey, rec);
    }

    const name = String(tool.name || 'tool');
    rec.lastTool = tool;
    rec.nameEl.textContent = name;
    rec.sumEl.textContent = String(tool.summary || tool.target || '');
    rec.card.classList.toggle('running', status === 'running');
    rec.card.classList.toggle('fail', status === 'fail');

    if (status === 'running') {
      rec.iconEl.className = 'tool-state-icon running';
      rec.iconEl.textContent = '●';
      rec.rightEl.innerHTML = '<span>running…</span>';
    } else if (status === 'fail') {
      rec.iconEl.className = 'tool-state-icon fail';
      rec.iconEl.textContent = '✕';
      rec.rightEl.innerHTML = `<span data-dur>${tool.durationMs ? `${tool.durationMs}ms` : 'failed'}</span>`;
    } else {
      rec.iconEl.className = 'tool-state-icon ok';
      rec.iconEl.textContent = '✓';
      const dur = tool.durationMs ? (tool.durationMs >= 1000 ? `${(tool.durationMs / 1000).toFixed(1)}s` : `${tool.durationMs}ms`) : '';
      rec.rightEl.innerHTML = dur ? `<span data-dur>${dur}</span>` : '';
    }

    const renderer = TOOL_RENDERERS[name] || (Array.isArray(tool.diffLines) ? renderEditFileTool : renderGenericTool);
    renderer(rec, tool);
    return rec;
  }
)JS";
  return js;
}

} // namespace hhr_hack
