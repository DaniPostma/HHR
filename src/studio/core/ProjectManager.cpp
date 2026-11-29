#include "hhr/studio/core/ProjectManager.hpp"

#include <algorithm>
#include <filesystem>
#include <fstream>

namespace hhr::studio::core {

namespace {

std::string read_git_head_branch(const std::string& root) {
  const std::filesystem::path head_path = std::filesystem::path(root) / ".git" / "HEAD";
  std::ifstream in(head_path);
  if (!in.is_open()) {
    return {};
  }
  std::string line;
  std::getline(in, line);
  const std::string prefix = "ref: refs/heads/";
  if (line.rfind(prefix, 0) == 0) {
    return line.substr(prefix.size());
  }
  if (line.size() >= 8) {
    return line.substr(0, 8);
  }
  return {};
}

}  // namespace

ProjectManager::ProjectManager(EventBus& bus, RecentProjectsStore& recents)
    : bus_(bus), recents_(recents) {}

bool ProjectManager::open_project(const std::string& path, std::string* error_out) {
  std::error_code ec;
  if (path.empty() || !std::filesystem::exists(path, ec) ||
      !std::filesystem::is_directory(path, ec)) {
    if (error_out) {
      *error_out = "Workspace directory does not exist: " + path;
    }
    return false;
  }

  const std::filesystem::path abs = std::filesystem::weakly_canonical(path, ec);
  const std::string root = ec ? path : abs.string();

  WorkspaceInfo info;
  info.root_path = root;
  info.name = std::filesystem::path(root).filename().string();
  if (info.name.empty()) {
    info.name = root;
  }
  info.build_systems = detect_build_systems(root);
  info.toolchain_summary = summarize_toolchains(info.build_systems);
  info.is_git_repo = std::filesystem::exists(std::filesystem::path(root) / ".git", ec);
  info.git_branch = info.is_git_repo ? read_git_head_branch(root) : std::string{};
  info.has_studio_metadata =
      std::filesystem::exists(std::filesystem::path(root) / ".hhr-studio", ec);

  for (ProjectBuildSystem bs : info.build_systems) {
    switch (bs) {
      case ProjectBuildSystem::CMake:
        info.run_targets.emplace_back("cmake --build build");
        info.run_targets.emplace_back("ctest --test-dir build");
        break;
      case ProjectBuildSystem::Cargo:
        info.run_targets.emplace_back("cargo run");
        info.run_targets.emplace_back("cargo test");
        break;
      case ProjectBuildSystem::NodeNpm:
        info.run_targets.emplace_back("npm start");
        info.run_targets.emplace_back("npm test");
        break;
      case ProjectBuildSystem::Make:
        info.run_targets.emplace_back("make -j");
        break;
      case ProjectBuildSystem::Python:
        info.run_targets.emplace_back("pytest");
        break;
      case ProjectBuildSystem::Meson:
        info.run_targets.emplace_back("meson compile -C builddir");
        break;
      case ProjectBuildSystem::Unknown:
        break;
    }
  }

  {
    std::lock_guard<std::mutex> lock(mutex_);
    current_ = info;
  }

  recents_.record_open(info.root_path, info.name, info.toolchain_summary);
  bus_.publish_typed("project.opened", info);
  return true;
}

void ProjectManager::close_project() {
  std::optional<WorkspaceInfo> prev;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    prev = std::move(current_);
    current_.reset();
  }
  if (prev.has_value()) {
    bus_.publish_typed("project.closed", prev->root_path);
  }
}

bool ProjectManager::has_open_project() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return current_.has_value();
}

std::optional<WorkspaceInfo> ProjectManager::current_project() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return current_;
}

std::string ProjectManager::project_metadata_dir() const {
  std::lock_guard<std::mutex> lock(mutex_);
  if (!current_.has_value()) {
    return {};
  }
  return (std::filesystem::path(current_->root_path) / ".hhr-studio").string();
}

void ProjectManager::mark_file_opened(const std::string& file_path) {
  if (file_path.empty()) {
    return;
  }
  std::lock_guard<std::mutex> lock(mutex_);
  if (!current_.has_value()) {
    return;
  }
  auto& recent = current_->recent_files;
  recent.erase(std::remove(recent.begin(), recent.end(), file_path), recent.end());
  recent.insert(recent.begin(), file_path);
  if (recent.size() > 32) {
    recent.resize(32);
  }
}

void ProjectManager::rescan_workspace() {
  std::string root;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!current_.has_value()) {
      return;
    }
    root = current_->root_path;
  }
  open_project(root, nullptr);
}

std::vector<ProjectBuildSystem> ProjectManager::detect_build_systems(const std::string& root_path) {
  std::vector<ProjectBuildSystem> out;
  std::error_code ec;
  const std::filesystem::path root(root_path);

  if (std::filesystem::exists(root / "CMakeLists.txt", ec)) {
    out.push_back(ProjectBuildSystem::CMake);
  }
  if (std::filesystem::exists(root / "Cargo.toml", ec)) {
    out.push_back(ProjectBuildSystem::Cargo);
  }
  if (std::filesystem::exists(root / "package.json", ec)) {
    out.push_back(ProjectBuildSystem::NodeNpm);
  }
  if (std::filesystem::exists(root / "Makefile", ec) ||
      std::filesystem::exists(root / "GNUmakefile", ec)) {
    out.push_back(ProjectBuildSystem::Make);
  }
  if (std::filesystem::exists(root / "pyproject.toml", ec) ||
      std::filesystem::exists(root / "requirements.txt", ec)) {
    out.push_back(ProjectBuildSystem::Python);
  }
  if (std::filesystem::exists(root / "meson.build", ec)) {
    out.push_back(ProjectBuildSystem::Meson);
  }
  if (out.empty()) {
    out.push_back(ProjectBuildSystem::Unknown);
  }
  return out;
}

std::string ProjectManager::build_system_name(ProjectBuildSystem bs) {
  switch (bs) {
    case ProjectBuildSystem::CMake:
      return "CMake";
    case ProjectBuildSystem::Cargo:
      return "Cargo";
    case ProjectBuildSystem::NodeNpm:
      return "Node/npm";
    case ProjectBuildSystem::Make:
      return "Make";
    case ProjectBuildSystem::Python:
      return "Python";
    case ProjectBuildSystem::Meson:
      return "Meson";
    case ProjectBuildSystem::Unknown:
    default:
      return "Plain Folder";
  }
}

std::string ProjectManager::summarize_toolchains(const std::vector<ProjectBuildSystem>& systems) {
  std::string out;
  for (std::size_t i = 0; i < systems.size(); ++i) {
    if (i > 0) {
      out += " + ";
    }
    out += build_system_name(systems[i]);
  }
  return out.empty() ? "Plain Folder" : out;
}

}  // namespace hhr::studio::core
