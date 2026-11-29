#pragma once

#include "hhr/studio/profiler/SystemMetricsSampler.hpp"

#include <string>

namespace hhr::studio::ui::panels {

class ProfilerPanel {
 public:
  void push_sample(const profiler::SystemMetricsSample& sample);
  [[nodiscard]] const profiler::SystemMetricsSample& latest() const noexcept { return latest_; }
  [[nodiscard]] std::size_t sample_count() const noexcept { return sample_count_; }
  [[nodiscard]] std::string render_html() const;

 private:
  profiler::SystemMetricsSample latest_;
  std::size_t sample_count_ = 0;
};

}  // namespace hhr::studio::ui::panels
