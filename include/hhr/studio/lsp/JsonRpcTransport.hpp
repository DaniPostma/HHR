#pragma once

#include <string>
#include <vector>

namespace hhr::studio::lsp {

struct JsonRpcMessage {
  std::string method;
  int id = -1;
  bool is_response = false;
  std::string payload_json;
};

class JsonRpcTransport {
 public:
  [[nodiscard]] static std::string frame_message(const std::string& json_body);
  void feed_bytes(const std::string& chunk);
  [[nodiscard]] bool pop_message(std::string& json_body_out);
  [[nodiscard]] std::size_t buffered_bytes() const noexcept { return rx_buffer_.size(); }
  void clear();

  [[nodiscard]] static std::string build_request(int id,
                                                 const std::string& method,
                                                 const std::string& params_json);
  [[nodiscard]] static std::string build_notification(const std::string& method,
                                                      const std::string& params_json);

 private:
  std::string rx_buffer_;
};

}  // namespace hhr::studio::lsp
