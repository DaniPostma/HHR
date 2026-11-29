#pragma once

#include "hhr/studio/ui/toolbar/BreadcrumbBar.hpp"
#include "hhr/studio/ui/toolbar/GitBranchWidget.hpp"
#include "hhr/studio/ui/toolbar/ProjectSwitcherWidget.hpp"
#include "hhr/studio/ui/toolbar/RunConfigSelectorWidget.hpp"

#include <string>

namespace hhr::studio::ui::toolbar {

class MainTopToolbar {
 public:
  ProjectSwitcherWidget& project_switcher() noexcept { return project_switcher_; }
  GitBranchWidget& git_branch() noexcept { return git_branch_; }
  BreadcrumbBar& breadcrumbs() noexcept { return breadcrumbs_; }
  RunConfigSelectorWidget& run_selector() noexcept { return run_selector_; }

  void set_agent_status(std::string label, bool busy);
  [[nodiscard]] std::string render_html() const;

 private:
  ProjectSwitcherWidget project_switcher_;
  GitBranchWidget git_branch_;
  BreadcrumbBar breadcrumbs_;
  RunConfigSelectorWidget run_selector_;
  std::string agent_label_ = "AI Ready";
  bool agent_busy_ = false;
};

}  // namespace hhr::studio::ui::toolbar
