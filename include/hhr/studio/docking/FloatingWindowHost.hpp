#pragma once

#include <string>
#include <vector>

namespace hhr::studio::docking {

struct FloatingPanelWindow {
  std::string panel_id;
  std::string title;
  int x = 120;
  int y = 120;
  int width = 560;
  int height = 420;
  bool open = true;
};

class FloatingWindowHost {
 public:
  void detach_panel(const std::string& panel_id, const std::string& title, int width = 560, int height = 420);
  bool reattach_panel(const std::string& panel_id);
  [[nodiscard]] bool is_floating(const std::string& panel_id) const;
  [[nodiscard]] std::vector<FloatingPanelWindow> windows() const { return windows_; }

 private:
  std::vector<FloatingPanelWindow> windows_;
};

}  // namespace hhr::studio::docking
