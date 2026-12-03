#include "hhr/studio/ui/panels/BookmarksPanel.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"

#include <algorithm>
#include <sstream>

namespace hhr::studio::ui::panels {

void BookmarksPanel::toggle_bookmark(const std::string& file_path, int line, const std::string& note) {
  auto it = std::find_if(entries_.begin(), entries_.end(), [&](const BookmarkEntry& b) {
    return b.file_path == file_path && b.line == line;
  });
  if (it != entries_.end()) {
    entries_.erase(it);
  } else {
    entries_.push_back(BookmarkEntry{file_path, line, note});
  }
}

void BookmarksPanel::clear() {
  entries_.clear();
}

std::string BookmarksPanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-bookmarks\" style=\"padding:10px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;margin-bottom:8px;\">BOOKMARKS ("
      << entries_.size() << ")</div>";
  for (const auto& b : entries_) {
    oss << "<div style=\"font-size:12px;color:#F0F3F7;padding:3px 4px;\">";
    append_escaped_html(oss, b.file_path);
    oss << ":" << b.line;
    if (!b.note.empty()) {
      oss << " — ";
      append_escaped_html(oss, b.note);
    }
    oss << "</div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
