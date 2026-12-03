#include "hhr/studio/ui/panels/StructureOutlinePanel.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <sstream>

namespace hhr::studio::ui::panels {

void StructureOutlinePanel::set_symbols(std::string file_path,
                                        std::vector<lsp::IndexedSymbol> symbols) {
  file_path_ = std::move(file_path);
  symbols_ = std::move(symbols);
}

std::string StructureOutlinePanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-structure\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;margin-bottom:8px;\">STRUCTURE ("
      << symbols_.size() << ")</div>";
  for (const auto& s : symbols_) {
    oss << "<div data-line=\"" << s.line << "\" style=\"font-size:12px;color:#F0F3F7;padding:3px 4px;\">"
        << "<span style=\"color:#38BDF8;\">[";
    append_escaped_html(oss, s.kind);
    oss << "]</span> ";
    append_escaped_html(oss, s.name);
    oss << " <span style=\"color:#5A6577;\">:" << s.line << "</span></div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
