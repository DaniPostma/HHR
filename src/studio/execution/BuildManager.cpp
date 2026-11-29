#include "hhr/studio/execution/BuildManager.hpp"

#include <cstdio>
#include <sys/wait.h>

namespace hhr::studio::execution {

BuildOutcome BuildManager::run_sync(const std::string& working_dir,
                                    const std::string& command,
                                    const LineCallback& on_line) {
  BuildOutcome outcome;
  if (command.empty()) {
    return outcome;
  }

  running_.store(true);
  cancel_requested_.store(false);

  const std::string full_cmd =
      working_dir.empty() ? (command + " 2>&1")
                          : ("cd \"" + working_dir + "\" && " + command + " 2>&1");
  FILE* pipe = popen(full_cmd.c_str(), "r");
  if (!pipe) {
    running_.store(false);
    return outcome;
  }

  char buf[1024];
  while (std::fgets(buf, sizeof(buf), pipe) != nullptr) {
    std::string line(buf);
    outcome.raw_output += line;
    if (on_line) {
      while (!line.empty() && (line.back() == '\n' || line.back() == '\r')) {
        line.pop_back();
      }
      on_line(line);
    }
    if (cancel_requested_.load()) {
      break;
    }
  }

  const int status = pclose(pipe);
  running_.store(false);
  if (WIFEXITED(status)) {
    outcome.exit_code = WEXITSTATUS(status);
  } else {
    outcome.exit_code = status;
  }
  outcome.succeeded = (outcome.exit_code == 0 && !cancel_requested_.load());
  outcome.diagnostics = CMakeParser::parse_compiler_output(outcome.raw_output);
  return outcome;
}

}  // namespace hhr::studio::execution
