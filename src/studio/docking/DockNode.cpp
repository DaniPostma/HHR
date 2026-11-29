#include "hhr/studio/docking/DockNode.hpp"

#include <algorithm>

namespace hhr::studio::docking {

void DockNode::layout_recursive(const DockRect& area, int island_gap_px) {
  computed_rect = area;
  if (is_leaf() || !first || !second) {
    return;
  }

  const int gap = std::max(0, island_gap_px);
  const double ratio = std::clamp(split_ratio, 0.15, 0.85);

  if (axis == DockSplitAxis::Horizontal) {
    const int avail_w = std::max(0, area.width - gap);
    const int first_w = static_cast<int>(static_cast<double>(avail_w) * ratio);
    const int second_w = avail_w - first_w;
    first->layout_recursive(DockRect{area.x, area.y, first_w, area.height}, gap);
    second->layout_recursive(DockRect{area.x + first_w + gap, area.y, second_w, area.height}, gap);
  } else {
    const int avail_h = std::max(0, area.height - gap);
    const int first_h = static_cast<int>(static_cast<double>(avail_h) * ratio);
    const int second_h = avail_h - first_h;
    first->layout_recursive(DockRect{area.x, area.y, area.width, first_h}, gap);
    second->layout_recursive(DockRect{area.x, area.y + first_h + gap, area.width, second_h}, gap);
  }
}

}  // namespace hhr::studio::docking
