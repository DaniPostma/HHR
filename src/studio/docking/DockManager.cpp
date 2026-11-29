#include "hhr/studio/docking/DockManager.hpp"
#include "hhr/studio/theme/DesignTokens.hpp"

#include <algorithm>

namespace hhr::studio::docking {

DockManager::DockManager() {
  register_default_ide_panels();
}

void DockManager::register_default_ide_panels() {
  register_tool_window({"project_tree", "Project", "folder", "Alt+1", DockZone::LeftTop, DockZone::LeftTop, true, true});
  register_tool_window({"bookmarks", "Bookmarks", "file", "Alt+2", DockZone::LeftBottom, DockZone::LeftBottom, false, true});
  register_tool_window({"structure_outline", "Structure", "hpp", "Alt+7", DockZone::LeftBottom, DockZone::LeftBottom, false, true});
  register_tool_window({"commit_panel", "Commit", "git", "Alt+0", DockZone::LeftTop, DockZone::LeftTop, false, true});

  register_tool_window({"terminal", "Terminal", "terminal", "Alt+F12", DockZone::BottomLeft, DockZone::BottomLeft, true, true});
  register_tool_window({"build_output", "Build", "build", "", DockZone::BottomLeft, DockZone::BottomLeft, false, true});
  register_tool_window({"run_console", "Run", "run", "Alt+4", DockZone::BottomLeft, DockZone::BottomLeft, false, true});
  register_tool_window({"debug_panel", "Debug", "debug", "Alt+5", DockZone::BottomLeft, DockZone::BottomLeft, false, true});
  register_tool_window({"problems", "Problems", "problems", "Alt+6", DockZone::BottomLeft, DockZone::BottomLeft, false, true});
  register_tool_window({"git_log", "Git", "git", "Alt+9", DockZone::BottomRight, DockZone::BottomRight, false, true});
  register_tool_window({"log_stream", "Logcat", "sh", "", DockZone::BottomRight, DockZone::BottomRight, false, true});
  register_tool_window({"profiler", "Profiler", "asm", "", DockZone::BottomRight, DockZone::BottomRight, false, true});
  register_tool_window({"find_usages", "Find", "search", "Alt+3", DockZone::BottomLeft, DockZone::BottomLeft, false, true});

  register_tool_window({"ai_commander", "AI Commander", "agent", "Alt+0", DockZone::RightTop, DockZone::RightTop, true, true});
  register_tool_window({"swarm_monitor", "Swarm DAG", "agent", "", DockZone::RightTop, DockZone::RightTop, false, true});
  register_tool_window({"database_inspector", "Database", "json", "", DockZone::RightBottom, DockZone::RightBottom, false, true});
  register_tool_window({"crash_insights", "Crash Analyzer", "problems", "", DockZone::RightBottom, DockZone::RightBottom, false, true});
}

void DockManager::register_tool_window(ToolWindowDescriptor desc) {
  if (desc.id.empty()) {
    return;
  }
  std::lock_guard<std::mutex> lock(mutex_);
  tools_[desc.id] = std::move(desc);
}

bool DockManager::toggle_panel(const std::string& panel_id) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = tools_.find(panel_id);
  if (it == tools_.end()) {
    return false;
  }
  const bool next_visible = !it->second.visible;
  if (next_visible) {
    for (auto& [id, tool] : tools_) {
      if (tool.current_zone == it->second.current_zone && id != panel_id) {
        tool.visible = false;
      }
    }
  }
  it->second.visible = next_visible;
  return true;
}

bool DockManager::show_panel(const std::string& panel_id) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = tools_.find(panel_id);
  if (it == tools_.end()) {
    return false;
  }
  for (auto& [id, tool] : tools_) {
    if (tool.current_zone == it->second.current_zone && id != panel_id) {
      tool.visible = false;
    }
  }
  it->second.visible = true;
  return true;
}

bool DockManager::hide_panel(const std::string& panel_id) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = tools_.find(panel_id);
  if (it == tools_.end()) {
    return false;
  }
  it->second.visible = false;
  return true;
}

bool DockManager::move_panel(const std::string& panel_id, DockZone target_zone) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = tools_.find(panel_id);
  if (it == tools_.end()) {
    return false;
  }
  it->second.current_zone = target_zone;
  return true;
}

void DockManager::set_left_width(int px) {
  std::lock_guard<std::mutex> lock(mutex_);
  left_width_px_ = std::clamp(px, 180, 560);
}

void DockManager::set_right_width(int px) {
  std::lock_guard<std::mutex> lock(mutex_);
  right_width_px_ = std::clamp(px, 220, 640);
}

void DockManager::set_bottom_height(int px) {
  std::lock_guard<std::mutex> lock(mutex_);
  bottom_height_px_ = std::clamp(px, 140, 480);
}

