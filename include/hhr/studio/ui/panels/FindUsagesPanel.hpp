#pragma once

#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

struct UsageMatch {
  std::string file_path;
  int line = 0;
  std::string preview;
};

class FindUsagesPanel {
 public:
  std::size_t search_directory(const std::string& root_dir,
                               const std::string& pattern,
                               bool use_regex = false,
                               std::size_t max_matches = 300);
  [[nodiscard]] const std::vector<UsageMatch>& matches() const noexcept { return matches_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::string query_;
  std::vector<UsageMatch> matches_;
};

}  // namespace hhr::studio::ui::panels
