#include "hhr/studio/execution/GdbMiDriver.hpp"

#include <cctype>
#include <fcntl.h>
#include <regex>
#include <signal.h>
#include <sys/wait.h>
#include <unistd.h>

namespace hhr::studio::execution {

GdbMiDriver::~GdbMiDriver() {
  stop();
}

bool GdbMiDriver::start(const std::string& executable_path) {
  stop();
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
    if (executable_path.empty()) {
      execlp("gdb", "gdb", "--interpreter=mi2", "--quiet", nullptr);
    } else {
      execlp("gdb", "gdb", "--interpreter=mi2", "--quiet", executable_path.c_str(), nullptr);
    }
    _exit(127);
  }

  close(to_child[0]);
  close(from_child[1]);
  write_fd_ = to_child[1];
  read_fd_ = from_child[0];
  fcntl(read_fd_, F_SETFL, O_NONBLOCK);
  child_pid_ = static_cast<int>(pid);
  return true;
}

void GdbMiDriver::stop() {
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
    waitpid(child_pid_, nullptr, 0);
    child_pid_ = -1;
  }
  rx_partial_.clear();
}

bool GdbMiDriver::send_mi_command(const std::string& mi_cmd) {
  if (write_fd_ < 0 || mi_cmd.empty()) {
    return false;
  }
  const std::string line = mi_cmd + "\n";
  const ssize_t n = write(write_fd_, line.data(), line.size());
  return n == static_cast<ssize_t>(line.size());
}

void GdbMiDriver::poll_records(std::vector<GdbMiRecord>& out) {
  if (read_fd_ < 0) {
    return;
  }
  char buf[4096];
  while (true) {
    const ssize_t n = read(read_fd_, buf, sizeof(buf));
    if (n <= 0) {
      break;
    }
    rx_partial_.append(buf, static_cast<std::size_t>(n));
  }
  std::size_t pos = 0;
  while (true) {
    const auto nl = rx_partial_.find('\n', pos);
    if (nl == std::string::npos) {
      rx_partial_.erase(0, pos);
      break;
    }
    std::string line = rx_partial_.substr(pos, nl - pos);
    if (!line.empty() && line.back() == '\r') {
      line.pop_back();
    }
    if (auto rec = parse_mi_line(line)) {
      out.push_back(std::move(*rec));
    }
    pos = nl + 1;
  }
}

std::optional<GdbMiRecord> GdbMiDriver::parse_mi_line(const std::string& line) {
  if (line.empty() || line == "(gdb)") {
    return std::nullopt;
  }
  std::size_t i = 0;
  while (i < line.size() && std::isdigit(static_cast<unsigned char>(line[i]))) {
    ++i;
  }
  if (i >= line.size()) {
    return std::nullopt;
  }
  const char kind = line[i];
  if (kind != '^' && kind != '*' && kind != '+' && kind != '=' && kind != '~' &&
      kind != '@' && kind != '&') {
    return std::nullopt;
  }
  GdbMiRecord rec;
  rec.kind = kind;
  rec.token = line.substr(0, i);
  rec.payload = line.substr(i + 1);
  return rec;
}

std::vector<DebugStackFrame> GdbMiDriver::parse_stack_frames(const std::string& mi_payload) {
  std::vector<DebugStackFrame> frames;
  static const std::regex frame_rx(
      R"(frame=\{level=\"(\d+)\",addr=\"([^\"]*)\",func=\"([^\"]*)\"(?:,file=\"([^\"]*)\")?(?:,fullname=\"[^\"]*\")?(?:,line=\"(\d+)\")?)");
  auto begin = std::sregex_iterator(mi_payload.begin(), mi_payload.end(), frame_rx);
  auto end = std::sregex_iterator();
  for (auto it = begin; it != end; ++it) {
    DebugStackFrame f;
    f.level = std::stoi((*it)[1].str());
    f.addr = (*it)[2].str();
    f.func = (*it)[3].str();
    f.file = (*it)[4].matched ? (*it)[4].str() : "";
    f.line = (*it)[5].matched ? std::stoi((*it)[5].str()) : 0;
    frames.push_back(std::move(f));
  }
  return frames;
}

std::vector<DebugVariable> GdbMiDriver::parse_variables(const std::string& mi_payload) {
  std::vector<DebugVariable> vars;
  static const std::regex var_rx(R"(\{name=\"([^\"]*)\"(?:,type=\"([^\"]*)\")?,value=\"([^\"]*)\"\})");
  auto begin = std::sregex_iterator(mi_payload.begin(), mi_payload.end(), var_rx);
  auto end = std::sregex_iterator();
  for (auto it = begin; it != end; ++it) {
    DebugVariable v;
    v.name = (*it)[1].str();
    v.type = (*it)[2].matched ? (*it)[2].str() : "";
    v.value = (*it)[3].str();
    vars.push_back(std::move(v));
  }
  return vars;
}

}  // namespace hhr::studio::execution
