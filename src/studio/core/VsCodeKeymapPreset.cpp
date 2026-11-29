#include "hhr/studio/core/VsCodeKeymapPreset.hpp"

namespace hhr::studio::core {

void VsCodeKeymapPreset::apply(KeymapRegistry& registry) {
  registry.clear();
  registry.set_active_preset_name("vscode");

  registry.bind_string("ide.search_everywhere", "Ctrl+P", "global");
  registry.bind_string("ide.command_palette", "Ctrl+Shift+P", "global");
  registry.bind_string("ide.settings", "Ctrl+Comma", "global");
  registry.bind_string("ide.find_in_files", "Ctrl+Shift+F", "global");
  registry.bind_string("ide.replace_in_files", "Ctrl+Shift+H", "global");
  registry.bind_string("file.save", "Ctrl+S", "editor");
  registry.bind_string("editor.find", "Ctrl+F", "editor");
  registry.bind_string("editor.replace", "Ctrl+H", "editor");
  registry.bind_string("editor.duplicate_line", "Shift+Alt+Down", "editor");
  registry.bind_string("editor.delete_line", "Ctrl+Shift+K", "editor");
  registry.bind_string("editor.autocomplete", "Ctrl+Space", "editor");
  registry.bind_string("editor.show_intentions", "Ctrl+Period", "editor");
  registry.bind_string("editor.inline_agent", "Ctrl+I", "editor");
  registry.bind_string("editor.go_to_definition", "F12", "editor");
  registry.bind_string("refactor.rename", "F2", "editor");
  registry.bind_string("build.project", "Ctrl+Shift+B", "global");
  registry.bind_string("run.active_config", "Ctrl+F5", "global");
  registry.bind_string("debug.active_config", "F5", "global");
  registry.bind_string("debug.step_over", "F10", "debugger");
  registry.bind_string("debug.step_into", "F11", "debugger");
  registry.bind_string("debug.resume", "F5", "debugger");
  registry.bind_string("tool.project_tree", "Ctrl+Shift+E", "global");
  registry.bind_string("tool.git", "Ctrl+Shift+G", "global");
  registry.bind_string("tool.problems", "Ctrl+Shift+M", "global");
  registry.bind_string("tool.terminal", "Ctrl+Grave", "global");
  registry.bind_string("tool.commander", "Ctrl+Shift+A", "global");
}

}  // namespace hhr::studio::core
