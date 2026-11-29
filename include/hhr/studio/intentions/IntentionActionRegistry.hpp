#pragma once

#include <functional>
#include <string>
#include <vector>

namespace hhr::studio::intentions {

struct IntentionContext {
  std::string file_path;
  int line = 1;
  std::string line_text;
  std::string symbol_under_cursor;
  std::string diagnostic_message;
};

struct IntentionAction {
  std::string id;
  std::string title;
  std::string category;  // "QuickFix" | "Refactor" | "AI"
  std::function<bool(const IntentionContext&)> is_applicable;
  std::function<std::string(const IntentionContext&)> preview_patch;
};

class IntentionActionRegistry {
 public:
  IntentionActionRegistry();

  void register_action(IntentionAction action);
  [[nodiscard]] std::vector<IntentionAction> available_for(const IntentionContext& ctx) const;

 private:
  void register_builtins();
  std::vector<IntentionAction> actions_;
};

}  // namespace hhr::studio::intentions
