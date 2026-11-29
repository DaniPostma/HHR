#include "hhr/studio/ui/dialogs/SettingsDialog.hpp"
#include "hhr/studio/core/Version.hpp"

#include <sstream>

namespace hhr::studio::ui::dialogs {

SettingsDialog::SettingsDialog() {
  sections_ = {
      {"appearance", "Appearance & Obsidian Theme",
       {"ui.theme", "ui.font.family", "ui.font.size", "background.dot_matrix.enabled",
        "background.dot_matrix.spacing"}},
      {"editor", "Editor & Vim Mode",
       {"editor.font.family", "editor.font.size", "editor.tab_size", "editor.minimap",
        "editor.vim_mode"}},
      {"keymap", "Keymap", {"keymap.preset"}},
      {"agent", "AI Swarm & Providers", {"agent.provider", "agent.autonomy"}},
  };
}

void SettingsDialog::select_section(std::string id) {
  for (const auto& s : sections_) {
    if (s.id == id) {
      active_section_ = std::move(id);
      return;
    }
  }
}

std::string SettingsDialog::render_html(const core::ConfigStore& config) const {
  std::ostringstream oss;
  oss << "<div class=\"studio-popup settings-modal\" style=\"width:720px;padding:16px;\">"
      << "<h3 style=\"color:#FFFFFF;font-size:15px;margin-bottom:10px;\">Settings · "
      << active_section_ << "</h3>";
  for (const auto& sec : sections_) {
    if (sec.id != active_section_) continue;
    for (const auto& key : sec.config_keys) {
      oss << "<div style=\"display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #1C2128;\">"
          << "<span style=\"color:#94A3B8;font-size:12px;\">" << key << "</span>"
          << "<span style=\"color:#F0F3F7;font-size:12px;\">" << config.get_string(key) << "</span></div>";
    }
  }
  oss << "</div>";
  return oss.str();
}

std::string SettingsDialog::render_about_dialog_html() {
  const auto info = hhr::studio::version_info();
  std::ostringstream oss;
  oss << "<div class=\"studio-popup about-dialog\" style=\"width:440px;padding:20px;\">"
      << "<h2 style=\"color:#FFFFFF;font-size:17px;\">" << info.banner << "</h2>"
      << "<p style=\"color:#94A3B8;font-size:12px;margin-top:6px;\">Codename: " << info.codename
      << " · Channel: " << info.channel << "</p></div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::dialogs
