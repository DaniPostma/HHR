#include "hhr/studio/ui/editor_ui/EditorTabBar.hpp"

#include <algorithm>
#include <filesystem>
#include <sstream>

namespace hhr::studio::ui::editor_ui {

void EditorTabBar::open_tab(EditorTabDescriptor tab) {
  if (tab.file_path.empty()) {
    return;
  }
  if (tab.display_name.empty()) {
    tab.display_name = std::filesystem::path(tab.file_path).filename().string();
  }
  auto it = std::find_if(tabs_.begin(), tabs_.end(),
                         [&](const EditorTabDescriptor& t) { return t.file_path == tab.file_path; });
  if (it == tabs_.end()) {
    tabs_.push_back(tab);
  }
  active_file_ = tab.file_path;
}

bool EditorTabBar::close_tab(const std::string& file_path) {
  auto it = std::find_if(tabs_.begin(), tabs_.end(),
                         [&](const EditorTabDescriptor& t) { return t.file_path == file_path; });
  if (it == tabs_.end()) {
    return false;
  }
  tabs_.erase(it);
  if (active_file_ == file_path) {
    active_file_ = tabs_.empty() ? std::string{} : tabs_.back().file_path;
  }
  return true;
}

bool EditorTabBar::activate_tab(const std::string& file_path) {
  auto it = std::find_if(tabs_.begin(), tabs_.end(),
                         [&](const EditorTabDescriptor& t) { return t.file_path == file_path; });
  if (it == tabs_.end()) {
    return false;
  }
  active_file_ = file_path;
  return true;
}

void EditorTabBar::mark_dirty(const std::string& file_path, bool dirty) {
  for (auto& t : tabs_) {
    if (t.file_path == file_path) {
      t.dirty = dirty;
      break;
    }
  }
}

std::string EditorTabBar::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"editor-tabs\" style=\"display:flex;height:32px;background:#0B0D10;"
      << "border-bottom:1px solid #1C2128;overflow-x:auto;\">";
  for (const auto& t : tabs_) {
    const bool active = (t.file_path == active_file_);
    oss << "<button class=\"editor-tab" << (active ? " active" : "")
        << "\" data-file=\"" << t.file_path << "\" style=\"padding:0 12px;background:"
        << (active ? "#07080A" : "transparent") << ";color:" << (active ? "#FFFFFF" : "#94A3B8")
        << ";border:none;border-right:1px solid #1C2128;font-size:12px;\">"
        << t.display_name << (t.dirty ? " ●" : "") << "</button>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::editor_ui
