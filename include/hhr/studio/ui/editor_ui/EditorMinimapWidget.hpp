#pragma once

#include "hhr/studio/editor/PieceTable.hpp"

#include <cstdint>
#include <vector>

namespace hhr::studio::ui::editor_ui {

struct MinimapRowSample {
  std::size_t line_index = 0;
  std::uint8_t density_0_to_255 = 0;
  bool has_error = false;
};

class EditorMinimapWidget {
 public:
  void set_viewport_range(std::size_t start_line, std::size_t visible_lines);
  [[nodiscard]] std::vector<MinimapRowSample> sample_document(const editor::PieceTable& table,
                                                              std::size_t max_rows = 120) const;
  [[nodiscard]] std::size_t start_line() const noexcept { return start_line_; }
  [[nodiscard]] std::size_t visible_lines() const noexcept { return visible_lines_; }

 private:
  std::size_t start_line_ = 0;
  std::size_t visible_lines_ = 40;
};

}  // namespace hhr::studio::ui::editor_ui
