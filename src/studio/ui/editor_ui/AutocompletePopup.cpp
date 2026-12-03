#include "hhr/studio/ui/editor_ui/AutocompletePopup.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <sstream>

namespace hhr::studio::ui::editor_ui {

void AutocompletePopup::show(std::vector<editor::CompletionCandidate> items) {
  items_ = std::move(items);
  selected_index_ = 0;
  visible_ = !items_.empty();
}

void AutocompletePopup::hide() {
  visible_ = false;
  items_.clear();
  selected_index_ = 0;
}

void AutocompletePopup::move_selection(int delta) {
  if (items_.empty()) {
    return;
  }
  const int n = static_cast<int>(items_.size());
  int next = (static_cast<int>(selected_index_) + delta) % n;
  if (next < 0) {
    next += n;
  }
  selected_index_ = static_cast<std::size_t>(next);
}

const editor::CompletionCandidate* AutocompletePopup::selected_item() const {
  if (!visible_ || selected_index_ >= items_.size()) {
    return nullptr;
  }
  return &items_[selected_index_];
}

std::string AutocompletePopup::render_html() const {
  if (!is_visible()) {
    return {};
  }
  std::ostringstream oss;
  oss << "<div class=\"studio-popup autocomplete-popup\" style=\"width:360px;max-height:240px;overflow-y:auto;\">";
  for (std::size_t i = 0; i < items_.size(); ++i) {
    const bool sel = (i == selected_index_);
    oss << "<div style=\"display:flex;justify-content:space-between;padding:5px 10px;background:"
        << (sel ? "#1E293B" : "transparent") << ";font-size:12px;\">"
        << "<span style=\"color:#F0F3F7;\">";
    append_escaped_html(oss, items_[i].label);
    oss << "</span><span style=\"color:#94A3B8;\">";
    append_escaped_html(oss, items_[i].detail);
    oss << "</span></div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::editor_ui
