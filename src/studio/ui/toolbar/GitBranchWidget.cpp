#include "hhr/studio/ui/toolbar/GitBranchWidget.hpp"

#include <sstream>

namespace hhr::studio::ui::toolbar {

void GitBranchWidget::set_branch(std::string branch, int ahead, int behind, int dirty_count) {
  branch_ = branch.empty() ? "detached" : std::move(branch);
  ahead_ = ahead;
  behind_ = behind;
  dirty_count_ = dirty_count;
}

void GitBranchWidget::set_available_branches(std::vector<std::string> branches) {
  branches_ = std::move(branches);
}

std::string GitBranchWidget::render_html() const {
  std::ostringstream oss;
  oss << "<button class=\"studio-btn git-branch-pill\" data-action=\"git.branches\">"
      << "<span>" << branch_ << "</span>";
  if (ahead_ > 0) {
    oss << "<span style=\"color:#10B981;\"> ↑" << ahead_ << "</span>";
  }
  if (behind_ > 0) {
    oss << "<span style=\"color:#F59E0B;\"> ↓" << behind_ << "</span>";
  }
  if (dirty_count_ > 0) {
    oss << "<span style=\"color:#38BDF8;\"> •" << dirty_count_ << "</span>";
  }
  oss << "</button>";
  return oss.str();
}

}  // namespace hhr::studio::ui::toolbar
