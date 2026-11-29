#pragma once

#include <string>
#include <vector>

namespace hhr::studio::vcs {

struct GitFileChange {
  std::string status_code;  // e.g. "M ", " M", "??", "A "
  std::string path;
  bool staged = false;
};

struct GitCommitEntry {
  std::string short_hash;
  std::string author;
  std::string relative_date;
  std::string subject;
};

struct GitBranchStatus {
  std::string branch = "HEAD";
  int ahead = 0;
  int behind = 0;
  std::vector<GitFileChange> changes;
};

class GitRepository {
 public:
  explicit GitRepository(std::string root_dir = {});
  void set_root(std::string root_dir);

  [[nodiscard]] bool is_git_repo() const;
  [[nodiscard]] GitBranchStatus status() const;
  [[nodiscard]] std::vector<GitCommitEntry> recent_commits(int limit = 25) const;
  [[nodiscard]] std::string diff_file(const std::string& rel_path, bool staged = false) const;

  bool stage_file(const std::string& rel_path) const;
  bool unstage_file(const std::string& rel_path) const;
  bool commit(const std::string& message, std::string* output_out = nullptr) const;

 private:
  [[nodiscard]] int run_git(const std::string& args, std::string& out) const;
  std::string root_dir_;
};

}  // namespace hhr::studio::vcs
