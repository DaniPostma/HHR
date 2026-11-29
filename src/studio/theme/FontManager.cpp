#include "hhr/studio/theme/FontManager.hpp"
#include "hhr/studio/theme/DesignTokens.hpp"

#include <algorithm>
#include <cstdio>
#include <sstream>
#include <unordered_set>

namespace hhr::studio::theme {

FontManager::FontManager() {
  ui_font_ = FontSpec{std::string(DesignTokens::ui_font_family), DesignTokens::ui_font_size_px, 400, true};
  editor_font_ =
      FontSpec{std::string(DesignTokens::mono_font_family), DesignTokens::mono_font_size_px, 400, true};
}

void FontManager::set_ui_font(const std::string& family, int size_px) {
  if (!family.empty()) {
    ui_font_.family = family;
  }
  ui_font_.size_px = std::clamp(size_px, 10, 24);
}

void FontManager::set_editor_font(const std::string& family, int size_px) {
  if (!family.empty()) {
    editor_font_.family = family;
  }
  editor_font_.size_px = std::clamp(size_px, 10, 28);
}

FontSpec FontManager::heading_font() const noexcept {
  return FontSpec{ui_font_.family, ui_font_.size_px + 2, 600, true};
}

FontSpec FontManager::caption_font() const noexcept {
  return FontSpec{ui_font_.family, std::max(10, ui_font_.size_px - 2), 400, true};
}

std::vector<std::string> FontManager::probe_installed_fonts() const {
  std::vector<std::string> families;
  std::unordered_set<std::string> seen;

  FILE* pipe = popen("fc-list : family 2>/dev/null", "r");
  if (!pipe) {
    return families;
  }
  char buf[512];
  while (std::fgets(buf, sizeof(buf), pipe) != nullptr) {
    std::stringstream ss(buf);
    std::string part;
    while (std::getline(ss, part, ',')) {
      const auto a = part.find_first_not_of(" \t\r\n");
      if (a == std::string::npos) {
        continue;
      }
      const auto b = part.find_last_not_of(" \t\r\n");
      const std::string clean = part.substr(a, b - a + 1);
      if (seen.insert(clean).second) {
        families.push_back(clean);
      }
    }
  }
  pclose(pipe);
  std::sort(families.begin(), families.end());
  return families;
}

bool FontManager::is_font_available(const std::string& family) const {
  const auto installed = probe_installed_fonts();
  return std::find(installed.begin(), installed.end(), family) != installed.end();
}

}  // namespace hhr::studio::theme
