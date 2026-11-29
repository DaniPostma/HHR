#include "test_suites.hpp"

#include "hhr/studio/agent/CommanderAgent.hpp"
#include "hhr/studio/agent/ContextPacker.hpp"
#include "hhr/studio/agent/LlmHttpClient.hpp"
#include "hhr/studio/assets/ProceduralAssetStudio.hpp"
#include "hhr/studio/core/CommandRegistry.hpp"
#include "hhr/studio/core/ConfigStore.hpp"
#include "hhr/studio/crash/CrashReportParser.hpp"
#include "hhr/studio/intentions/IntentionActionRegistry.hpp"
#include "hhr/studio/lsp/SymbolIndex.hpp"
#include "hhr/studio/preview/LiveCanvasPreview.hpp"
#include "hhr/studio/profiler/SystemMetricsSampler.hpp"
#include "hhr/studio/tools/HttpScratchpadParser.hpp"
#include "hhr/studio/tools/RegexTesterEngine.hpp"
#include "hhr/studio/tools/SqliteBrowserEngine.hpp"
#include "hhr/studio/ui/dialogs/SearchEverywhereModal.hpp"
#include "hhr/studio/ui/dialogs/SettingsDialog.hpp"
#include "hhr/studio/ui/panels/CommanderPanel.hpp"
#include "hhr/studio/ui/panels/DatabaseAndCrashPanel.hpp"
#include "hhr/studio/ui/panels/ProfilerPanel.hpp"

namespace hhr::studio::tests {

bool run_agent_tools_ui_suite() {
  // 1. ContextPacker & CommanderAgent DAG decomposition
  agent::ContextPacker packer(8000);
  auto ctx = packer.pack("src/main.cpp", "int main() {\n  return 0;\n}\n", 2, {}, "+return 0;");
  STUDIO_ASSERT(ctx.snippets.size() == 1 && ctx.total_estimated_tokens > 0,
                "ContextPacker failed");

  agent::CommanderAgent commander;
  auto dag = commander.decompose_goal("Add SIMD vector pass", "/tmp/proj");
  STUDIO_ASSERT(dag.size() == 3 && !commander.all_finished(), "Commander DAG failed");
  STUDIO_ASSERT(commander.update_task_state("task-implement", agent::WorkerState::Completed, 1.0, "Done"),
                "Commander task update failed");

  agent::LlmHttpClient http;
  STUDIO_ASSERT(http.has_libcurl(), "Expected libcurl.so.4 available via dlopen");

  // 2. IntentionActionRegistry
  intentions::IntentionActionRegistry ints;
  auto actions = ints.available_for({"main.cpp", 10, "std::string name;", "name", ""});
  STUDIO_ASSERT(actions.size() >= 3, "IntentionActionRegistry missing expected quick fixes");

  // 3. Real /proc profiler sampler
  profiler::SystemMetricsSampler sampler;
  auto s1 = sampler.sample_now(42.5);
  STUDIO_ASSERT(s1.ram_total_kb > 0 && s1.process_rss_kb > 0, "/proc metrics sampler failed");

  // 4. CrashReportParser
  const auto crash = crash::CrashReportParser::parse(
      "ERROR: AddressSanitizer: heap-use-after-free\n"
      "    #0 0x4012a0 in renderFrame src/engine.cpp:88\n");
  STUDIO_ASSERT(!crash.signal_or_sanitizer.empty() && crash.frames.size() == 1 &&
                    crash.frames[0].line == 88,
                "CrashReportParser ASan trace parse failed");

  // 5. Real SQLite3 in-memory database test via dlopen("libsqlite3.so.0")
  tools::SqliteBrowserEngine sql;
  STUDIO_ASSERT(sql.is_driver_available(), "libsqlite3.so.0 driver missing");
  STUDIO_ASSERT(sql.open_database(":memory:"), "sqlite3_open :memory: failed");
  auto r_create = sql.execute_sql("CREATE TABLE agents(id INT, name TEXT);");
  STUDIO_ASSERT(r_create.ok, "CREATE TABLE failed");
  STUDIO_ASSERT(sql.execute_sql("INSERT INTO agents VALUES(1, 'Commander');").ok, "INSERT failed");
  auto tables = sql.list_tables();
  STUDIO_ASSERT(tables.size() == 1 && tables[0] == "agents", "SQLite list_tables failed");
  auto r_sel = sql.execute_sql("SELECT name FROM agents;");
  STUDIO_ASSERT(r_sel.ok && r_sel.rows.size() == 1 && r_sel.rows[0][0] == "Commander",
                "SQLite SELECT mismatch");

  // 6. HTTP scratchpad, Regex, HexDump, Assets, Preview, Modals
  const auto http_reqs = tools::HttpScratchpadParser::parse(
      "### Health\nGET https://localhost:8080/health\nAccept: application/json\n\n");
  STUDIO_ASSERT(http_reqs.size() == 1 && http_reqs[0].spec.method == "GET",
                "HTTP scratchpad parse failed");

  const auto rx_hits = tools::RegexTesterEngine::evaluate(R"(0x[0-9a-f]+)", "addr=0x40ff end");
  STUDIO_ASSERT(rx_hits.size() == 1 && rx_hits[0].text == "0x40ff", "RegexTesterEngine failed");

  const auto svg = assets::ProceduralAssetStudio::generate_vector_svg("HS", "#3B82F6");
  STUDIO_ASSERT(svg.find("<svg") != std::string::npos, "Asset SVG generation failed");

  preview::LiveCanvasPreview prev;
  prev.set_document_html("<div>Preview Node</div>");
  STUDIO_ASSERT(prev.render_host_frame().find("Preview Node") != std::string::npos,
                "LiveCanvasPreview frame failed");

  core::CommandRegistry reg;
  reg.register_command({"build.project", "Build Project", "Build", "", "build", "Ctrl+F9", true,
                        nullptr, [](const core::CommandContext&) { return core::CommandResult{true, true, ""}; }});
  lsp::SymbolIndex sym;
  sym.index_file("main.cpp", "class StudioApp {};\n");

  ui::dialogs::SearchEverywhereModal search;
  search.set_open(true);
  search.set_query("Studio", reg, sym, {"src/studio/main.cpp"});
  STUDIO_ASSERT(!search.results().empty() && search.render_html().find("StudioApp") != std::string::npos,
                "SearchEverywhereModal failed");

  core::ConfigStore cfg;
  ui::dialogs::SettingsDialog settings;
  STUDIO_ASSERT(settings.render_html(cfg).find("ui.theme") != std::string::npos,
                "SettingsDialog missing ui.theme");
  STUDIO_ASSERT(ui::dialogs::SettingsDialog::render_about_dialog_html().find("1.0.0") != std::string::npos,
                "About dialog missing v1.0.0");

  return true;
}

}  // namespace hhr::studio::tests
