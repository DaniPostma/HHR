#include "hhr/studio/ui/toolbar/RunConfigSelectorWidget.hpp"

#include <sstream>

namespace hhr::studio::ui::toolbar {

void RunConfigSelectorWidget::set_targets(std::vector<RunTargetItem> targets) {
  targets_ = std::move(targets);
  if (selected_id_.empty() && !targets_.empty()) {
    selected_id_ = targets_.front().id;
  }
}

bool RunConfigSelectorWidget::select_target(const std::string& id) {
  for (const auto& t : targets_) {
    if (t.id == id) {
      selected_id_ = id;
      return true;
    }
  }
  return false;
}

void RunConfigSelectorWidget::set_running(bool running) {
  is_running_ = running;
}

std::string RunConfigSelectorWidget::active_target_id() const {
  return selected_id_;
}

std::string RunConfigSelectorWidget::render_html() const {
  std::string label = "Build Default";
  for (const auto& t : targets_) {
    if (t.id == selected_id_) {
      label = t.display_name;
      break;
    }
  }
  std::ostringstream oss;
  oss << "<div class=\"run-cluster\" style=\"display:inline-flex;gap:4px;align-items:center;\">"
      << "<button class=\"studio-btn\" data-action=\"build.project\">Build</button>"
      << "<button class=\"studio-btn\" data-action=\"run.select\">" << label << " ▾</button>"
      << "<button class=\"studio-btn\" style=\"color:#10B981;\" data-action=\"run.active_config\">▶</button>"
      << "<button class=\"studio-btn\" style=\"color:#10B981;\" data-action=\"debug.active_config\">Debug</button>";
  if (is_running_) {
    oss << "<button class=\"studio-btn\" style=\"color:#EF4444;\" data-action=\"run.stop\">■</button>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::toolbar
