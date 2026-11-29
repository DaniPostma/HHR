#pragma once

#include <iostream>

#define STUDIO_ASSERT(cond, msg)                                                      \
  do {                                                                                \
    if (!(cond)) {                                                                    \
      std::cerr << "FAIL [" << __FILE__ << ":" << __LINE__ << "]: " << (msg) << "\n"; \
      return false;                                                                   \
    }                                                                                 \
  } while (false)

namespace hhr::studio::tests {

bool run_core_theme_suite();
bool run_docking_onboarding_suite();
bool run_editor_lsp_suite();
bool run_execution_vcs_suite();
bool run_agent_tools_ui_suite();

}  // namespace hhr::studio::tests
