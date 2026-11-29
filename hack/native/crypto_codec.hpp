#pragma once

#include <string>

namespace hhr_hack {

struct ByteTelemetry {
  int bytes = 0;
  double entropy = 0.0;
  std::string hex_preview;
  std::string ascii_preview;
};

ByteTelemetry inspect_bytes_cpp(const std::string& raw);
const std::string& crypto_codec_html();
const std::string& crypto_codec_js();

} // namespace hhr_hack
