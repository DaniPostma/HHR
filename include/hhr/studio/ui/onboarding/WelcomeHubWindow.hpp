#pragma once

#include "hhr/studio/core/RecentProjectsStore.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::onboarding {

class WelcomeHubWindow {
 public:
  explicit WelcomeHubWindow(const core::RecentProjectsStore& recents);

  void set_filter_query(std::string query);
  [[nodiscard]] const std::string& filter_query() const noexcept { return filter_query_; }
  [[nodiscard]] std::vector<core::RecentProjectEntry> filtered_projects() const;
  [[nodiscard]] std::string render_html() const;

 private:
  const core::RecentProjectsStore& recents_;
  std::string filter_query_;
};

}  // namespace hhr::studio::ui::onboarding
