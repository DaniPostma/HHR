#include "hhr/studio/ui/editor_ui/EditorMinimapWidget.hpp"

#include <algorithm>
#include <cctype>

namespace hhr::studio::ui::editor_ui {

void EditorMinimapWidget::set_viewport_range(std::size_t start_line, std::size_t visible_lines) {
  start_line_ = start_line;
  visible_lines_ = std::max<std::size_t>(1, visible_lines);
}

std::vector<MinimapRowSample> EditorMinimapWidget::sample_document(const editor::PieceTable& table,
                                                                   std::size_t max_rows) const {
  std::vector<MinimapRowSample> rows;
  const std::size_t total = table.line_count();
  if (total == 0 || max_rows == 0) {
    return rows;
  }

  const std::size_t step = std::max<std::size_t>(1, (total + max_rows - 1) / max_rows);
  for (std::size_t ln = 0; ln < total && rows.size() < max_rows; ln += step) {
    const std::string text = table.line_text(ln);
    std::size_t non_space = 0;
    for (char ch : text) {
      if (!std::isspace(static_cast<unsigned char>(ch))) {
        ++non_space;
      }
    }
    const std::uint8_t density =
        static_cast<std::uint8_t>(std::min<std::size_t>(255, non_space * 4));
    rows.push_back(MinimapRowSample{ln, density, false});
  }
  return rows;
}

}  // namespace hhr::studio::ui::editor_ui
