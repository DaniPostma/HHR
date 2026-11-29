#include "hhr/studio/ui/panels/DebugVariablesPanel.hpp"

#include <sstream>

namespace hhr::studio::ui::panels {

void DebugVariablesPanel::set_variables(std::vector<execution::DebugVariable> vars) {
  vars_ = std::move(vars);
}

void DebugVariablesPanel::clear() {
  vars_.clear();
}

std::string DebugVariablesPanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-dbg-vars\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;margin-bottom:8px;\">VARIABLES ("
      << vars_.size() << ")</div>";
  for (const auto& v : vars_) {
    oss << "<div style=\"font-family:'JetBrains Mono',monospace;font-size:12px;color:#F0F3F7;padding:2px 4px;\">"
        << "<span style=\"color:#38BDF8;\">" << v.name << "</span>"
        << (v.type.empty() ? "" : " : " + v.type)
        << " = <span style=\"color:#10B981;\">" << v.value << "</span></div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
