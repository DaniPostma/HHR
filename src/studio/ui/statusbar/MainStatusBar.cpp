#include "hhr/studio/ui/statusbar/MainStatusBar.hpp"

#include <sstream>

namespace hhr::studio::ui::statusbar {

void MainStatusBar::update(StatusSnapshot snapshot) {
  state_ = std::move(snapshot);
}

void MainStatusBar::set_cursor(int line, int column, std::string vim_mode) {
  state_.cursor_line = line;
  state_.cursor_column = column;
  if (!vim_mode.empty()) {
    state_.vim_mode = std::move(vim_mode);
  }
}

void MainStatusBar::set_background_task(std::string message, double progress_0_to_1) {
  state_.task_message = std::move(message);
  state_.task_progress = progress_0_to_1;
}

void MainStatusBar::set_agent_usage(std::uint64_t used, std::uint64_t budget) {
  state_.agent_tokens_used = used;
  state_.agent_tokens_budget = budget == 0 ? 1 : budget;
}

std::string MainStatusBar::render_html() const {
  std::ostringstream oss;
  oss << "<footer class=\"island statusbar\" style=\"height:26px;display:flex;align-items:center;"
      << "justify-content:space-between;padding:0 12px;font-size:11px;color:#94A3B8;\">"
      << "<div style=\"display:flex;gap:14px;align-items:center;\">"
      << "<span>" << state_.task_message;
  if (state_.task_progress >= 0.0) {
    oss << " (" << static_cast<int>(state_.task_progress * 100.0) << "%)";
  }
  oss << "</span><span>" << state_.git_summary << "</span></div>"
      << "<div style=\"display:flex;gap:14px;align-items:center;font-variant-numeric:tabular-nums;\">"
      << "<span>Ln " << state_.cursor_line << ", Col " << state_.cursor_column << "</span>"
      << "<span>" << state_.vim_mode << "</span>"
      << "<span>" << state_.encoding << " · " << state_.line_ending << " · Spaces: " << state_.tab_size << "</span>"
      << "<span>" << state_.lsp_status << "</span>"
      << "<span>AI " << state_.agent_tokens_used << "/" << state_.agent_tokens_budget << " tok</span>"
      << "</div></footer>";
  return oss.str();
}

}  // namespace hhr::studio::ui::statusbar
