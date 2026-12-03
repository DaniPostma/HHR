#include "hhr/studio/ui/panels/FindUsagesPanel.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <filesystem>
#include <fstream>
#include <regex>
#include <sstream>

namespace hhr::studio::ui::panels {

std::size_t FindUsagesPanel::search_directory(const std::string& root_dir,
                                              const std::string& pattern,
                                              bool use_regex,
                                              std::size_t max_matches) {
  query_ = pattern;
  matches_.clear();
  if (root_dir.empty() || pattern.empty()) {
    return 0;
  }

  std::regex rx;
  if (use_regex) {
    try {
      rx = std::regex(pattern);
    } catch (...) {
      return 0;
    }
  }

  std::error_code ec;
  for (const auto& ent : std::filesystem::recursive_directory_iterator(
           root_dir, std::filesystem::directory_options::skip_permission_denied, ec)) {
    if (matches_.size() >= max_matches) {
      break;
    }
    if (!ent.is_regular_file(ec)) {
      continue;
    }
    const std::string p = ent.path().string();
    if (p.find("/.git/") != std::string::npos || p.find("/build/") != std::string::npos ||
        p.find("/node_modules/") != std::string::npos) {
      continue;
    }
    std::ifstream in(p);
    if (!in.is_open()) {
      continue;
    }
    std::string line;
    int line_no = 1;
    while (std::getline(in, line)) {
      const bool hit = use_regex ? std::regex_search(line, rx)
                                 : (line.find(pattern) != std::string::npos);
      if (hit) {
        matches_.push_back(UsageMatch{p, line_no, line});
        if (matches_.size() >= max_matches) {
          break;
        }
      }
      ++line_no;
    }
  }
  return matches_.size();
}

std::string FindUsagesPanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-find\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;margin-bottom:8px;\">FIND USAGES: ";
  append_escaped_html(oss, query_);
  oss << " (" << matches_.size() << " hits)</div>";
  for (const auto& m : matches_) {
    oss << "<div style=\"font-size:12px;color:#F0F3F7;padding:2px 4px;\">"
        << "<span style=\"color:#3B82F6;\">";
    append_escaped_html(oss, m.file_path);
    oss << ":" << m.line << "</span> ";
    append_escaped_html(oss, m.preview);
    oss << "</div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
