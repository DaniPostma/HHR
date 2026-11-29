#pragma once

#include "hhr/studio/lsp/SymbolIndex.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

class StructureOutlinePanel {
 public:
  void set_symbols(std::string file_path, std::vector<lsp::IndexedSymbol> symbols);
  [[nodiscard]] const std::vector<lsp::IndexedSymbol>& symbols() const noexcept { return symbols_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::string file_path_;
  std::vector<lsp::IndexedSymbol> symbols_;
};

}  // namespace hhr::studio::ui::panels
