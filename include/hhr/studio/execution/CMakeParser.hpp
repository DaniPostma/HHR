#pragma once

#include <string>
#include <vector>

namespace hhr::studio::execution {

struct ParsedCMakeTarget {
  std::string name;
  std::string kind;  // "executable" | "library"
};

struct CompilerDiagnostic {
  std::string file;
  int line = 0;
  int column = 0;
  std::string severity;  // "error" | "warning" | "note"
  std::string message;
};

class CMakeParser {
 public:
  [[nodiscard]] static std::vector<ParsedCMakeTarget> parse_cmake_lists(const std::string& content);
  [[nodiscard]] static std::vector<CompilerDiagnostic> parse_compiler_output(const std::string& output);
};

}  // namespace hhr::studio::execution
