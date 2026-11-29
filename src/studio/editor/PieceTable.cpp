#include "hhr/studio/editor/PieceTable.hpp"

#include <algorithm>
#include <sstream>

namespace hhr::studio::editor {

PieceTable::PieceTable(std::string initial_text) {
  reset(std::move(initial_text));
}

void PieceTable::reset(std::string text) {
  original_buf_ = std::move(text);
  added_buf_.clear();
  pieces_.clear();
  undo_stack_.clear();
  redo_stack_.clear();
  total_length_ = original_buf_.size();
  if (!original_buf_.empty()) {
    pieces_.push_back(PieceNode{BufferSource::Original, 0, original_buf_.size()});
  }
  rebuild_line_index();
}

void PieceTable::rebuild_line_index() {
  line_starts_.clear();
  line_starts_.push_back(0);
  std::size_t pos = 0;
  for (const auto& piece : pieces_) {
    const std::string& buf = (piece.source == BufferSource::Original) ? original_buf_ : added_buf_;
    for (std::size_t i = 0; i < piece.length; ++i) {
      if (buf[piece.start + i] == '\n') {
        line_starts_.push_back(pos + i + 1);
      }
    }
    pos += piece.length;
  }
}

void PieceTable::insert_raw(std::size_t offset, const std::string& text) {
  if (text.empty()) {
    return;
  }
  const std::size_t clamped = std::min(offset, total_length_);
  const std::size_t added_start = added_buf_.size();
  added_buf_ += text;
  const PieceNode new_piece{BufferSource::Added, added_start, text.size()};

  if (pieces_.empty()) {
    pieces_.push_back(new_piece);
    total_length_ += text.size();
    rebuild_line_index();
    return;
  }

  std::size_t cursor = 0;
  for (std::size_t i = 0; i < pieces_.size(); ++i) {
    const PieceNode& p = pieces_[i];
    if (clamped == cursor) {
      pieces_.insert(pieces_.begin() + static_cast<std::ptrdiff_t>(i), new_piece);
      total_length_ += text.size();
      rebuild_line_index();
      return;
    }
    if (clamped > cursor && clamped < cursor + p.length) {
      const std::size_t left_len = clamped - cursor;
      const std::size_t right_len = p.length - left_len;
      const PieceNode left{p.source, p.start, left_len};
      const PieceNode right{p.source, p.start + left_len, right_len};
      pieces_[i] = left;
      pieces_.insert(pieces_.begin() + static_cast<std::ptrdiff_t>(i + 1), new_piece);
      pieces_.insert(pieces_.begin() + static_cast<std::ptrdiff_t>(i + 2), right);
      total_length_ += text.size();
      rebuild_line_index();
      return;
    }
    cursor += p.length;
  }

  pieces_.push_back(new_piece);
  total_length_ += text.size();
  rebuild_line_index();
}

void PieceTable::erase_raw(std::size_t offset, std::size_t count) {
  if (count == 0 || offset >= total_length_) {
    return;
  }
  const std::size_t end_off = std::min(total_length_, offset + count);
  const std::size_t real_count = end_off - offset;
  if (real_count == 0) {
    return;
  }

  std::vector<PieceNode> next;
  next.reserve(pieces_.size() + 2);
  std::size_t cursor = 0;

  for (const auto& p : pieces_) {
    const std::size_t p_end = cursor + p.length;
    if (p_end <= offset || cursor >= end_off) {
      next.push_back(p);
    } else {
      if (cursor < offset) {
        next.push_back(PieceNode{p.source, p.start, offset - cursor});
      }
      if (p_end > end_off) {
        const std::size_t skip = end_off - cursor;
        next.push_back(PieceNode{p.source, p.start + skip, p_end - end_off});
      }
    }
    cursor = p_end;
  }

  pieces_ = std::move(next);
  total_length_ -= real_count;
  rebuild_line_index();
}

void PieceTable::insert(std::size_t offset, const std::string& text, bool record_undo) {
  if (text.empty()) {
    return;
  }
  const std::size_t clamped = std::min(offset, total_length_);
  insert_raw(clamped, text);
  if (record_undo) {
    undo_stack_.push_back(EditTransaction{true, clamped, text});
    redo_stack_.clear();
  }
}

void PieceTable::erase(std::size_t offset, std::size_t count, bool record_undo) {
  if (count == 0 || offset >= total_length_) {
    return;
  }
  const std::size_t clamped_count = std::min(count, total_length_ - offset);
  std::string removed = record_undo ? substring(offset, clamped_count) : std::string{};
  erase_raw(offset, clamped_count);
  if (record_undo && !removed.empty()) {
    undo_stack_.push_back(EditTransaction{false, offset, std::move(removed)});
    redo_stack_.clear();
  }
}

bool PieceTable::undo() {
  if (undo_stack_.empty()) {
    return false;
  }
  EditTransaction tx = std::move(undo_stack_.back());
  undo_stack_.pop_back();
  if (tx.is_insert) {
    erase_raw(tx.offset, tx.text.size());
  } else {
    insert_raw(tx.offset, tx.text);
  }
  redo_stack_.push_back(std::move(tx));
  return true;
}

bool PieceTable::redo() {
  if (redo_stack_.empty()) {
    return false;
  }
  EditTransaction tx = std::move(redo_stack_.back());
  redo_stack_.pop_back();
  if (tx.is_insert) {
    insert_raw(tx.offset, tx.text);
  } else {
    erase_raw(tx.offset, tx.text.size());
  }
  undo_stack_.push_back(std::move(tx));
  return true;
}

std::string PieceTable::full_text() const {
  std::string out;
  out.reserve(total_length_);
  for (const auto& p : pieces_) {
    const std::string& buf = (p.source == BufferSource::Original) ? original_buf_ : added_buf_;
    out.append(buf, p.start, p.length);
  }
  return out;
}

std::string PieceTable::substring(std::size_t offset, std::size_t count) const {
  if (offset >= total_length_ || count == 0) {
    return {};
  }
  const std::size_t target_end = std::min(total_length_, offset + count);
  std::string out;
  out.reserve(target_end - offset);
  std::size_t cursor = 0;
  for (const auto& p : pieces_) {
    const std::size_t p_end = cursor + p.length;
    if (p_end > offset && cursor < target_end) {
      const std::size_t s = (offset > cursor) ? (offset - cursor) : 0;
      const std::size_t e = (target_end < p_end) ? (target_end - cursor) : p.length;
      const std::string& buf = (p.source == BufferSource::Original) ? original_buf_ : added_buf_;
      out.append(buf, p.start + s, e - s);
    }
    cursor = p_end;
    if (cursor >= target_end) {
      break;
    }
  }
  return out;
}

std::string PieceTable::line_text(std::size_t line_index) const {
  if (line_index >= line_starts_.size()) {
    return {};
  }
  const std::size_t start = line_starts_[line_index];
  const std::size_t end =
      (line_index + 1 < line_starts_.size()) ? (line_starts_[line_index + 1] - 1) : total_length_;
  if (end <= start) {
    return {};
  }
  return substring(start, end - start);
}

LineCol PieceTable::offset_to_line_col(std::size_t offset) const {
  const std::size_t clamped = std::min(offset, total_length_);
  auto it = std::upper_bound(line_starts_.begin(), line_starts_.end(), clamped);
  const std::size_t line_idx = static_cast<std::size_t>(std::distance(line_starts_.begin(), it)) - 1;
  const std::size_t col = clamped - line_starts_[line_idx];
  return LineCol{line_idx, col};
}

std::size_t PieceTable::line_col_to_offset(std::size_t line, std::size_t column) const {
  if (line >= line_starts_.size()) {
    return total_length_;
  }
  const std::size_t start = line_starts_[line];
  const std::size_t max_col = line_text(line).size();
  return start + std::min(column, max_col);
}

}  // namespace hhr::studio::editor
