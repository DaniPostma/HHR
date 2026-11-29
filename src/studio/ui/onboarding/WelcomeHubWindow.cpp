#include "hhr/studio/ui/onboarding/WelcomeHubWindow.hpp"
#include "hhr/studio/core/Version.hpp"

#include <sstream>

namespace hhr::studio::ui::onboarding {

WelcomeHubWindow::WelcomeHubWindow(const core::RecentProjectsStore& recents)
    : recents_(recents) {}

void WelcomeHubWindow::set_filter_query(std::string query) {
  filter_query_ = std::move(query);
}

std::vector<core::RecentProjectEntry> WelcomeHubWindow::filtered_projects() const {
  return recents_.search(filter_query_);
}

std::string WelcomeHubWindow::render_html() const {
  const auto items = filtered_projects();
  std::ostringstream oss;
  oss << "<div class=\"welcome-hub\" style=\"max-width:960px;margin:40px auto;display:grid;grid-template-columns:280px 1fr;gap:12px;\">"
      << "<aside class=\"island\" style=\"padding:20px;background:#0B0D10;border:1px solid #1C2128;border-radius:10px;\">"
      << "<div style=\"font-size:18px;font-weight:700;color:#FFFFFF;\">hhr-studio</div>"
      << "<div style=\"font-size:12px;color:#94A3B8;margin-bottom:18px;\">v" << hhr::studio::version_info().version << " · Islands Dark</div>"
      << "<div style=\"display:flex;flex-direction:column;gap:8px;\">"
      << "<button class=\"studio-btn-primary\" data-action=\"new-project\">+ New Project</button>"
      << "<button class=\"studio-btn\" data-action=\"open-folder\">Open Folder...</button>"
      << "<button class=\"studio-btn\" data-action=\"clone-repo\">Get from VCS (Git)</button>"
      << "</div></aside>"
      << "<main class=\"island\" style=\"padding:20px;background:#0B0D10;border:1px solid #1C2128;border-radius:10px;\">"
      << "<div style=\"font-size:13px;font-weight:600;color:#F0F3F7;margin-bottom:12px;\">Recent Workspaces (" << items.size() << ")</div>";
  for (const auto& entry : items) {
    oss << "<div class=\"recent-row\" data-path=\"" << entry.path << "\" style=\"padding:10px 12px;"
        << "border:1px solid #1C2128;border-radius:8px;margin-bottom:6px;background:#07080A;\">"
        << "<div style=\"font-size:13px;color:#F0F3F7;font-weight:600;\">" << entry.name << "</div>"
        << "<div style=\"font-size:11px;color:#94A3B8;\">" << entry.path
        << (entry.toolchain.empty() ? "" : " · " + entry.toolchain) << "</div></div>";
  }
  if (items.empty()) {
    oss << "<div style=\"padding:24px;color:#5A6577;font-size:12px;text-align:center;\">No recent projects yet. Create or open a folder to start.</div>";
  }
  oss << "</main></div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::onboarding
