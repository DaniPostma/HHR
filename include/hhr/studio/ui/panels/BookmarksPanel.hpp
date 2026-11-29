#pragma once

#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

struct BookmarkEntry {
  std::string file_path;
  int line = 1;
  std::string note;
};

class BookmarksPanel {
 public:
  void toggle_bookmark(const std::string& file_path, int line, const std::string& note = {});
  void clear();
  [[nodiscard]] const std::vector<BookmarkEntry>& entries() const noexcept { return entries_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<BookmarkEntry> entries_;
};

}  // namespace hhr::studio::ui::panels
