#include "hhr/studio/ui/editor_ui/InlinePromptBar.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <sstream>

namespace hhr::studio::ui::editor_ui {

void InlinePromptBar::open_at_line(int line, std::string selected_context) {
  open_ = true;
  target_line_ = line < 1 ? 1 : line;
  selected_context_ = std::move(selected_context);
}

void InlinePromptBar::close() {
  open_ = false;
  streaming_ = false;
}

void InlinePromptBar::set_prompt_text(std::string text) {
  prompt_text_ = std::move(text);
}

void InlinePromptBar::set_streaming_status(std::string status, bool streaming) {
  status_ = std::move(status);
  streaming_ = streaming;
}

std::string InlinePromptBar::render_html() const {
  if (!open_) {
    return {};
  }
  std::ostringstream oss;
  oss << "<div class=\"studio-popup inline-agent-bar\" data-line=\"" << target_line_
      << "\" style=\"padding:8px 12px;margin:4px 12px;display:flex;align-items:center;"
      << "justify-content:space-between;gap:8px;\">"
      << "<span style=\"color:#3B82F6;font-size:12px;font-weight:600;\">Ln " << target_line_ << " · AI</span>"
      << "<span style=\"color:#F0F3F7;font-size:12px;flex:1;\">";
  if (prompt_text_.empty()) {
    oss << "Describe code transform...";
  } else {
    append_escaped_html(oss, prompt_text_);
  }
  oss << "</span><span style=\"color:" << (streaming_ ? "#10B981" : "#94A3B8") << ";font-size:11px;\">";
  append_escaped_html(oss, status_);
  oss << "</span></div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::editor_ui
