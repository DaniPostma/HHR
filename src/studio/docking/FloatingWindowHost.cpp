#include "hhr/studio/docking/FloatingWindowHost.hpp"

#include <algorithm>

namespace hhr::studio::docking {

void FloatingWindowHost::detach_panel(const std::string& panel_id,
                                      const std::string& title,
                                      int width,
                                      int height) {
  if (panel_id.empty()) {
    return;
  }
  for (auto& w : windows_) {
    if (w.panel_id == panel_id) {
      w.open = true;
      w.width = width;
      w.height = height;
      return;
    }
  }
  FloatingPanelWindow win;
  win.panel_id = panel_id;
  win.title = title;
  win.width = width;
  win.height = height;
  win.x = 120 + static_cast<int>(windows_.size()) * 24;
  win.y = 120 + static_cast<int>(windows_.size()) * 24;
  windows_.push_back(std::move(win));
}

bool FloatingWindowHost::reattach_panel(const std::string& panel_id) {
  const std::size_t before = windows_.size();
  windows_.erase(std::remove_if(windows_.begin(), windows_.end(),
                                [&](const FloatingPanelWindow& w) { return w.panel_id == panel_id; }),
                 windows_.end());
  return windows_.size() != before;
}

bool FloatingWindowHost::is_floating(const std::string& panel_id) const {
  return std::any_of(windows_.begin(), windows_.end(),
                     [&](const FloatingPanelWindow& w) { return w.panel_id == panel_id && w.open; });
}

}  // namespace hhr::studio::docking
