#include "hhr/studio/ui/panels/ProblemsPanel.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <sstream>

namespace hhr::studio::ui::panels {

void ProblemsPanel::clear() {
  items_.clear();
}

void ProblemsPanel::set_from_sources(const std::vector<execution::CompilerDiagnostic>& build_diags,
                                     const std::vector<lsp::LspDiagnostic>& lsp_diags) {
  items_.clear();
  for (const auto& d : build_diags) {
    items_.push_back(UnifiedProblemItem{d.file, d.line, d.column, d.severity, "compiler", d.message});
  }
  for (const auto& d : lsp_diags) {
    const std::string sev = d.severity == 1 ? "error" : d.severity == 2 ? "warning" : "info";
    items_.push_back(UnifiedProblemItem{d.file_uri, d.line, d.column, sev, d.source, d.message});
  }
}

std::size_t ProblemsPanel::error_count() const {
  std::size_t n = 0;
  for (const auto& i : items_) {
    if (i.severity == "error") ++n;
  }
  return n;
}

std::size_t ProblemsPanel::warning_count() const {
  std::size_t n = 0;
  for (const auto& i : items_) {
    if (i.severity == "warning") ++n;
  }
  return n;
}

std::string ProblemsPanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-problems\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;margin-bottom:8px;\">PROBLEMS · "
      << error_count() << " errors, " << warning_count() << " warnings</div>";
  for (const auto& p : items_) {
    const char* color = p.severity == "error" ? "#EF4444" : p.severity == "warning" ? "#F59E0B" : "#38BDF8";
    oss << "<div style=\"font-size:12px;color:#F0F3F7;padding:3px 4px;\">"
        << "<span style=\"color:" << color << ";\">[";
    append_escaped_html(oss, p.severity);
    oss << "]</span> ";
    append_escaped_html(oss, p.file);
    oss << ":" << p.line << ":" << p.column << " — ";
    append_escaped_html(oss, p.message);
    oss << "</div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
