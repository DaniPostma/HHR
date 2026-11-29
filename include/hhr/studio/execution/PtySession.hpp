#pragma once

#include "hhr/studio/execution/Vt100Parser.hpp"

#include <string>

namespace hhr::studio::execution {

class PtySession {
 public:
  PtySession() = default;
  ~PtySession();

  PtySession(const PtySession&) = delete;
  PtySession& operator=(const PtySession&) = delete;

  bool start(const std::string& working_dir,
             const std::string& shell_path = "/bin/bash",
             int cols = 120,
             int rows = 36);
  void stop();
  [[nodiscard]] bool is_running() const noexcept { return child_pid_ > 0; }

  bool write_input(const std::string& data);
  void resize(int cols, int rows);
  std::size_t poll_output(Vt100Parser* parser = nullptr);

  [[nodiscard]] const std::string& raw_scrollback() const noexcept { return scrollback_; }

 private:
  int master_fd_ = -1;
  int child_pid_ = -1;
  std::string scrollback_;
};

}  // namespace hhr::studio::execution
