#pragma once

#include <cstdint>
#include <mutex>
#include <string>
#include <vector>

namespace hhr::studio::core {

struct RecentProjectEntry {
  std::string path;
  std::string name;
  std::string toolchain;
  std::int64_t last_opened_epoch = 0;
  bool pinned = false;
  bool exists_on_disk = true;
};

class RecentProjectsStore {
 public:
  explicit RecentProjectsStore(std::string storage_path = {});

  [[nodiscard]] static std::string default_storage_path();
  bool load();
  bool save() const;

  void record_open(const std::string& path,
                   const std::string& name = {},
                   const std::string& toolchain = {});
  bool remove_project(const std::string& path);
  bool set_pinned(const std::string& path, bool pinned);
  void refresh_existence();
  void clear_unpinned();

  [[nodiscard]] std::vector<RecentProjectEntry> list() const;
  [[nodiscard]] std::vector<RecentProjectEntry> search(const std::string& filter) const;

 private:
  std::string storage_path_;
  mutable std::mutex mutex_;
  std::vector<RecentProjectEntry> entries_;
};

}  // namespace hhr::studio::core
