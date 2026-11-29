#include "hhr/studio/docking/ToolWindowStrip.hpp"

#include <sstream>

namespace hhr::studio::docking {

ToolWindowStrip::ToolWindowStrip(StripEdge edge, const DockManager& dock)
    : edge_(edge), dock_(dock) {}

std::vector<StripButtonItem> ToolWindowStrip::build_items() const {
  std::vector<StripButtonItem> out;
  const auto all = dock_.list_tools();
  for (const auto& tool : all) {
    bool match = false;
    if (edge_ == StripEdge::Left &&
        (tool.current_zone == DockZone::LeftTop || tool.current_zone == DockZone::LeftBottom)) {
      match = true;
    } else if (edge_ == StripEdge::Right &&
               (tool.current_zone == DockZone::RightTop || tool.current_zone == DockZone::RightBottom)) {
      match = true;
    } else if (edge_ == StripEdge::Bottom &&
               (tool.current_zone == DockZone::BottomLeft || tool.current_zone == DockZone::BottomRight)) {
      match = true;
    }
    if (match) {
      out.push_back(StripButtonItem{tool.id, tool.title, tool.icon_id, tool.shortcut, tool.visible, false});
    }
  }
  return out;
}

std::string ToolWindowStrip::render_html_strip() const {
  std::ostringstream html;
  const auto items = build_items();
  html << "<div class=\"tool-strip\" data-edge=\""
       << (edge_ == StripEdge::Left ? "left" : edge_ == StripEdge::Right ? "right" : "bottom")
       << "\">";
  for (const auto& item : items) {
    html << "<button class=\"strip-btn" << (item.active ? " active" : "")
         << "\" data-panel-id=\"" << item.panel_id << "\" title=\"" << item.label;
    if (!item.shortcut.empty()) {
      html << " (" << item.shortcut << ")";
    }
    html << "\">" << item.label << "</button>";
  }
  html << "</div>";
  return html.str();
}

}  // namespace hhr::studio::docking
