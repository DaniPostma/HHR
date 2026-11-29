#include "syntax_diff.hpp"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <unordered_set>

namespace hhr_gui {
namespace {

const std::unordered_set<std::string>& keywords_set() {
  static const std::unordered_set<std::string> kws = {
      "const", "let", "var", "function", "async", "await", "return", "if", "else", "for", "while",
      "switch", "case", "break", "continue", "try", "catch", "finally", "throw", "new", "class",
      "extends", "import", "from", "export", "default", "require", "module", "def", "fn", "pub",
      "struct", "impl", "enum", "match", "type", "interface", "true", "false", "null", "undefined",
      "void", "auto", "using", "namespace", "include", "int", "double", "bool", "char", "std",
  };
  return kws;
}

bool is_ident_start(char c) {
  unsigned char uc = static_cast<unsigned char>(c);
  return std::isalpha(uc) || c == '_' || c == '$';
}

bool is_ident_cont(char c) {
  unsigned char uc = static_cast<unsigned char>(c);
  return std::isalnum(uc) || c == '_' || c == '$';
}

bool is_num_cont(char c) {
  unsigned char uc = static_cast<unsigned char>(c);
  return std::isxdigit(uc) || c == '.' || c == 'x' || c == 'X' || c == '_';
}

bool parse_hunk_header(const std::string& line, int& old_ln, int& new_ln) {
  if (line.rfind("@@ ", 0) != 0) return false;
  size_t minus_pos = line.find('-');
  size_t plus_pos = line.find('+');
  if (minus_pos == std::string::npos || plus_pos == std::string::npos || plus_pos < minus_pos) return false;
  old_ln = std::max(0, std::atoi(line.c_str() + minus_pos + 1));
  new_ln = std::max(0, std::atoi(line.c_str() + plus_pos + 1));
  return line.find(" @@", plus_pos) != std::string::npos;
}

} // namespace

std::string escape_html(const std::string& input) {
  std::string out;
  out.reserve(input.size() + 16);
  for (char c : input) {
    if (c == '&') out += "&amp;";
    else if (c == '<') out += "&lt;";
    else if (c == '>') out += "&gt;";
    else if (c == '"') out += "&quot;";
    else out.push_back(c);
  }
  return out;
}

std::string lang_from_title(const std::string& title) {
  size_t dot = title.rfind('.');
  if (dot == std::string::npos || dot + 1 >= title.size()) return "";
  std::string ext = title.substr(dot + 1);
  while (!ext.empty() && std::isspace(static_cast<unsigned char>(ext.back()))) ext.pop_back();
  for (char& c : ext) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  if (ext == "mjs" || ext == "cjs" || ext == "jsx") return "js";
  if (ext == "tsx") return "ts";
  if (ext == "sh") return "bash";
  if (ext == "yml") return "yaml";
  if (ext == "hpp" || ext == "h" || ext == "cc") return "cpp";
  return ext;
}

std::string highlight_code_line(const std::string& raw_line, const std::string& lang) {
  std::string lower_lang = lang;
  for (char& c : lower_lang) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));

  size_t trim_i = 0;
  while (trim_i < raw_line.size() && std::isspace(static_cast<unsigned char>(raw_line[trim_i]))) trim_i++;
  std::string trimmed = raw_line.substr(trim_i);
  if (trimmed.rfind("//", 0) == 0 ||
      ((lower_lang == "py" || lower_lang == "python" || lower_lang == "sh" || lower_lang == "bash" || lower_lang == "yaml") &&
       !trimmed.empty() && trimmed[0] == '#')) {
    return "<span class=\"tok-cm\">" + escape_html(raw_line) + "</span>";
  }

  const auto& kws = keywords_set();
  std::string out;
  out.reserve(raw_line.size() * 2);
  size_t i = 0;
  const size_t n = raw_line.size();

  while (i < n) {
    char ch = raw_line[i];
    if (ch == '\'' || ch == '"' || ch == '`') {
      size_t j = i + 1;
      while (j < n) {
        if (raw_line[j] == '\\') {
          j += (j + 1 < n) ? 2 : 1;
          continue;
        }
        if (raw_line[j] == ch) {
          j++;
          break;
        }
        j++;
      }
      out += "<span class=\"tok-str\">" + escape_html(raw_line.substr(i, j - i)) + "</span>";
      i = j;
      continue;
    }
    if (ch == '/' && i + 1 < n && raw_line[i + 1] == '/') {
      out += "<span class=\"tok-cm\">" + escape_html(raw_line.substr(i)) + "</span>";
      break;
    }
    if (is_ident_start(ch)) {
      size_t j = i + 1;
      while (j < n && is_ident_cont(raw_line[j])) j++;
      std::string word = raw_line.substr(i, j - i);
      if (kws.count(word)) {
        out += "<span class=\"tok-kw\">" + escape_html(word) + "</span>";
      } else {
        out += escape_html(word);
      }
      i = j;
      continue;
    }
    if (std::isdigit(static_cast<unsigned char>(ch)) && (i == 0 || !is_ident_cont(raw_line[i - 1]))) {
      size_t j = i + 1;
      while (j < n && is_num_cont(raw_line[j])) j++;
      out += "<span class=\"tok-num\">" + escape_html(raw_line.substr(i, j - i)) + "</span>";
      i = j;
      continue;
    }
    out += escape_html(std::string(1, ch));
    i++;
  }
  return out;
}

