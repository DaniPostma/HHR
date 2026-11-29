#pragma once

#include "hhr/studio/core/ShortcutChord.hpp"

#include <chrono>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace hhr::studio::core {

struct KeyBinding {
  std::string command_id;
  ShortcutChord chord;
  std::string when_context = "global";
};

enum class KeyFeedStatus {
  NoMatch,
  PrefixPending,
  Matched
};

struct KeyFeedResult {
  KeyFeedStatus status = KeyFeedStatus::NoMatch;
  std::string command_id;
};

class KeymapRegistry {
 public:
  KeymapRegistry() = default;

  void bind(const std::string& command_id,
            const ShortcutChord& chord,
            const std::string& when_context = "global");
  bool bind_string(const std::string& command_id,
                   const std::string& chord_text,
                   const std::string& when_context = "global");
  void unbind_command(const std::string& command_id);
  void clear();

  [[nodiscard]] std::optional<ShortcutChord> primary_shortcut(const std::string& command_id) const;
  [[nodiscard]] std::vector<KeyBinding> list_bindings() const;
  [[nodiscard]] std::vector<KeyBinding> conflicts_for(const ShortcutChord& chord,
                                                      const std::string& when_context = "global") const;

  KeyFeedResult feed_keystroke(const KeyStroke& stroke, const std::string& active_context = "global");
  void reset_chord_state();
  void set_active_preset_name(std::string name);
  [[nodiscard]] std::string active_preset_name() const;

 private:
  mutable std::mutex mutex_;
  std::string preset_name_ = "intellij";
  std::vector<KeyBinding> bindings_;
  std::vector<KeyStroke> pending_strokes_;
  std::chrono::steady_clock::time_point last_shift_release_{};
  bool has_last_shift_release_ = false;
};

}  // namespace hhr::studio::core
