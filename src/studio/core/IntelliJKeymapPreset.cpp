#include "hhr/studio/core/IntelliJKeymapPreset.hpp"

namespace hhr::studio::core {

void IntelliJKeymapPreset::apply(KeymapRegistry& registry) {
  registry.clear();
  registry.set_active_preset_name("intellij");

  registry.bind_string("ide.search_everywhere", "Shift+Shift", "global");
  registry.bind_string("ide.command_palette", "Ctrl+Shift+A", "global");
  registry.bind_string("ide.settings", "Ctrl+Alt+S", "global");
  registry.bind_string("ide.find_in_files", "Ctrl+Shift+F", "global");
  registry.bind_string("ide.replace_in_files", "Ctrl+Shift+R", "global");
  registry.bind_string("file.save", "Ctrl+S", "editor");
  registry.bind_string("file.save_all", "Ctrl+Alt+S", "editor");
  registry.bind_string("editor.find", "Ctrl+F", "editor");
  registry.bind_string("editor.replace", "Ctrl+R", "editor");
  registry.bind_string("editor.duplicate_line", "Ctrl+D", "editor");
  registry.bind_string("editor.delete_line", "Ctrl+Y", "editor");
  registry.bind_string("editor.autocomplete", "Ctrl+Space", "editor");
  registry.bind_string("editor.show_intentions", "Alt+Enter", "editor");
  registry.bind_string("editor.inline_agent", "Ctrl+I", "editor");
  registry.bind_string("editor.go_to_definition", "Ctrl+B", "editor");
  registry.bind_string("refactor.rename", "Shift+F6", "editor");
  registry.bind_string("refactor.extract_method", "Ctrl+Alt+M", "editor");
  registry.bind_string("build.project", "Ctrl+F9", "global");
  registry.bind_string("run.active_config", "Shift+F10", "global");
  registry.bind_string("debug.active_config", "Shift+F9", "global");
  registry.bind_string("debug.step_over", "F8", "debugger");
  registry.bind_string("debug.step_into", "F7", "debugger");
  registry.bind_string("debug.resume", "F9", "debugger");
  registry.bind_string("tool.project_tree", "Alt+1", "global");
  registry.bind_string("tool.bookmarks", "Alt+2", "global");
  registry.bind_string("tool.find_usages", "Alt+3", "global");
  registry.bind_string("tool.run_console", "Alt+4", "global");
  registry.bind_string("tool.debug", "Alt+5", "global");
  registry.bind_string("tool.problems", "Alt+6", "global");
  registry.bind_string("tool.structure", "Alt+7", "global");
  registry.bind_string("tool.git", "Alt+9", "global");
  registry.bind_string("tool.terminal", "Alt+F12", "global");
  registry.bind_string("tool.commander", "Alt+0", "global");
}

}  // namespace hhr::studio::core
