#pragma once

#include <string>
#include <vector>

namespace hhr::studio::lsp {

struct IndexedSymbol {
  std::string name;
  std::string kind;
  std::string file_path;
  int line = 1;
};

class SymbolIndex {
 public:
  void index_file(const std::string& file_path, const std::string& content);
  void index_directory(const std::string& root_dir, std::size_t max_files = 400);
  void clear();

  [[nodiscard]] std::vector<IndexedSymbol> symbols_in_file(const std::string& file_path) const;
  [[nodiscard]] std::vector<IndexedSymbol> query(const std::string& term, std::size_t limit = 40) const;
  [[nodiscard]] std::size_t total_symbols() const noexcept { return symbols_.size(); }

 private:
  std::vector<IndexedSymbol> symbols_;
};

}  // namespace hhr::studio::lsp
