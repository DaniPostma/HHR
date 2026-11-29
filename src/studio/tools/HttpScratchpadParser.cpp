#include "hhr/studio/tools/HttpScratchpadParser.hpp"

#include <sstream>

namespace hhr::studio::tools {

std::vector<ParsedHttpScratchRequest> HttpScratchpadParser::parse(const std::string& content) {
  std::vector<ParsedHttpScratchRequest> out;
  std::istringstream ss(content);
  std::string line;

  ParsedHttpScratchRequest current;
  bool in_request = false;
  bool in_body = false;

  auto flush = [&]() {
    if (in_request && !current.spec.url.empty()) {
      out.push_back(current);
    }
    current = ParsedHttpScratchRequest{};
    in_request = false;
    in_body = false;
  };

  while (std::getline(ss, line)) {
    if (!line.empty() && line.back() == '\r') {
      line.pop_back();
    }
    if (line.rfind("###", 0) == 0) {
      flush();
      current.title = line.size() > 3 ? line.substr(3) : "";
      continue;
    }
    if (!in_request) {
      for (const char* m : {"GET ", "POST ", "PUT ", "PATCH ", "DELETE "}) {
        const std::string ms(m);
        if (line.rfind(ms, 0) == 0) {
          in_request = true;
          current.spec.method = ms.substr(0, ms.size() - 1);
          current.spec.url = line.substr(ms.size());
          break;
        }
      }
      continue;
    }
    if (!in_body && line.empty()) {
      in_body = true;
      continue;
    }
    if (!in_body) {
      const auto colon = line.find(':');
      if (colon != std::string::npos) {
        std::string key = line.substr(0, colon);
        std::string val = line.substr(colon + 1);
        while (!val.empty() && val.front() == ' ') val.erase(val.begin());
        current.spec.headers[key] = val;
      }
    } else {
      if (!current.spec.body.empty()) {
        current.spec.body.push_back('\n');
      }
      current.spec.body += line;
    }
  }
  flush();
  return out;
}

}  // namespace hhr::studio::tools
