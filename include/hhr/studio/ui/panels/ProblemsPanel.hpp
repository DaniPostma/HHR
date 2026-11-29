#pragma once

#include "hhr/studio/execution/CMakeParser.hpp"
#include "hhr/studio/lsp/LspClient.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

struct UnifiedProblemItem {
  std::string file;
  int line = 0;
  int column = 0;
  std::string severity;  // "error" | "warning" | "info"
  std::string source;
  std::string message;
};

class ProblemsPanel {
 public:
  void clear();
  void set_from_sources(const std::vector<execution::CompilerDiagnostic>& build_diags,
                        const std::vector<lsp::LspDiagnostic>& lsp_diags);
  [[nodiscard]] std::size_t error_count() const;
  [[nodiscard]] std::size_t warning_count() const;
  [[nodiscard]] const std::vector<UnifiedProblemItem>& items() const noexcept { return items_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<UnifiedProblemItem> items_;
};

}  // namespace hhr::studio::ui::panels
