#pragma once

#include <cstdint>
#include <vector>

namespace hhr::studio::profiler {

struct SystemMetricsSample {
  double cpu_percent = 0.0;
  std::uint64_t ram_total_kb = 0;
  std::uint64_t ram_used_kb = 0;
  std::uint64_t process_rss_kb = 0;
  double tokens_per_sec = 0.0;
};

class SystemMetricsSampler {
 public:
  SystemMetricsSample sample_now(double current_tokens_per_sec = 0.0);
  [[nodiscard]] const std::vector<SystemMetricsSample>& history() const noexcept { return history_; }

 private:
  std::uint64_t prev_total_jiffies_ = 0;
  std::uint64_t prev_idle_jiffies_ = 0;
  bool has_prev_ = false;
  std::vector<SystemMetricsSample> history_;
};

}  // namespace hhr::studio::profiler
