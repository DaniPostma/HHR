#include "hhr/studio/ui/panels/ProfilerPanel.hpp"

#include <iomanip>
#include <sstream>

namespace hhr::studio::ui::panels {

void ProfilerPanel::push_sample(const profiler::SystemMetricsSample& sample) {
  latest_ = sample;
  ++sample_count_;
}

std::string ProfilerPanel::render_html() const {
  std::ostringstream oss;
  const double ram_gb = static_cast<double>(latest_.ram_used_kb) / (1024.0 * 1024.0);
  const double total_gb = static_cast<double>(latest_.ram_total_kb) / (1024.0 * 1024.0);
  const double rss_mb = static_cast<double>(latest_.process_rss_kb) / 1024.0;
  oss << std::fixed << std::setprecision(1)
      << "<div class=\"island panel-profiler\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;margin-bottom:8px;\">PROFILER (/proc live)</div>"
      << "<div style=\"display:grid;grid-template-columns:repeat(3,1fr);gap:8px;font-variant-numeric:tabular-nums;\">"
      << "<div style=\"background:#07080A;padding:8px;border-radius:6px;border:1px solid #1C2128;\">"
      << "<div style=\"font-size:10px;color:#94A3B8;\">CPU</div>"
      << "<div style=\"font-size:15px;color:#38BDF8;font-weight:600;\">" << latest_.cpu_percent << "%</div></div>"
      << "<div style=\"background:#07080A;padding:8px;border-radius:6px;border:1px solid #1C2128;\">"
      << "<div style=\"font-size:10px;color:#94A3B8;\">RAM</div>"
      << "<div style=\"font-size:15px;color:#10B981;font-weight:600;\">" << ram_gb << "/" << total_gb << " GB</div></div>"
      << "<div style=\"background:#07080A;padding:8px;border-radius:6px;border:1px solid #1C2128;\">"
      << "<div style=\"font-size:10px;color:#94A3B8;\">IDE RSS</div>"
      << "<div style=\"font-size:15px;color:#F0F3F7;font-weight:600;\">" << rss_mb << " MB</div></div>"
      << "</div></div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
