#include "hhr/studio/execution/Vt100Parser.hpp"

#include <algorithm>
#include <cctype>
#include <sstream>

namespace hhr::studio::execution {

Vt100Parser::Vt100Parser(int cols, int rows) {
  resize(cols, rows);
}

void Vt100Parser::resize(int cols, int rows) {
  cols_ = std::max(20, cols);
  rows_ = std::max(5, rows);
  if (lines_.empty()) {
    lines_.emplace_back();
  }
}

void Vt100Parser::clear() {
  lines_.assign(1, {});
  cursor_row_ = 0;
  cursor_col_ = 0;
  state_ = State::Ground;
  csi_params_.clear();
}

void Vt100Parser::put_char(char ch) {
  if (ch == '\r') {
    cursor_col_ = 0;
    return;
  }
  if (ch == '\n') {
    ++cursor_row_;
    cursor_col_ = 0;
    while (static_cast<int>(lines_.size()) <= cursor_row_) {
      lines_.emplace_back();
    }
    if (lines_.size() > 2000) {
      lines_.erase(lines_.begin());
      if (cursor_row_ > 0) --cursor_row_;
    }
    return;
  }
  if (ch == '\b') {
    if (cursor_col_ > 0) --cursor_col_;
    return;
  }
  if (static_cast<unsigned char>(ch) < 32) {
    return;
  }

  while (static_cast<int>(lines_.size()) <= cursor_row_) {
    lines_.emplace_back();
  }
  auto& line = lines_[static_cast<std::size_t>(cursor_row_)];
  if (static_cast<int>(line.size()) < cursor_col_) {
    line.append(static_cast<std::size_t>(cursor_col_) - line.size(), ' ');
  }
  if (static_cast<int>(line.size()) == cursor_col_) {
    line.push_back(ch);
  } else {
    line[static_cast<std::size_t>(cursor_col_)] = ch;
  }
  ++cursor_col_;
}

void Vt100Parser::handle_csi(char final_byte) {
  if (final_byte == 'J') {
    if (csi_params_ == "2") {
      clear();
    }
  } else if (final_byte == 'K') {
    if (cursor_row_ < static_cast<int>(lines_.size())) {
      auto& line = lines_[static_cast<std::size_t>(cursor_row_)];
      if (cursor_col_ < static_cast<int>(line.size())) {
        line.resize(static_cast<std::size_t>(cursor_col_));
      }
    }
  } else if (final_byte == 'H' || final_byte == 'f') {
    cursor_row_ = 0;
    cursor_col_ = 0;
  }
  csi_params_.clear();
  state_ = State::Ground;
}

void Vt100Parser::feed(const std::string& bytes) {
  for (unsigned char uc : bytes) {
    const char ch = static_cast<char>(uc);
    if (state_ == State::Ground) {
      if (ch == '\x1b') {
        state_ = State::Escape;
      } else {
        put_char(ch);
      }
    } else if (state_ == State::Escape) {
      if (ch == '[') {
        state_ = State::Csi;
        csi_params_.clear();
      } else {
        state_ = State::Ground;
      }
    } else if (state_ == State::Csi) {
      if (uc >= 0x40 && uc <= 0x7E) {
        handle_csi(ch);
      } else {
        csi_params_.push_back(ch);
      }
    }
  }
}

std::string Vt100Parser::text_snapshot() const {
  std::ostringstream oss;
  for (std::size_t i = 0; i < lines_.size(); ++i) {
    if (i > 0) oss << '\n';
    oss << lines_[i];
  }
  return oss.str();
}

}  // namespace hhr::studio::execution