void DockManager::compute_workspace_layout(int viewport_w, int viewport_h) {
  std::lock_guard<std::mutex> lock(mutex_);
  zone_rects_.clear();

  const int gap = theme::DesignTokens::island_gap_px;
  const int stripe = theme::DesignTokens::tool_stripe_width_px;
  const int top_h = theme::DesignTokens::top_toolbar_height_px;
  const int bot_h = theme::DesignTokens::status_bar_height_px;

  const int work_x = gap + stripe + gap;
  const int work_y = gap + top_h + gap;
  const int work_w = std::max(240, viewport_w - (gap * 4 + stripe * 2));
  const int work_h = std::max(200, viewport_h - (gap * 4 + top_h + bot_h));

  auto has_visible = [&](DockZone z) {
    for (const auto& [_, t] : tools_) {
      if (t.visible && t.current_zone == z) return true;
    }
    return false;
  };

  const bool left_top_on = has_visible(DockZone::LeftTop);
  const bool left_bot_on = has_visible(DockZone::LeftBottom);
  const bool left_on = left_top_on || left_bot_on;

  const bool right_top_on = has_visible(DockZone::RightTop);
  const bool right_bot_on = has_visible(DockZone::RightBottom);
  const bool right_on = right_top_on || right_bot_on;

  const bool bottom_left_on = has_visible(DockZone::BottomLeft);
  const bool bottom_right_on = has_visible(DockZone::BottomRight);
  const bool bottom_on = bottom_left_on || bottom_right_on;

  const int lw = left_on ? std::min(left_width_px_, work_w / 3) : 0;
  const int rw = right_on ? std::min(right_width_px_, work_w / 3) : 0;
  const int bh = bottom_on ? std::min(bottom_height_px_, work_h / 2) : 0;

  if (left_on) {
    const int lh = work_h;
    if (left_top_on && left_bot_on) {
      const int top_lh = (lh - gap) / 2;
      zone_rects_[static_cast<int>(DockZone::LeftTop)] = {work_x, work_y, lw, top_lh};
      zone_rects_[static_cast<int>(DockZone::LeftBottom)] = {work_x, work_y + top_lh + gap, lw, lh - top_lh - gap};
    } else if (left_top_on) {
      zone_rects_[static_cast<int>(DockZone::LeftTop)] = {work_x, work_y, lw, lh};
    } else {
      zone_rects_[static_cast<int>(DockZone::LeftBottom)] = {work_x, work_y, lw, lh};
    }
  }

  if (right_on) {
    const int rx = work_x + work_w - rw;
    if (right_top_on && right_bot_on) {
      const int top_rh = (work_h - gap) / 2;
      zone_rects_[static_cast<int>(DockZone::RightTop)] = {rx, work_y, rw, top_rh};
      zone_rects_[static_cast<int>(DockZone::RightBottom)] = {rx, work_y + top_rh + gap, rw, work_h - top_rh - gap};
    } else if (right_top_on) {
      zone_rects_[static_cast<int>(DockZone::RightTop)] = {rx, work_y, rw, work_h};
    } else {
      zone_rects_[static_cast<int>(DockZone::RightBottom)] = {rx, work_y, rw, work_h};
    }
  }

  const int center_x = work_x + (left_on ? lw + gap : 0);
  const int center_w = std::max(120, work_w - (left_on ? lw + gap : 0) - (right_on ? rw + gap : 0));
  const int center_h = std::max(100, work_h - (bottom_on ? bh + gap : 0));

  zone_rects_[static_cast<int>(DockZone::CenterEditor)] = {center_x, work_y, center_w, center_h};

  if (bottom_on) {
    const int by = work_y + center_h + gap;
    if (bottom_left_on && bottom_right_on) {
      const int bw1 = (center_w - gap) / 2;
      zone_rects_[static_cast<int>(DockZone::BottomLeft)] = {center_x, by, bw1, bh};
      zone_rects_[static_cast<int>(DockZone::BottomRight)] = {center_x + bw1 + gap, by, center_w - bw1 - gap, bh};
    } else if (bottom_left_on) {
      zone_rects_[static_cast<int>(DockZone::BottomLeft)] = {center_x, by, center_w, bh};
    } else {
      zone_rects_[static_cast<int>(DockZone::BottomRight)] = {center_x, by, center_w, bh};
    }
  }
}

std::optional<DockRect> DockManager::zone_rect(DockZone zone) const {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = zone_rects_.find(static_cast<int>(zone));
  if (it == zone_rects_.end()) {
    return std::nullopt;
  }
  return it->second;
}

std::vector<ToolWindowDescriptor> DockManager::list_tools() const {
  std::lock_guard<std::mutex> lock(mutex_);
  std::vector<ToolWindowDescriptor> out;
  out.reserve(tools_.size());
  for (const auto& [_, t] : tools_) {
    out.push_back(t);
  }
  std::sort(out.begin(), out.end(), [](const ToolWindowDescriptor& a, const ToolWindowDescriptor& b) {
    return a.id < b.id;
  });
  return out;
}

std::vector<ToolWindowDescriptor> DockManager::visible_tools_in(DockZone zone) const {
  std::lock_guard<std::mutex> lock(mutex_);
  std::vector<ToolWindowDescriptor> out;
  for (const auto& [_, t] : tools_) {
    if (t.visible && t.current_zone == zone) {
      out.push_back(t);
    }
  }
  return out;
}

std::optional<ToolWindowDescriptor> DockManager::find_tool(const std::string& panel_id) const {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = tools_.find(panel_id);
  if (it == tools_.end()) {
    return std::nullopt;
  }
  return it->second;
}

}  // namespace hhr::studio::docking
