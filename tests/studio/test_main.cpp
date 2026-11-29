#include "test_suites.hpp"
#include "hhr/studio/core/Version.hpp"

#include <iostream>

namespace {

bool test_version_contract() {
  const auto info = hhr::studio::version_info();
  STUDIO_ASSERT(info.major == 1, "major version must be 1");
  STUDIO_ASSERT(info.minor == 0, "minor version must be 0");
  STUDIO_ASSERT(info.patch == 0, "patch version must be 0");
  STUDIO_ASSERT(info.version == "1.0.0", "version string must be 1.0.0");
  STUDIO_ASSERT(info.banner == "hhr-studio v1.0.0 (built on hhr core)", "banner mismatch");
  return true;
}

}  // namespace

int main() {
  struct TestCase {
    const char* name;
    bool (*fn)();
  };

  const TestCase cases[] = {
      {"version_contract", test_version_contract},
      {"core_and_theme_subsystem", hhr::studio::tests::run_core_theme_suite},
      {"docking_onboarding_chrome", hhr::studio::tests::run_docking_onboarding_suite},
      {"editor_lsp_engine_ui", hhr::studio::tests::run_editor_lsp_suite},
      {"execution_pty_vcs_panels", hhr::studio::tests::run_execution_vcs_suite},
      {"agent_profiler_sqlite_tools_dialogs", hhr::studio::tests::run_agent_tools_ui_suite},
  };

  int passed = 0;
  int failed = 0;
  for (const auto& tc : cases) {
    if (tc.fn()) {
      ++passed;
    } else {
      std::cerr << "FAILED test case: " << tc.name << "\n";
      ++failed;
    }
  }

  std::cout << "hhr_studio_tests: " << passed << " passed, " << failed << " failed\n";
  return failed == 0 ? 0 : 1;
}
