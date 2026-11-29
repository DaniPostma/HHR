#pragma once

#include <cstddef>
#include <utility>
#include <vector>

namespace hhr::studio::editor {

struct TextCursor {
  std::size_t anchor = 0;
  std::size_t head = 0;
  std::size_t preferred_col = 0;

  [[nodiscard]] bool has_selection() const noexcept { return anchor != head; }
  [[nodiscard]] std::pair<std::size_t, std::size_t> range() const noexcept {
    return anchor <= head ? std::pair{anchor, head} : std::pair{head, anchor};
  }
};

class CursorSet {
 public:
  CursorSet() = default;

  void set_single(std::size_t offset);
  void add_cursor(std::size_t offset, std::size_t anchor = static_cast<std::size_t>(-1));
  void normalize_and_merge();
  void clear_secondary();

  [[nodiscard]] TextCursor primary() const noexcept {
    return cursors_.empty() ? TextCursor{} : cursors_.front();
  }
  [[nodiscard]] const std::vector<TextCursor>& all() const noexcept { return cursors_; }
  [[nodiscard]] std::vector<TextCursor>& mutable_all() noexcept { return cursors_; }
  [[nodiscard]] std::size_t count() const noexcept { return cursors_.size(); }

 private:
  std::vector<TextCursor> cursors_{TextCursor{0, 0, 0}};
};

}  // namespace hhr::studio::editor
