#include "hhr/studio/tools/RegexTesterEngine.hpp"

#include <cctype>
#include <iomanip>
#include <regex>
#include <sstream>

namespace hhr::studio::tools {

std::vector<RegexMatchSpan> RegexTesterEngine::evaluate(const std::string& pattern,
                                                        const std::string& input,
                                                        std::string* error_out) {
  std::vector<RegexMatchSpan> matches;
  if (pattern.empty()) {
    return matches;
  }
  try {
    const std::regex rx(pattern);
    auto begin = std::sregex_iterator(input.begin(), input.end(), rx);
    auto end = std::sregex_iterator();
    for (auto it = begin; it != end; ++it) {
      RegexMatchSpan s;
      s.start = static_cast<std::size_t>(it->position());
      s.length = static_cast<std::size_t>(it->length());
      s.text = it->str();
      matches.push_back(std::move(s));
    }
  } catch (const std::regex_error& err) {
    if (error_out) {
      *error_out = err.what();
    }
  }
  return matches;
}

std::string RegexTesterEngine::format_hex_dump(const std::vector<std::uint8_t>& data,
                                               std::size_t base_addr) {
  std::ostringstream oss;
  for (std::size_t i = 0; i < data.size(); i += 16) {
    oss << std::hex << std::setw(8) << std::setfill('0') << (base_addr + i) << "  ";
    for (std::size_t j = 0; j < 16; ++j) {
      if (i + j < data.size()) {
        oss << std::setw(2) << static_cast<unsigned>(data[i + j]) << " ";
      } else {
        oss << "   ";
      }
      if (j == 7) oss << " ";
    }
    oss << " |";
    for (std::size_t j = 0; j < 16 && i + j < data.size(); ++j) {
      const char ch = static_cast<char>(data[i + j]);
      oss << (std::isprint(static_cast<unsigned char>(ch)) ? ch : '.');
    }
    oss << "|\n";
  }
  return oss.str();
}

}  // namespace hhr::studio::tools
