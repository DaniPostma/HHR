#include "hhr/studio/ui/toolbar/BreadcrumbBar.hpp"

#include <sstream>

namespace hhr::studio::ui::toolbar {

void BreadcrumbBar::set_file_and_symbols(const std::string& relative_file_path,
                                         std::vector<BreadcrumbSegment> symbol_chain) {
  segments_.clear();
  std::stringstream ss(relative_file_path);
  std::string part;
  while (std::getline(ss, part, '/')) {
    if (!part.empty()) {
      segments_.push_back(BreadcrumbSegment{part, "path", 0});
    }
  }
  for (auto& sym : symbol_chain) {
    segments_.push_back(std::move(sym));
  }
}

std::string BreadcrumbBar::render_html() const {
  std::ostringstream oss;
  oss << "<nav class=\"breadcrumbs\" style=\"display:flex;align-items:center;gap:4px;font-size:12px;color:#94A3B8;\">";
  for (std::size_t i = 0; i < segments_.size(); ++i) {
    if (i > 0) {
      oss << "<span style=\"color:#5A6577;\">›</span>";
    }
    const bool is_last = (i + 1 == segments_.size());
    oss << "<span data-line=\"" << segments_[i].target_line << "\" style=\"color:"
        << (is_last ? "#F0F3F7" : "#94A3B8") << ";\">" << segments_[i].label << "</span>";
  }
  oss << "</nav>";
  return oss.str();
}

}  // namespace hhr::studio::ui::toolbar
