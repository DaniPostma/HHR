#pragma once

#include <string>

namespace hhr::studio::ui::onboarding {

struct CloneRepoOutcome {
  bool cloned = false;
  std::string target_dir;
  std::string output;
  std::string error;
};

class CloneRepoDialog {
 public:
  [[nodiscard]] static bool is_valid_git_url(const std::string& url);
  [[nodiscard]] CloneRepoOutcome execute_clone(const std::string& repo_url,
                                               const std::string& target_dir,
                                               bool dry_run = false) const;
  [[nodiscard]] std::string render_html() const;
};

}  // namespace hhr::studio::ui::onboarding
