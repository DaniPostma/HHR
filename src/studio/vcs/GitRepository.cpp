#include "hhr/studio/vcs/GitRepository.hpp"

#include <cstdio>
#include <filesystem>
#include <sstream>
#include <sys/wait.h>

namespace hhr::studio::vcs {

GitRepository::GitRepository(std::string root_dir) : root_dir_(std::move(root_dir)) {}

void GitRepository::set_root(std::string root_dir) {
  root_dir_ = std::move(root_dir);
}

int GitRepository::run_git(const std::string& args, std::string& out) const {
  out.clear();
  if (root_dir_.empty()) {
    return -1;
  }
  const std::string cmd = "git -C \"" + root_dir_ + "\" " + args + " 2>&1";
  FILE* pipe = popen(cmd.c_str(), "r");
  if (!pipe) {
    return -1;
  }
  char buf[1024];
  while (std::fgets(buf, sizeof(buf), pipe) != nullptr) {
    out += buf;
  }
  const int st = pclose(pipe);
  return WIFEXITED(st) ? WEXITSTATUS(st) : st;
}

bool GitRepository::is_git_repo() const {
  std::error_code ec;
  return !root_dir_.empty() &&
         std::filesystem::exists(std::filesystem::path(root_dir_) / ".git", ec);
}

GitBranchStatus GitRepository::status() const {
  GitBranchStatus st;
  std::string out;
  if (run_git("status --porcelain=v1 -b", out) != 0) {
    return st;
  }
  std::istringstream ss(out);
  std::string line;
  while (std::getline(ss, line)) {
    if (line.rfind("## ", 0) == 0) {
      std::string header = line.substr(3);
      const auto dots = header.find("...");
      st.branch = (dots == std::string::npos) ? header : header.substr(0, dots);
      const auto ahead_pos = header.find("ahead ");
      if (ahead_pos != std::string::npos) {
        try { st.ahead = std::stoi(header.substr(ahead_pos + 6)); } catch (...) {}
      }
      const auto behind_pos = header.find("behind ");
      if (behind_pos != std::string::npos) {
        try { st.behind = std::stoi(header.substr(behind_pos + 7)); } catch (...) {}
      }
      continue;
    }
    if (line.size() >= 4) {
      GitFileChange ch;
      ch.status_code = line.substr(0, 2);
      ch.path = line.substr(3);
      ch.staged = (ch.status_code[0] != ' ' && ch.status_code[0] != '?');
      st.changes.push_back(std::move(ch));
    }
  }
  return st;
}

std::vector<GitCommitEntry> GitRepository::recent_commits(int limit) const {
  std::vector<GitCommitEntry> out_vec;
  std::string raw;
  const std::string args =
      "log -n " + std::to_string(limit) + " --pretty=format:%h%x09%an%x09%cr%x09%s";
  if (run_git(args, raw) != 0) {
    return out_vec;
  }
  std::istringstream ss(raw);
  std::string line;
  while (std::getline(ss, line)) {
    std::stringstream ls(line);
    GitCommitEntry c;
    if (!std::getline(ls, c.short_hash, '\t')) continue;
    std::getline(ls, c.author, '\t');
    std::getline(ls, c.relative_date, '\t');
    std::getline(ls, c.subject, '\t');
    out_vec.push_back(std::move(c));
  }
  return out_vec;
}

std::string GitRepository::diff_file(const std::string& rel_path, bool staged) const {
  std::string out;
  const std::string args = std::string("diff ") + (staged ? "--cached -- " : "-- ") + "\"" + rel_path + "\"";
  if (run_git(args, out) != 0) {
    out.clear();
  }
  return out;
}

bool GitRepository::stage_file(const std::string& rel_path) const {
  std::string out;
  return run_git("add -- \"" + rel_path + "\"", out) == 0;
}

bool GitRepository::unstage_file(const std::string& rel_path) const {
  std::string out;
  return run_git("reset -q HEAD -- \"" + rel_path + "\"", out) == 0;
}

bool GitRepository::commit(const std::string& message, std::string* output_out) const {
  std::string out;
  const int rc = run_git("commit -m \"" + message + "\"", out);
  if (output_out) {
    *output_out = out;
  }
  return rc == 0;
}

}  // namespace hhr::studio::vcs
