#pragma once

#include <string>

namespace hhr::studio::core {

enum class VimMode {
  Normal,
  Insert,
  Visual,
  VisualLine,
  CommandLine
};

enum class VimActionKind {
  None,
  PassThroughInsert,
  MoveLeft,
  MoveRight,
  MoveUp,
  MoveDown,
  MoveWordForward,
  MoveWordBackward,
  MoveLineStart,
  MoveLineEnd,
  MoveFileStart,
  MoveFileEnd,
  DeleteLine,
  YankLine,
  PasteAfter,
  Undo,
  Redo,
  EnterInsertBefore,
  EnterInsertAfter,
  EnterInsertNewLineBelow,
  EnterVisual,
  EnterVisualLine,
  ExecuteExCommand,
  SearchPrompt
};

struct VimTransition {
  VimActionKind action = VimActionKind::None;
  int repeat_count = 1;
  std::string ex_command;
  bool mode_changed = false;
};

class VimModalEngine {
 public:
  void set_enabled(bool enabled) noexcept;
  [[nodiscard]] bool enabled() const noexcept { return enabled_; }

  [[nodiscard]] VimMode mode() const noexcept { return mode_; }
  [[nodiscard]] std::string mode_label() const;
  [[nodiscard]] std::string status_buffer() const { return command_buffer_; }

  VimTransition process_key(const std::string& key_name, bool ctrl_down, bool shift_down);
  void reset();

 private:
  bool enabled_ = false;
  VimMode mode_ = VimMode::Normal;
  int pending_count_ = 0;
  char pending_operator_ = 0;
  std::string command_buffer_;
};

}  // namespace hhr::studio::core
