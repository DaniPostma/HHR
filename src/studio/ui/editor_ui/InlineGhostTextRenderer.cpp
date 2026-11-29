#include "hhr/studio/ui/editor_ui/InlineGhostTextRenderer.hpp"

#include <sstream>

namespace hhr::studio::ui::editor_ui {

void InlineGhostTextRenderer::set_suggestion(std::size_t line, std::size_t col, std::string ghost_text) {
  line_ = line;
  col_ = col;
  text_ = std::move(ghost_text);
}

void InlineGhostTextRenderer::clear() {
  text_.clear();
}

std::string InlineGhostTextRenderer::accept() {
  std::string out = std::move(text_);
  text_.clear();
  return out;
}

std::string InlineGhostTextRenderer::render_html_span() const {
  if (text_.empty()) {
    return {};
  }
  std::ostringstream oss;
  oss << "<span class=\"ghost-suggestion\" data-line=\"" << line_ << "\" data-col=\"" << col_
      << "\" style=\"color:#5A6577;font-style:italic;\">" << text_ << "</span>";
  return oss.str();
}

}  // namespace hhr::studio::ui::editor_ui
