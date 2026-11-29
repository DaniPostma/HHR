#pragma once

#include "hhr/studio/core/CommandRegistry.hpp"
#include "hhr/studio/lsp/SymbolIndex.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::dialogs {

enum class SearchScopeTab {
  All,
  Files,
  Symbols,
  Actions
};

struct SearchHitItem {
  std::string kind;
  std::string title;
  std::string subtitle;
  std::string shortcut;
};

class SearchEverywhereModal {
 public:
  void set_open(bool open) noexcept { open_ = open; }
  [[nodiscard]] bool is_open() const noexcept { return open_; }

  void set_scope(SearchScopeTab scope) noexcept { scope_ = scope; }
  void set_query(const std::string& query,
                 const core::CommandRegistry& commands,
                 const lsp::SymbolIndex& symbols,
                 const std::vector<std::string>& file_paths);

  [[nodiscard]] const std::vector<SearchHitItem>& results() const noexcept { return results_; }
  [[nodiscard]] std::string render_html() const;

 private:
  bool open_ = false;
  SearchScopeTab scope_ = SearchScopeTab::All;
  std::string query_;
  std::vector<SearchHitItem> results_;
};

}  // namespace hhr::studio::ui::dialogs
