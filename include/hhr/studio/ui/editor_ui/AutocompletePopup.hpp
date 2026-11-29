#pragma once

#include "hhr/studio/editor/CompletionEngine.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::editor_ui {

class AutocompletePopup {
 public:
  void show(std::vector<editor::CompletionCandidate> items);
  void hide();
  void move_selection(int delta);
  [[nodiscard]] const editor::CompletionCandidate* selected_item() const;
  [[nodiscard]] bool is_visible() const noexcept { return visible_ && !items_.empty(); }
  [[nodiscard]] std::string render_html() const;

 private:
  bool visible_ = false;
  std::size_t selected_index_ = 0;
  std::vector<editor::CompletionCandidate> items_;
};

}  // namespace hhr::studio::ui::editor_ui
