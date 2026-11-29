#include "hhr/studio/ui/toolbar/MainTopToolbar.hpp"

#include <sstream>

namespace hhr::studio::ui::toolbar {

void MainTopToolbar::set_agent_status(std::string label, bool busy) {
  agent_label_ = std::move(label);
  agent_busy_ = busy;
}

std::string MainTopToolbar::render_html() const {
  std::ostringstream oss;
  oss << "<header class=\"island topbar\" style=\"height:40px;display:flex;align-items:center;"
      << "justify-content:space-between;padding:0 10px;\">"
      << "<div style=\"display:flex;align-items:center;gap:8px;\">"
      << project_switcher_.render_html()
      << git_branch_.render_html()
      << breadcrumbs_.render_html()
      << "</div>"
      << "<div style=\"display:flex;align-items:center;gap:8px;\">"
      << run_selector_.render_html()
      << "<button class=\"studio-btn\" data-action=\"ide.search_everywhere\">Search (Shift+Shift)</button>"
      << "<button class=\"studio-btn\" style=\"border-color:" << (agent_busy_ ? "#3B82F6" : "#1C2128")
      << ";\" data-action=\"tool.commander\">" << agent_label_ << "</button>"
      << "<button class=\"studio-btn\" data-action=\"ide.settings\">Settings</button>"
      << "</div></header>";
  return oss.str();
}

}  // namespace hhr::studio::ui::toolbar
