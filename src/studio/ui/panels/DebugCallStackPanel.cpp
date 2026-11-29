#include "hhr/studio/ui/panels/DebugCallStackPanel.hpp"

#include <sstream>

namespace hhr::studio::ui::panels {

void DebugCallStackPanel::set_frames(std::vector<execution::DebugStackFrame> frames) {
  frames_ = std::move(frames);
  selected_level_ = frames_.empty() ? 0 : frames_.front().level;
}

void DebugCallStackPanel::select_frame(int level) {
  selected_level_ = level;
}

std::string DebugCallStackPanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-dbg-stack\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;margin-bottom:8px;\">CALL STACK ("
      << frames_.size() << ")</div>";
  for (const auto& f : frames_) {
    const bool sel = (f.level == selected_level_);
    oss << "<div style=\"font-size:12px;padding:3px 6px;border-radius:4px;background:"
        << (sel ? "#1E293B" : "transparent") << ";color:#F0F3F7;\">#" << f.level << " " << f.func
        << " <span style=\"color:#5A6577;\">" << f.file << ":" << f.line << "</span></div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
