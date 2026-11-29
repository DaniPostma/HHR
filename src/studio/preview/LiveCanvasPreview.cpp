#include "hhr/studio/preview/LiveCanvasPreview.hpp"

#include <sstream>

namespace hhr::studio::preview {

void LiveCanvasPreview::set_viewport(PreviewViewport vp) {
  if (vp.width_px < 160) vp.width_px = 160;
  if (vp.height_px < 160) vp.height_px = 160;
  viewport_ = std::move(vp);
}

void LiveCanvasPreview::set_document_html(std::string html) {
  document_html_ = std::move(html);
}

void LiveCanvasPreview::inspect_nodes(std::vector<VisualNodeBox> nodes) {
  nodes_ = std::move(nodes);
}

std::string LiveCanvasPreview::render_host_frame() const {
  std::ostringstream oss;
  oss << "<div class=\"preview-frame\" data-viewport=\"" << viewport_.preset_name
      << "\" style=\"background:#000000;border:1px solid #1C2128;border-radius:10px;padding:12px;\">"
      << "<div style=\"font-size:11px;color:#94A3B8;margin-bottom:8px;\">"
      << viewport_.preset_name << " (" << viewport_.width_px << "x" << viewport_.height_px
      << ") · " << nodes_.size() << " inspected nodes</div>"
      << "<div style=\"background:#0B0D10;border:1px solid #1C2128;border-radius:8px;padding:8px;\">"
      << document_html_ << "</div></div>";
  return oss.str();
}

}  // namespace hhr::studio::preview
