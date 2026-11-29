#pragma once

#include <cstddef>
#include <set>
#include <string>
#include <unordered_map>

namespace hhr::studio::ui::editor_ui {

enum class GitLineMark {
  None,
  Added,
  Modified,
  Deleted
};

class EditorGutterWidget {
 public:
  void toggle_breakpoint(std::size_t line);
  [[nodiscard]] bool has_breakpoint(std::size_t line) const;
  void set_git_mark(std::size_t line, GitLineMark mark);
  [[nodiscard]] GitLineMark git_mark(std::size_t line) const;
  [[nodiscard]] std::string render_gutter_line(std::size_t one_based_line, bool has_fold) const;

 private:
  std::set<std::size_t> breakpoints_;
  std::unordered_map<std::size_t, GitLineMark> git_marks_;
};

}  // namespace hhr::studio::ui::editor_ui
