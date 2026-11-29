#pragma once

#include "hhr/studio/vcs/GitRepository.hpp"

#include <string>

namespace hhr::studio::ui::panels {

class CommitPanel {
 public:
  void refresh(const vcs::GitRepository& repo);
  void set_commit_message(std::string msg);
  bool commit_staged(const vcs::GitRepository& repo, std::string* output_out = nullptr);

  [[nodiscard]] const vcs::GitBranchStatus& status() const noexcept { return status_; }
  [[nodiscard]] const std::string& commit_message() const noexcept { return commit_message_; }
  [[nodiscard]] std::string render_html() const;

 private:
  vcs::GitBranchStatus status_;
  std::string commit_message_;
};

}  // namespace hhr::studio::ui::panels
