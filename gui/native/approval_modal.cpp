#include "approval_modal.hpp"

namespace hhr_gui {

const std::string& approval_modal_html() {
  static const std::string html = R"HTML(
<div class="modal-backdrop" id="aprModal">
  <div class="modal-card">
    <h3 id="aprTitle">Allow tool execution?</h3>
    <div class="modal-pre" id="aprBody"></div>
    <div class="modal-actions">
      <button class="modal-btn" id="aprDeny">Deny</button>
      <button class="modal-btn primary" id="aprAllow">Allow</button>
    </div>
  </div>
</div>
)HTML";
  return html;
}

const std::string& approval_modal_js() {
  static const std::string js = R"JS(
  function openApprovalModal(msg) {
    pendingAprId = msg.requestId;
    $('aprTitle').textContent = `Allow ${msg.tool || 'tool'}?`;
    $('aprBody').textContent = msg.command || JSON.stringify(msg.args || {}, null, 2);
    $('aprModal').classList.add('open');
  }
  $('aprDeny').onclick = () => {
    $('aprModal').classList.remove('open');
    if (pendingAprId) postBridge({ op: 'approve', requestId: pendingAprId, allow: false });
    pendingAprId = null;
  };
  $('aprAllow').onclick = () => {
    $('aprModal').classList.remove('open');
    if (pendingAprId) postBridge({ op: 'approve', requestId: pendingAprId, allow: true });
    pendingAprId = null;
  };
)JS";
  return js;
}

} // namespace hhr_gui
