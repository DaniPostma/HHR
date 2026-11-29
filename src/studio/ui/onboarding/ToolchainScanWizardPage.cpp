#include "hhr/studio/ui/onboarding/ToolchainScanWizardPage.hpp"

#include <cstdio>
#include <sstream>

namespace hhr::studio::ui::onboarding {

ProbedToolInfo ToolchainScanWizardPage::probe_binary(const std::string& name,
                                                     const std::string& category,
                                                     const std::string& version_flag) {
  ProbedToolInfo info;
  info.name = name;
  info.category = category;

  const std::string which_cmd = "command -v " + name + " 2>/dev/null";
  FILE* p = popen(which_cmd.c_str(), "r");
  if (p) {
    char buf[512];
    if (std::fgets(buf, sizeof(buf), p) != nullptr) {
      info.executable_path = buf;
      while (!info.executable_path.empty() &&
             (info.executable_path.back() == '\n' || info.executable_path.back() == '\r')) {
        info.executable_path.pop_back();
      }
      info.found = !info.executable_path.empty();
    }
    pclose(p);
  }

  if (info.found && !version_flag.empty()) {
    const std::string ver_cmd = name + " " + version_flag + " 2>/dev/null | head -n 1";
    FILE* vp = popen(ver_cmd.c_str(), "r");
    if (vp) {
      char buf[512];
      if (std::fgets(buf, sizeof(buf), vp) != nullptr) {
        info.version_line = buf;
        while (!info.version_line.empty() &&
               (info.version_line.back() == '\n' || info.version_line.back() == '\r')) {
          info.version_line.pop_back();
        }
      }
      pclose(vp);
    }
  }
  return info;
}

void ToolchainScanWizardPage::run_scan() {
  results_.clear();
  results_.push_back(probe_binary("g++", "C++ Compiler", "--version"));
  results_.push_back(probe_binary("clang++", "C++ Compiler", "--version"));
  results_.push_back(probe_binary("cmake", "Build System", "--version"));
  results_.push_back(probe_binary("ninja", "Build Runner", "--version"));
  results_.push_back(probe_binary("gdb", "Debugger", "--version"));
  results_.push_back(probe_binary("clangd", "C++ LSP", "--version"));
  results_.push_back(probe_binary("git", "Version Control", "--version"));
  results_.push_back(probe_binary("node", "HHR Core Runtime", "--version"));
  results_.push_back(probe_binary("python3", "Scripting / Tooling", "--version"));
  results_.push_back(probe_binary("cargo", "Rust Toolchain", "--version"));
  results_.push_back(probe_binary("ollama", "Local AI Runtime", "--version"));
}

std::size_t ToolchainScanWizardPage::found_count() const {
  std::size_t count = 0;
  for (const auto& t : results_) {
    if (t.found) {
      ++count;
    }
  }
  return count;
}

bool ToolchainScanWizardPage::has_minimum_cpp_toolchain() const {
  bool has_cc = false;
  bool has_cmake = false;
  for (const auto& t : results_) {
    if ((t.name == "g++" || t.name == "clang++") && t.found) {
      has_cc = true;
    }
    if (t.name == "cmake" && t.found) {
      has_cmake = true;
    }
  }
  return has_cc && has_cmake;
}

void ToolchainScanWizardPage::set_llm_provider(std::string provider_id, std::string endpoint_url) {
  llm_provider_ = std::move(provider_id);
  llm_endpoint_ = std::move(endpoint_url);
}

std::string ToolchainScanWizardPage::render_html() const {
  std::ostringstream oss;
  oss << "<section class=\"island\" style=\"padding:20px;background:#0B0D10;border:1px solid #1C2128;\">"
      << "<h2 style=\"font-size:16px;color:#FFFFFF;margin-bottom:12px;\">Stage 2 · Toolchain & AI Provider Probe</h2>"
      << "<div style=\"display:grid;grid-template-columns:repeat(2,1fr);gap:8px;\">";
  for (const auto& t : results_) {
    const char* color = t.found ? "#10B981" : "#5A6577";
    oss << "<div style=\"padding:8px 10px;background:#07080A;border:1px solid #1C2128;border-radius:6px;\">"
        << "<div style=\"display:flex;justify-content:space-between;font-size:12px;\">"
        << "<strong style=\"color:#F0F3F7;\">" << t.name << "</strong>"
        << "<span style=\"color:" << color << ";\">" << (t.found ? "READY" : "NOT FOUND") << "</span></div>"
        << "<div style=\"font-size:11px;color:#94A3B8;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;\">"
        << (t.found ? t.version_line : t.category) << "</div></div>";
  }
  oss << "</div></section>";
  return oss.str();
}

}  // namespace hhr::studio::ui::onboarding