std::string highlight_code_block(const std::string& code, const std::string& lang) {
  std::string out;
  size_t start = 0;
  while (start <= code.size()) {
    size_t nl = code.find('\n', start);
    if (nl == std::string::npos) {
      std::string line = code.substr(start);
      if (!line.empty() && line.back() == '\r') line.pop_back();
      out += highlight_code_line(line, lang);
      break;
    }
    std::string line = code.substr(start, nl - start);
    if (!line.empty() && line.back() == '\r') line.pop_back();
    out += highlight_code_line(line, lang);
    out.push_back('\n');
    start = nl + 1;
  }
  return out;
}

std::vector<AnnotatedDiffRow> annotate_diff_lines(const std::vector<std::string>& lines) {
  int old_ln = 1;
  int new_ln = 1;
  std::vector<AnnotatedDiffRow> out;
  out.reserve(lines.size());
  for (const auto& raw : lines) {
    int parsed_old = 0;
    int parsed_new = 0;
    if (parse_hunk_header(raw, parsed_old, parsed_new)) {
      old_ln = parsed_old;
      new_ln = parsed_new;
      out.push_back({raw, "meta", 0});
      continue;
    }
    if (raw.rfind("+++", 0) == 0 || raw.rfind("---", 0) == 0) {
      out.push_back({raw, "meta", 0});
      continue;
    }
    if (!raw.empty() && raw[0] == '-') {
      out.push_back({raw, "del", std::max(1, old_ln++)});
      continue;
    }
    if (!raw.empty() && raw[0] == '+') {
      out.push_back({raw, "add", std::max(1, new_ln++)});
      continue;
    }
    int ln = std::max(1, new_ln);
    new_ln++;
    old_ln++;
    out.push_back({raw, "ctx", ln});
  }
  return out;
}

