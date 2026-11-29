#pragma once

#include "hhr/studio/core/EventBus.hpp"
#include "hhr/studio/core/RecentProjectsStore.hpp"

#include <mutex>
#include <optional>
#include <string>
#include <vector>

namespace hhr::studio::core {

enum class ProjectBuildSystem {
  Unknown,
  CMake,
  Cargo,
  NodeNpm,
  Make,
  Python,
  Meson
};

struct WorkspaceInfo {
  std::string root_path;
  std::string name;
  std::string toolchain_summary;
  std::string git_branch;
  std::vector<ProjectBuildSystem> build_systems;
  std::vector<std::string> run_targets;
  std::vector<std::string> recent_files;
  bool is_git_repo = false;
  bool has_studio_metadata = false;
};

class ProjectManager {
 public:
  ProjectManager(EventBus& bus, RecentProjectsStore& recents);

  bool open_project(const std::string& path, std::string* error_out = nullptr);
  void close_project();

  [[nodiscard]] bool has_open_project() const;
  [[nodiscard]] std::optional<WorkspaceInfo> current_project() const;
  [[nodiscard]] std::string project_metadata_dir() const;

  void mark_file_opened(const std::string& file_path);
  void rescan_workspace();

  [[nodiscard]] static std::vector<ProjectBuildSystem> detect_build_systems(const std::string& root_path);
  [[nodiscard]] static std::string build_system_name(ProjectBuildSystem bs);
  [[nodiscard]] static std::string summarize_toolchains(const std::vector<ProjectBuildSystem>& systems);

 private:
  EventBus& bus_;
  RecentProjectsStore& recents_;
  mutable std::mutex mutex_;
  std::optional<WorkspaceInfo> current_;
};

}  // namespace hhr::studio::core
