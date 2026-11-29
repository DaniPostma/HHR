#include "hhr/studio/intentions/IntentionActionRegistry.hpp"

namespace hhr::studio::intentions {

IntentionActionRegistry::IntentionActionRegistry() {
  register_builtins();
}

void IntentionActionRegistry::register_builtins() {
  register_action(IntentionAction{
      "fix.missing_include",
      "Add missing standard C++ header include",
      "QuickFix",
      [](const IntentionContext& ctx) {
        return ctx.line_text.find("std::string") != std::string::npos ||
               ctx.diagnostic_message.find("unknown type") != std::string::npos;
      },
      [](const IntentionContext& ctx) {
        if (ctx.line_text.find("std::vector") != std::string::npos) return "#include <vector>\n";
        return "#include <string>\n";
      }});

  register_action(IntentionAction{
      "refactor.extract_function",
      "Extract selection into helper function",
      "Refactor",
      [](const IntentionContext& ctx) { return !ctx.line_text.empty(); },
      [](const IntentionContext& ctx) {
        return "void extracted_helper() {\n  " + ctx.line_text + "\n}\n";
      }});

  register_action(IntentionAction{
      "ai.explain_symbol",
      "Ask AI Commander to explain symbol or expression",
      "AI",
      [](const IntentionContext& ctx) { return !ctx.symbol_under_cursor.empty() || !ctx.line_text.empty(); },
      [](const IntentionContext& ctx) {
        return "// AI Explain request queued for: " +
               (ctx.symbol_under_cursor.empty() ? ctx.line_text : ctx.symbol_under_cursor);
      }});

  register_action(IntentionAction{
      "ai.generate_unit_test",
      "Generate unit test case via AI Swarm",
      "AI",
      [](const IntentionContext& ctx) { return !ctx.file_path.empty(); },
      [](const IntentionContext& ctx) {
        return "// Generated test stub for " + ctx.file_path + ":" + std::to_string(ctx.line);
      }});
}

void IntentionActionRegistry::register_action(IntentionAction action) {
  if (!action.id.empty()) {
    actions_.push_back(std::move(action));
  }
}

std::vector<IntentionAction> IntentionActionRegistry::available_for(
    const IntentionContext& ctx) const {
  std::vector<IntentionAction> out;
  for (const auto& a : actions_) {
    if (!a.is_applicable || a.is_applicable(ctx)) {
      out.push_back(a);
    }
  }
  return out;
}

}  // namespace hhr::studio::intentions
