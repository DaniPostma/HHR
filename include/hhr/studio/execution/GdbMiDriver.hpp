#pragma once

#include <optional>
#include <string>
#include <vector>

namespace hhr::studio::execution {

struct DebugStackFrame {
  int level = 0;
  std::string func;
  std::string file;
  int line = 0;
  std::string addr;
};

struct DebugVariable {
  std::string name;
  std::string value;
  std::string type;
};

struct GdbMiRecord {
  char kind = '~';  // '^', '*', '+', '=', '~', '@', '&'
  std::string token;
  std::string payload;
};

class GdbMiDriver {
 public:
  GdbMiDriver() = default;
  ~GdbMiDriver();

  bool start(const std::string& executable_path);
  void stop();
  [[nodiscard]] bool is_running() const noexcept { return child_pid_ > 0; }

  bool send_mi_command(const std::string& mi_cmd);
  void poll_records(std::vector<GdbMiRecord>& out);

  [[nodiscard]] static std::optional<GdbMiRecord> parse_mi_line(const std::string& line);
  [[nodiscard]] static std::vector<DebugStackFrame> parse_stack_frames(const std::string& mi_payload);
  [[nodiscard]] static std::vector<DebugVariable> parse_variables(const std::string& mi_payload);

 private:
  int child_pid_ = -1;
  int write_fd_ = -1;
  int read_fd_ = -1;
  std::string rx_partial_;
};

}  // namespace hhr::studio::execution
