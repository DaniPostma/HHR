#include "hhr/studio/editor/CursorSet.hpp"

#include <algorithm>

namespace hhr::studio::editor {

void CursorSet::set_single(std::size_t offset) {
  cursors_.clear();
  cursors_.push_back(TextCursor{offset, offset, 0});
}

void CursorSet::add_cursor(std::size_t offset, std::size_t anchor) {
  const std::size_t resolved_anchor = (anchor == static_cast<std::size_t>(-1)) ? offset : anchor;
  cursors_.push_back(TextCursor{resolved_anchor, offset, 0});
  normalize_and_merge();
}

void CursorSet::normalize_and_merge() {
  if (cursors_.empty()) {
    cursors_.push_back(TextCursor{0, 0, 0});
    return;
  }
  std::sort(cursors_.begin(), cursors_.end(), [](const TextCursor& a, const TextCursor& b) {
    return a.range().first < b.range().first;
  });

  std::vector<TextCursor> merged;
  merged.push_back(cursors_.front());
  for (std::size_t i = 1; i < cursors_.size(); ++i) {
    auto& prev = merged.back();
    const auto r_prev = prev.range();
    const auto r_cur = cursors_[i].range();
    if (r_cur.first <= r_prev.second &&
        ((r_prev.first == r_prev.second && r_cur.first == r_prev.first) ||
         r_cur.first < r_prev.second)) {
      prev.anchor = std::min(r_prev.first, r_cur.first);
      prev.head = std::max(r_prev.second, r_cur.second);
    } else if (r_prev.first == r_cur.first && r_prev.second == r_cur.second) {
      continue;
    } else {
      merged.push_back(cursors_[i]);
    }
  }
  cursors_ = std::move(merged);
}

void CursorSet::clear_secondary() {
  if (cursors_.size() > 1) {
    cursors_.resize(1);
  }
}

}  // namespace hhr::studio::editor
