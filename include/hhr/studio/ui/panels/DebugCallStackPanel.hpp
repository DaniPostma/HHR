#pragma once

#include "hhr/studio/execution/GdbMiDriver.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

class DebugCallStackPanel {
 public:
  void set_frames(std::vector<execution::DebugStackFrame> frames);
  void select_frame(int level);
  [[nodiscard]] int selected_level() const noexcept { return selected_level_; }
  [[nodiscard]] const std::vector<execution::DebugStackFrame>& frames() const noexcept { return frames_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<execution::DebugStackFrame> frames_;
  int selected_level_ = 0;
};

}  // namespace hhr::studio::ui::panels
