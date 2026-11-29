#include "hhr/studio/core/ShortcutChord.hpp"

#include <algorithm>
#include <cctype>
#include <sstream>

namespace hhr::studio::core {

namespace {

std::string trim_copy(const std::string& in) {
  const auto a = in.find_first_not_of(" \t\r\n");
  if (a == std::string::npos) {
    return {};
  }
  const auto b = in.find_last_not_of(" \t\r\n");
  return in.substr(a, b - a + 1);
}

std::string canonical_key(const std::string& raw) {
  std::string lower = raw;
  for (char& ch : lower) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  if (lower == "esc" || lower == "escape") return "Escape";
  if (lower == "ret" || lower == "return" || lower == "enter") return "Enter";
  if (lower == "spc" || lower == "space") return "Space";
  if (lower == "bs" || lower == "backspace") return "BackSpace";
  if (lower == "del" || lower == "delete") return "Delete";
  if (lower == "tab") return "Tab";
  if (lower == "shift") return "Shift";
  if (lower == "ctrl" || lower == "control") return "Ctrl";
  if (lower == "alt" || lower == "meta") return "Alt";
  if (lower.size() == 1) {
    return std::string(1, static_cast<char>(std::toupper(static_cast<unsigned char>(lower[0]))));
  }
  if (lower.size() >= 2 && lower[0] == 'f' && std::isdigit(static_cast<unsigned char>(lower[1]))) {
    return "F" + lower.substr(1);
  }
  lower[0] = static_cast<char>(std::toupper(static_cast<unsigned char>(lower[0])));
  return lower;
}

}  // namespace

bool KeyStroke::operator==(const KeyStroke& other) const noexcept {
  return mods == other.mods && key == other.key;
}

std::string KeyStroke::to_string() const {
  std::string out;
  if (has_mod(mods, KeyMod::Ctrl)) out += "Ctrl+";
  if (has_mod(mods, KeyMod::Alt)) out += "Alt+";
  if (has_mod(mods, KeyMod::Shift)) out += "Shift+";
  if (has_mod(mods, KeyMod::Super)) out += "Super+";
  out += key;
  return out;
}

std::optional<KeyStroke> KeyStroke::parse(const std::string& text) {
  const std::string cleaned = trim_copy(text);
  if (cleaned.empty()) {
    return std::nullopt;
  }

  KeyStroke stroke;
  std::stringstream ss(cleaned);
  std::string token;
  std::vector<std::string> parts;
  while (std::getline(ss, token, '+')) {
    const std::string t = trim_copy(token);
    if (!t.empty()) {
      parts.push_back(t);
    }
  }
  if (parts.empty()) {
    return std::nullopt;
  }

  for (std::size_t i = 0; i + 1 < parts.size(); ++i) {
    std::string mod = parts[i];
    for (char& ch : mod) {
      ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    if (mod == "ctrl" || mod == "control") {
      stroke.mods = stroke.mods | KeyMod::Ctrl;
    } else if (mod == "shift") {
      stroke.mods = stroke.mods | KeyMod::Shift;
    } else if (mod == "alt" || mod == "meta" || mod == "opt") {
      stroke.mods = stroke.mods | KeyMod::Alt;
    } else if (mod == "super" || mod == "cmd" || mod == "win") {
      stroke.mods = stroke.mods | KeyMod::Super;
    } else {
      return std::nullopt;
    }
  }

  stroke.key = canonical_key(parts.back());
  if (stroke.key.empty()) {
    return std::nullopt;
  }
  return stroke;
}

bool ShortcutChord::operator==(const ShortcutChord& other) const noexcept {
  return double_tap_modifier == other.double_tap_modifier && strokes == other.strokes;
}

std::string ShortcutChord::to_string() const {
  if (double_tap_modifier && strokes.size() == 2 && strokes[0].key == "Shift" &&
      strokes[1].key == "Shift") {
    return "Shift+Shift";
  }
  std::string out;
  for (std::size_t i = 0; i < strokes.size(); ++i) {
    if (i > 0) {
      out.push_back(' ');
    }
    out += strokes[i].to_string();
  }
  return out;
}

std::optional<ShortcutChord> ShortcutChord::parse(const std::string& text) {
  const std::string cleaned = trim_copy(text);
  if (cleaned.empty()) {
    return std::nullopt;
  }

  std::string lower = cleaned;
  for (char& ch : lower) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  if (lower == "shift+shift") {
    ShortcutChord chord;
    chord.double_tap_modifier = true;
    chord.strokes.push_back(KeyStroke{"Shift", KeyMod::None});
    chord.strokes.push_back(KeyStroke{"Shift", KeyMod::None});
    return chord;
  }

  ShortcutChord chord;
  std::stringstream ss(cleaned);
  std::string seg;
  while (ss >> seg) {
    auto stroke = KeyStroke::parse(seg);
    if (!stroke.has_value()) {
      return std::nullopt;
    }
    chord.strokes.push_back(std::move(*stroke));
  }
  return chord.strokes.empty() ? std::nullopt : std::optional<ShortcutChord>(std::move(chord));
}

}  // namespace hhr::studio::core
