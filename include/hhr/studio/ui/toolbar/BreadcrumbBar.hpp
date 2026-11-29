#pragma once

#include <string>
#include <vector>

namespace hhr::studio::ui::toolbar {

struct BreadcrumbSegment {
  std::string label;
  std::string symbol_kind;
  int target_line = 0;
};

class BreadcrumbBar {
 public:
  void set_file_and_symbols(const std::string& relative_file_path,
                            std::vector<BreadcrumbSegment> symbol_chain = {});
  [[nodiscard]] const std::vector<BreadcrumbSegment>& segments() const noexcept { return segments_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<BreadcrumbSegment> segments_;
};

}  // namespace hhr::studio::ui::toolbar
