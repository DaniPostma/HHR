#include "hhr/studio/agent/LlmHttpClient.hpp"

#include <cstdint>
#include <sstream>

namespace hhr::studio::agent {

namespace {

constexpr int kCurlOptUrl = 10002;
constexpr int kCurlOptPostFields = 10015;
constexpr int kCurlOptWriteFunction = 20011;
constexpr int kCurlOptWriteData = 10001;
constexpr int kCurlOptHttpHeader = 10023;
constexpr int kCurlOptTimeout = 13;
constexpr int kCurlOptCustomRequest = 10036;
constexpr int kCurlInfoResponseCode = 0x200002;

struct WriteCollector {
  std::string body;
  const LlmHttpClient::StreamChunkCallback* stream_cb = nullptr;
};

std::size_t curl_write_trampoline(char* ptr, std::size_t size, std::size_t nmemb, void* userdata) {
  const std::size_t total = size * nmemb;
  auto* collector = static_cast<WriteCollector*>(userdata);
  if (!collector || !ptr) {
    return 0;
  }
  collector->body.append(ptr, total);
  if (collector->stream_cb && *collector->stream_cb) {
    (*collector->stream_cb)(std::string(ptr, total));
  }
  return total;
}

}  // namespace

LlmHttpClient::LlmHttpClient() {
  curl_loaded_ = curl_lib_.open({"libcurl.so.4", "libcurl.so"});
}

HttpResponseData LlmHttpClient::execute(const HttpRequestSpec& req,
                                        const StreamChunkCallback& on_chunk) {
  HttpResponseData resp;
  if (req.url.empty()) {
    resp.error = "Request URL is empty";
    return resp;
  }
  if (!curl_loaded_) {
    resp.error = "libcurl.so.4 unavailable on host";
    return resp;
  }

  void* (*easy_init)() = nullptr;
  void (*easy_cleanup)(void*) = nullptr;
  int (*easy_setopt)(void*, int, ...) = nullptr;
  int (*easy_perform)(void*) = nullptr;
  int (*easy_getinfo)(void*, int, ...) = nullptr;
  void* (*slist_append)(void*, const char*) = nullptr;
  void (*slist_free_all)(void*) = nullptr;
  const char* (*easy_strerror)(int) = nullptr;

  if (!curl_lib_.bind("curl_easy_init", easy_init) ||
      !curl_lib_.bind("curl_easy_cleanup", easy_cleanup) ||
      !curl_lib_.bind("curl_easy_setopt", easy_setopt) ||
      !curl_lib_.bind("curl_easy_perform", easy_perform) ||
      !curl_lib_.bind("curl_easy_getinfo", easy_getinfo) ||
      !curl_lib_.bind("curl_slist_append", slist_append) ||
      !curl_lib_.bind("curl_slist_free_all", slist_free_all) ||
      !curl_lib_.bind("curl_easy_strerror", easy_strerror)) {
    resp.error = "Missing libcurl symbols";
    return resp;
  }

  void* curl = easy_init();
  if (!curl) {
    resp.error = "curl_easy_init returned null";
    return resp;
  }

  WriteCollector collector;
  collector.stream_cb = on_chunk ? &on_chunk : nullptr;

  easy_setopt(curl, kCurlOptUrl, req.url.c_str());
  easy_setopt(curl, kCurlOptTimeout, static_cast<long>(req.timeout_seconds));
  easy_setopt(curl, kCurlOptWriteFunction, curl_write_trampoline);
  easy_setopt(curl, kCurlOptWriteData, &collector);

  if (!req.method.empty() && req.method != "GET") {
    easy_setopt(curl, kCurlOptCustomRequest, req.method.c_str());
  }
  if (!req.body.empty()) {
    easy_setopt(curl, kCurlOptPostFields, req.body.c_str());
  }

  void* headers_slist = nullptr;
  for (const auto& [k, v] : req.headers) {
    const std::string hdr = k + ": " + v;
    headers_slist = slist_append(headers_slist, hdr.c_str());
  }
  if (headers_slist) {
    easy_setopt(curl, kCurlOptHttpHeader, headers_slist);
  }

  const int rc = easy_perform(curl);
  long http_code = 0;
  easy_getinfo(curl, kCurlInfoResponseCode, &http_code);

  if (headers_slist) {
    slist_free_all(headers_slist);
  }
  easy_cleanup(curl);

  resp.status_code = static_cast<int>(http_code);
  resp.body = std::move(collector.body);
  resp.ok = (rc == 0 && resp.status_code >= 200 && resp.status_code < 400);
  if (rc != 0) {
    resp.error = easy_strerror(rc);
  }
  return resp;
}

}  // namespace hhr::studio::agent
