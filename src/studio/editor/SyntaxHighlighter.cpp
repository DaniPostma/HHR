#include "hhr/studio/editor/SyntaxHighlighter.hpp"

#include <algorithm>
#include <cctype>
#include <filesystem>
#include <unordered_set>

namespace hhr::studio::editor {

namespace {

bool is_ident_start(char c) {
  return std::isalpha(static_cast<unsigned char>(c)) || c == '_';
}

bool is_ident_part(char c) {
  return std::isalnum(static_cast<unsigned char>(c)) || c == '_';
}

const std::unordered_set<std::string>& keywords_for(LanguageId lang) {
  static const std::unordered_set<std::string> cpp_kw = {
      "alignas", "alignof", "and", "auto", "bool", "break", "case", "catch", "char", "class",
      "const", "constexpr", "consteval", "continue", "default", "delete", "do", "double", "else",
      "enum", "explicit", "export", "extern", "false", "float", "for", "friend", "goto", "if",
      "inline", "int", "long", "namespace", "new", "noexcept", "nullptr", "operator", "private",
      "protected", "public", "return", "short", "signed", "sizeof", "static", "static_assert",
      "struct", "switch", "template", "this", "throw", "true", "try", "typedef", "typename",
      "union", "unsigned", "using", "virtual", "void", "volatile", "while", "override", "final"};
  static const std::unordered_set<std::string> py_kw = {
      "False", "None", "True", "and", "as", "assert", "async", "await", "break", "class",
      "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global",
      "if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return",
      "try", "while", "with", "yield"};
  static const std::unordered_set<std::string> rs_kw = {
      "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum",
      "extern", "false", "fn", "for", "if", "impl", "in", "let", "loop", "match", "mod", "move",
      "mut", "pub", "ref", "return", "self", "Self", "static", "struct", "super", "trait",
      "true", "type", "unsafe", "use", "where", "while"};
  static const std::unordered_set<std::string> ts_kw = {
      "async", "await", "break", "case", "catch", "class", "const", "continue", "default",
      "delete", "do", "else", "enum", "export", "extends", "false", "finally", "for", "from",
      "function", "if", "implements", "import", "in", "instanceof", "interface", "let", "new",
      "null", "private", "protected", "public", "return", "static", "switch", "this", "throw",
      "true", "try", "type", "typeof", "undefined", "var", "void", "while", "yield"};
  static const std::unordered_set<std::string> cmake_kw = {
      "cmake_minimum_required", "project", "set", "add_executable", "add_library",
      "target_link_libraries", "target_include_directories", "target_compile_options", "if",
      "else", "endif", "foreach", "endforeach", "find_package", "enable_testing", "add_test"};
  static const std::unordered_set<std::string> asm_kw = {
      "mov", "lea", "add", "sub", "mul", "imul", "div", "push", "pop", "call", "ret", "jmp",
      "je", "jne", "jg", "jl", "cmp", "test", "syscall", "nop", "section", "global", "extern"};
  static const std::unordered_set<std::string> sh_kw = {
      "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "case", "esac", "while",
      "function", "export", "local", "return", "exit"};
  static const std::unordered_set<std::string> empty_kw;

  switch (lang) {
    case LanguageId::Cpp: return cpp_kw;
    case LanguageId::Python: return py_kw;
    case LanguageId::Rust: return rs_kw;
    case LanguageId::TypeScript: return ts_kw;
    case LanguageId::CMake: return cmake_kw;
    case LanguageId::Asm: return asm_kw;
    case LanguageId::Shell: return sh_kw;
    default: return empty_kw;
  }
}

}  // namespace

LanguageId SyntaxHighlighter::detect_language(const std::string& filename) {
  const std::filesystem::path p(filename);
  const std::string base = p.filename().string();
  if (base == "CMakeLists.txt") {
    return LanguageId::CMake;
  }
  std::string ext = p.extension().string();
  for (char& ch : ext) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  if (ext == ".cpp" || ext == ".cc" || ext == ".cxx" || ext == ".hpp" || ext == ".h" || ext == ".c") {
    return LanguageId::Cpp;
  }
  if (ext == ".s" || ext == ".asm" || ext == ".nasm") return LanguageId::Asm;
  if (ext == ".py") return LanguageId::Python;
  if (ext == ".json") return LanguageId::Json;
  if (ext == ".cmake") return LanguageId::CMake;
  if (ext == ".ts" || ext == ".tsx" || ext == ".js" || ext == ".jsx") return LanguageId::TypeScript;
  if (ext == ".rs") return LanguageId::Rust;
  if (ext == ".md" || ext == ".markdown") return LanguageId::Markdown;
  if (ext == ".sh" || ext == ".bash" || ext == ".zsh") return LanguageId::Shell;
  return LanguageId::PlainText;
}

std::string SyntaxHighlighter::language_name(LanguageId lang) {
  switch (lang) {
    case LanguageId::Cpp: return "C++20";
    case LanguageId::Asm: return "Assembly";
    case LanguageId::Python: return "Python";
    case LanguageId::Json: return "JSON";
    case LanguageId::CMake: return "CMake";
    case LanguageId::TypeScript: return "TypeScript/JS";
    case LanguageId::Rust: return "Rust";
    case LanguageId::Markdown: return "Markdown";
    case LanguageId::Shell: return "Shell";
    case LanguageId::PlainText: return "Plain Text";
  }
  return "Plain Text";
}

std::vector<HighlightSpan> SyntaxHighlighter::tokenize_line(LanguageId lang,
                                                            const std::string& line,
                                                            bool in_block_comment,
                                                            bool* out_ends_in_comment) {
  std::vector<HighlightSpan> spans;
  const auto& kw = keywords_for(lang);
  bool block = in_block_comment;
  std::size_t i = 0;

  while (i < line.size()) {
    if (block) {
      const auto close_pos = line.find("*/", i);
      if (close_pos == std::string::npos) {
        spans.push_back(HighlightSpan{i, line.size() - i, TokenKind::Comment});
        i = line.size();
      } else {
        spans.push_back(HighlightSpan{i, close_pos + 2 - i, TokenKind::Comment});
        i = close_pos + 2;
        block = false;
      }
      continue;
    }

    if (std::isspace(static_cast<unsigned char>(line[i]))) {
      ++i;
      continue;
    }

    if ((lang == LanguageId::Cpp || lang == LanguageId::Rust || lang == LanguageId::TypeScript) &&
        i + 1 < line.size() && line[i] == '/' && line[i + 1] == '/') {
      spans.push_back(HighlightSpan{i, line.size() - i, TokenKind::Comment});
      break;
    }

    if ((lang == LanguageId::Cpp || lang == LanguageId::Rust || lang == LanguageId::TypeScript) &&
        i + 1 < line.size() && line[i] == '/' && line[i + 1] == '*') {
      block = true;
      continue;
    }

    if ((lang == LanguageId::Python || lang == LanguageId::CMake || lang == LanguageId::Shell) &&
        line[i] == '#') {
      spans.push_back(HighlightSpan{i, line.size() - i, TokenKind::Comment});
      break;
    }

    if (lang == LanguageId::Asm && line[i] == ';') {
      spans.push_back(HighlightSpan{i, line.size() - i, TokenKind::Comment});
      break;
    }

    if (lang == LanguageId::Cpp && i == line.find_first_not_of(" \t") && line[i] == '#') {
      spans.push_back(HighlightSpan{i, line.size() - i, TokenKind::Preprocessor});
      break;
    }

    if (line[i] == '"' || line[i] == '\'') {
      const char quote = line[i];
      std::size_t j = i + 1;
      while (j < line.size()) {
        if (line[j] == '\\' && j + 1 < line.size()) {
          j += 2;
          continue;
        }
        if (line[j] == quote) {
          ++j;
          break;
        }
        ++j;
      }
      spans.push_back(HighlightSpan{i, j - i, TokenKind::String});
      i = j;
      continue;
    }

    if (std::isdigit(static_cast<unsigned char>(line[i]))) {
      std::size_t j = i + 1;
      while (j < line.size() && (std::isalnum(static_cast<unsigned char>(line[j])) ||
                                 line[j] == '.' || line[j] == '\'' || line[j] == '_')) {
        ++j;
      }
      spans.push_back(HighlightSpan{i, j - i, TokenKind::Number});
      i = j;
      continue;
    }

    if (is_ident_start(line[i])) {
      std::size_t j = i + 1;
      while (j < line.size() && is_ident_part(line[j])) {
        ++j;
      }
      const std::string word = line.substr(i, j - i);
      TokenKind kind = TokenKind::Plain;
      if (kw.find(word) != kw.end()) {
        kind = TokenKind::Keyword;
      } else if (j < line.size() && line[j] == '(') {
        kind = TokenKind::Function;
      } else if (!word.empty() && std::isupper(static_cast<unsigned char>(word[0]))) {
        kind = TokenKind::Type;
      }
      if (kind != TokenKind::Plain) {
        spans.push_back(HighlightSpan{i, j - i, kind});
      }
      i = j;
      continue;
    }

    ++i;
  }

  if (out_ends_in_comment) {
    *out_ends_in_comment = block;
  }
  return spans;
}

std::string SyntaxHighlighter::color_hex_for_token(TokenKind kind) {
  switch (kind) {
    case TokenKind::Keyword: return "#3B82F6";
    case TokenKind::Type: return "#38BDF8";
    case TokenKind::String: return "#10B981";
    case TokenKind::Comment: return "#5A6577";
    case TokenKind::Number: return "#F59E0B";
    case TokenKind::Preprocessor: return "#EF4444";
    case TokenKind::Function: return "#FFFFFF";
    case TokenKind::Attribute: return "#94A3B8";
    case TokenKind::Operator:
    case TokenKind::Plain:
    default: return "#F0F3F7";
  }
}

}  // namespace hhr::studio::editor
