#pragma once

#include <string>
#include <vector>

namespace hhr::studio::docking {

struct DockTabItem {
  std::string panel_id;
  std::string title;
  std::string icon_id;
  bool dirty = false;
  bool pinned = false;
};

class DockTabGroup {
 public:
  void add_tab(DockTabItem item);
  bool remove_tab(const std::string& panel_id);
  bool activate_tab(const std::string& panel_id);
  [[nodiscard]] std::string active_tab_id() const noexcept { return active_tab_id_; }
  [[nodiscard]] const std::vector<DockTabItem>& tabs() const noexcept { return tabs_; }

 private:
  std::vector<DockTabItem> tabs_;
  std::string active_tab_id_;
};

}  // namespace hhr::studio::docking
