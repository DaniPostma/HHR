#pragma once

#include "hhr/studio/lsp/JsonRpcTransport.hpp"

#include <map>
#include <mutex>
#include <string>
#include <vector>

namespace hhr::studio::lsp {

struct LspDiagnostic {
  std::string file_uri;
  int line = 0;
  int column = 0;
  int severity = 1;  // 1=Error, 2=Warning, 3=Info, 4=Hint
  std::string source = "lsp";
  std::string message;
};

class LspClient {
 public:
  LspClient() = default;
  ~LspClient();

  bool start_server(const std::string& executable_and_args, const std::string& root_uri);
  void stop_server();
  [[nodiscard]] bool is_running() const noexcept { return child_pid_ > 0; }

  std::string build_initialize_packet(const std::string& root_uri);
  std::string build_did_open_packet(const std::string& file_uri,
                                    const std::string& language_id,
                                    const std::string& text);
  std::string build_completion_packet(const std::string& file_uri, int line, int character);

  bool send_packet(const std::string& json_body);
  void poll_stdout();

  void push_diagnostic(LspDiagnostic diag);
  [[nodiscard]] std::vector<LspDiagnostic> diagnostics_for(const std::string& file_uri) const;
  [[nodiscard]] std::vector<LspDiagnostic> all_diagnostics() const;
  void clear_diagnostics(const std::string& file_uri);

 private:
  int child_pid_ = -1;
  int write_fd_ = -1;
  int read_fd_ = -1;
  int next_request_id_ = 1;
  JsonRpcTransport transport_;
  mutable std::mutex mutex_;
  std::map<std::string, std::vector<LspDiagnostic>> diagnostics_;
};

}  // namespace hhr::studio::lsp
