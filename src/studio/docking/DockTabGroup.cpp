#include "hhr/studio/docking/DockTabGroup.hpp"

#include <algorithm>

namespace hhr::studio::docking {

void DockTabGroup::add_tab(DockTabItem item) {
  if (item.panel_id.empty()) {
    return;
  }
  auto it = std::find_if(tabs_.begin(), tabs_.end(),
                         [&](const DockTabItem& t) { return t.panel_id == item.panel_id; });
  if (it != tabs_.end()) {
    *it = item;
  } else {
    tabs_.push_back(item);
  }
  if (active_tab_id_.empty()) {
    active_tab_id_ = item.panel_id;
  }
}

bool DockTabGroup::remove_tab(const std::string& panel_id) {
  auto it = std::find_if(tabs_.begin(), tabs_.end(),
                         [&](const DockTabItem& t) { return t.panel_id == panel_id; });
  if (it == tabs_.end()) {
    return false;
  }
  tabs_.erase(it);
  if (active_tab_id_ == panel_id) {
    active_tab_id_ = tabs_.empty() ? std::string{} : tabs_.front().panel_id;
  }
  return true;
}

bool DockTabGroup::activate_tab(const std::string& panel_id) {
  auto it = std::find_if(tabs_.begin(), tabs_.end(),
                         [&](const DockTabItem& t) { return t.panel_id == panel_id; });
  if (it == tabs_.end()) {
    return false;
  }
  active_tab_id_ = panel_id;
  return true;
}

}  // namespace hhr::studio::docking
