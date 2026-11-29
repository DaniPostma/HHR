#include "hhr/studio/ui/editor_ui/EditorGutterWidget.hpp"

#include <sstream>

namespace hhr::studio::ui::editor_ui {

void EditorGutterWidget::toggle_breakpoint(std::size_t line) {
  if (breakpoints_.find(line) != breakpoints_.end()) {
    breakpoints_.erase(line);
  } else {
    breakpoints_.insert(line);
  }
}

bool EditorGutterWidget::has_breakpoint(std::size_t line) const {
  return breakpoints_.find(line) != breakpoints_.end();
}

void EditorGutterWidget::set_git_mark(std::size_t line, GitLineMark mark) {
  if (mark == GitLineMark::None) {
    git_marks_.erase(line);
  } else {
    git_marks_[line] = mark;
  }
}

GitLineMark EditorGutterWidget::git_mark(std::size_t line) const {
  auto it = git_marks_.find(line);
  return it == git_marks_.end() ? GitLineMark::None : it->second;
}

std::string EditorGutterWidget::render_gutter_line(std::size_t one_based_line, bool has_fold) const {
  const bool bp = has_breakpoint(one_based_line);
  const GitLineMark gm = git_mark(one_based_line);
  const char* git_color = "transparent";
  if (gm == GitLineMark::Added) git_color = "#10B981";
  else if (gm == GitLineMark::Modified) git_color = "#3B82F6";
  else if (gm == GitLineMark::Deleted) git_color = "#EF4444";

  std::ostringstream oss;
  oss << "<span class=\"gutter-cell\" style=\"display:inline-flex;align-items:center;gap:4px;"
      << "width:54px;border-right:2px solid " << git_color << ";color:#5A6577;\">"
      << (bp ? "<span style=\"color:#EF4444;\">●</span>" : "<span> </span>")
      << "<span>" << one_based_line << "</span>"
      << (has_fold ? "<span>▾</span>" : "") << "</span>";
  return oss.str();
}

}  // namespace hhr::studio::ui::editor_ui
