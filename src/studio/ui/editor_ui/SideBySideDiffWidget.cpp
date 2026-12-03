#include "hhr/studio/ui/editor_ui/SideBySideDiffWidget.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <algorithm>
#include <sstream>

namespace hhr::studio::ui::editor_ui {

namespace {

std::vector<std::string> split_lines(const std::string& text) {
  std::vector<std::string> lines;
  std::istringstream ss(text);
  std::string line;
  while (std::getline(ss, line)) {
    lines.push_back(line);
  }
  return lines;
}

}  // namespace

void SideBySideDiffWidget::compute_from_texts(const std::string& original_text,
                                              const std::string& modified_text) {
  rows_.clear();
  const auto a = split_lines(original_text);
  const auto b = split_lines(modified_text);

  const std::size_t m = a.size();
  const std::size_t n = b.size();
  std::vector<std::vector<int>> dp(m + 1, std::vector<int>(n + 1, 0));
  for (std::size_t i = m; i-- > 0;) {
    for (std::size_t j = n; j-- > 0;) {
      if (a[i] == b[j]) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = std::max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  std::size_t i = 0;
  std::size_t j = 0;
  int left_no = 1;
  int right_no = 1;
  while (i < m || j < n) {
    if (i < m && j < n && a[i] == b[j]) {
      rows_.push_back(DiffRowPair{left_no++, right_no++, a[i], b[j], DiffLineStatus::Context});
      ++i;
      ++j;
    } else if (j < n && (i == m || dp[i][j + 1] >= dp[i + 1][j])) {
      rows_.push_back(DiffRowPair{0, right_no++, {}, b[j], DiffLineStatus::Added});
      ++j;
    } else {
      rows_.push_back(DiffRowPair{left_no++, 0, a[i], {}, DiffLineStatus::Removed});
      ++i;
    }
  }
}

std::size_t SideBySideDiffWidget::changed_row_count() const {
  std::size_t count = 0;
  for (const auto& r : rows_) {
    if (r.status != DiffLineStatus::Context) {
      ++count;
    }
  }
  return count;
}

std::string SideBySideDiffWidget::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"side-diff\" style=\"display:grid;grid-template-columns:1fr 1fr;"
      << "font-family:'JetBrains Mono',monospace;font-size:12px;background:#07080A;\">";
  for (const auto& r : rows_) {
    const char* lbg = r.status == DiffLineStatus::Removed ? "rgba(239,68,68,0.12)" : "transparent";
    const char* rbg = r.status == DiffLineStatus::Added ? "rgba(16,185,129,0.12)" : "transparent";
    oss << "<div style=\"padding:2px 8px;background:" << lbg << ";color:#F0F3F7;\">"
        << (r.left_line > 0 ? std::to_string(r.left_line) : " ") << " | ";
    append_escaped_html(oss, r.left_text);
    oss << "</div>"
        << "<div style=\"padding:2px 8px;background:" << rbg << ";color:#F0F3F7;\">"
        << (r.right_line > 0 ? std::to_string(r.right_line) : " ") << " | ";
    append_escaped_html(oss, r.right_text);
    oss << "</div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::editor_ui
