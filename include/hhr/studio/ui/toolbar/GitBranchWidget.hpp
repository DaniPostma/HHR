#pragma once

#include <string>
#include <vector>

namespace hhr::studio::ui::toolbar {

class GitBranchWidget {
 public:
  void set_branch(std::string branch, int ahead = 0, int behind = 0, int dirty_count = 0);
  void set_available_branches(std::vector<std::string> branches);

  [[nodiscard]] const std::string& current_branch() const noexcept { return branch_; }
  [[nodiscard]] int ahead_count() const noexcept { return ahead_; }
  [[nodiscard]] int behind_count() const noexcept { return behind_; }
  [[nodiscard]] int dirty_count() const noexcept { return dirty_count_; }
  [[nodiscard]] const std::vector<std::string>& branches() const noexcept { return branches_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::string branch_ = "detached";
  int ahead_ = 0;
  int behind_ = 0;
  int dirty_count_ = 0;
  std::vector<std::string> branches_;
};

}  // namespace hhr::studio::ui::toolbar
