#pragma once

#include <cstddef>
#include <string>
#include <vector>

namespace hhr::studio::editor {

struct FoldRange {
  std::size_t start_line = 0;
  std::size_t end_line = 0;
  bool collapsed = false;
  std::string placeholder = "...";
};

class FoldingEngine {
 public:
  void analyze(const std::string& source_text, bool brace_based = true);
  bool toggle_at_line(std::size_t line);
  void collapse_all();
  void expand_all();

  [[nodiscard]] bool is_line_hidden(std::size_t line) const;
  [[nodiscard]] bool is_fold_header(std::size_t line) const;
  [[nodiscard]] const std::vector<FoldRange>& ranges() const noexcept { return ranges_; }

 private:
  std::vector<FoldRange> ranges_;
};

}  // namespace hhr::studio::editor
