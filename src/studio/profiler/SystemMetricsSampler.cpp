#include "hhr/studio/profiler/SystemMetricsSampler.hpp"

#include <fstream>
#include <sstream>
#include <string>
#include <unistd.h>

namespace hhr::studio::profiler {

SystemMetricsSample SystemMetricsSampler::sample_now(double current_tokens_per_sec) {
  SystemMetricsSample sample;
  sample.tokens_per_sec = current_tokens_per_sec;

  // Read /proc/stat total & idle jiffies for real CPU utilization delta.
  std::ifstream stat_in("/proc/stat");
  if (stat_in.is_open()) {
    std::string label;
    std::uint64_t user = 0, nice = 0, sys = 0, idle = 0, iowait = 0, irq = 0, softirq = 0;
    if (stat_in >> label >> user >> nice >> sys >> idle >> iowait >> irq >> softirq &&
        label == "cpu") {
      const std::uint64_t idle_all = idle + iowait;
      const std::uint64_t total = user + nice + sys + idle_all + irq + softirq;
      if (has_prev_ && total > prev_total_jiffies_) {
        const double d_total = static_cast<double>(total - prev_total_jiffies_);
        const double d_idle = static_cast<double>(idle_all - prev_idle_jiffies_);
        sample.cpu_percent = 100.0 * (d_total - d_idle) / d_total;
      }
      prev_total_jiffies_ = total;
      prev_idle_jiffies_ = idle_all;
      has_prev_ = true;
    }
  }

  // Read /proc/meminfo for physical RAM usage.
  std::ifstream mem_in("/proc/meminfo");
  if (mem_in.is_open()) {
    std::string key;
    std::uint64_t val = 0;
    std::string unit;
    std::uint64_t mem_total = 0;
    std::uint64_t mem_avail = 0;
    while (mem_in >> key >> val >> unit) {
      if (key == "MemTotal:") mem_total = val;
      else if (key == "MemAvailable:") mem_avail = val;
      if (mem_total > 0 && mem_avail > 0) break;
    }
    sample.ram_total_kb = mem_total;
    sample.ram_used_kb = (mem_total > mem_avail) ? (mem_total - mem_avail) : 0;
  }

  // Read /proc/self/statm for current process RSS pages.
  std::ifstream statm_in("/proc/self/statm");
  if (statm_in.is_open()) {
    std::uint64_t size_pages = 0;
    std::uint64_t resident_pages = 0;
    if (statm_in >> size_pages >> resident_pages) {
      const long page_kb = sysconf(_SC_PAGESIZE) / 1024;
      sample.process_rss_kb = resident_pages * static_cast<std::uint64_t>(page_kb > 0 ? page_kb : 4);
    }
  }

  history_.push_back(sample);
  if (history_.size() > 240) {
    history_.erase(history_.begin());
  }
  return sample;
}

}  // namespace hhr::studio::profiler
