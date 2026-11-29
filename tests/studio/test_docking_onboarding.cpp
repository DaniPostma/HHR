#include "test_suites.hpp"

#include "hhr/studio/core/ConfigStore.hpp"
#include "hhr/studio/core/RecentProjectsStore.hpp"
#include "hhr/studio/docking/DockManager.hpp"
#include "hhr/studio/docking/DockTabGroup.hpp"
#include "hhr/studio/docking/FloatingWindowHost.hpp"
#include "hhr/studio/docking/LayoutSerializer.hpp"
#include "hhr/studio/docking/ToolWindowStrip.hpp"
#include "hhr/studio/ui/onboarding/CloneRepoDialog.hpp"
#include "hhr/studio/ui/onboarding/KeymapLayoutWizardPage.hpp"
#include "hhr/studio/ui/onboarding/NewProjectDialog.hpp"
#include "hhr/studio/ui/onboarding/SplashOverlayWidget.hpp"
#include "hhr/studio/ui/onboarding/ToolchainScanWizardPage.hpp"
#include "hhr/studio/ui/onboarding/WelcomeHubWindow.hpp"
#include "hhr/studio/ui/statusbar/MainStatusBar.hpp"
#include "hhr/studio/ui/toolbar/MainTopToolbar.hpp"

#include <filesystem>

namespace hhr::studio::tests {

bool run_docking_onboarding_suite() {
  // 1. DockManager non-overlapping geometry & layout serialization
  docking::DockManager dock;
  dock.compute_workspace_layout(1440, 900);
  auto left_r = dock.zone_rect(docking::DockZone::LeftTop);
  auto center_r = dock.zone_rect(docking::DockZone::CenterEditor);
  auto right_r = dock.zone_rect(docking::DockZone::RightTop);
  auto bottom_r = dock.zone_rect(docking::DockZone::BottomLeft);

  STUDIO_ASSERT(left_r && center_r && right_r && bottom_r, "Missing expected default zones");
  STUDIO_ASSERT(left_r->x + left_r->width < center_r->x, "Left island overlaps center editor");
  STUDIO_ASSERT(center_r->x + center_r->width < right_r->x, "Center editor overlaps right island");
  STUDIO_ASSERT(center_r->y + center_r->height < bottom_r->y, "Center editor overlaps bottom dock");

  docking::ToolWindowStrip left_strip(docking::StripEdge::Left, dock);
  STUDIO_ASSERT(!left_strip.build_items().empty(), "Left strip should have tools");

  const auto tmp_dir = std::filesystem::temp_directory_path() / "hhr_studio_test_p2";
  std::error_code ec;
  std::filesystem::remove_all(tmp_dir, ec);
  std::filesystem::create_directories(tmp_dir, ec);

  const std::string layout_file = (tmp_dir / "layout.ini").string();
  dock.set_left_width(310);
  dock.show_panel("problems");
  STUDIO_ASSERT(docking::LayoutSerializer::save(dock, layout_file), "Layout save failed");

  docking::DockManager dock2;
  STUDIO_ASSERT(docking::LayoutSerializer::load(dock2, layout_file), "Layout load failed");
  STUDIO_ASSERT(dock2.left_width() == 310, "Left width restore mismatch");
  STUDIO_ASSERT(dock2.find_tool("problems")->visible, "Visible tool restore failed");

  // 2. Onboarding stages + real toolchain scan + project scaffold
  ui::onboarding::SplashOverlayWidget splash;
  while (!splash.is_complete()) {
    splash.advance_stage();
  }
  STUDIO_ASSERT(splash.progress_percent() == 100, "Splash completion failed");

  ui::onboarding::ToolchainScanWizardPage probe;
  probe.run_scan();
  STUDIO_ASSERT(probe.has_minimum_cpp_toolchain(), "Expected host g++/clang++ & cmake");

  core::ConfigStore cfg((tmp_dir / "cfg.ini").string());
  ui::onboarding::KeymapLayoutWizardPage km_page;
  km_page.set_preferences({"vscode", "compact", true, "JetBrains Mono", 14, 4});
  km_page.apply_to(cfg);
  STUDIO_ASSERT(cfg.get_string("keymap.preset") == "vscode", "Keymap apply failed");

  ui::onboarding::NewProjectDialog creator;
  auto proj = creator.create_project({
      "demo_obsidian_app",
      tmp_dir.string(),
      ui::onboarding::ProjectTemplateKind::Cpp20CMake,
      true,
  });
  STUDIO_ASSERT(proj.created, "NewProjectDialog failed to scaffold C++20 project");
  STUDIO_ASSERT(std::filesystem::exists(std::filesystem::path(proj.project_root) / "CMakeLists.txt"),
                "CMakeLists.txt missing");
  STUDIO_ASSERT(std::filesystem::exists(std::filesystem::path(proj.project_root) / ".git"),
                "git init did not initialize .git");

  ui::onboarding::CloneRepoDialog clone_dlg;
  STUDIO_ASSERT(clone_dlg.is_valid_git_url("https://github.com/example/repo.git"),
                "URL validation failed");
  auto dry = clone_dlg.execute_clone("https://github.com/example/repo.git",
                                     (tmp_dir / "cloned").string(), true);
  STUDIO_ASSERT(dry.cloned, "CloneRepoDialog dry run failed");

  // 3. Toolbar & StatusBar rendering
  ui::toolbar::MainTopToolbar toolbar;
  toolbar.project_switcher().set_active_project("demo_obsidian_app", proj.project_root);
  toolbar.git_branch().set_branch("main", 1, 0, 2);
  toolbar.breadcrumbs().set_file_and_symbols("src/main.cpp", {{"main()", "fn", 3}});
  toolbar.run_selector().set_targets({{"app", "hhr-studio", "./build/hhr-studio", false}});
  STUDIO_ASSERT(toolbar.render_html().find("demo_obsidian_app") != std::string::npos,
                "Toolbar render missing project");

  ui::statusbar::MainStatusBar sb;
  sb.set_cursor(42, 18, "NORMAL");
  sb.set_agent_usage(1200, 128000);
  STUDIO_ASSERT(sb.render_html().find("Ln 42, Col 18") != std::string::npos,
                "StatusBar cursor missing");

  std::filesystem::remove_all(tmp_dir, ec);
  return true;
}

}  // namespace hhr::studio::tests
