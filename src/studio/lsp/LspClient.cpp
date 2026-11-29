#include "hhr/studio/lsp/LspClient.hpp"

#include <fcntl.h>
#include <signal.h>
#include <sstream>
#include <sys/wait.h>
#include <unistd.h>

namespace hhr::studio::lsp {

namespace {

std::string json_escape(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  for (char c : s) {
    if (c == '\\') out += "\\\\";
    else if (c == '"') out += "\\\"";
    else if (c == '\n') out += "\\n";
    else if (c == '\r') out += "\\r";
    else if (c == '\t') out += "\\t";
    else out.push_back(c);
  }
  return out;
}

}  // namespace

LspClient::~LspClient() {
  stop_server();
}

bool LspClient::start_server(const std::string& executable_and_args, const std::string& root_uri) {
  stop_server();
  if (executable_and_args.empty()) {
    return false;
  }

  int to_child[2]{-1, -1};
  int from_child[2]{-1, -1};
  if (pipe(to_child) != 0 || pipe(from_child) != 0) {
    return false;
  }

  const pid_t pid = fork();
  if (pid < 0) {
    close(to_child[0]);
    close(to_child[1]);
    close(from_child[0]);
    close(from_child[1]);
    return false;
  }

  if (pid == 0) {
    dup2(to_child[0], STDIN_FILENO);
    dup2(from_child[1], STDOUT_FILENO);
    close(to_child[0]);
    close(to_child[1]);
    close(from_child[0]);
    close(from_child[1]);
    execl("/bin/sh", "sh", "-c", executable_and_args.c_str(), nullptr);
    _exit(127);
  }

  close(to_child[0]);
  close(from_child[1]);
  write_fd_ = to_child[1];
  read_fd_ = from_child[0];
  fcntl(read_fd_, F_SETFL, O_NONBLOCK);
  child_pid_ = static_cast<int>(pid);

  send_packet(build_initialize_packet(root_uri));
  return true;
}

void LspClient::stop_server() {
  if (write_fd_ >= 0) {
    close(write_fd_);
    write_fd_ = -1;
  }
  if (read_fd_ >= 0) {
    close(read_fd_);
    read_fd_ = -1;
  }
  if (child_pid_ > 0) {
    kill(child_pid_, SIGTERM);
    waitpid(child_pid_, nullptr, WNOHANG);
    child_pid_ = -1;
  }
  transport_.clear();
}

std::string LspClient::build_initialize_packet(const std::string& root_uri) {
  std::ostringstream params;
  params << "{\"processId\":" << getpid() << ",\"rootUri\":\"" << json_escape(root_uri)
         << "\",\"capabilities\":{}}";
  return JsonRpcTransport::build_request(next_request_id_++, "initialize", params.str());
}

std::string LspClient::build_did_open_packet(const std::string& file_uri,
                                             const std::string& language_id,
                                             const std::string& text) {
  std::ostringstream params;
  params << "{\"textDocument\":{\"uri\":\"" << json_escape(file_uri) << "\",\"languageId\":\""
         << json_escape(language_id) << "\",\"version\":1,\"text\":\"" << json_escape(text)
         << "\"}}";
  return JsonRpcTransport::build_notification("textDocument/didOpen", params.str());
}

std::string LspClient::build_completion_packet(const std::string& file_uri,
                                               int line,
                                               int character) {
  std::ostringstream params;
  params << "{\"textDocument\":{\"uri\":\"" << json_escape(file_uri)
         << "\"},\"position\":{\"line\":" << line << ",\"character\":" << character << "}}";
  return JsonRpcTransport::build_request(next_request_id_++, "textDocument/completion", params.str());
}

bool LspClient::send_packet(const std::string& json_body) {
  if (write_fd_ < 0) {
    return false;
  }
  const std::string framed = JsonRpcTransport::frame_message(json_body);
  const ssize_t written = write(write_fd_, framed.data(), framed.size());
  return written == static_cast<ssize_t>(framed.size());
}

void LspClient::poll_stdout() {
  if (read_fd_ < 0) {
    return;
  }
  char buf[4096];
  while (true) {
    const ssize_t n = read(read_fd_, buf, sizeof(buf));
    if (n <= 0) {
      break;
    }
    transport_.feed_bytes(std::string(buf, static_cast<std::size_t>(n)));
  }
  std::string msg;
  while (transport_.pop_message(msg)) {
    (void)msg;
  }
}

void LspClient::push_diagnostic(LspDiagnostic diag) {
  std::lock_guard<std::mutex> lock(mutex_);
  const std::string uri = diag.file_uri;
  diagnostics_[uri].push_back(std::move(diag));
}

std::vector<LspDiagnostic> LspClient::diagnostics_for(const std::string& file_uri) const {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = diagnostics_.find(file_uri);
  return it == diagnostics_.end() ? std::vector<LspDiagnostic>{} : it->second;
}

std::vector<LspDiagnostic> LspClient::all_diagnostics() const {
  std::lock_guard<std::mutex> lock(mutex_);
  std::vector<LspDiagnostic> all;
  for (const auto& [_, list] : diagnostics_) {
    all.insert(all.end(), list.begin(), list.end());
  }
  return all;
}

void LspClient::clear_diagnostics(const std::string& file_uri) {
  std::lock_guard<std::mutex> lock(mutex_);
  diagnostics_.erase(file_uri);
}

}  // namespace hhr::studio::lsp
