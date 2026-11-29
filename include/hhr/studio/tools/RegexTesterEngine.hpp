#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace hhr::studio::tools {

struct RegexMatchSpan {
  std::size_t start = 0;
  std::size_t length = 0;
  std::string text;
};

class RegexTesterEngine {
 public:
  [[nodiscard]] static std::vector<RegexMatchSpan> evaluate(const std::string& pattern,
                                                            const std::string& input,
                                                            std::string* error_out = nullptr);
  [[nodiscard]] static std::string format_hex_dump(const std::vector<std::uint8_t>& data,
                                                   std::size_t base_addr = 0);
};

}  // namespace hhr::studio::tools
