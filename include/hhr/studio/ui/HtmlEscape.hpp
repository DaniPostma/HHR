#pragma once

#include <sstream>
#include <string>
#include <string_view>

namespace hhr::studio::ui {

/**
 * Escape HTML metacharacters (&, <, >, ", ') for safe DOM text and attribute interpolation
 * inside Studio's offline WebKit/DOM panel and editor HTML renderers.
 */
inline void append_escaped_html(std::ostringstream& oss, std::string_view text) {
  for (const char ch : text) {
    switch (ch) {
      case '&': oss << "&amp;"; break;
      case '<': oss << "&lt;"; break;
      case '>': oss << "&gt;"; break;
      case '"': oss << "&quot;"; break;
      case '\'': oss << "&#39;"; break;
      default: oss << ch; break;
    }
  }
}

[[nodiscard]] inline std::string escape_html(std::string_view text) {
  std::ostringstream oss;
  append_escaped_html(oss, text);
  return oss.str();
}

}  // namespace hhr::studio::ui
