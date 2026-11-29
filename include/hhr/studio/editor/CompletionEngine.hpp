#pragma once

#include "hhr/studio/editor/SyntaxHighlighter.hpp"

#include <string>
#include <vector>

namespace hhr::studio::editor {

struct CompletionCandidate {
  std::string label;
  std::string detail;
  std::string insert_text;
  std::string kind = "symbol";
  int score = 0;
};

class CompletionEngine {
 public:
  void set_lsp_items(std::vector<CompletionCandidate> items);
  [[nodiscard]] std::vector<CompletionCandidate> suggest(const std::string& document_text,
                                                         const std::string& prefix,
                                                         LanguageId lang,
                                                         std::size_t limit = 24) const;

 private:
  std::vector<CompletionCandidate> lsp_items_;
};

}  // namespace hhr::studio::editor
