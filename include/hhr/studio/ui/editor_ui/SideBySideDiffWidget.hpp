#pragma once

#include <string>
#include <vector>

namespace hhr::studio::ui::editor_ui {

enum class DiffLineStatus {
  Context,
  Added,
  Removed
};

struct DiffRowPair {
  int left_line = 0;
  int right_line = 0;
  std::string left_text;
  std::string right_text;
  DiffLineStatus status = DiffLineStatus::Context;
};

class SideBySideDiffWidget {
 public:
  void compute_from_texts(const std::string& original_text, const std::string& modified_text);
  [[nodiscard]] const std::vector<DiffRowPair>& rows() const noexcept { return rows_; }
  [[nodiscard]] std::size_t changed_row_count() const;
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<DiffRowPair> rows_;
};

}  // namespace hhr::studio::ui::editor_ui
