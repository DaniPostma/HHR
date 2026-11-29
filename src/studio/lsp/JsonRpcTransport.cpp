#include "hhr/studio/lsp/JsonRpcTransport.hpp"

#include <sstream>

namespace hhr::studio::lsp {

std::string JsonRpcTransport::frame_message(const std::string& json_body) {
  std::ostringstream oss;
  oss << "Content-Length: " << json_body.size() << "\r\n\r\n" << json_body;
  return oss.str();
}

void JsonRpcTransport::feed_bytes(const std::string& chunk) {
  rx_buffer_.append(chunk);
}

bool JsonRpcTransport::pop_message(std::string& json_body_out) {
  const std::string header_end_token = "\r\n\r\n";
  const auto header_end = rx_buffer_.find(header_end_token);
  if (header_end == std::string::npos) {
    return false;
  }

  const std::string header = rx_buffer_.substr(0, header_end);
  const std::string prefix = "Content-Length:";
  const auto cl_pos = header.find(prefix);
  if (cl_pos == std::string::npos) {
    rx_buffer_.erase(0, header_end + header_end_token.size());
    return false;
  }

  std::size_t content_len = 0;
  try {
    content_len = std::stoul(header.substr(cl_pos + prefix.size()));
  } catch (...) {
    rx_buffer_.erase(0, header_end + header_end_token.size());
    return false;
  }

  const std::size_t body_start = header_end + header_end_token.size();
  if (rx_buffer_.size() < body_start + content_len) {
    return false;
  }

  json_body_out = rx_buffer_.substr(body_start, content_len);
  rx_buffer_.erase(0, body_start + content_len);
  return true;
}

void JsonRpcTransport::clear() {
  rx_buffer_.clear();
}

std::string JsonRpcTransport::build_request(int id,
                                            const std::string& method,
                                            const std::string& params_json) {
  std::ostringstream oss;
  oss << "{\"jsonrpc\":\"2.0\",\"id\":" << id << ",\"method\":\"" << method << "\",\"params\":"
      << (params_json.empty() ? "{}" : params_json) << "}";
  return oss.str();
}

std::string JsonRpcTransport::build_notification(const std::string& method,
                                                 const std::string& params_json) {
  std::ostringstream oss;
  oss << "{\"jsonrpc\":\"2.0\",\"method\":\"" << method << "\",\"params\":"
      << (params_json.empty() ? "{}" : params_json) << "}";
  return oss.str();
}

}  // namespace hhr::studio::lsp
