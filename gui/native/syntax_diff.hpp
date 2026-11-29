#pragma once

#include <string>
#include <vector>

namespace hhr_gui {

struct AnnotatedDiffRow {
  std::string raw;
  std::string kind; // "meta" | "add" | "del" | "ctx" | "divider"
  int line_num = 0; // 0 when null/metadata
};

struct RenderedDiff {
  int added = 0;
  int removed = 0;
  std::string html;
};

std::string escape_html(const std::string& input);
std::string lang_from_title(const std::string& title);
std::string highlight_code_line(const std::string& raw_line, const std::string& lang = "");
std::string highlight_code_block(const std::string& code, const std::string& lang = "");
std::vector<AnnotatedDiffRow> annotate_diff_lines(const std::vector<std::string>& lines);
RenderedDiff render_diff_html(const std::vector<std::string>& diff_lines, const std::string& file_title, bool expanded = false);

} // namespace hhr_gui
