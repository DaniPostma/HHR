#include "hhr/studio/ui/onboarding/CloneRepoDialog.hpp"

#include <cstdio>
#include <filesystem>

namespace hhr::studio::ui::onboarding {

bool CloneRepoDialog::is_valid_git_url(const std::string& url) {
  if (url.empty()) {
    return false;
  }
  return url.rfind("https://", 0) == 0 || url.rfind("http://", 0) == 0 ||
         url.rfind("ssh://", 0) == 0 || url.rfind("git@", 0) == 0 ||
         url.rfind("file://", 0) == 0;
}

CloneRepoOutcome CloneRepoDialog::execute_clone(const std::string& repo_url,
                                                const std::string& target_dir,
                                                bool dry_run) const {
  CloneRepoOutcome out;
  if (!is_valid_git_url(repo_url)) {
    out.error = "Invalid repository URL scheme.";
    return out;
  }
  if (target_dir.empty()) {
    out.error = "Target destination path is empty.";
    return out;
  }
  out.target_dir = target_dir;
  if (dry_run) {
    out.cloned = true;
    out.output = "dry-run validated: git clone " + repo_url + " " + target_dir;
    return out;
  }

  std::error_code ec;
  const std::filesystem::path target_path(target_dir);
  if (target_path.has_parent_path()) {
    std::filesystem::create_directories(target_path.parent_path(), ec);
  }

  const std::string cmd = "git clone --depth=1 \"" + repo_url + "\" \"" + target_dir + "\" 2>&1";
  FILE* pipe = popen(cmd.c_str(), "r");
  if (!pipe) {
    out.error = "Failed to spawn git process.";
    return out;
  }
  char buf[512];
  while (std::fgets(buf, sizeof(buf), pipe) != nullptr) {
    out.output += buf;
  }
  const int rc = pclose(pipe);
  out.cloned = (rc == 0);
  if (!out.cloned) {
    out.error = "git clone exited with code " + std::to_string(rc);
  }
  return out;
}

std::string CloneRepoDialog::render_html() const {
  return "<div class=\"studio-popup\" style=\"padding:20px;width:520px;\">"
         "<h3 style=\"color:#FFFFFF;font-size:15px;margin-bottom:10px;\">Clone Repository</h3>"
         "<p style=\"color:#94A3B8;font-size:12px;\">Enter an HTTPS or SSH Git URL and target directory.</p>"
         "</div>";
}

}  // namespace hhr::studio::ui::onboarding
