#include "hhr/studio/ui/onboarding/SplashOverlayWidget.hpp"
#include "hhr/studio/core/Version.hpp"

#include <algorithm>
#include <sstream>

namespace hhr::studio::ui::onboarding {

SplashOverlayWidget::SplashOverlayWidget() {
  stages_ = {
      {"Initializing obsidian dot-matrix surface", 15},
      {"Detecting C++20, CMake, LSP & Git toolchains", 38},
      {"Loading keymap presets & icon atlas", 62},
      {"Mounting Islands Dark dock manager", 84},
      {"Warming HHR multi-agent orchestrator", 100},
  };
  current_label_ = stages_.front().label;
  progress_percent_ = stages_.front().progress_percent;
}

void SplashOverlayWidget::advance_stage() {
  if (stage_index_ + 1 < stages_.size()) {
    ++stage_index_;
    current_label_ = stages_[stage_index_].label;
    progress_percent_ = stages_[stage_index_].progress_percent;
  }
}

void SplashOverlayWidget::set_progress(int percent, std::string label) {
  progress_percent_ = std::clamp(percent, 0, 100);
  if (!label.empty()) {
    current_label_ = std::move(label);
  }
}

std::string SplashOverlayWidget::render_html() const {
  const auto ver = hhr::studio::version_info();
  std::ostringstream oss;
  oss << "<div class=\"island splash-card\" style=\"width:520px;padding:28px;background:#0B0D10;"
      << "border:1px solid #1C2128;border-radius:12px;\">"
      << "<div style=\"display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;\">"
      << "<div><div style=\"font-size:20px;font-weight:700;color:#FFFFFF;letter-spacing:-0.02em;\">hhr-studio</div>"
      << "<div style=\"font-size:12px;color:#94A3B8;margin-top:2px;\">" << ver.codename << " · v" << ver.version << "</div></div>"
      << "<span style=\"font-size:11px;color:#10B981;border:1px solid #1C2128;padding:3px 8px;border-radius:6px;\">C++20 CORE</span>"
      << "</div>"
      << "<div style=\"height:4px;background:#07080A;border-radius:2px;overflow:hidden;border:1px solid #1C2128;\">"
      << "<div style=\"height:100%;width:" << progress_percent_ << "%;background:#3B82F6;\"></div>"
      << "</div>"
      << "<div style=\"display:flex;justify-content:space-between;margin-top:10px;font-size:12px;color:#94A3B8;\">"
      << "<span>" << current_label_ << "</span>"
      << "<span style=\"color:#F0F3F7;\">" << progress_percent_ << "%</span>"
      << "</div></div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::onboarding
