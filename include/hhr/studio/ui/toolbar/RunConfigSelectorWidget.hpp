#pragma once

#include <string>
#include <vector>

namespace hhr::studio::ui::toolbar {

struct RunTargetItem {
  std::string id;
  std::string display_name;
  std::string command;
  bool is_running = false;
};

class RunConfigSelectorWidget {
 public:
  void set_targets(std::vector<RunTargetItem> targets);
  bool select_target(const std::string& id);
  void set_running(bool running);

  [[nodiscard]] std::string active_target_id() const;
  [[nodiscard]] bool is_running() const noexcept { return is_running_; }
  [[nodiscard]] const std::vector<RunTargetItem>& targets() const noexcept { return targets_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<RunTargetItem> targets_;
  std::string selected_id_;
  bool is_running_ = false;
};

}  // namespace hhr::studio::ui::toolbar
