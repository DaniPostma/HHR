#pragma once

#include <string>
#include <vector>

namespace hhr::studio::ui::onboarding {

struct SplashStage {
  std::string label;
  int progress_percent = 0;
};

class SplashOverlayWidget {
 public:
  SplashOverlayWidget();

  void advance_stage();
  void set_progress(int percent, std::string label);
  [[nodiscard]] int progress_percent() const noexcept { return progress_percent_; }
  [[nodiscard]] const std::string& current_label() const noexcept { return current_label_; }
  [[nodiscard]] bool is_complete() const noexcept { return progress_percent_ >= 100; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<SplashStage> stages_;
  std::size_t stage_index_ = 0;
  int progress_percent_ = 0;
  std::string current_label_;
};

}  // namespace hhr::studio::ui::onboarding
