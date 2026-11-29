#include "keybindings.hpp"

namespace hhr_gui {

const std::string& keybindings_js() {
  static const std::string js = R"JS(
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if ($('cmdPalModal').classList.contains('open')) closeCommandPalette();
      else openCommandPalette();
    } else if (mod && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      toggleWorkspaceDrawer();
    } else if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      $('openSbBtn').click();
    } else if (mod && e.key === '/') {
      e.preventDefault();
      promptInput.focus();
    } else if (e.shiftKey && e.key === 'Tab') {
      e.preventDefault();
      const order = ['build', 'plan', 'review'];
      const nxt = order[(order.indexOf(state.mode) + 1) % order.length];
      postBridge({ op: 'set_config', mode: nxt });
    } else if (e.key === 'Escape') {
      if ($('cmdPalModal').classList.contains('open')) closeCommandPalette();
      else if ($('shortcutsModal').classList.contains('open')) $('shortcutsModal').classList.remove('open');
      else if ($('devtoolsModal').classList.contains('open')) $('devtoolsModal').classList.remove('open');
      else if ($('slashAcMenu').classList.contains('open')) closeSlashAc();
      else if ($('fileMentionMenu').classList.contains('open')) closeFileMentions();
      else if ($('wfModal').classList.contains('open')) $('wfModal').classList.remove('open');
      else if ($('skillsModal').classList.contains('open')) $('skillsModal').classList.remove('open');
      else if ($('aprModal').classList.contains('open')) $('aprDeny').click();
      else if (running) postBridge({ op: 'cancel' });
    }
  });
)JS";
  return js;
}

} // namespace hhr_gui
