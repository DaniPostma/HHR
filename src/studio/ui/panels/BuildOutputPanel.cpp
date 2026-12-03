#include "hhr/studio/ui/panels/BuildOutputPanel.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <sstream>

namespace hhr::studio::ui::panels {

void BuildOutputPanel::clear() {
  lines_.clear();
  diagnostics_.clear();
  last_succeeded_ = true;
}

void BuildOutputPanel::append_line(const std::string& line) {
  lines_.push_back(line);
  if (lines_.size() > 5000) {
    lines_.erase(lines_.begin());
  }
}

void BuildOutputPanel::set_outcome(const execution::BuildOutcome& outcome) {
  clear();
  std::istringstream ss(outcome.raw_output);
  std::string ln;
  while (std::getline(ss, ln)) {
    append_line(ln);
  }
  diagnostics_ = outcome.diagnostics;
  last_succeeded_ = outcome.succeeded;
}

std::string BuildOutputPanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-build\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:"
      << (last_succeeded_ ? "#10B981" : "#EF4444") << ";margin-bottom:8px;\">BUILD OUTPUT ("
      << (last_succeeded_ ? "PASSED" : "FAILED") << ")</div>";
  for (const auto& ln : lines_) {
    oss << "<div style=\"font-family:'JetBrains Mono',monospace;font-size:12px;color:#F0F3F7;\">";
    append_escaped_html(oss, ln);
    oss << "</div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
