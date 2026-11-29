#pragma once

#include "hhr/studio/editor/CursorSet.hpp"
#include "hhr/studio/editor/FoldingEngine.hpp"
#include "hhr/studio/editor/PieceTable.hpp"
#include "hhr/studio/editor/SyntaxHighlighter.hpp"
#include "hhr/studio/lsp/LspClient.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::editor_ui {

class CodeEditorWidget {
 public:
  bool load_file(const std::string& file_path);
  void set_content(const std::string& file_path, std::string text);
  bool save_file(const std::string& override_path = {});

  void type_text(const std::string& text);
  void backspace();
  void move_cursor(std::size_t line, std::size_t col);
  bool undo();
  bool redo();

  void set_diagnostics(std::vector<lsp::LspDiagnostic> diags);
  [[nodiscard]] const std::vector<lsp::LspDiagnostic>& diagnostics() const noexcept { return diagnostics_; }

  [[nodiscard]] const std::string& file_path() const noexcept { return file_path_; }
  [[nodiscard]] bool is_dirty() const noexcept { return dirty_; }
  [[nodiscard]] editor::LineCol primary_line_col() const;
  [[nodiscard]] const editor::PieceTable& buffer() const noexcept { return buffer_; }
  [[nodiscard]] editor::LanguageId language() const noexcept { return language_; }
  [[nodiscard]] std::string render_html(std::size_t first_visible_line = 0, std::size_t max_lines = 120) const;

 private:
  std::string file_path_;
  editor::LanguageId language_ = editor::LanguageId::PlainText;
  editor::PieceTable buffer_;
  editor::CursorSet cursors_;
  editor::FoldingEngine folding_;
  std::vector<lsp::LspDiagnostic> diagnostics_;
  bool dirty_ = false;
};

}  // namespace hhr::studio::ui::editor_ui
