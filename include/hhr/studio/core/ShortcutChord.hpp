#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace hhr::studio::core {

enum class KeyMod : std::uint8_t {
  None = 0,
  Ctrl = 1 << 0,
  Shift = 1 << 1,
  Alt = 1 << 2,
  Super = 1 << 3
};

[[nodiscard]] constexpr KeyMod operator|(KeyMod a, KeyMod b) noexcept {
  return static_cast<KeyMod>(static_cast<std::uint8_t>(a) | static_cast<std::uint8_t>(b));
}

[[nodiscard]] constexpr bool has_mod(KeyMod mask, KeyMod flag) noexcept {
  return (static_cast<std::uint8_t>(mask) & static_cast<std::uint8_t>(flag)) != 0;
}

struct KeyStroke {
  std::string key;
  KeyMod mods = KeyMod::None;

  bool operator==(const KeyStroke& other) const noexcept;
  [[nodiscard]] std::string to_string() const;
  [[nodiscard]] static std::optional<KeyStroke> parse(const std::string& text);
};

struct ShortcutChord {
  std::vector<KeyStroke> strokes;
  bool double_tap_modifier = false;

  bool operator==(const ShortcutChord& other) const noexcept;
  [[nodiscard]] bool empty() const noexcept { return strokes.empty(); }
  [[nodiscard]] std::string to_string() const;
  [[nodiscard]] static std::optional<ShortcutChord> parse(const std::string& text);
};

}  // namespace hhr::studio::core
