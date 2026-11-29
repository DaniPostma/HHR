#include "hhr/studio/core/KeymapRegistry.hpp"

#include <algorithm>

namespace hhr::studio::core {

void KeymapRegistry::bind(const std::string& command_id,
                          const ShortcutChord& chord,
                          const std::string& when_context) {
  if (command_id.empty() || chord.empty()) {
    return;
  }
  std::lock_guard<std::mutex> lock(mutex_);
  bindings_.push_back(KeyBinding{command_id, chord, when_context});
}

bool KeymapRegistry::bind_string(const std::string& command_id,
                                 const std::string& chord_text,
                                 const std::string& when_context) {
  auto parsed = ShortcutChord::parse(chord_text);
  if (!parsed.has_value()) {
    return false;
  }
  bind(command_id, *parsed, when_context);
  return true;
}

void KeymapRegistry::unbind_command(const std::string& command_id) {
  std::lock_guard<std::mutex> lock(mutex_);
  bindings_.erase(std::remove_if(bindings_.begin(), bindings_.end(),
                                 [&](const KeyBinding& b) { return b.command_id == command_id; }),
                  bindings_.end());
}

void KeymapRegistry::clear() {
  std::lock_guard<std::mutex> lock(mutex_);
  bindings_.clear();
  pending_strokes_.clear();
  has_last_shift_release_ = false;
}

std::optional<ShortcutChord> KeymapRegistry::primary_shortcut(const std::string& command_id) const {
  std::lock_guard<std::mutex> lock(mutex_);
  for (const auto& binding : bindings_) {
    if (binding.command_id == command_id) {
      return binding.chord;
    }
  }
  return std::nullopt;
}

std::vector<KeyBinding> KeymapRegistry::list_bindings() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return bindings_;
}

std::vector<KeyBinding> KeymapRegistry::conflicts_for(const ShortcutChord& chord,
                                                      const std::string& when_context) const {
  std::lock_guard<std::mutex> lock(mutex_);
  std::vector<KeyBinding> out;
  for (const auto& b : bindings_) {
    if (b.chord == chord && (b.when_context == "global" || when_context == "global" ||
                             b.when_context == when_context)) {
      out.push_back(b);
    }
  }
  return out;
}

KeyFeedResult KeymapRegistry::feed_keystroke(const KeyStroke& stroke,
                                             const std::string& active_context) {
  std::lock_guard<std::mutex> lock(mutex_);

  auto context_matches = [&](const std::string& when) {
    return when == "global" || when == active_context;
  };

  // Detect double-tap Shift within 320ms for IntelliJ Search Everywhere (`Shift+Shift`).
  if (stroke.key == "Shift" && stroke.mods == KeyMod::None) {
    const auto now = std::chrono::steady_clock::now();
    if (has_last_shift_release_ &&
        std::chrono::duration_cast<std::chrono::milliseconds>(now - last_shift_release_).count() <= 320) {
      has_last_shift_release_ = false;
      for (const auto& b : bindings_) {
        if (b.chord.double_tap_modifier && context_matches(b.when_context)) {
          pending_strokes_.clear();
          return KeyFeedResult{KeyFeedStatus::Matched, b.command_id};
        }
      }
    } else {
      last_shift_release_ = now;
      has_last_shift_release_ = true;
    }
  } else {
    has_last_shift_release_ = false;
  }

  pending_strokes_.push_back(stroke);

  bool any_prefix = false;
  for (const auto& b : bindings_) {
    if (b.chord.double_tap_modifier || !context_matches(b.when_context)) {
      continue;
    }
    const auto& seq = b.chord.strokes;
    if (pending_strokes_.size() > seq.size()) {
      continue;
    }
    bool prefix_ok = true;
    for (std::size_t i = 0; i < pending_strokes_.size(); ++i) {
      if (!(pending_strokes_[i] == seq[i])) {
        prefix_ok = false;
        break;
      }
    }
    if (!prefix_ok) {
      continue;
    }
    if (pending_strokes_.size() == seq.size()) {
      pending_strokes_.clear();
      return KeyFeedResult{KeyFeedStatus::Matched, b.command_id};
    }
    any_prefix = true;
  }

  if (any_prefix) {
    return KeyFeedResult{KeyFeedStatus::PrefixPending, {}};
  }

  // Retry cleanly with the single new stroke in case the previous pending prefix timed out or diverged.
  if (pending_strokes_.size() > 1) {
    pending_strokes_.clear();
    pending_strokes_.push_back(stroke);
    for (const auto& b : bindings_) {
      if (b.chord.double_tap_modifier || !context_matches(b.when_context)) {
        continue;
      }
      if (b.chord.strokes.size() == 1 && b.chord.strokes[0] == stroke) {
        pending_strokes_.clear();
        return KeyFeedResult{KeyFeedStatus::Matched, b.command_id};
      }
      if (b.chord.strokes.size() > 1 && b.chord.strokes[0] == stroke) {
        return KeyFeedResult{KeyFeedStatus::PrefixPending, {}};
      }
    }
  }

  pending_strokes_.clear();
  return KeyFeedResult{KeyFeedStatus::NoMatch, {}};
}

void KeymapRegistry::reset_chord_state() {
  std::lock_guard<std::mutex> lock(mutex_);
  pending_strokes_.clear();
  has_last_shift_release_ = false;
}

void KeymapRegistry::set_active_preset_name(std::string name) {
  std::lock_guard<std::mutex> lock(mutex_);
  preset_name_ = std::move(name);
}

std::string KeymapRegistry::active_preset_name() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return preset_name_;
}

}  // namespace hhr::studio::core
