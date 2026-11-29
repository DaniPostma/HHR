#pragma once

#include "hhr/studio/agent/LlmHttpClient.hpp"

#include <string>
#include <vector>

namespace hhr::studio::tools {

struct ParsedHttpScratchRequest {
  std::string title;
  agent::HttpRequestSpec spec;
};

class HttpScratchpadParser {
 public:
  [[nodiscard]] static std::vector<ParsedHttpScratchRequest> parse(const std::string& content);
};

}  // namespace hhr::studio::tools
