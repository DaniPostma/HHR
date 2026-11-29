#pragma once

#include "hhr/studio/core/RecentProjectsStore.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::toolbar {

class ProjectSwitcherWidget {
 public:
  void set_active_project(std::string name, std::string path);
  void set_recent_entries(std::vector<core::RecentProjectEntry> entries);

  [[nodiscard]] const std::string& active_name() const noexcept { return active_name_; }
  [[nodiscard]] const std::string& active_path() const noexcept { return active_path_; }
  [[nodiscard]] const std::vector<core::RecentProjectEntry>& recent_entries() const noexcept {
    return recent_entries_;
  }
  [[nodiscard]] std::string render_html() const;

 private:
  std::string active_name_ = "No Workspace";
  std::string active_path_;
  std::vector<core::RecentProjectEntry> recent_entries_;
};

}  // namespace hhr::studio::ui::toolbar
