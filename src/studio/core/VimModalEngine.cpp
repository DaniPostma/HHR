#include "hhr/studio/core/VimModalEngine.hpp"

#include <cctype>

namespace hhr::studio::core {

void VimModalEngine::set_enabled(bool enabled) noexcept {
  enabled_ = enabled;
  if (!enabled_) {
    reset();
  }
}

std::string VimModalEngine::mode_label() const {
  if (!enabled_) {
    return "STD";
  }
  switch (mode_) {
    case VimMode::Normal:
      return "NORMAL";
    case VimMode::Insert:
      return "INSERT";
    case VimMode::Visual:
      return "VISUAL";
    case VimMode::VisualLine:
      return "V-LINE";
    case VimMode::CommandLine:
      return "CMD";
  }
  return "NORMAL";
}

void VimModalEngine::reset() {
  mode_ = VimMode::Normal;
  pending_count_ = 0;
  pending_operator_ = 0;
  command_buffer_.clear();
}

VimTransition VimModalEngine::process_key(const std::string& key_name,
                                          bool ctrl_down,
                                          bool shift_down) {
  VimTransition result;
  if (!enabled_) {
    result.action = VimActionKind::PassThroughInsert;
    return result;
  }

  if (key_name == "Escape") {
    const bool changed = mode_ != VimMode::Normal;
    reset();
    result.mode_changed = changed;
    return result;
  }

  if (mode_ == VimMode::Insert) {
    result.action = VimActionKind::PassThroughInsert;
    return result;
  }

  if (mode_ == VimMode::CommandLine) {
    if (key_name == "Return" || key_name == "Enter") {
      result.action = VimActionKind::ExecuteExCommand;
      result.ex_command = command_buffer_;
      mode_ = VimMode::Normal;
      command_buffer_.clear();
      result.mode_changed = true;
      return result;
    }
    if (key_name == "BackSpace") {
      if (command_buffer_.empty()) {
        mode_ = VimMode::Normal;
        result.mode_changed = true;
      } else {
        command_buffer_.pop_back();
      }
      return result;
    }
    if (key_name.size() == 1) {
      command_buffer_.push_back(key_name[0]);
    }
    return result;
  }

  if (ctrl_down && (key_name == "r" || key_name == "R")) {
    result.action = VimActionKind::Redo;
    result.repeat_count = pending_count_ > 0 ? pending_count_ : 1;
    pending_count_ = 0;
    pending_operator_ = 0;
    return result;
  }

  if (key_name.size() == 1 && std::isdigit(static_cast<unsigned char>(key_name[0]))) {
    const int d = key_name[0] - '0';
    if (d == 0 && pending_count_ == 0) {
      pending_operator_ = 0;
      result.action = VimActionKind::MoveLineStart;
      return result;
    }
    pending_count_ = pending_count_ * 10 + d;
    if (pending_count_ > 9999) {
      pending_count_ = 9999;
    }
    return result;
  }

  const int count = pending_count_ > 0 ? pending_count_ : 1;

  if (pending_operator_ == 'd' && key_name == "d") {
    pending_count_ = 0;
    pending_operator_ = 0;
    result.action = VimActionKind::DeleteLine;
    result.repeat_count = count;
    return result;
  }
  if (pending_operator_ == 'y' && key_name == "y") {
    pending_count_ = 0;
    pending_operator_ = 0;
    result.action = VimActionKind::YankLine;
    result.repeat_count = count;
    return result;
  }
  if (pending_operator_ == 'g' && key_name == "g") {
    pending_count_ = 0;
    pending_operator_ = 0;
    result.action = VimActionKind::MoveFileStart;
    return result;
  }

  pending_count_ = 0;
  pending_operator_ = 0;

  if (key_name == "d" || key_name == "y" || key_name == "g") {
    pending_count_ = count;
    pending_operator_ = key_name[0];
    return result;
  }

  if (key_name == ":") {
    mode_ = VimMode::CommandLine;
    command_buffer_.clear();
    result.mode_changed = true;
    return result;
  }
  if (key_name == "/") {
    result.action = VimActionKind::SearchPrompt;
    return result;
  }
  if (key_name == "i") {
    mode_ = VimMode::Insert;
    result.action = VimActionKind::EnterInsertBefore;
    result.mode_changed = true;
    return result;
  }
  if (key_name == "a") {
    mode_ = VimMode::Insert;
    result.action = VimActionKind::EnterInsertAfter;
    result.mode_changed = true;
    return result;
  }
  if (key_name == "o") {
    mode_ = VimMode::Insert;
    result.action = VimActionKind::EnterInsertNewLineBelow;
    result.mode_changed = true;
    return result;
  }
  if (key_name == "v" && !shift_down) {
    mode_ = (mode_ == VimMode::Visual) ? VimMode::Normal : VimMode::Visual;
    result.action = VimActionKind::EnterVisual;
    result.mode_changed = true;
    return result;
  }
  if (key_name == "V" || (key_name == "v" && shift_down)) {
    mode_ = (mode_ == VimMode::VisualLine) ? VimMode::Normal : VimMode::VisualLine;
    result.action = VimActionKind::EnterVisualLine;
    result.mode_changed = true;
    return result;
  }

  result.repeat_count = count;
  if (key_name == "h" || key_name == "Left") result.action = VimActionKind::MoveLeft;
  else if (key_name == "l" || key_name == "Right") result.action = VimActionKind::MoveRight;
  else if (key_name == "k" || key_name == "Up") result.action = VimActionKind::MoveUp;
  else if (key_name == "j" || key_name == "Down") result.action = VimActionKind::MoveDown;
  else if (key_name == "w") result.action = VimActionKind::MoveWordForward;
  else if (key_name == "b") result.action = VimActionKind::MoveWordBackward;
  else if (key_name == "$") result.action = VimActionKind::MoveLineEnd;
  else if (key_name == "G") result.action = VimActionKind::MoveFileEnd;
  else if (key_name == "p") result.action = VimActionKind::PasteAfter;
  else if (key_name == "u") result.action = VimActionKind::Undo;

  return result;
}

}  // namespace hhr::studio::core
