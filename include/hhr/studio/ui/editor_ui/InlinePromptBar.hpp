#pragma once

#include <string>

namespace hhr::studio::ui::editor_ui {

class InlinePromptBar {
 public:
  void open_at_line(int line, std::string selected_context = {});
  void close();
  void set_prompt_text(std::string text);
  void set_streaming_status(std::string status, bool streaming);

  [[nodiscard]] bool is_open() const noexcept { return open_; }
  [[nodiscard]] int target_line() const noexcept { return target_line_; }
  [[nodiscard]] const std::string& prompt_text() const noexcept { return prompt_text_; }
  [[nodiscard]] std::string render_html() const;

 private:
  bool open_ = false;
  int target_line_ = 1;
  std::string selected_context_;
  std::string prompt_text_;
  std::string status_ = "Ask AI (Ctrl+I)";
  bool streaming_ = false;
};

}  // namespace hhr::studio::ui::editor_ui
