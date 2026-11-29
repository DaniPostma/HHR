#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace hhr::studio::editor {

enum class BufferSource : std::uint8_t {
  Original = 0,
  Added = 1
};

struct PieceNode {
  BufferSource source = BufferSource::Original;
  std::size_t start = 0;
  std::size_t length = 0;
};

struct EditTransaction {
  bool is_insert = true;
  std::size_t offset = 0;
  std::string text;
};

struct LineCol {
  std::size_t line = 0;
  std::size_t column = 0;
};

class PieceTable {
 public:
  explicit PieceTable(std::string initial_text = {});

  void reset(std::string text);
  void insert(std::size_t offset, const std::string& text, bool record_undo = true);
  void erase(std::size_t offset, std::size_t count, bool record_undo = true);

  bool undo();
  bool redo();
  [[nodiscard]] bool can_undo() const noexcept { return !undo_stack_.empty(); }
  [[nodiscard]] bool can_redo() const noexcept { return !redo_stack_.empty(); }

  [[nodiscard]] std::size_t length() const noexcept { return total_length_; }
  [[nodiscard]] std::size_t line_count() const noexcept { return line_starts_.size(); }
  [[nodiscard]] std::string full_text() const;
  [[nodiscard]] std::string substring(std::size_t offset, std::size_t count) const;
  [[nodiscard]] std::string line_text(std::size_t line_index) const;
  [[nodiscard]] LineCol offset_to_line_col(std::size_t offset) const;
  [[nodiscard]] std::size_t line_col_to_offset(std::size_t line, std::size_t column) const;

 private:
  void insert_raw(std::size_t offset, const std::string& text);
  void erase_raw(std::size_t offset, std::size_t count);
  void rebuild_line_index();

  std::string original_buf_;
  std::string added_buf_;
  std::vector<PieceNode> pieces_;
  std::size_t total_length_ = 0;
  std::vector<std::size_t> line_starts_{0};
  std::vector<EditTransaction> undo_stack_;
  std::vector<EditTransaction> redo_stack_;
};

}  // namespace hhr::studio::editor
