#include "hhr/studio/editor/CompletionEngine.hpp"

#include <algorithm>
#include <cctype>
#include <unordered_set>

namespace hhr::studio::editor {

namespace {

std::string lower(const std::string& s) {
  std::string out = s;
  for (char& ch : out) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  return out;
}

}  // namespace

void CompletionEngine::set_lsp_items(std::vector<CompletionCandidate> items) {
  lsp_items_ = std::move(items);
}

std::vector<CompletionCandidate> CompletionEngine::suggest(const std::string& document_text,
                                                           const std::string& prefix,
                                                           LanguageId lang,
                                                           std::size_t limit) const {
  std::vector<CompletionCandidate> candidates;
  std::unordered_set<std::string> seen;
  const std::string q = lower(prefix);

  auto push_if_matches = [&](const CompletionCandidate& c, int base_score) {
    if (!seen.insert(c.label).second) {
      return;
    }
    const std::string l = lower(c.label);
    if (!q.empty()) {
      if (l.rfind(q, 0) == 0) {
        CompletionCandidate copy = c;
        copy.score = base_score + 200;
        candidates.push_back(std::move(copy));
      } else if (l.find(q) != std::string::npos) {
        CompletionCandidate copy = c;
        copy.score = base_score + 60;
        candidates.push_back(std::move(copy));
      }
    } else {
      CompletionCandidate copy = c;
      copy.score = base_score;
      candidates.push_back(std::move(copy));
    }
  };

  for (const auto& lsp : lsp_items_) {
    push_if_matches(lsp, 500);
  }

  std::string token;
  for (char ch : document_text) {
    if (std::isalnum(static_cast<unsigned char>(ch)) || ch == '_') {
      token.push_back(ch);
    } else {
      if (token.size() >= 3 && token != prefix) {
        push_if_matches(CompletionCandidate{token, "buffer", token, "identifier", 0}, 200);
      }
      token.clear();
    }
  }
  if (token.size() >= 3 && token != prefix) {
    push_if_matches(CompletionCandidate{token, "buffer", token, "identifier", 0}, 200);
  }

  if (lang == LanguageId::Cpp) {
    for (const char* kw : {"constexpr", "noexcept", "std::string", "std::vector", "std::unique_ptr", "nullptr"}) {
      push_if_matches(CompletionCandidate{kw, "C++20", kw, "keyword", 0}, 100);
    }
  }

  std::sort(candidates.begin(), candidates.end(),
            [](const CompletionCandidate& a, const CompletionCandidate& b) {
              if (a.score != b.score) {
                return a.score > b.score;
              }
              return a.label < b.label;
            });
  if (candidates.size() > limit) {
    candidates.resize(limit);
  }
  return candidates;
}

}  // namespace hhr::studio::editor
