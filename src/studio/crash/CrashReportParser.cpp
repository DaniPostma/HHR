#include "hhr/studio/crash/CrashReportParser.hpp"

#include <cstdio>
#include <regex>
#include <sstream>

namespace hhr::studio::crash {

CrashReportSummary CrashReportParser::parse(const std::string& raw_trace) {
  CrashReportSummary summary;
  static const std::regex sig_rx(R"((SIGSEGV|SIGABRT|AddressSanitizer: [A-Za-z-]+))");
  static const std::regex asan_frame_rx(
      R"(#(\d+)\s+(0x[0-9a-fA-F]+)\s+in\s+([^\s]+)\s+([^\s:]+):(\d+))");
  static const std::regex bt_frame_rx(R"(([^\(\s]+)\(([^)]*)\)\s+\[(0x[0-9a-fA-F]+)\])");

  std::istringstream ss(raw_trace);
  std::string line;
  while (std::getline(ss, line)) {
    std::smatch m;
    if (summary.signal_or_sanitizer.empty() && std::regex_search(line, m, sig_rx)) {
      summary.signal_or_sanitizer = m[1].str();
    }
    if (std::regex_search(line, m, asan_frame_rx)) {
      CrashFrame f;
      f.index = std::stoi(m[1].str());
      f.address = m[2].str();
      f.symbol = m[3].str();
      f.source_file = m[4].str();
      f.line = std::stoi(m[5].str());
      summary.frames.push_back(std::move(f));
    } else if (std::regex_search(line, m, bt_frame_rx)) {
      CrashFrame f;
      f.index = static_cast<int>(summary.frames.size());
      f.binary = m[1].str();
      f.symbol = m[2].str();
      f.address = m[3].str();
      summary.frames.push_back(std::move(f));
    }
  }
  return summary;
}

std::string CrashReportParser::resolve_addr2line(const std::string& binary_path,
                                                 const std::string& hex_addr) {
  if (binary_path.empty() || hex_addr.empty()) {
    return {};
  }
  const std::string cmd =
      "addr2line -e \"" + binary_path + "\" -f -C " + hex_addr + " 2>/dev/null";
  FILE* pipe = popen(cmd.c_str(), "r");
  if (!pipe) {
    return {};
  }
  std::string out;
  char buf[512];
  while (std::fgets(buf, sizeof(buf), pipe) != nullptr) {
    out += buf;
  }
  pclose(pipe);
  return out;
}

}  // namespace hhr::studio::crash
