#pragma once

#include <string>

namespace hhr::studio::ui::onboarding {

enum class ProjectTemplateKind {
  Cpp20CMake,
  RustCargo,
  AiAgentStarter,
  SystemsLinuxAsm,
  NodeTypeScript
};

struct NewProjectRequest {
  std::string project_name;
  std::string parent_dir;
  ProjectTemplateKind template_kind = ProjectTemplateKind::Cpp20CMake;
  bool initialize_git = true;
};

struct NewProjectOutcome {
  bool created = false;
  std::string project_root;
  std::string error;
};

class NewProjectDialog {
 public:
  [[nodiscard]] NewProjectOutcome create_project(const NewProjectRequest& req) const;
  [[nodiscard]] static std::string template_label(ProjectTemplateKind kind);
  [[nodiscard]] std::string render_html() const;
};

}  // namespace hhr::studio::ui::onboarding
