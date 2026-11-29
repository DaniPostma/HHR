#pragma once

#include <string>
#include <vector>

namespace hhr::studio::ui::editor_ui {

struct EditorTabDescriptor {
  std::string file_path;
  std::string display_name;
  std::string icon_id;
  bool dirty = false;
  bool pinned = false;
};

class EditorTabBar {
 public:
  void open_tab(EditorTabDescriptor tab);
  bool close_tab(const std::string& file_path);
  bool activate_tab(const std::string& file_path);
  void mark_dirty(const std::string& file_path, bool dirty);

  [[nodiscard]] const std::string& active_file() const noexcept { return active_file_; }
  [[nodiscard]] const std::vector<EditorTabDescriptor>& tabs() const noexcept { return tabs_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<EditorTabDescriptor> tabs_;
  std::string active_file_;
};

}  // namespace hhr::studio::ui::editor_ui
