#pragma once

#include <string>
#include <vector>

namespace hhr::studio::crash {

struct CrashFrame {
  int index = 0;
  std::string binary;
  std::string address;
  std::string symbol;
  std::string source_file;
  int line = 0;
};

struct CrashReportSummary {
  std::string signal_or_sanitizer;
  std::string fault_address;
  std::vector<CrashFrame> frames;
};

class CrashReportParser {
 public:
  [[nodiscard]] static CrashReportSummary parse(const std::string& raw_trace);
  [[nodiscard]] static std::string resolve_addr2line(const std::string& binary_path,
                                                       const std::string& hex_addr);
};

}  // namespace hhr::studio::crash
