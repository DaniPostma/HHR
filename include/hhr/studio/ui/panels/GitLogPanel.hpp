#pragma once

#include "hhr/studio/vcs/GitRepository.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

class GitLogPanel {
 public:
  void refresh(const vcs::GitRepository& repo, int limit = 30);
  [[nodiscard]] const std::vector<vcs::GitCommitEntry>& commits() const noexcept { return commits_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<vcs::GitCommitEntry> commits_;
};

}  // namespace hhr::studio::ui::panels
