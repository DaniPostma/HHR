#include "hhr/studio/ui/onboarding/NewProjectDialog.hpp"

#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <sstream>

namespace hhr::studio::ui::onboarding {

namespace {

bool write_text(const std::filesystem::path& path, const std::string& content) {
  std::error_code ec;
  if (path.has_parent_path()) {
    std::filesystem::create_directories(path.parent_path(), ec);
    if (ec) {
      return false;
    }
  }
  std::ofstream out(path, std::ios::trunc);
  if (!out.is_open()) {
    return false;
  }
  out << content;
  return out.good();
}

}  // namespace

std::string NewProjectDialog::template_label(ProjectTemplateKind kind) {
  switch (kind) {
    case ProjectTemplateKind::Cpp20CMake:
      return "C++20 / CMake";
    case ProjectTemplateKind::RustCargo:
      return "Rust / Cargo";
    case ProjectTemplateKind::AiAgentStarter:
      return "AI Agent Starter";
    case ProjectTemplateKind::SystemsLinuxAsm:
      return "Systems / Linux / x86_64";
    case ProjectTemplateKind::NodeTypeScript:
      return "Node / TypeScript";
  }
  return "C++20 / CMake";
}

NewProjectOutcome NewProjectDialog::create_project(const NewProjectRequest& req) const {
  NewProjectOutcome outcome;
  if (req.project_name.empty() || req.parent_dir.empty()) {
    outcome.error = "Project name and parent directory are required.";
    return outcome;
  }

  const std::filesystem::path root = std::filesystem::path(req.parent_dir) / req.project_name;
  std::error_code ec;
  std::filesystem::create_directories(root, ec);
  if (ec) {
    outcome.error = "Failed to create project directory: " + ec.message();
    return outcome;
  }

  write_text(root / ".gitignore", "build/\ntarget/\nnode_modules/\n.hhr-studio/cache/\n");
  write_text(root / "README.md",
             "# " + req.project_name + "\n\nScaffolded by `hhr-studio v1.0.0` (" +
                 template_label(req.template_kind) + ").\n");

  switch (req.template_kind) {
    case ProjectTemplateKind::Cpp20CMake:
      write_text(root / "CMakeLists.txt",
                 "cmake_minimum_required(VERSION 3.16)\nproject(" + req.project_name +
                     " CXX)\nset(CMAKE_CXX_STANDARD 20)\nadd_executable(" + req.project_name +
                     " src/main.cpp)\n");
      write_text(root / "src/main.cpp",
                 "#include <iostream>\n\nint main() {\n  std::cout << \"Hello from " +
                     req.project_name + "\\n\";\n  return 0;\n}\n");
      break;
    case ProjectTemplateKind::RustCargo:
      write_text(root / "Cargo.toml",
                 "[package]\nname = \"" + req.project_name +
                     "\"\nversion = \"0.1.0\"\nedition = \"2021\"\n");
      write_text(root / "src/main.rs",
                 "fn main() {\n    println!(\"Hello from " + req.project_name + "\");\n}\n");
      break;
    case ProjectTemplateKind::AiAgentStarter:
      write_text(root / "package.json",
                 "{\n  \"name\": \"" + req.project_name +
                     "\",\n  \"version\": \"1.0.0\",\n  \"main\": \"src/agent.js\"\n}\n");
      write_text(root / "src/agent.js",
                 "'use strict';\n\nasync function runAgent(task) {\n  return { ok: true, task };\n}\n\nmodule.exports = { runAgent };\n");
      break;
    case ProjectTemplateKind::SystemsLinuxAsm:
      write_text(root / "Makefile",
                 "all:\n\tg++ -std=c++20 -O2 -Wall -Wextra main.cpp -o app\n");
      write_text(root / "main.cpp",
                 "#include <unistd.h>\nint main() {\n  const char msg[] = \"sys ready\\n\";\n  write(1, msg, sizeof(msg) - 1);\n  return 0;\n}\n");
      break;
    case ProjectTemplateKind::NodeTypeScript:
      write_text(root / "package.json",
                 "{\n  \"name\": \"" + req.project_name +
                     "\",\n  \"version\": \"1.0.0\",\n  \"scripts\": { \"start\": \"node src/index.js\" }\n}\n");
      write_text(root / "src/index.js",
                 "console.log('Initialized " + req.project_name + "');\n");
      break;
  }

  if (req.initialize_git) {
    const std::string cmd = "git -C \"" + root.string() + "\" init -q 2>/dev/null";
    std::system(cmd.c_str());
  }

  outcome.created = true;
  outcome.project_root = root.string();
  return outcome;
}

std::string NewProjectDialog::render_html() const {
  return "<div class=\"studio-popup\" style=\"padding:20px;width:540px;\">"
         "<h3 style=\"color:#FFFFFF;font-size:15px;margin-bottom:12px;\">New Project</h3>"
         "<p style=\"color:#94A3B8;font-size:12px;\">Select a verified template: C++20/CMake, Rust/Cargo, AI Agent, Systems Linux, or Node.</p>"
         "</div>";
}

}  // namespace hhr::studio::ui::onboarding
