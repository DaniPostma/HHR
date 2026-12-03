#include "test_suites.hpp"

#include "hhr/studio/editor/CompletionEngine.hpp"
#include "hhr/studio/editor/CursorSet.hpp"
#include "hhr/studio/editor/FoldingEngine.hpp"
#include "hhr/studio/editor/PieceTable.hpp"
#include "hhr/studio/editor/SyntaxHighlighter.hpp"
#include "hhr/studio/lsp/JsonRpcTransport.hpp"
#include "hhr/studio/lsp/LspClient.hpp"
#include "hhr/studio/lsp/SymbolIndex.hpp"
#include "hhr/studio/ui/editor_ui/AutocompletePopup.hpp"
#include "hhr/studio/ui/editor_ui/CodeEditorWidget.hpp"
#include "hhr/studio/ui/editor_ui/EditorGutterWidget.hpp"
#include "hhr/studio/ui/editor_ui/EditorMinimapWidget.hpp"
#include "hhr/studio/ui/editor_ui/EditorTabBar.hpp"
#include "hhr/studio/ui/editor_ui/InlineGhostTextRenderer.hpp"
#include "hhr/studio/ui/editor_ui/InlinePromptBar.hpp"
#include "hhr/studio/ui/editor_ui/SideBySideDiffWidget.hpp"

namespace hhr::studio::tests {

bool run_editor_lsp_suite() {
  // 1. PieceTable insert/erase/undo/redo + line_col conversion
  editor::PieceTable pt("int main() {\n  return 0;\n}\n");
  pt.insert(13, "  int x = 42;\n");
  STUDIO_ASSERT(pt.line_count() == 5, "PieceTable line count mismatch");
  STUDIO_ASSERT(pt.line_text(1) == "  int x = 42;", "Inserted line mismatch");
  STUDIO_ASSERT(pt.undo(), "Undo failed");
  STUDIO_ASSERT(pt.line_text(1) == "  return 0;", "Undo restore mismatch");
  STUDIO_ASSERT(pt.redo(), "Redo failed");
  STUDIO_ASSERT(pt.line_text(1) == "  int x = 42;", "Redo restore mismatch");

  // 2. CursorSet merge + FoldingEngine
  editor::CursorSet cs;
  cs.set_single(4);
  cs.add_cursor(12);
  cs.add_cursor(4);
  STUDIO_ASSERT(cs.count() == 2, "CursorSet duplicate merge failed");

  editor::FoldingEngine fold;
  fold.analyze("void foo() {\n  if (true) {\n    bar();\n  }\n}\n", true);
  STUDIO_ASSERT(fold.ranges().size() >= 2, "Folding range detection failed");
  STUDIO_ASSERT(fold.toggle_at_line(0), "Toggle fold at line 0 failed");
  STUDIO_ASSERT(fold.is_line_hidden(2), "Line inside collapsed fold must be hidden");

  // 3. SyntaxHighlighter + CompletionEngine
  const auto cpp_spans = editor::SyntaxHighlighter::tokenize_line(
      editor::LanguageId::Cpp, "constexpr int count = 99; // comment");
  STUDIO_ASSERT(cpp_spans.size() >= 4, "C++ highlighter missed expected tokens");

  editor::CompletionEngine comp;
  const auto suggestions = comp.suggest(
      "int engineThroughput = 10; int engineLatency = 2;", "eng", editor::LanguageId::Cpp);
  STUDIO_ASSERT(suggestions.size() >= 2, "CompletionEngine failed to suggest buffer symbols");

  // 4. JSON-RPC transport + LspClient packet framing + SymbolIndex
  lsp::JsonRpcTransport rpc;
  const std::string req = lsp::JsonRpcTransport::build_request(1, "initialize", "{}");
  const std::string framed = lsp::JsonRpcTransport::frame_message(req);
  rpc.feed_bytes(framed.substr(0, 12));
  std::string body;
  STUDIO_ASSERT(!rpc.pop_message(body), "Partial frame must not decode");
  rpc.feed_bytes(framed.substr(12));
  STUDIO_ASSERT(rpc.pop_message(body) && body == req, "JSON-RPC framing roundtrip failed");

  lsp::SymbolIndex sym_idx;
  sym_idx.index_file("Engine.hpp", "class ObsidianEngine {\n};\nvoid renderFrame() {}\n");
  STUDIO_ASSERT(sym_idx.query("Obsidian").size() == 1, "SymbolIndex class query failed");

  // 5. Editor UI widgets integration
  ui::editor_ui::CodeEditorWidget ed;
  ed.set_content("main.cpp", "int main() {\n  return 0;\n}\n");
  ed.move_cursor(1, 9);
  ed.type_text(" + 1");
  STUDIO_ASSERT(ed.is_dirty(), "Editor should be dirty after typing");
  STUDIO_ASSERT(ed.render_html().find("JetBrains Mono") != std::string::npos,
                "Editor HTML missing mono font");

  ui::editor_ui::EditorGutterWidget gutter;
  gutter.toggle_breakpoint(2);
  gutter.set_git_mark(2, ui::editor_ui::GitLineMark::Modified);
  STUDIO_ASSERT(gutter.has_breakpoint(2), "Breakpoint toggle failed");

  ui::editor_ui::SideBySideDiffWidget diff;
  diff.compute_from_texts("a\nb\nc\n", "a\nb2\nc\n");
  STUDIO_ASSERT(diff.changed_row_count() == 2, "Diff hunk calculation mismatch");

  // HTML escaping regression guard across CodeEditorWidget & SideBySideDiffWidget
  ui::editor_ui::CodeEditorWidget xss_ed;
  xss_ed.set_content("sample.cpp", "#include <vector>\nconst char* s = \"<script>alert(1)</script>\";\n");
  const std::string ed_html = xss_ed.render_html();
  STUDIO_ASSERT(ed_html.find("&lt;vector&gt;") != std::string::npos,
                "CodeEditorWidget must escape angle brackets in code HTML");
  STUDIO_ASSERT(ed_html.find("<script>") == std::string::npos,
                "CodeEditorWidget must escape raw script tags");

  ui::editor_ui::SideBySideDiffWidget xss_diff;
  xss_diff.compute_from_texts("std::vector<int> a;\n", "std::vector<double> a;\n");
  const std::string diff_html = xss_diff.render_html();
  STUDIO_ASSERT(diff_html.find("&lt;double&gt;") != std::string::npos && diff_html.find("<double>") == std::string::npos,
                "SideBySideDiffWidget must escape HTML metacharacters");

  ui::editor_ui::AutocompletePopup popup;
  popup.show(suggestions);
  STUDIO_ASSERT(popup.is_visible() && popup.selected_item() != nullptr, "Autocomplete popup failed");

  return true;
}

}  // namespace hhr::studio::tests
