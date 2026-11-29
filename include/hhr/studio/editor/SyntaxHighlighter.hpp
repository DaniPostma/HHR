#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace hhr::studio::editor {

enum class TokenKind : std::uint8_t {
  Plain = 0,
  Keyword,
  Type,
  String,
  Comment,
  Number,
  Preprocessor,
  Operator,
  Function,
  Attribute
};

enum class LanguageId : std::uint8_t {
  PlainText = 0,
  Cpp,
  Asm,
  Python,
  Json,
  CMake,
  TypeScript,
  Rust,
  Markdown,
  Shell
};

struct HighlightSpan {
  std::size_t start = 0;
  std::size_t length = 0;
  TokenKind kind = TokenKind::Plain;
};

class SyntaxHighlighter {
 public:
  [[nodiscard]] static LanguageId detect_language(const std::string& filename);
  [[nodiscard]] static std::string language_name(LanguageId lang);
  [[nodiscard]] static std::vector<HighlightSpan> tokenize_line(LanguageId lang,
                                                                const std::string& line,
                                                                bool in_block_comment = false,
                                                                bool* out_ends_in_comment = nullptr);
  [[nodiscard]] static std::string color_hex_for_token(TokenKind kind);
};

}  // namespace hhr::studio::editor
