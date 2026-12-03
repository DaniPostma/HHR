#include "hhr/studio/ui/panels/CommitPanel.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <sstream>

namespace hhr::studio::ui::panels {

void CommitPanel::refresh(const vcs::GitRepository& repo) {
  status_ = repo.status();
}

void CommitPanel::set_commit_message(std::string msg) {
  commit_message_ = std::move(msg);
}

bool CommitPanel::commit_staged(const vcs::GitRepository& repo, std::string* output_out) {
  if (commit_message_.empty()) {
    if (output_out) {
      *output_out = "Commit message cannot be empty.";
    }
    return false;
  }
  return repo.commit(commit_message_, output_out);
}

std::string CommitPanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-commit\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;margin-bottom:8px;\">COMMIT · ";
  append_escaped_html(oss, status_.branch);
  oss << " (" << status_.changes.size() << " changed)</div>";
  for (const auto& ch : status_.changes) {
    oss << "<div style=\"font-size:12px;color:" << (ch.staged ? "#10B981" : "#94A3B8")
        << ";padding:2px 4px;\">[";
    append_escaped_html(oss, ch.status_code);
    oss << "] ";
    append_escaped_html(oss, ch.path);
    oss << "</div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
