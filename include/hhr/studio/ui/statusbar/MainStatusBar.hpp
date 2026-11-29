#pragma once

#include <cstdint>
#include <string>

namespace hhr::studio::ui::statusbar {

struct StatusSnapshot {
  std::string task_message = "Ready";
  double task_progress = -1.0;
  std::string git_summary = "Git: clean";
  int cursor_line = 1;
  int cursor_column = 1;
  std::string vim_mode = "STD";
  std::string encoding = "UTF-8";
  std::string line_ending = "LF";
  int tab_size = 2;
  std::string lsp_status = "LSP: Ready";
  std::uint64_t agent_tokens_used = 0;
  std::uint64_t agent_tokens_budget = 128000;
};

class MainStatusBar {
 public:
  void update(StatusSnapshot snapshot);
  void set_cursor(int line, int column, std::string vim_mode = {});
  void set_background_task(std::string message, double progress_0_to_1 = -1.0);
  void set_agent_usage(std::uint64_t used, std::uint64_t budget);

  [[nodiscard]] const StatusSnapshot& snapshot() const noexcept { return state_; }
  [[nodiscard]] std::string render_html() const;

 private:
  StatusSnapshot state_;
};

}  // namespace hhr::studio::ui::statusbar
