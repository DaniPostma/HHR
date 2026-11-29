#pragma once

#include "hhr/studio/crash/CrashReportParser.hpp"
#include "hhr/studio/tools/SqliteBrowserEngine.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

class DatabaseAndCrashPanel {
 public:
  void set_tables(std::vector<std::string> tables);
  void set_query_result(tools::SqlQueryResult result);
  void set_crash_summary(crash::CrashReportSummary summary);

  [[nodiscard]] const std::vector<std::string>& tables() const noexcept { return tables_; }
  [[nodiscard]] const crash::CrashReportSummary& crash_summary() const noexcept { return crash_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<std::string> tables_;
  tools::SqlQueryResult query_result_;
  crash::CrashReportSummary crash_;
};

}  // namespace hhr::studio::ui::panels
