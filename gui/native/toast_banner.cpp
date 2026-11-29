#include "toast_banner.hpp"

namespace hhr_gui {

const std::string& toast_banner_html() {
  static const std::string html = R"HTML(
<div class="popover" id="popover"></div>
<div class="toast" id="toastEl"></div>
)HTML";
  return html;
}

const std::string& toast_banner_js() {
  static const std::string js = R"JS(
  let toastTimer = null;
  function showToast(text) {
    const el = $('toastEl');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function openPopover(anchorEl, options, currentVal, onSelect, alignBottom = false) {
    popover.innerHTML = '';
    options.forEach((opt) => {
      const label = typeof opt === 'object' ? opt.label : opt;
      const val = typeof opt === 'object' ? opt.val : opt;
      const div = document.createElement('div');
      div.className = 'pop-opt' + (val === currentVal ? ' sel' : '');
      div.innerHTML = `<span>${escHtml(label)}</span>${val === currentVal ? '<span>✓</span>' : ''}`;
      div.onclick = (e) => { e.stopPropagation(); popover.classList.remove('open'); onSelect(val); };
      popover.appendChild(div);
    });
    const r = anchorEl.getBoundingClientRect();
    popover.classList.add('open');
    const popH = popover.offsetHeight || 160;
    popover.style.left = `${Math.max(10, Math.min(window.innerWidth - 230, r.left))}px`;
    popover.style.top = alignBottom ? `${Math.max(10, r.top - popH - 6)}px` : `${r.bottom + 6}px`;
  }
  document.addEventListener('click', () => popover.classList.remove('open'));
)JS";
  return js;
}

} // namespace hhr_gui
