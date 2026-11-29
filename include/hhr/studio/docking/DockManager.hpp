#pragma once

#include "hhr/studio/docking/DockNode.hpp"

#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace hhr::studio::docking {

enum class DockZone {
  LeftTop,
  LeftBottom,
  CenterEditor,
  RightTop,
  RightBottom,
  BottomLeft,
  BottomRight
};

struct ToolWindowDescriptor {
  std::string id;
  std::string title;
  std::string icon_id;
  std::string shortcut;
  DockZone default_zone = DockZone::LeftTop;
  DockZone current_zone = DockZone::LeftTop;
  bool visible = false;
  bool pinned = true;
};

class DockManager {
 public:
  DockManager();

  void register_tool_window(ToolWindowDescriptor desc);
  bool toggle_panel(const std::string& panel_id);
  bool show_panel(const std::string& panel_id);
  bool hide_panel(const std::string& panel_id);
  bool move_panel(const std::string& panel_id, DockZone target_zone);

  void set_left_width(int px);
  void set_right_width(int px);
  void set_bottom_height(int px);

  [[nodiscard]] int left_width() const noexcept { return left_width_px_; }
  [[nodiscard]] int right_width() const noexcept { return right_width_px_; }
  [[nodiscard]] int bottom_height() const noexcept { return bottom_height_px_; }

  void compute_workspace_layout(int viewport_w, int viewport_h);
  [[nodiscard]] std::optional<DockRect> zone_rect(DockZone zone) const;
  [[nodiscard]] std::vector<ToolWindowDescriptor> list_tools() const;
  [[nodiscard]] std::vector<ToolWindowDescriptor> visible_tools_in(DockZone zone) const;
  [[nodiscard]] std::optional<ToolWindowDescriptor> find_tool(const std::string& panel_id) const;

 private:
  void register_default_ide_panels();

  mutable std::mutex mutex_;
  std::unordered_map<std::string, ToolWindowDescriptor> tools_;
  std::unordered_map<int, DockRect> zone_rects_;
  int left_width_px_ = 280;
  int right_width_px_ = 360;
  int bottom_height_px_ = 230;
};

}  // namespace hhr::studio::docking
