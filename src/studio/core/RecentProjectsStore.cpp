#include "hhr/studio/core/RecentProjectsStore.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <sstream>

namespace hhr::studio::core {

namespace {

std::int64_t now_epoch() {
  return std::chrono::duration_cast<std::chrono::seconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}

std::string canonical_or_raw(const std::string& path) {
  std::error_code ec;
  const auto res = std::filesystem::weakly_canonical(path, ec);
  return ec ? path : res.string();
}

std::string lowercase(const std::string& s) {
  std::string out = s;
  for (char& ch : out) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  return out;
}

}  // namespace

RecentProjectsStore::RecentProjectsStore(std::string storage_path)
    : storage_path_(storage_path.empty() ? default_storage_path() : std::move(storage_path)) {}

std::string RecentProjectsStore::default_storage_path() {
  const char* xdg = std::getenv("XDG_DATA_HOME");
  if (xdg && *xdg) {
    return std::string(xdg) + "/hhr-studio/recent-projects.tsv";
  }
  const char* home = std::getenv("HOME");
  if (home && *home) {
    return std::string(home) + "/.local/share/hhr-studio/recent-projects.tsv";
  }
  return ".hhr-studio/recent-projects.tsv";
}

bool RecentProjectsStore::load() {
  std::lock_guard<std::mutex> lock(mutex_);
  entries_.clear();
  std::ifstream in(storage_path_);
  if (!in.is_open()) {
    return false;
  }

  std::string line;
  while (std::getline(in, line)) {
    if (line.empty() || line.front() == '#') {
      continue;
    }
    std::stringstream ss(line);
    std::string path;
    std::string name;
    std::string toolchain;
    std::string epoch_str;
    std::string pinned_str;

    if (!std::getline(ss, path, '\t')) {
      continue;
    }
    std::getline(ss, name, '\t');
    std::getline(ss, toolchain, '\t');
    std::getline(ss, epoch_str, '\t');
    std::getline(ss, pinned_str, '\t');

    RecentProjectEntry entry;
    entry.path = path;
    entry.name = name.empty() ? std::filesystem::path(path).filename().string() : name;
    entry.toolchain = toolchain;
    try {
      entry.last_opened_epoch = epoch_str.empty() ? 0 : std::stoll(epoch_str);
    } catch (...) {
      entry.last_opened_epoch = 0;
    }
    entry.pinned = (pinned_str == "1" || pinned_str == "true");
    std::error_code ec;
    entry.exists_on_disk = std::filesystem::exists(entry.path, ec);
    entries_.push_back(std::move(entry));
  }
  return true;
}

bool RecentProjectsStore::save() const {
  std::lock_guard<std::mutex> lock(mutex_);
  std::error_code ec;
  const std::filesystem::path target(storage_path_);
  if (target.has_parent_path()) {
    std::filesystem::create_directories(target.parent_path(), ec);
    if (ec) {
      return false;
    }
  }
  const std::string tmp = storage_path_ + ".tmp";
  {
    std::ofstream out(tmp, std::ios::trunc);
    if (!out.is_open()) {
      return false;
    }
    for (const auto& entry : entries_) {
      out << entry.path << '\t' << entry.name << '\t' << entry.toolchain << '\t'
          << entry.last_opened_epoch << '\t' << (entry.pinned ? '1' : '0') << '\n';
    }
    out.flush();
    if (!out.good()) {
      return false;
    }
  }
  std::filesystem::rename(tmp, target, ec);
  return !ec;
}

void RecentProjectsStore::record_open(const std::string& path,
                                      const std::string& name,
                                      const std::string& toolchain) {
  if (path.empty()) {
    return;
  }
  const std::string canon = canonical_or_raw(path);
  std::error_code ec;
  const bool exists = std::filesystem::exists(canon, ec);

  std::lock_guard<std::mutex> lock(mutex_);
  auto it = std::find_if(entries_.begin(), entries_.end(),
                         [&](const RecentProjectEntry& e) { return e.path == canon; });

  RecentProjectEntry updated;
  if (it != entries_.end()) {
    updated = *it;
    entries_.erase(it);
  } else {
    updated.path = canon;
  }
  updated.name = name.empty() ? std::filesystem::path(canon).filename().string() : name;
  if (!toolchain.empty()) {
    updated.toolchain = toolchain;
  }
  updated.last_opened_epoch = now_epoch();
  updated.exists_on_disk = exists;
  entries_.insert(entries_.begin(), std::move(updated));

  if (entries_.size() > 64) {
    entries_.resize(64);
  }
}

bool RecentProjectsStore::remove_project(const std::string& path) {
  const std::string canon = canonical_or_raw(path);
  std::lock_guard<std::mutex> lock(mutex_);
  const std::size_t before = entries_.size();
  entries_.erase(std::remove_if(entries_.begin(), entries_.end(),
                                [&](const RecentProjectEntry& e) {
                                  return e.path == path || e.path == canon;
                                }),
                 entries_.end());
  return entries_.size() != before;
}

bool RecentProjectsStore::set_pinned(const std::string& path, bool pinned) {
  const std::string canon = canonical_or_raw(path);
  std::lock_guard<std::mutex> lock(mutex_);
  for (auto& e : entries_) {
    if (e.path == path || e.path == canon) {
      e.pinned = pinned;
      return true;
    }
  }
  return false;
}

void RecentProjectsStore::refresh_existence() {
  std::lock_guard<std::mutex> lock(mutex_);
  std::error_code ec;
  for (auto& e : entries_) {
    e.exists_on_disk = std::filesystem::exists(e.path, ec);
  }
}

void RecentProjectsStore::clear_unpinned() {
  std::lock_guard<std::mutex> lock(mutex_);
  entries_.erase(std::remove_if(entries_.begin(), entries_.end(),
                                [](const RecentProjectEntry& e) { return !e.pinned; }),
                 entries_.end());
}

std::vector<RecentProjectEntry> RecentProjectsStore::list() const {
  std::lock_guard<std::mutex> lock(mutex_);
  std::vector<RecentProjectEntry> sorted = entries_;
  std::stable_sort(sorted.begin(), sorted.end(),
                   [](const RecentProjectEntry& a, const RecentProjectEntry& b) {
                     if (a.pinned != b.pinned) {
                       return a.pinned && !b.pinned;
                     }
                     return a.last_opened_epoch > b.last_opened_epoch;
                   });
  return sorted;
}

std::vector<RecentProjectEntry> RecentProjectsStore::search(const std::string& filter) const {
  auto all = list();
  if (filter.empty()) {
    return all;
  }
  const std::string q = lowercase(filter);
  all.erase(std::remove_if(all.begin(), all.end(),
                           [&](const RecentProjectEntry& e) {
                             return lowercase(e.name).find(q) == std::string::npos &&
                                    lowercase(e.path).find(q) == std::string::npos &&
                                    lowercase(e.toolchain).find(q) == std::string::npos;
                           }),
            all.end());
  return all;
}

}  // namespace hhr::studio::core
