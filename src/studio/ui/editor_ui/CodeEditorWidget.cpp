#include "hhr/studio/ui/editor_ui/CodeEditorWidget.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <algorithm>
#include <fstream>
#include <sstream>

namespace hhr::studio::ui::editor_ui {

bool CodeEditorWidget::load_file(const std::string& file_path) {
  std::ifstream in(file_path, std::ios::binary);
  if (!in.is_open()) {
    return false;
  }
  std::ostringstream ss;
  ss << in.rdbuf();
  set_content(file_path, ss.str());
  dirty_ = false;
  return true;
}

void CodeEditorWidget::set_content(const std::string& file_path, std::string text) {
  file_path_ = file_path;
  language_ = editor::SyntaxHighlighter::detect_language(file_path);
  buffer_.reset(std::move(text));
  cursors_.set_single(0);
  folding_.analyze(buffer_.full_text(), language_ != editor::LanguageId::Python);
  dirty_ = false;
}

bool CodeEditorWidget::save_file(const std::string& override_path) {
  const std::string target = override_path.empty() ? file_path_ : override_path;
  if (target.empty()) {
    return false;
  }
  std::ofstream out(target, std::ios::binary | std::ios::trunc);
  if (!out.is_open()) {
    return false;
  }
  const std::string text = buffer_.full_text();
  out.write(text.data(), static_cast<std::streamsize>(text.size()));
  out.flush();
  if (!out.good()) {
    return false;
  }
  file_path_ = target;
  dirty_ = false;
  return true;
}

void CodeEditorWidget::type_text(const std::string& text) {
  const auto cur = cursors_.primary();
  const auto [lo, hi] = cur.range();
  if (hi > lo) {
    buffer_.erase(lo, hi - lo);
  }
  buffer_.insert(lo, text);
  cursors_.set_single(lo + text.size());
  dirty_ = true;
}

void CodeEditorWidget::backspace() {
  const auto cur = cursors_.primary();
  const auto [lo, hi] = cur.range();
  if (hi > lo) {
    buffer_.erase(lo, hi - lo);
    cursors_.set_single(lo);
    dirty_ = true;
    return;
  }
  if (lo > 0) {
    buffer_.erase(lo - 1, 1);
    cursors_.set_single(lo - 1);
    dirty_ = true;
  }
}

void CodeEditorWidget::move_cursor(std::size_t line, std::size_t col) {
  cursors_.set_single(buffer_.line_col_to_offset(line, col));
}

bool CodeEditorWidget::undo() {
  if (buffer_.undo()) {
    dirty_ = true;
    return true;
  }
  return false;
}

bool CodeEditorWidget::redo() {
  if (buffer_.redo()) {
    dirty_ = true;
    return true;
  }
  return false;
}

void CodeEditorWidget::set_diagnostics(std::vector<lsp::LspDiagnostic> diags) {
  diagnostics_ = std::move(diags);
}

editor::LineCol CodeEditorWidget::primary_line_col() const {
  return buffer_.offset_to_line_col(cursors_.primary().head);
}

std::string CodeEditorWidget::render_html(std::size_t first_visible_line, std::size_t max_lines) const {
  std::ostringstream oss;
  oss << "<div class=\"studio-editor-surface\" data-lang=\""
      << editor::SyntaxHighlighter::language_name(language_)
      << "\" style=\"background:#07080A;font-family:'JetBrains Mono',monospace;font-size:13px;padding:8px 0;\">";
  const std::size_t total = buffer_.line_count();
  const std::size_t end_line = std::min(total, first_visible_line + max_lines);
  bool in_comment = false;
  for (std::size_t ln = first_visible_line; ln < end_line; ++ln) {
    const std::string line = buffer_.line_text(ln);
    const auto spans = editor::SyntaxHighlighter::tokenize_line(language_, line, in_comment, &in_comment);
    oss << "<div class=\"ed-line\" data-line=\"" << (ln + 1) << "\">"
        << "<span style=\"display:inline-block;width:46px;color:#5A6577;text-align:right;padding-right:12px;\">"
        << (ln + 1) << "</span><span style=\"color:#F0F3F7;\">";
    if (spans.empty()) {
      append_escaped_html(oss, line);
    } else {
      std::size_t pos = 0;
      for (const auto& s : spans) {
        if (s.start > pos) {
          append_escaped_html(oss, std::string_view(line).substr(pos, s.start - pos));
        }
        oss << "<span style=\"color:" << editor::SyntaxHighlighter::color_hex_for_token(s.kind)
            << ";\">";
        append_escaped_html(oss, std::string_view(line).substr(s.start, s.length));
        oss << "</span>";
        pos = s.start + s.length;
      }
      if (pos < line.size()) {
        append_escaped_html(oss, std::string_view(line).substr(pos));
      }
    }
    oss << "</span></div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::editor_ui
