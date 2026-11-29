#pragma once

#include <string>
#include <vector>

namespace hhr::studio::execution {

class Vt100Parser {
 public:
  explicit Vt100Parser(int cols = 120, int rows = 36);

  void resize(int cols, int rows);
  void feed(const std::string& bytes);
  void clear();

  [[nodiscard]] int cursor_row() const noexcept { return cursor_row_; }
  [[nodiscard]] int cursor_col() const noexcept { return cursor_col_; }
  [[nodiscard]] std::string text_snapshot() const;
  [[nodiscard]] const std::vector<std::string>& lines() const noexcept { return lines_; }

 private:
  enum class State { Ground, Escape, Csi };

  void put_char(char ch);
  void handle_csi(char final_byte);

  int cols_ = 120;
  int rows_ = 36;
  int cursor_row_ = 0;
  int cursor_col_ = 0;
  State state_ = State::Ground;
  std::string csi_params_;
  std::vector<std::string> lines_;
};

}  // namespace hhr::studio::execution
