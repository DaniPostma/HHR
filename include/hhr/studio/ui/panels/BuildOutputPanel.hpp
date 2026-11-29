#pragma once

#include "hhr/studio/execution/BuildManager.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

class BuildOutputPanel {
 public:
  void clear();
  void append_line(const std::string& line);
  void set_outcome(const execution::BuildOutcome& outcome);

  [[nodiscard]] const std::vector<std::string>& lines() const noexcept { return lines_; }
  [[nodiscard]] const std::vector<execution::CompilerDiagnostic>& diagnostics() const noexcept {
    return diagnostics_;
  }
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<std::string> lines_;
  std::vector<execution::CompilerDiagnostic> diagnostics_;
  bool last_succeeded_ = true;
};

}  // namespace hhr::studio::ui::panels
