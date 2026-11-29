#include "hhr/studio/agent/ContextPacker.hpp"

#include <algorithm>
#include <sstream>

namespace hhr::studio::agent {

ContextPacker::ContextPacker(std::uint64_t max_budget_tokens)
    : max_budget_tokens_(max_budget_tokens == 0 ? 4096 : max_budget_tokens) {}

std::uint64_t ContextPacker::estimate_tokens(const std::string& text) {
  return (text.size() + 3U) / 4U;
}

PackedAgentContext ContextPacker::pack(const std::string& active_file,
                                         const std::string& active_text,
                                         int cursor_line,
                                         const std::vector<execution::CompilerDiagnostic>& diags,
                                         const std::string& git_diff) const {
  PackedAgentContext ctx;
  ctx.active_file = active_file;
  ctx.cursor_line = cursor_line < 1 ? 1 : cursor_line;
  ctx.diagnostics = diags;

  std::vector<std::string> lines;
  std::istringstream ss(active_text);
  std::string line;
  while (std::getline(ss, line)) {
    lines.push_back(line);
  }

  const int total_lines = static_cast<int>(lines.size());
  const int lo = std::max(1, ctx.cursor_line - 60);
  const int hi = std::min(total_lines, ctx.cursor_line + 60);

  if (total_lines > 0 && lo <= hi) {
    std::ostringstream slice;
    for (int ln = lo; ln <= hi; ++ln) {
      slice << ln << ": " << lines[static_cast<std::size_t>(ln - 1)] << "\n";
    }
    ContextSnippet snip;
    snip.path = active_file;
    snip.start_line = lo;
    snip.end_line = hi;
    snip.content = slice.str();
    snip.estimated_tokens = estimate_tokens(snip.content);
    ctx.total_estimated_tokens += snip.estimated_tokens;
    ctx.snippets.push_back(std::move(snip));
  }

  const std::uint64_t remaining = (ctx.total_estimated_tokens < max_budget_tokens_)
                                      ? (max_budget_tokens_ - ctx.total_estimated_tokens)
                                      : 0;
  if (remaining > 64 && !git_diff.empty()) {
    const std::size_t max_chars = static_cast<std::size_t>(remaining) * 4U;
    ctx.git_diff_summary =
        git_diff.size() <= max_chars ? git_diff : git_diff.substr(0, max_chars) + "\n...[trimmed]";
    ctx.total_estimated_tokens += estimate_tokens(ctx.git_diff_summary);
  }
  return ctx;
}

}  // namespace hhr::studio::agent
