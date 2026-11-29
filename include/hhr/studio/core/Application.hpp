#pragma once

#include "hhr/studio/agent/CommanderAgent.hpp"
#include "hhr/studio/core/CommandRegistry.hpp"
#include "hhr/studio/core/ConfigStore.hpp"
#include "hhr/studio/core/EventBus.hpp"
#include "hhr/studio/core/KeymapRegistry.hpp"
#include "hhr/studio/core/ProjectManager.hpp"
#include "hhr/studio/core/RecentProjectsStore.hpp"
#include "hhr/studio/core/VimModalEngine.hpp"
#include "hhr/studio/docking/DockManager.hpp"
#include "hhr/studio/lsp/LspClient.hpp"
#include "hhr/studio/lsp/SymbolIndex.hpp"
#include "hhr/studio/platform/HostWindow.hpp"
#include "hhr/studio/profiler/SystemMetricsSampler.hpp"
#include "hhr/studio/theme/DotMatrixRenderer.hpp"
#include "hhr/studio/theme/FontManager.hpp"
#include "hhr/studio/theme/IconAtlas.hpp"
#include "hhr/studio/ui/editor_ui/CodeEditorWidget.hpp"
#include "hhr/studio/ui/editor_ui/EditorTabBar.hpp"
#include "hhr/studio/ui/onboarding/ToolchainScanWizardPage.hpp"
#include "hhr/studio/ui/onboarding/WelcomeHubWindow.hpp"
#include "hhr/studio/ui/panels/BuildOutputPanel.hpp"
#include "hhr/studio/ui/panels/CommanderPanel.hpp"
#include "hhr/studio/ui/panels/GitLogPanel.hpp"
#include "hhr/studio/ui/panels/ProblemsPanel.hpp"
#include "hhr/studio/ui/panels/ProfilerPanel.hpp"
#include "hhr/studio/ui/panels/ProjectTreePanel.hpp"
#include "hhr/studio/ui/panels/TerminalPanel.hpp"
#include "hhr/studio/ui/statusbar/MainStatusBar.hpp"
#include "hhr/studio/ui/toolbar/MainTopToolbar.hpp"
#include "hhr/studio/vcs/GitRepository.hpp"

#include <string>
#include <vector>

namespace hhr::studio::core {

struct LaunchOptions {
  bool headless_check = false;
  bool safe_mode = false;
  bool force_onboarding = false;
  std::string project_dir;
};

struct HeadlessReport {
  bool ok = false;
  std::string version;
  std::string backend;
  std::size_t command_count = 0;
  std::size_t keybinding_count = 0;
  std::size_t icon_count = 0;
  std::size_t panel_count = 0;
  std::size_t symbol_count = 0;
  std::size_t rgba_bytes = 0;
  std::string active_project;
  std::vector<std::string> checks;
};

class Application {
 public:
  explicit Application(LaunchOptions options = {});

  bool initialize();
  [[nodiscard]] HeadlessReport run_headless_check();
  int run_interactive();

  EventBus& event_bus() noexcept { return event_bus_; }
  CommandRegistry& commands() noexcept { return commands_; }
  ConfigStore& config() noexcept { return config_; }
  RecentProjectsStore& recents() noexcept { return recents_; }
  ProjectManager& project_manager() noexcept { return project_manager_; }
  KeymapRegistry& keymap() noexcept { return keymap_; }
  VimModalEngine& vim() noexcept { return vim_; }
  docking::DockManager& dock_manager() noexcept { return dock_manager_; }
  theme::DotMatrixRenderer& dot_matrix() noexcept { return dot_matrix_; }
  theme::IconAtlas& icons() noexcept { return icons_; }
  theme::FontManager& fonts() noexcept { return fonts_; }

 private:
  void register_builtin_commands();
  void sync_workspace_widgets();
  [[nodiscard]] std::string build_shell_html_document() const;

  LaunchOptions options_;
  EventBus event_bus_;
  CommandRegistry commands_;
  ConfigStore config_;
  RecentProjectsStore recents_;
  ProjectManager project_manager_;
  KeymapRegistry keymap_;
  VimModalEngine vim_;
  docking::DockManager dock_manager_;
  theme::DotMatrixRenderer dot_matrix_;
  theme::IconAtlas icons_;
  theme::FontManager fonts_;
  lsp::LspClient lsp_client_;
  lsp::SymbolIndex symbol_index_;
  vcs::GitRepository git_repo_;
  profiler::SystemMetricsSampler metrics_sampler_;
  agent::CommanderAgent commander_agent_;
  ui::toolbar::MainTopToolbar top_toolbar_;
  ui::statusbar::MainStatusBar status_bar_;
  ui::panels::ProjectTreePanel project_tree_;
  ui::editor_ui::EditorTabBar editor_tabs_;
  ui::editor_ui::CodeEditorWidget active_editor_;
  ui::panels::CommanderPanel commander_panel_;
  ui::panels::ProfilerPanel profiler_panel_;
  ui::panels::BuildOutputPanel build_panel_;
  ui::panels::ProblemsPanel problems_panel_;
  ui::panels::GitLogPanel git_log_panel_;
  ui::panels::TerminalPanel terminal_panel_;
  ui::onboarding::ToolchainScanWizardPage toolchain_probe_;
  ui::onboarding::WelcomeHubWindow welcome_hub_;
  platform::HostWindow window_;
  bool initialized_ = false;
};

}  // namespace hhr::studio::core
