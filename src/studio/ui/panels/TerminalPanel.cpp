#include "hhr/studio/ui/panels/TerminalPanel.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <sstream>

namespace hhr::studio::ui::panels {

std::size_t TerminalPanel::open_tab(const std::string& title,
                                    const std::string& working_dir,
                                    bool spawn_shell) {
  TerminalTab tab;
  tab.title = title.empty() ? "bash" : title;
  tab.session = std::make_unique<execution::PtySession>();
  if (spawn_shell) {
    tab.session->start(working_dir);
  }
  tabs_.push_back(std::move(tab));
  active_index_ = tabs_.size() - 1;
  return active_index_;
}

bool TerminalPanel::send_input(std::size_t tab_index, const std::string& bytes) {
  if (tab_index >= tabs_.size()) {
    return false;
  }
  auto& t = tabs_[tab_index];
  if (t.session && t.session->is_running()) {
    return t.session->write_input(bytes);
  }
  t.parser.feed(bytes);
  return true;
}

void TerminalPanel::poll_all() {
  for (auto& t : tabs_) {
    if (t.session && t.session->is_running()) {
      t.session->poll_output(&t.parser);
    }
  }
}

void TerminalPanel::close_tab(std::size_t tab_index) {
  if (tab_index >= tabs_.size()) {
    return;
  }
  tabs_.erase(tabs_.begin() + static_cast<std::ptrdiff_t>(tab_index));
  if (active_index_ >= tabs_.size() && !tabs_.empty()) {
    active_index_ = tabs_.size() - 1;
  }
}

std::string TerminalPanel::tab_text(std::size_t tab_index) const {
  if (tab_index >= tabs_.size()) {
    return {};
  }
  return tabs_[tab_index].parser.text_snapshot();
}

std::string TerminalPanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-terminal\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;margin-bottom:6px;\">TERMINAL ("
      << tabs_.size() << " sessions)</div>"
      << "<pre style=\"background:#07080A;padding:8px;border-radius:6px;font-family:'JetBrains Mono',monospace;"
      << "font-size:12px;color:#F0F3F7;margin:0;\">";
  if (!tabs_.empty()) {
    append_escaped_html(oss, tab_text(active_index_));
  }
  oss << "</pre></div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
