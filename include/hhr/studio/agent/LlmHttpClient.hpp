#pragma once

#include "hhr/studio/platform/DynLibLoader.hpp"

#include <functional>
#include <map>
#include <string>

namespace hhr::studio::agent {

struct HttpRequestSpec {
  std::string method = "GET";
  std::string url;
  std::map<std::string, std::string> headers;
  std::string body;
  int timeout_seconds = 30;
};

struct HttpResponseData {
  int status_code = 0;
  bool ok = false;
  std::string body;
  std::string error;
};

class LlmHttpClient {
 public:
  using StreamChunkCallback = std::function<void(const std::string& chunk)>;

  LlmHttpClient();
  [[nodiscard]] bool has_libcurl() const noexcept { return curl_loaded_; }
  [[nodiscard]] HttpResponseData execute(const HttpRequestSpec& req,
                                         const StreamChunkCallback& on_chunk = {});

 private:
  platform::DynLibLoader curl_lib_;
  bool curl_loaded_ = false;
};

}  // namespace hhr::studio::agent
