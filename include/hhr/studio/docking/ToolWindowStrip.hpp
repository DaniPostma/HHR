#pragma once

#include "hhr/studio/docking/DockManager.hpp"

#include <string>
#include <vector>

namespace hhr::studio::docking {

enum class StripEdge {
  Left,
  Right,
  Bottom
};

struct StripButtonItem {
  std::string panel_id;
  std::string label;
  std::string icon_id;
  std::string shortcut;
  bool active = false;
  bool has_attention_badge = false;
};

class ToolWindowStrip {
 public:
  ToolWindowStrip(StripEdge edge, const DockManager& dock);

  [[nodiscard]] StripEdge edge() const noexcept { return edge_; }
  [[nodiscard]] std::vector<StripButtonItem> build_items() const;
  [[nodiscard]] std::string render_html_strip() const;

 private:
  StripEdge edge_;
  const DockManager& dock_;
};

}  // namespace hhr::studio::docking
