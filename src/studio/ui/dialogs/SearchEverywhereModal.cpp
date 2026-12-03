#include "hhr/studio/ui/dialogs/SearchEverywhereModal.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <algorithm>
#include <cctype>
#include <sstream>

namespace hhr::studio::ui::dialogs {

namespace {

std::string lower(const std::string& s) {
  std::string out = s;
  for (char& c : out) {
    c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  }
  return out;
}

}  // namespace

void SearchEverywhereModal::set_query(const std::string& query,
                                      const core::CommandRegistry& commands,
                                      const lsp::SymbolIndex& symbols,
                                      const std::vector<std::string>& file_paths) {
  query_ = query;
  results_.clear();
  const std::string q = lower(query);

  if (scope_ == SearchScopeTab::All || scope_ == SearchScopeTab::Actions) {
    for (const auto& cmd : commands.search(query, 10)) {
      results_.push_back(SearchHitItem{"Action", cmd.title, cmd.category, cmd.shortcut_hint});
    }
  }
  if (scope_ == SearchScopeTab::All || scope_ == SearchScopeTab::Symbols) {
    for (const auto& sym : symbols.query(query, 10)) {
      results_.push_back(SearchHitItem{"Symbol", sym.name, sym.file_path + ":" + std::to_string(sym.line), sym.kind});
    }
  }
  if (scope_ == SearchScopeTab::All || scope_ == SearchScopeTab::Files) {
    for (const auto& fp : file_paths) {
      if (q.empty() || lower(fp).find(q) != std::string::npos) {
        results_.push_back(SearchHitItem{"File", fp, "workspace", ""});
        if (results_.size() >= 30) break;
      }
    }
  }
}

std::string SearchEverywhereModal::render_html() const {
  if (!open_) {
    return {};
  }
  std::ostringstream oss;
  oss << "<div class=\"studio-popup search-everywhere\" style=\"width:640px;padding:12px;\">"
      << "<div style=\"font-size:13px;color:#FFFFFF;border-bottom:1px solid #1C2128;padding-bottom:8px;\">"
      << "Search Everywhere · Query: ";
  append_escaped_html(oss, query_);
  oss << "</div>";
  for (const auto& r : results_) {
    oss << "<div style=\"display:flex;justify-content:space-between;padding:6px 4px;font-size:12px;\">"
        << "<span><strong style=\"color:#3B82F6;\">[";
    append_escaped_html(oss, r.kind);
    oss << "]</strong> ";
    append_escaped_html(oss, r.title);
    oss << "</span><span style=\"color:#94A3B8;\">";
    append_escaped_html(oss, r.shortcut);
    oss << "</span></div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::dialogs
