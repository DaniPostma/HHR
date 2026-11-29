#pragma once

#include "hhr/studio/core/ConfigStore.hpp"

#include <string>

namespace hhr::studio::ui::onboarding {

struct OnboardingEnvironmentPrefs {
  std::string keymap_preset = "intellij";
  std::string density = "standard";
  bool vim_mode = false;
  std::string editor_font = "JetBrains Mono";
  int editor_font_size = 13;
  int tab_size = 2;
};

class KeymapLayoutWizardPage {
 public:
  void set_preferences(OnboardingEnvironmentPrefs prefs);
  [[nodiscard]] const OnboardingEnvironmentPrefs& preferences() const noexcept { return prefs_; }
  void apply_to(core::ConfigStore& config) const;
  [[nodiscard]] std::string render_html() const;

 private:
  OnboardingEnvironmentPrefs prefs_;
};

}  // namespace hhr::studio::ui::onboarding
