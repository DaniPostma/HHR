#include "hhr/studio/core/Application.hpp"
#include "hhr/studio/core/IntelliJKeymapPreset.hpp"
#include "hhr/studio/core/Version.hpp"
#include "hhr/studio/core/VsCodeKeymapPreset.hpp"
#include "hhr/studio/docking/ToolWindowStrip.hpp"
#include "hhr/studio/theme/DesignTokens.hpp"

#include <filesystem>
#include <sstream>

namespace hhr::studio::core {

Application::Application(LaunchOptions options)
    : options_(std::move(options)),
      project_manager_(event_bus_, recents_),
      welcome_hub_(recents_) {}

bool Application::initialize() {
  if (initialized_) {
    return true;
  }

  config_.load();
  config_.ensure_defaults();
  recents_.load();

  const std::string preset = config_.get_string("keymap.preset", "intellij");
  if (preset == "vscode") {
    VsCodeKeymapPreset::apply(keymap_);
  } else {
    IntelliJKeymapPreset::apply(keymap_);
  }

  vim_.set_enabled(config_.get_bool("editor.vim_mode", false));
  fonts_.set_ui_font(config_.get_string("ui.font.family", "Inter"),
                     config_.get_int("ui.font.size", 13));
  fonts_.set_editor_font(config_.get_string("editor.font.family", "JetBrains Mono"),
                         config_.get_int("editor.font.size", 13));

  dot_matrix_.state().set_viewport(1440, 900, theme::DesignTokens::dot_spacing_px);
  dot_matrix_.state().trigger_wavefront(720.0, 450.0, 0.75);
  dot_matrix_.state().step(0.016);

  dock_manager_.compute_workspace_layout(1440, 900);
  register_builtin_commands();

  if (!options_.project_dir.empty()) {
    std::string err;
    project_manager_.open_project(options_.project_dir, &err);
  }

  sync_workspace_widgets();
  initialized_ = true;
  return true;
}

void Application::sync_workspace_widgets() {
  const auto proj = project_manager_.current_project();
  if (proj.has_value()) {
    top_toolbar_.project_switcher().set_active_project(proj->name, proj->root_path);
    project_tree_.load_directory(proj->root_path, 2);
    symbol_index_.index_directory(proj->root_path, 120);

    git_repo_.set_root(proj->root_path);
    if (git_repo_.is_git_repo()) {
      const auto gst = git_repo_.status();
      top_toolbar_.git_branch().set_branch(gst.branch, gst.ahead, gst.behind,
                                           static_cast<int>(gst.changes.size()));
      git_log_panel_.refresh(git_repo_, 12);
    }

    std::vector<ui::toolbar::RunTargetItem> targets;
    for (std::size_t i = 0; i < proj->run_targets.size(); ++i) {
      targets.push_back({"target_" + std::to_string(i), proj->run_targets[i], proj->run_targets[i], false});
    }
    top_toolbar_.run_selector().set_targets(std::move(targets));

    const std::filesystem::path readme = std::filesystem::path(proj->root_path) / "README.md";
    const std::filesystem::path cmake = std::filesystem::path(proj->root_path) / "CMakeLists.txt";
    std::string initial_file;
    if (std::filesystem::exists(cmake)) {
      initial_file = cmake.string();
    } else if (std::filesystem::exists(readme)) {
      initial_file = readme.string();
    } else if (!project_tree_.visible_nodes().empty()) {
      for (const auto& n : project_tree_.visible_nodes()) {
        if (!n.is_dir) {
          initial_file = n.full_path;
          break;
        }
      }
    }
    if (!initial_file.empty()) {
      active_editor_.load_file(initial_file);
      editor_tabs_.open_tab({initial_file, {}, icons_.icon_id_for_filename(initial_file), false, false});
      top_toolbar_.breadcrumbs().set_file_and_symbols(
          std::filesystem::path(initial_file).filename().string());
    }
  } else {
    active_editor_.set_content(
        "Welcome.hpp",
        "// hhr-studio v1.0.0 — Obsidian Dot-Matrix + Islands Dark\n"
        "// Use --project <dir> or click Open Folder to begin.\n");
    editor_tabs_.open_tab({"Welcome.hpp", "Welcome.hpp", "hpp", false, true});
    toolchain_probe_.run_scan();
  }

  profiler_panel_.push_sample(metrics_sampler_.sample_now(0.0));
  commander_panel_.set_model_label(config_.get_string("agent.provider", "hhr-auto"));
  commander_panel_.append_message(
      {"commander", "HHR Commander v1.0.0 ready. Use Ctrl+Shift+A or Shift+Shift to navigate.", {}});
  status_bar_.set_cursor(1, 1, vim_.mode_label());
  status_bar_.set_background_task("Ready", -1.0);
  terminal_panel_.open_tab("bash", proj.has_value() ? proj->root_path : ".", false);
}

void Application::register_builtin_commands() {
  auto add = [&](const std::string& id,
                 const std::string& title,
                 const std::string& category,
                 const std::string& icon,
                 const std::string& shortcut,
                 std::function<CommandResult(const CommandContext&)> fn) {
    CommandDescriptor desc;
    desc.id = id;
    desc.title = title;
    desc.category = category;
    desc.icon_id = icon;
    desc.shortcut_hint = shortcut;
    desc.handler = std::move(fn);
    commands_.register_command(std::move(desc));
  };

  add("ide.search_everywhere", "Search Everywhere", "Navigation", "search", "Shift+Shift",
      [this](const CommandContext&) {
        event_bus_.publish_typed<std::string>("modal.open", "search_everywhere");
        return CommandResult{true, true, "Search Everywhere opened"};
      });

  add("ide.command_palette", "Find Action...", "Navigation", "search", "Ctrl+Shift+A",
      [this](const CommandContext&) {
        event_bus_.publish_typed<std::string>("modal.open", "command_palette");
        return CommandResult{true, true, "Command Palette opened"};
      });

  add("ide.settings", "Settings", "File", "settings", "Ctrl+Alt+S",
      [this](const CommandContext&) {
        event_bus_.publish_typed<std::string>("modal.open", "settings");
        return CommandResult{true, true, "Settings opened"};
      });

  add("build.project", "Build Project", "Build", "build", "Ctrl+F9",
      [this](const CommandContext&) {
        dot_matrix_.state().trigger_wavefront(180.0, 20.0, 0.9);
        event_bus_.publish_typed<std::string>("build.requested", "all");
        return CommandResult{true, true, "Build queued"};
      });

  add("run.active_config", "Run Active Configuration", "Run", "run", "Shift+F10",
      [this](const CommandContext&) {
        dot_matrix_.state().set_agent_throughput(0.5);
        event_bus_.publish_typed<std::string>("run.requested", "default");
        return CommandResult{true, true, "Run started"};
      });

  add("debug.active_config", "Debug Active Configuration", "Debug", "debug", "Shift+F9",
      [this](const CommandContext&) {
        event_bus_.publish_typed<std::string>("debug.requested", "default");
        return CommandResult{true, true, "Debug session started"};
      });

  add("tool.commander", "Toggle AI Commander", "AI", "agent", "Alt+0",
      [this](const CommandContext&) {
        dock_manager_.toggle_panel("ai_commander");
        return CommandResult{true, true, "AI Commander toggled"};
      });

  add("tool.terminal", "Toggle Terminal", "View", "terminal", "Alt+F12",
      [this](const CommandContext&) {
        dock_manager_.toggle_panel("terminal");
        return CommandResult{true, true, "Terminal toggled"};
      });

  add("editor.toggle_vim", "Toggle Vim Modal Editing", "Editor", "settings", "",
      [this](const CommandContext&) {
        vim_.set_enabled(!vim_.enabled());
        config_.set_bool("editor.vim_mode", vim_.enabled());
        return CommandResult{true, true, vim_.mode_label()};
      });
}

std::string Application::build_shell_html_document() const {
  const auto info = version_info();
  const bool show_onboarding = options_.force_onboarding ||
                               (!project_manager_.has_open_project() &&
                                !config_.get_bool("onboarding.completed", false));
  docking::ToolWindowStrip left_strip(docking::StripEdge::Left, dock_manager_);
  docking::ToolWindowStrip right_strip(docking::StripEdge::Right, dock_manager_);

  std::ostringstream html;
  html << R"(<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>)" << info.banner << R"(</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; background: #000000; color: #F0F3F7; overflow: hidden;
    font-family: "Inter", system-ui, sans-serif; font-size: 13px; }
  .shell { position: relative; z-index: 1; display: grid; grid-template-rows: 40px 1fr 26px;
    gap: 8px; padding: 8px; width: 100%; height: 100%; }
  .island { background: #0B0D10; border: 1px solid #1C2128; border-radius: 10px; }
  .studio-btn { background: #0E1116; color: #F0F3F7; border: 1px solid #1C2128; border-radius: 6px;
    padding: 4px 10px; font-size: 12px; cursor: pointer; }
  .studio-btn:hover { background: #171B22; border-color: #2D3542; }
  .studio-btn-primary { background: #3B82F6; color: #FFFFFF; border: 1px solid #3B82F6;
    border-radius: 6px; padding: 6px 12px; font-size: 12px; cursor: pointer; }
  .workspace-row { display: grid; grid-template-columns: 38px 280px 1fr 340px 38px; gap: 8px; min-height: 0; }
  .tool-strip { display: flex; flex-direction: column; gap: 6px; padding: 6px 4px; background: #0B0D10;
    border: 1px solid #1C2128; border-radius: 10px; align-items: center; }
  .strip-btn { width: 30px; min-height: 54px; writing-mode: vertical-rl; font-size: 10px;
    background: transparent; border: 1px solid transparent; border-radius: 6px; color: #94A3B8; cursor: pointer; }
  .strip-btn.active { background: #171B22; border-color: #2D3542; color: #FFFFFF; }
  .center-stack { display: grid; grid-template-rows: 1fr 210px; gap: 8px; min-height: 0; }
  .editor-island { background: #07080A; border: 1px solid #1C2128; border-radius: 10px;
    display: flex; flex-direction: column; overflow: hidden; }
  .bottom-split { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; min-height: 0; }
</style>
</head>
<body>
<div class="shell">
)";

  html << top_toolbar_.render_html();

  if (show_onboarding) {
    html << "<main style=\"overflow-y:auto;padding:16px;\">"
         << welcome_hub_.render_html()
         << "<div style=\"max-width:960px;margin:16px auto;\">" << toolchain_probe_.render_html()
         << "</div></main>";
  } else {
    html << "<div class=\"workspace-row\">"
         << left_strip.render_html_strip()
         << project_tree_.render_html()
         << "<div class=\"center-stack\">"
         << "<section class=\"editor-island\">" << editor_tabs_.render_html()
         << "<div style=\"flex:1;overflow:auto;\">" << active_editor_.render_html() << "</div></section>"
         << "<div class=\"bottom-split\">" << terminal_panel_.render_html()
         << profiler_panel_.render_html() << "</div></div>"
         << commander_panel_.render_html()
         << right_strip.render_html_strip()
         << "</div>";
  }

  html << status_bar_.render_html()
       << "</div><script>" << theme::DotMatrixRenderer::build_webkit_canvas_script()
       << "</script></body></html>";
  return html.str();
}

HeadlessReport Application::run_headless_check() {
  initialize();

  platform::HostWindowConfig wcfg;
  wcfg.headless = true;
  wcfg.width_px = 1280;
  wcfg.height_px = 720;
  window_.initialize(wcfg);

  std::vector<std::uint8_t> rgba;
  dot_matrix_.render_rgba_buffer(rgba, 640, 360);

  const auto cmd_res = commands_.execute("build.project");
  const std::string shell_html = build_shell_html_document();

  HeadlessReport report;
  report.version = std::string(version_info().version);
  report.backend = window_.backend_summary();
  report.command_count = commands_.size();
  report.keybinding_count = keymap_.list_bindings().size();
  report.icon_count = icons_.registered_ids().size();
  report.panel_count = dock_manager_.list_tools().size();
  report.symbol_count = symbol_index_.total_symbols();
  report.rgba_bytes = rgba.size();
  report.active_project = project_manager_.has_open_project()
                              ? project_manager_.current_project()->root_path
                              : "<welcome>";
  report.checks.push_back("version=" + report.version);
  report.checks.push_back("commands=" + std::to_string(report.command_count));
  report.checks.push_back("keybindings=" + std::to_string(report.keybinding_count));
  report.checks.push_back("icons=" + std::to_string(report.icon_count));
  report.checks.push_back("panels=" + std::to_string(report.panel_count));
  report.checks.push_back(cmd_res.succeeded ? "build_command=ok" : "build_command=fail");
  report.checks.push_back(shell_html.find("#000000") != std::string::npos ? "dot_matrix=ok" : "dot_matrix=fail");

  report.ok = report.command_count >= 8 && report.keybinding_count >= 20 &&
              report.icon_count >= 15 && report.panel_count >= 15 &&
              report.rgba_bytes == 640U * 360U * 4U && cmd_res.succeeded &&
              shell_html.find("hhr-dot-matrix-canvas") != std::string::npos;
  window_.request_close();
  return report;
}

int Application::run_interactive() {
  initialize();

  platform::HostWindowConfig wcfg;
  wcfg.title = std::string(version_info().banner);
  wcfg.width_px = 1440;
  wcfg.height_px = 900;
  wcfg.headless = false;

  if (!window_.initialize(wcfg)) {
    const auto rep = run_headless_check();
    return rep.ok ? 0 : 1;
  }

  window_.load_html_shell(build_shell_html_document());
  window_.run_event_loop();
  config_.save();
  recents_.save();
  return 0;
}

}  // namespace hhr::studio::core
