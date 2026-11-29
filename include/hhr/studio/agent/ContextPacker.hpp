#pragma once

#include "hhr/studio/execution/CMakeParser.hpp"

#include <cstdint>
#include <string>
#include <vector>

namespace hhr::studio::agent {

struct ContextSnippet {
  std::string path;
  int start_line = 1;
  int end_line = 1;
  std::string content;
  std::uint64_t estimated_tokens = 0;
};

struct PackedAgentContext {
  std::string active_file;
  int cursor_line = 1;
  std::vector<ContextSnippet> snippets;
  std::vector<execution::CompilerDiagnostic> diagnostics;
  std::string git_diff_summary;
  std::uint64_t total_estimated_tokens = 0;
};

class ContextPacker {
 public:
  explicit ContextPacker(std::uint64_t max_budget_tokens = 16000);

  void set_max_budget(std::uint64_t tokens) noexcept { max_budget_tokens_ = tokens; }
  [[nodiscard]] PackedAgentContext pack(const std::string& active_file,
                                          const std::string& active_text,
                                          int cursor_line,
                                          const std::vector<execution::CompilerDiagnostic>& diags,
                                          const std::string& git_diff) const;

  [[nodiscard]] static std::uint64_t estimate_tokens(const std::string& text);

 private:
  std::uint64_t max_budget_tokens_;
};

}  // namespace hhr::studio::agent
