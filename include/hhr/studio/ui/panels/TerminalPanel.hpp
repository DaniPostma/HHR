#pragma once

#include "hhr/studio/execution/PtySession.hpp"
#include "hhr/studio/execution/Vt100Parser.hpp"

#include <memory>
#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

struct TerminalTab {
  std::string title;
  std::unique_ptr<execution::PtySession> session;
  execution::Vt100Parser parser;
};

class TerminalPanel {
 public:
  std::size_t open_tab(const std::string& title, const std::string& working_dir, bool spawn_shell = false);
  bool send_input(std::size_t tab_index, const std::string& bytes);
  void poll_all();
  void close_tab(std::size_t tab_index);

  [[nodiscard]] std::size_t tab_count() const noexcept { return tabs_.size(); }
  [[nodiscard]] std::string tab_text(std::size_t tab_index) const;
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<TerminalTab> tabs_;
  std::size_t active_index_ = 0;
};

}  // namespace hhr::studio::ui::panels
