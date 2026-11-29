#include "hhr/studio/core/Application.hpp"
#include "hhr/studio/core/Version.hpp"

#include <filesystem>
#include <iostream>
#include <string>
#include <string_view>

namespace {

struct CliOptions {
  bool show_version = false;
  bool show_help = false;
  bool headless_check = false;
  bool safe_mode = false;
  bool force_onboarding = false;
  std::string project_dir;
};

void print_help() {
  std::cout << hhr::studio::version_info().banner << "\n\n"
            << "Usage:\n"
            << "  hhr-studio [options] [project-dir]\n"
            << "  hhr studio [options] [project-dir]\n\n"
            << "Options:\n"
            << "  -v, --version         Print hhr-studio version and exit\n"
            << "  -h, --help            Show this help message\n"
            << "  --project <dir>       Open workspace directory directly\n"
            << "  --onboarding          Force the 4-stage onboarding wizard\n"
            << "  --headless-check      Initialize subsystems, validate surfaces, and exit 0\n"
            << "  --safe-mode           Boot with default layout and zero external plugins\n";
}

bool parse_args(int argc, char** argv, CliOptions& out) {
  for (int i = 1; i < argc; ++i) {
    std::string_view arg(argv[i]);
    if (arg == "-v" || arg == "--version") {
      out.show_version = true;
    } else if (arg == "-h" || arg == "--help") {
      out.show_help = true;
    } else if (arg == "--headless-check" || arg == "--selftest") {
      out.headless_check = true;
    } else if (arg == "--safe-mode") {
      out.safe_mode = true;
    } else if (arg == "--onboarding" || arg == "--reset-onboarding") {
      out.force_onboarding = true;
    } else if (arg == "--project" || arg == "--cwd") {
      if (i + 1 >= argc) {
        std::cerr << "hhr-studio: missing directory argument after " << arg << "\n";
        return false;
      }
      out.project_dir = argv[++i];
    } else if (arg.rfind("--project=", 0) == 0) {
      out.project_dir = std::string(arg.substr(10));
    } else if (arg.rfind("--cwd=", 0) == 0) {
      out.project_dir = std::string(arg.substr(6));
    } else if (!arg.empty() && arg.front() == '-') {
      std::cerr << "hhr-studio: unknown option: " << arg << "\n";
      return false;
    } else if (out.project_dir.empty()) {
      out.project_dir = std::string(arg);
    }
  }
  return true;
}

}  // namespace

int main(int argc, char** argv) {
  CliOptions opts;
  if (!parse_args(argc, argv, opts)) {
    return 2;
  }

  if (opts.show_version) {
    std::cout << hhr::studio::version_info().banner << "\n";
    return 0;
  }

  if (opts.show_help) {
    print_help();
    return 0;
  }

  std::string resolved_project = opts.project_dir;
  if (!resolved_project.empty()) {
    std::error_code ec;
    auto abs = std::filesystem::weakly_canonical(resolved_project, ec);
    if (!ec) {
      resolved_project = abs.string();
    }
  }

  hhr::studio::core::LaunchOptions launch;
  launch.headless_check = opts.headless_check;
  launch.safe_mode = opts.safe_mode;
  launch.force_onboarding = opts.force_onboarding;
  launch.project_dir = resolved_project;

  hhr::studio::core::Application app(launch);

  if (opts.headless_check) {
    const auto rep = app.run_headless_check();
    std::cout << "[hhr-studio] version=" << rep.version
              << " backend=" << rep.backend
              << " commands=" << rep.command_count
              << " keybindings=" << rep.keybinding_count
              << " icons=" << rep.icon_count
              << " rgba_bytes=" << rep.rgba_bytes
              << " project=" << rep.active_project
              << " status=" << (rep.ok ? "ok" : "fail") << "\n";
    return rep.ok ? 0 : 1;
  }

  return app.run_interactive();
}
