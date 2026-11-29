#pragma once

#include <memory>
#include <string>
#include <vector>

namespace hhr::studio::docking {

enum class DockSplitAxis {
  None,
  Horizontal,
  Vertical
};

struct DockRect {
  int x = 0;
  int y = 0;
  int width = 0;
  int height = 0;
};

struct DockNode {
  std::string node_id;
  DockSplitAxis axis = DockSplitAxis::None;
  double split_ratio = 0.5;
  std::vector<std::string> tab_ids;
  std::string active_tab_id;
  DockRect computed_rect;

  std::unique_ptr<DockNode> first;
  std::unique_ptr<DockNode> second;

  [[nodiscard]] bool is_leaf() const noexcept { return axis == DockSplitAxis::None; }
  void layout_recursive(const DockRect& area, int island_gap_px);
};

}  // namespace hhr::studio::docking
