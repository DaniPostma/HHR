#pragma once

#include "hhr/studio/core/ConfigStore.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::dialogs {

struct SettingsSection {
  std::string id;
  std::string title;
  std::vector<std::string> config_keys;
};

class SettingsDialog {
 public:
  SettingsDialog();

  void select_section(std::string id);
  [[nodiscard]] const std::string& selected_section_id() const noexcept { return active_section_; }
  [[nodiscard]] const std::vector<SettingsSection>& sections() const noexcept { return sections_; }
  [[nodiscard]] std::string render_html(const core::ConfigStore& config) const;
  [[nodiscard]] static std::string render_about_dialog_html();

 private:
  std::vector<SettingsSection> sections_;
  std::string active_section_ = "appearance";
};

}  // namespace hhr::studio::ui::dialogs
