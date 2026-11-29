#include "hhr/studio/ui/panels/GitLogPanel.hpp"

#include <sstream>

namespace hhr::studio::ui::panels {

void GitLogPanel::refresh(const vcs::GitRepository& repo, int limit) {
  commits_ = repo.recent_commits(limit);
}

std::string GitLogPanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-gitlog\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;margin-bottom:8px;\">GIT LOG ("
      << commits_.size() << ")</div>";
  for (const auto& c : commits_) {
    oss << "<div style=\"font-size:12px;padding:3px 4px;color:#F0F3F7;\">"
        << "<span style=\"color:#3B82F6;\">" << c.short_hash << "</span> " << c.subject
        << " <span style=\"color:#5A6577;\">— " << c.author << " (" << c.relative_date << ")</span></div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
