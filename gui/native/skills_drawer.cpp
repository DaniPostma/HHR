#include "skills_drawer.hpp"

namespace hhr_gui {

const std::string& skills_drawer_css() {
  static const std::string css = R"CSS(
  .sk-list { max-height: 280px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
  .sk-item {
    border: 1px solid var(--border); background: var(--chip-bg); border-radius: 10px;
    padding: 8px 10px; cursor: pointer; transition: border-color .14s;
  }
  .sk-item:hover { border-color: var(--accent-border); background: var(--surface-2); }
  .sk-item-top { display: flex; align-items: center; justify-content: space-between; font-size: 12.5px; font-weight: 600; color: var(--fg); margin-bottom: 2px; }
  .sk-cat { font-family: var(--mono); font-size: 10.5px; color: var(--accent); }
  .sk-desc { font-size: 12px; color: var(--muted); }
)CSS";
  return css;
}

const std::string& skills_drawer_html() {
  static const std::string html = R"HTML(
<div class="modal-backdrop" id="skillsModal">
  <div class="modal-card" style="width:min(540px,92vw)">
    <h3>Skills Catalog</h3>
    <input class="wf-goal-in" id="skillsSearchIn" type="text" placeholder="Filter dynamic skills…" />
    <div class="sk-list" id="skillsModalList"></div>
    <div class="modal-actions">
      <button class="modal-btn" id="skillsCloseBtn">Close</button>
    </div>
  </div>
</div>
)HTML";
  return html;
}

const std::string& skills_drawer_js() {
  static const std::string js = R"JS(
  function renderSkillsCatalogList() {
    const q = String($('skillsSearchIn').value || '').trim().toLowerCase();
    const list = $('skillsModalList');
    list.innerHTML = '';
    const items = (Array.isArray(state.skillsCatalog) ? state.skillsCatalog : [])
      .filter((s) => !q || String(s.name).toLowerCase().includes(q) || String(s.description || '').toLowerCase().includes(q));
    if (!items.length) {
      list.innerHTML = '<div style="font-size:12.5px;color:var(--muted);padding:10px">No matching skills found.</div>';
      return;
    }
    items.forEach((sk) => {
      const div = document.createElement('div');
      div.className = 'sk-item';
      div.innerHTML = `
        <div class="sk-item-top"><span style="font-family:var(--mono)">${escHtml(sk.name)}</span><span class="sk-cat">${escHtml(sk.category || 'Built-in')}</span></div>
        <div class="sk-desc">${escHtml(sk.description || '')}</div>`;
      div.onclick = () => {
        $('skillsModal').classList.remove('open');
        const p = `Use skill ${sk.name}: `;
        promptInput.value = p + promptInput.value;
        promptInput.focus();
        syncSendButton();
      };
      list.appendChild(div);
    });
  }

  function openSkillsModal() {
    $('skillsSearchIn').value = '';
    renderSkillsCatalogList();
    $('skillsModal').classList.add('open');
  }

  $('skillsCloseBtn').onclick = () => $('skillsModal').classList.remove('open');
  $('skillsSearchIn').addEventListener('input', renderSkillsCatalogList);
  $('skillsModal').onclick = (e) => { if (e.target === $('skillsModal')) $('skillsModal').classList.remove('open'); };
)JS";
  return js;
}

} // namespace hhr_gui
