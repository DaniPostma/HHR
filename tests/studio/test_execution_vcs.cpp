#include "test_suites.hpp"

#include "hhr/studio/execution/BuildManager.hpp"
#include "hhr/studio/execution/CMakeParser.hpp"
#include "hhr/studio/execution/GdbMiDriver.hpp"
#include "hhr/studio/execution/PtySession.hpp"
#include "hhr/studio/execution/Vt100Parser.hpp"
#include "hhr/studio/ui/panels/BookmarksPanel.hpp"
#include "hhr/studio/ui/panels/BuildOutputPanel.hpp"
#include "hhr/studio/ui/panels/CommitPanel.hpp"
#include "hhr/studio/ui/panels/DebugCallStackPanel.hpp"
#include "hhr/studio/ui/panels/DebugVariablesPanel.hpp"
#include "hhr/studio/ui/panels/FindUsagesPanel.hpp"
#include "hhr/studio/ui/panels/GitLogPanel.hpp"
#include "hhr/studio/ui/panels/ProblemsPanel.hpp"
#include "hhr/studio/ui/panels/ProjectTreePanel.hpp"
#include "hhr/studio/ui/panels/StructureOutlinePanel.hpp"
#include "hhr/studio/ui/panels/TerminalPanel.hpp"
#include "hhr/studio/vcs/GitRepository.hpp"

#include <chrono>
#include <filesystem>
#include <fstream>
#include <thread>

namespace hhr::studio::tests {

namespace {

std::string find_git_repo_root() {
  std::error_code ec;
  auto cur = std::filesystem::current_path(ec);
  while (!ec && !cur.empty()) {
    if (std::filesystem::exists(cur / ".git", ec)) {
      return cur.string();
    }
    const auto parent = cur.parent_path();
    if (parent == cur) {
      break;
    }
    cur = parent;
  }
  return std::filesystem::current_path(ec).string();
}

}  // namespace

bool run_execution_vcs_suite() {
  // 1. CMakeParser & compiler diagnostic parsing
  const auto targets = execution::CMakeParser::parse_cmake_lists(
      "add_library(hhr_core STATIC core.cpp)\nadd_executable(hhr-studio main.cpp)\n");
  STUDIO_ASSERT(targets.size() == 2 && targets[1].name == "hhr-studio", "CMake target parse failed");

  const auto diags = execution::CMakeParser::parse_compiler_output(
      "src/main.cpp:42:10: error: expected ';' before return\nsrc/util.cpp:9:2: warning: unused\n");
  STUDIO_ASSERT(diags.size() == 2 && diags[0].line == 42, "Compiler diagnostic parse failed");

  // 2. BuildManager real process execution
  execution::BuildManager bm;
  const auto out = bm.run_sync(".", "echo studio-build-ok");
  STUDIO_ASSERT(out.succeeded && out.raw_output.find("studio-build-ok") != std::string::npos,
                "BuildManager sync command failed");

  // 3. Vt100Parser & real POSIX forkpty() PTY shell
  execution::Vt100Parser vt(80, 24);
  vt.feed("hello\x1b[32m world\x1b[0m\nline2");
  STUDIO_ASSERT(vt.text_snapshot().find("hello world") != std::string::npos,
                "VT100 ANSI strip/render failed");

  execution::PtySession pty;
  STUDIO_ASSERT(pty.start(".", "/bin/sh", 80, 24), "forkpty start failed");
  STUDIO_ASSERT(pty.write_input("echo HHR_PTY_READY && exit\n"), "PTY write failed");
  for (int i = 0; i < 20; ++i) {
    pty.poll_output(&vt);
    if (vt.text_snapshot().find("HHR_PTY_READY") != std::string::npos) {
      break;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(25));
  }
  STUDIO_ASSERT(vt.text_snapshot().find("HHR_PTY_READY") != std::string::npos,
                "POSIX PTY echo verification failed");
  pty.stop();

  // 4. GDB MI frame/variable parsers
  const auto mi = execution::GdbMiDriver::parse_mi_line("10^done,msg=\"ok\"");
  STUDIO_ASSERT(mi && mi->kind == '^' && mi->token == "10", "GDB MI record parse failed");
  const auto frames = execution::GdbMiDriver::parse_stack_frames(
      "stack=[frame={level=\"0\",addr=\"0x4010\",func=\"main\",file=\"main.cpp\",line=\"14\"}]");
  STUDIO_ASSERT(frames.size() == 1 && frames[0].func == "main", "GDB MI frame parse failed");

  // 5. GitRepository + Panels integration in /home/dxn1/mysite/tui
  const auto temp_dir = std::filesystem::temp_directory_path() / "hhr_studio_test_p4";
  std::error_code ec;
  std::filesystem::remove_all(temp_dir, ec);
  std::filesystem::create_directories(temp_dir, ec);
  std::ofstream sf(temp_dir / "Sample.cpp");
  sf << "int findMeTarget = 7;\n";
  sf.close();

  ui::panels::ProjectTreePanel tree;
  tree.load_directory(temp_dir.string(), 2);
  STUDIO_ASSERT(tree.total_nodes() == 1 && tree.visible_nodes().front().name == "Sample.cpp",
                "ProjectTreePanel scan failed");

  ui::panels::FindUsagesPanel finder;
  STUDIO_ASSERT(finder.search_directory(temp_dir.string(), "findMeTarget") == 1,
                "FindUsagesPanel search failed");

  ui::panels::ProblemsPanel probs;
  probs.set_from_sources(diags, {});
  STUDIO_ASSERT(probs.error_count() == 1 && probs.warning_count() == 1, "ProblemsPanel counts failed");

  ui::panels::BuildOutputPanel build_panel;
  build_panel.append_line("error: no matching function for std::vector<int>");
  const std::string build_html = build_panel.render_html();
  STUDIO_ASSERT(build_html.find("&lt;int&gt;") != std::string::npos && build_html.find("<int>") == std::string::npos,
                "BuildOutputPanel must escape compiler angle brackets");

  execution::CompilerDiagnostic xss_diag{"x\"bad.cpp", 1, 1, "error", "expected '<' & '>'"};
  ui::panels::ProblemsPanel xss_probs;
  xss_probs.set_from_sources({xss_diag}, {});
  const std::string probs_html = xss_probs.render_html();
  STUDIO_ASSERT(probs_html.find("&amp;") != std::string::npos &&
                    probs_html.find("x&quot;bad.cpp") != std::string::npos &&
                    probs_html.find("&#39;&lt;&#39;") != std::string::npos,
                "ProblemsPanel must escape ampersands, quotes, and angle brackets");

  ui::panels::BookmarksPanel bms;
  bms.toggle_bookmark("main.cpp", 10, "entry");
  STUDIO_ASSERT(bms.entries().size() == 1, "Bookmarks toggle failed");

  vcs::GitRepository git(find_git_repo_root());
  STUDIO_ASSERT(git.is_git_repo(), "GitRepository repo detection failed");
  ui::panels::GitLogPanel git_log;
  git_log.refresh(git, 5);
  STUDIO_ASSERT(!git_log.commits().empty(), "GitLogPanel failed to load commits");

  std::filesystem::remove_all(temp_dir, ec);
  return true;
}

}  // namespace hhr::studio::tests
