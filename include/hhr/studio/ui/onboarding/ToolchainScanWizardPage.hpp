#pragma once

#include <string>
#include <vector>

namespace hhr::studio::ui::onboarding {

struct ProbedToolInfo {
  std::string name;
  std::string category;
  bool found = false;
  std::string executable_path;
  std::string version_line;
};

class ToolchainScanWizardPage {
 public:
  void run_scan();
  [[nodiscard]] const std::vector<ProbedToolInfo>& results() const noexcept { return results_; }
  [[nodiscard]] std::size_t found_count() const;
  [[nodiscard]] bool has_minimum_cpp_toolchain() const;

  void set_llm_provider(std::string provider_id, std::string endpoint_url);
  [[nodiscard]] const std::string& llm_provider() const noexcept { return llm_provider_; }
  [[nodiscard]] const std::string& llm_endpoint() const noexcept { return llm_endpoint_; }
  [[nodiscard]] std::string render_html() const;

 private:
  static ProbedToolInfo probe_binary(const std::string& name,
                                     const std::string& category,
                                     const std::string& version_flag);

  std::vector<ProbedToolInfo> results_;
  std::string llm_provider_ = "hhr-auto";
  std::string llm_endpoint_ = "http://127.0.0.1:11434";
};

}  // namespace hhr::studio::ui::onboarding
