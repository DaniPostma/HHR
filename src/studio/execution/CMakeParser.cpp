#include "hhr/studio/execution/CMakeParser.hpp"

#include <regex>
#include <sstream>

namespace hhr::studio::execution {

std::vector<ParsedCMakeTarget> CMakeParser::parse_cmake_lists(const std::string& content) {
  std::vector<ParsedCMakeTarget> targets;
  static const std::regex exec_rx(R"(add_executable\s*\(\s*([A-Za-z0-9_.-]+))");
  static const std::regex lib_rx(R"(add_library\s*\(\s*([A-Za-z0-9_.-]+))");

  std::istringstream ss(content);
  std::string line;
  while (std::getline(ss, line)) {
    std::smatch m;
    if (std::regex_search(line, m, exec_rx)) {
      targets.push_back(ParsedCMakeTarget{m[1].str(), "executable"});
    } else if (std::regex_search(line, m, lib_rx)) {
      targets.push_back(ParsedCMakeTarget{m[1].str(), "library"});
    }
  }
  return targets;
}

std::vector<CompilerDiagnostic> CMakeParser::parse_compiler_output(const std::string& output) {
  std::vector<CompilerDiagnostic> diags;
  static const std::regex diag_rx(
      R"(^([^:\n]+):(\d+):(\d+):\s+(error|warning|note):\s+(.+)$)");

  std::istringstream ss(output);
  std::string line;
  while (std::getline(ss, line)) {
    std::smatch m;
    if (std::regex_match(line, m, diag_rx)) {
      CompilerDiagnostic d;
      d.file = m[1].str();
      d.line = std::stoi(m[2].str());
      d.column = std::stoi(m[3].str());
      d.severity = m[4].str();
      d.message = m[5].str();
      diags.push_back(std::move(d));
    }
  }
  return diags;
}

}  // namespace hhr::studio::execution
