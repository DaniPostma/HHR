#pragma once

#include <string>

namespace hhr::studio::ui::editor_ui {

class InlineGhostTextRenderer {
 public:
  void set_suggestion(std::size_t line, std::size_t col, std::string ghost_text);
  void clear();
  [[nodiscard]] std::string accept();

  [[nodiscard]] bool has_suggestion() const noexcept { return !text_.empty(); }
  [[nodiscard]] std::size_t line() const noexcept { return line_; }
  [[nodiscard]] std::size_t column() const noexcept { return col_; }
  [[nodiscard]] std::string render_html_span() const;

 private:
  std::size_t line_ = 0;
  std::size_t col_ = 0;
  std::string text_;
};

}  // namespace hhr::studio::ui::editor_ui
