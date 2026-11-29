#include "hhr/studio/ui/toolbar/ProjectSwitcherWidget.hpp"

#include <sstream>

namespace hhr::studio::ui::toolbar {

void ProjectSwitcherWidget::set_active_project(std::string name, std::string path) {
  active_name_ = name.empty() ? "Workspace" : std::move(name);
  active_path_ = std::move(path);
}

void ProjectSwitcherWidget::set_recent_entries(std::vector<core::RecentProjectEntry> entries) {
  recent_entries_ = std::move(entries);
}

std::string ProjectSwitcherWidget::render_html() const {
  std::ostringstream oss;
  oss << "<button class=\"studio-btn project-switcher\" data-action=\"project.switch\" title=\""
      << active_path_ << "\">" << active_name_ << " ▾</button>";
  return oss.str();
}

}  // namespace hhr::studio::ui::toolbar
