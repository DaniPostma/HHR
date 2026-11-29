#include "hhr/studio/lsp/SymbolIndex.hpp"

#include <algorithm>
#include <cctype>
#include <filesystem>
#include <fstream>
#include <regex>
#include <sstream>

namespace hhr::studio::lsp {

namespace {

std::string to_lower(const std::string& s) {
  std::string out = s;
  for (char& ch : out) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  return out;
}

}  // namespace

void SymbolIndex::index_file(const std::string& file_path, const std::string& content) {
  symbols_.erase(std::remove_if(symbols_.begin(), symbols_.end(),
                                [&](const IndexedSymbol& s) { return s.file_path == file_path; }),
                 symbols_.end());

  static const std::regex class_rx(R"(^\s*(?:class|struct|enum\s+class|interface)\s+([A-Za-z_][A-Za-z0-9_]*))");
  static const std::regex fn_rx(R"(^\s*(?:def|fn|function|void|bool|int|auto|std::[A-Za-z0-9_:<>]+)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\()");

  std::istringstream ss(content);
  std::string line;
  int line_no = 1;
  while (std::getline(ss, line)) {
    std::smatch m;
    if (std::regex_search(line, m, class_rx)) {
      symbols_.push_back(IndexedSymbol{m[1].str(), "type", file_path, line_no});
    } else if (std::regex_search(line, m, fn_rx)) {
      symbols_.push_back(IndexedSymbol{m[1].str(), "function", file_path, line_no});
    }
    ++line_no;
  }
}

void SymbolIndex::index_directory(const std::string& root_dir, std::size_t max_files) {
  std::error_code ec;
  if (!std::filesystem::exists(root_dir, ec)) {
    return;
  }
  std::size_t count = 0;
  for (const auto& ent : std::filesystem::recursive_directory_iterator(
           root_dir, std::filesystem::directory_options::skip_permission_denied, ec)) {
    if (count >= max_files) {
      break;
    }
    if (!ent.is_regular_file(ec)) {
      continue;
    }
    const std::string p = ent.path().string();
    if (p.find("/.git/") != std::string::npos || p.find("/build/") != std::string::npos ||
        p.find("/node_modules/") != std::string::npos) {
      continue;
    }
    const std::string ext = ent.path().extension().string();
    if (ext != ".cpp" && ext != ".hpp" && ext != ".h" && ext != ".py" && ext != ".rs" &&
        ext != ".ts" && ext != ".js") {
      continue;
    }
    std::ifstream in(p);
    if (!in.is_open()) {
      continue;
    }
    std::ostringstream buf;
    buf << in.rdbuf();
    index_file(p, buf.str());
    ++count;
  }
}

void SymbolIndex::clear() {
  symbols_.clear();
}

std::vector<IndexedSymbol> SymbolIndex::symbols_in_file(const std::string& file_path) const {
  std::vector<IndexedSymbol> out;
  for (const auto& s : symbols_) {
    if (s.file_path == file_path) {
      out.push_back(s);
    }
  }
  return out;
}

std::vector<IndexedSymbol> SymbolIndex::query(const std::string& term, std::size_t limit) const {
  const std::string q = to_lower(term);
  std::vector<IndexedSymbol> out;
  for (const auto& s : symbols_) {
    if (q.empty() || to_lower(s.name).find(q) != std::string::npos) {
      out.push_back(s);
      if (out.size() >= limit) {
        break;
      }
    }
  }
  return out;
}

}  // namespace hhr::studio::lsp
