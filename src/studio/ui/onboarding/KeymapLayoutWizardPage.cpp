#include "hhr/studio/ui/onboarding/KeymapLayoutWizardPage.hpp"

#include <algorithm>
#include <sstream>

namespace hhr::studio::ui::onboarding {

void KeymapLayoutWizardPage::set_preferences(OnboardingEnvironmentPrefs prefs) {
  prefs.editor_font_size = std::clamp(prefs.editor_font_size, 10, 24);
  prefs.tab_size = std::clamp(prefs.tab_size, 2, 8);
  prefs_ = std::move(prefs);
}

void KeymapLayoutWizardPage::apply_to(core::ConfigStore& config) const {
  config.set_string("keymap.preset", prefs_.keymap_preset);
  config.set_string("ui.density", prefs_.density);
  config.set_bool("editor.vim_mode", prefs_.vim_mode);
  config.set_string("editor.font.family", prefs_.editor_font);
  config.set_int("editor.font.size", prefs_.editor_font_size);
  config.set_int("editor.tab_size", prefs_.tab_size);
  config.set_bool("onboarding.completed", true);
}

std::string KeymapLayoutWizardPage::render_html() const {
  std::ostringstream oss;
  oss << "<section class=\"island\" style=\"padding:20px;background:#0B0D10;border:1px solid #1C2128;\">"
      << "<h2 style=\"font-size:16px;color:#FFFFFF;margin-bottom:10px;\">Stage 3 · Keymap, Layout & Typography</h2>"
      << "<div style=\"font-size:12px;color:#94A3B8;\">"
      << "Keymap: <strong style=\"color:#F0F3F7;\">" << prefs_.keymap_preset << "</strong> · "
      << "Density: <strong style=\"color:#F0F3F7;\">" << prefs_.density << "</strong> · "
      << "Vim: <strong style=\"color:#F0F3F7;\">" << (prefs_.vim_mode ? "Enabled" : "Off") << "</strong> · "
      << "Font: <strong style=\"color:#F0F3F7;\">" << prefs_.editor_font << " " << prefs_.editor_font_size << "px</strong>"
      << "</div></section>";
  return oss.str();
}

}  // namespace hhr::studio::ui::onboarding