RenderedDiff render_diff_html(const std::vector<std::string>& diff_lines, const std::string& file_title, bool expanded) {
  RenderedDiff res;
  const std::string lang = lang_from_title(file_title);
  const auto annotated = annotate_diff_lines(diff_lines);

  for (const auto& l : diff_lines) {
    if (!l.empty() && l[0] == '+' && l.rfind("+++", 0) != 0) res.added++;
    else if (!l.empty() && l[0] == '-' && l.rfind("---", 0) != 0) res.removed++;
  }

  std::vector<AnnotatedDiffRow> pool;
  for (const auto& row : annotated) {
    if (row.kind != "meta" && (!row.raw.empty() || row.line_num > 0)) pool.push_back(row);
  }
  const std::vector<AnnotatedDiffRow>& source = pool.empty() ? annotated : pool;

  std::vector<AnnotatedDiffRow> visible = source;
  int collapsed_truncated = 0;

  if (!expanded && source.size() > 10) {
    int first_change = -1;
    for (size_t i = 0; i < source.size(); ++i) {
      if (source[i].kind == "add" || source[i].kind == "del") {
        first_change = static_cast<int>(i);
        break;
      }
    }
    size_t start_idx = first_change > 1 ? static_cast<size_t>(first_change - 1) : 0;
    size_t end_idx = std::min(source.size(), start_idx + 7);
    std::vector<AnnotatedDiffRow> slice(source.begin() + start_idx, source.begin() + end_idx);

    std::vector<AnnotatedDiffRow> dels, adds;
    for (const auto& e : source) {
      if (e.kind == "del") dels.push_back(e);
      else if (e.kind == "add") adds.push_back(e);
    }
    bool slice_has_del = std::any_of(slice.begin(), slice.end(), [](const AnnotatedDiffRow& e) { return e.kind == "del"; });
    bool slice_has_add = std::any_of(slice.begin(), slice.end(), [](const AnnotatedDiffRow& e) { return e.kind == "add"; });

    if (!dels.empty() && !adds.empty() && (!slice_has_del || !slice_has_add)) {
      visible.clear();
      size_t hd = std::min<size_t>(3, dels.size());
      size_t ha = std::min<size_t>(4, adds.size());
      for (size_t i = 0; i < hd; ++i) visible.push_back(dels[i]);
      if (dels.size() > hd) {
        size_t rem_d = dels.size() - hd;
        visible.push_back({"… -" + std::to_string(rem_d) + " more removed line" + (rem_d == 1 ? "" : "s"), "divider", 0});
      }
      for (size_t i = 0; i < ha; ++i) visible.push_back(adds[i]);
      collapsed_truncated = std::max(0, static_cast<int>(source.size()) - static_cast<int>(hd + ha));
    } else {
      visible = slice;
      collapsed_truncated = std::max(0, static_cast<int>(source.size()) - static_cast<int>(start_idx + slice.size()));
    }
  }

  std::string rows_html;
  for (const auto& entry : visible) {
    if (entry.kind == "divider") {
      rows_html += "<div class=\"diff-row divider\">" + escape_html(entry.raw) + "</div>";
      continue;
    }
    if (entry.kind == "meta") {
      rows_html += "<div class=\"diff-row meta\"><span class=\"diff-gutter\"></span><span class=\"diff-code\">" + escape_html(entry.raw) + "</span></div>";
      continue;
    }
    std::string sign = (entry.kind == "add") ? "+" : (entry.kind == "del" ? "-" : " ");
    std::string num_str = entry.line_num > 0 ? std::to_string(entry.line_num) : "";
    std::string body = entry.raw.size() > 1 ? entry.raw.substr(1) : "";
    std::string code_html = highlight_code_line(body, lang);
    rows_html += "<div class=\"diff-row " + entry.kind + "\"><span class=\"diff-gutter\"><span>" + num_str + "</span><span>" + sign + "</span></span><span class=\"diff-code\">" + code_html + "</span></div>";
  }

  std::string foot_html;
  if (source.size() > 10) {
    std::string label = expanded
        ? ("Showing all " + std::to_string(source.size()) + " lines · click to collapse")
        : ("… " + std::to_string(collapsed_truncated) + " more lines · click to expand full diff");
    foot_html = "<div class=\"diff-foot\" data-diff-toggle=\"1\"><span>" + label + "</span><span>" + (expanded ? "Collapse" : "Expand") + "</span></div>";
  }

  res.html = "<div class=\"diff-view\">" + rows_html + foot_html + "</div>";
  return res;
}

} // namespace hhr_gui
