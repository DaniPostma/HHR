#include "test_suites.hpp"

#include "hhr/studio/core/Application.hpp"
#include "hhr/studio/core/CommandRegistry.hpp"
#include "hhr/studio/core/ConfigStore.hpp"
#include "hhr/studio/core/EventBus.hpp"
#include "hhr/studio/core/IntelliJKeymapPreset.hpp"
#include "hhr/studio/core/KeymapRegistry.hpp"
#include "hhr/studio/core/ProjectManager.hpp"
#include "hhr/studio/core/RecentProjectsStore.hpp"
#include "hhr/studio/core/Version.hpp"
#include "hhr/studio/core/VimModalEngine.hpp"
#include "hhr/studio/core/VsCodeKeymapPreset.hpp"
#include "hhr/studio/theme/DesignTokens.hpp"
#include "hhr/studio/theme/DotMatrixRenderer.hpp"
#include "hhr/studio/theme/IconAtlas.hpp"

#include <filesystem>
#include <fstream>
#include <vector>

namespace hhr::studio::tests {

bool run_core_theme_suite() {
  // 1. Version contract
  const auto ver = version_info();
  STUDIO_ASSERT(ver.major == 1 && ver.minor == 0 && ver.patch == 0, "v1.0.0 mismatch");

  // 2. EventBus sync + UI queue
  core::EventBus bus;
  int received = 0;
  {
    auto sub = bus.subscribe_scoped("build.done", [&](const core::StudioEventEnvelope& env) {
      if (const auto* val = std::any_cast<int>(&env.payload)) {
        received += *val;
      }
    });
    bus.publish_typed<int>("build.done", 7);
    STUDIO_ASSERT(received == 7, "sync publish failed");
    bus.enqueue_ui("build.done", 5);
    STUDIO_ASSERT(bus.pending_ui_count() == 1, "ui enqueue count mismatch");
    STUDIO_ASSERT(bus.drain_ui_queue() == 1, "drain count mismatch");
    STUDIO_ASSERT(received == 12, "queued publish failed");
  }
  STUDIO_ASSERT(bus.subscriber_count("build.done") == 0, "scoped unsub failed");

  // 3. CommandRegistry search + execution telemetry
  core::CommandRegistry cmds;
  STUDIO_ASSERT(cmds.register_command(core::CommandDescriptor{
      "build.run", "Build Project", "Build", "Compile CMake", "build", "Ctrl+F9", true, nullptr,
      [](const core::CommandContext&) { return core::CommandResult{true, true, "compiled"}; }}),
      "register_command failed");
  auto hits = cmds.search("bld");
  STUDIO_ASSERT(hits.size() == 1 && hits[0].id == "build.run", "subsequence search failed");
  auto exec_res = cmds.execute("build.run");
  STUDIO_ASSERT(exec_res.succeeded && cmds.usage_stats("build.run").execution_count == 1,
                "command execution stats failed");

  // 4. ConfigStore persistence round-trip
  const auto temp_root = std::filesystem::temp_directory_path() / "hhr_studio_test_p1";
  std::error_code ec;
  std::filesystem::remove_all(temp_root, ec);
  std::filesystem::create_directories(temp_root, ec);
  {
    core::ConfigStore cfg((temp_root / "studio.conf").string());
    cfg.set_string("agent.provider", "anthropic");
    cfg.set_int("editor.tab_size", 4);
    cfg.set_bool("editor.vim_mode", true);
    cfg.set_string_list("recent.tags", {"c++20", "obsidian", "islands"});
    STUDIO_ASSERT(cfg.save(), "ConfigStore::save failed");

    core::ConfigStore cfg2((temp_root / "studio.conf").string());
    STUDIO_ASSERT(cfg2.load(), "ConfigStore::load failed");
    STUDIO_ASSERT(cfg2.get_string("agent.provider") == "anthropic", "string roundtrip failed");
    STUDIO_ASSERT(cfg2.get_int("editor.tab_size") == 4, "int roundtrip failed");
    STUDIO_ASSERT(cfg2.get_bool("editor.vim_mode") == true, "bool roundtrip failed");
    const auto tags = cfg2.get_string_list("recent.tags");
    STUDIO_ASSERT(tags.size() == 3 && tags[2] == "islands", "list roundtrip failed");
  }

  // 5. RecentProjectsStore + ProjectManager detection
  {
    const auto proj_dir = temp_root / "sample_cpp";
    std::filesystem::create_directories(proj_dir, ec);
    std::ofstream cmake(proj_dir / "CMakeLists.txt");
    cmake << "cmake_minimum_required(VERSION 3.16)\n";
    cmake.close();

    core::RecentProjectsStore recents((temp_root / "recents.tsv").string());
    core::ProjectManager pm(bus, recents);
    std::string err;
    STUDIO_ASSERT(pm.open_project(proj_dir.string(), &err), "open_project failed");
    STUDIO_ASSERT(pm.current_project()->toolchain_summary == "CMake", "CMake detection failed");
    STUDIO_ASSERT(recents.list().size() == 1, "recents recording failed");
  }

  // 6. Keymap presets + Shift+Shift double tap + VimModalEngine
  {
    core::KeymapRegistry km;
    core::IntelliJKeymapPreset::apply(km);
    auto r1 = km.feed_keystroke(core::KeyStroke{"Shift", core::KeyMod::None}, "global");
    STUDIO_ASSERT(r1.status == core::KeyFeedStatus::NoMatch, "first shift should wait");
    auto r2 = km.feed_keystroke(core::KeyStroke{"Shift", core::KeyMod::None}, "global");
    STUDIO_ASSERT(r2.status == core::KeyFeedStatus::Matched &&
                      r2.command_id == "ide.search_everywhere",
                  "double-shift search_everywhere failed");

    core::VsCodeKeymapPreset::apply(km);
    auto r3 = km.feed_keystroke(core::KeyStroke{"P", core::KeyMod::Ctrl | core::KeyMod::Shift},
                                "global");
    STUDIO_ASSERT(r3.status == core::KeyFeedStatus::Matched &&
                      r3.command_id == "ide.command_palette",
                  "vscode Ctrl+Shift+P failed");

    core::VimModalEngine vim;
    vim.set_enabled(true);
    auto vt1 = vim.process_key("3", false, false);
    STUDIO_ASSERT(vt1.action == core::VimActionKind::None, "count prefix should buffer");
    auto vt2 = vim.process_key("j", false, false);
    STUDIO_ASSERT(vt2.action == core::VimActionKind::MoveDown && vt2.repeat_count == 3,
                  "vim 3j failed");
  }

  // 7. Obsidian DotMatrixRenderer + IconAtlas + Application headless check
  {
    theme::DotMatrixRenderer dots;
    dots.state().set_viewport(320, 180, 22);
    dots.state().set_cursor_position(160.0, 90.0, true);
    dots.state().trigger_wavefront(160.0, 90.0, 1.0);
    dots.state().step(0.05);

    std::vector<std::uint8_t> rgba;
    dots.render_rgba_buffer(rgba, 320, 180);
    STUDIO_ASSERT(rgba.size() == 320U * 180U * 4U, "RGBA buffer size mismatch");
    // Background pixel at (0,0) must be pure obsidian black (#000000).
    STUDIO_ASSERT(rgba[0] == 0 && rgba[1] == 0 && rgba[2] == 0 && rgba[3] == 255,
                  "background pixel not obsidian #000000");

    theme::IconAtlas icons;
    STUDIO_ASSERT(icons.icon_id_for_filename("Engine.cpp") == "cpp", "cpp icon mapping failed");
    STUDIO_ASSERT(icons.icon_id_for_filename("CMakeLists.txt") == "cmake", "cmake icon failed");

    core::Application app(core::LaunchOptions{true, true, false, ""});
    const auto rep = app.run_headless_check();
    STUDIO_ASSERT(rep.ok && rep.version == "1.0.0", "Application headless check failed");
  }

  std::filesystem::remove_all(temp_root, ec);
  return true;
}

}  // namespace hhr::studio::tests
