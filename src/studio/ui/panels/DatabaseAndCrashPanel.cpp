#include "hhr/studio/ui/panels/DatabaseAndCrashPanel.hpp"

#include <sstream>

namespace hhr::studio::ui::panels {

void DatabaseAndCrashPanel::set_tables(std::vector<std::string> tables) {
  tables_ = std::move(tables);
}

void DatabaseAndCrashPanel::set_query_result(tools::SqlQueryResult result) {
  query_result_ = std::move(result);
}

void DatabaseAndCrashPanel::set_crash_summary(crash::CrashReportSummary summary) {
  crash_ = std::move(summary);
}

std::string DatabaseAndCrashPanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-db-crash\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;margin-bottom:8px;\">SQLITE ("
      << tables_.size() << " tables) · CRASH ANALYZER (" << crash_.frames.size() << " frames)</div>";
  for (const auto& t : tables_) {
    oss << "<span style=\"display:inline-block;margin-right:6px;padding:2px 6px;border:1px solid #1C2128;"
        << "border-radius:4px;font-size:11px;color:#38BDF8;\">" << t << "</span>";
  }
  if (!crash_.signal_or_sanitizer.empty()) {
    oss << "<div style=\"margin-top:8px;color:#EF4444;font-size:12px;\">"
        << crash_.signal_or_sanitizer << "</div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
