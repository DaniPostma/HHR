#pragma once

#include "hhr/studio/execution/CMakeParser.hpp"

#include <atomic>
#include <functional>
#include <string>
#include <vector>

namespace hhr::studio::execution {

struct BuildOutcome {
  int exit_code = -1;
  bool succeeded = false;
  std::string raw_output;
  std::vector<CompilerDiagnostic> diagnostics;
};

class BuildManager {
 public:
  using LineCallback = std::function<void(const std::string& line)>;

  [[nodiscard]] BuildOutcome run_sync(const std::string& working_dir,
                                      const std::string& command,
                                      const LineCallback& on_line = {});
  void request_cancel() noexcept { cancel_requested_.store(true); }
  [[nodiscard]] bool is_running() const noexcept { return running_.load(); }

 private:
  std::atomic<bool> running_{false};
  std::atomic<bool> cancel_requested_{false};
};

}  // namespace hhr::studio::execution
