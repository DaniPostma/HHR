#include "hhr/studio/editor/FoldingEngine.hpp"

#include <sstream>

namespace hhr::studio::editor {

void FoldingEngine::analyze(const std::string& source_text, bool brace_based) {
  ranges_.clear();
  if (!brace_based) {
    return;
  }

  std::istringstream ss(source_text);
  std::string line;
  std::size_t line_idx = 0;
  std::vector<std::size_t> brace_stack;
  bool in_string = false;

  while (std::getline(ss, line)) {
    for (std::size_t i = 0; i < line.size(); ++i) {
      const char ch = line[i];
      if (ch == '"' && (i == 0 || line[i - 1] != '\\')) {
        in_string = !in_string;
      }
      if (in_string) {
        continue;
      }
      if (ch == '/' && i + 1 < line.size() && line[i + 1] == '/') {
        break;
      }
      if (ch == '{') {
        brace_stack.push_back(line_idx);
      } else if (ch == '}' && !brace_stack.empty()) {
        const std::size_t start_line = brace_stack.back();
        brace_stack.pop_back();
        if (line_idx > start_line + 1) {
          ranges_.push_back(FoldRange{start_line, line_idx, false, "{...}"});
        }
      }
    }
    ++line_idx;
  }
}

bool FoldingEngine::toggle_at_line(std::size_t line) {
  for (auto& r : ranges_) {
    if (r.start_line == line) {
      r.collapsed = !r.collapsed;
      return true;
    }
  }
  return false;
}

void FoldingEngine::collapse_all() {
  for (auto& r : ranges_) {
    r.collapsed = true;
  }
}

void FoldingEngine::expand_all() {
  for (auto& r : ranges_) {
    r.collapsed = false;
  }
}

bool FoldingEngine::is_line_hidden(std::size_t line) const {
  for (const auto& r : ranges_) {
    if (r.collapsed && line > r.start_line && line <= r.end_line) {
      return true;
    }
  }
  return false;
}

bool FoldingEngine::is_fold_header(std::size_t line) const {
  for (const auto& r : ranges_) {
    if (r.start_line == line) {
      return true;
    }
  }
  return false;
}

}  // namespace hhr::studio::editor
