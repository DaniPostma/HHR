#include "hhr/studio/core/CommandRegistry.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>

namespace hhr::studio::core {

namespace {

std::string to_lower_copy(const std::string& input) {
  std::string out = input;
  for (char& ch : out) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  return out;
}

int score_subsequence(const std::string& needle, const std::string& haystack) {
  if (needle.empty()) {
    return 1;
  }
  const std::string n = to_lower_copy(needle);
  const std::string h = to_lower_copy(haystack);

  if (h == n) {
    return 1000;
  }
  if (h.rfind(n, 0) == 0) {
    return 650;
  }
  if (h.find(n) != std::string::npos) {
    return 350;
  }

  std::size_t ni = 0;
  int score = 0;
  int consecutive = 0;
  for (std::size_t hi = 0; hi < h.size() && ni < n.size(); ++hi) {
    if (h[hi] == n[ni]) {
      ++ni;
      ++consecutive;
      score += 12 + consecutive * 6;
    } else {
      consecutive = 0;
    }
  }
  return ni == n.size() ? score : -1;
}

}  // namespace

bool CommandRegistry::register_command(CommandDescriptor descriptor) {
  if (descriptor.id.empty() || !descriptor.handler) {
    return false;
  }
  std::lock_guard<std::mutex> lock(mutex_);
  Entry entry;
  entry.descriptor = std::move(descriptor);
  auto existing = commands_.find(entry.descriptor.id);
  if (existing != commands_.end()) {
    entry.stats = existing->second.stats;
  }
  commands_[entry.descriptor.id] = std::move(entry);
  return true;
}

bool CommandRegistry::unregister_command(const std::string& id) {
  std::lock_guard<std::mutex> lock(mutex_);
  return commands_.erase(id) > 0;
}

bool CommandRegistry::has_command(const std::string& id) const {
  std::lock_guard<std::mutex> lock(mutex_);
  return commands_.find(id) != commands_.end();
}

std::optional<CommandDescriptor> CommandRegistry::find_command(const std::string& id) const {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = commands_.find(id);
  if (it == commands_.end()) {
    return std::nullopt;
  }
  return it->second.descriptor;
}

bool CommandRegistry::is_enabled(const std::string& id, const CommandContext& ctx) const {
  std::function<bool(const CommandContext&)> predicate;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = commands_.find(id);
    if (it == commands_.end()) {
      return false;
    }
    predicate = it->second.descriptor.can_execute;
  }
  return predicate ? predicate(ctx) : true;
}

CommandResult CommandRegistry::execute(const std::string& id, const CommandContext& ctx) {
  CommandDescriptor desc;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = commands_.find(id);
    if (it == commands_.end()) {
      return CommandResult{false, false, "Command not registered: " + id};
    }
    desc = it->second.descriptor;
  }

  if (desc.can_execute && !desc.can_execute(ctx)) {
    return CommandResult{false, false, "Command disabled in current context: " + id};
  }

  const auto start = std::chrono::steady_clock::now();
  CommandResult res = desc.handler(ctx);
  res.executed = true;
  const auto end = std::chrono::steady_clock::now();
  const double elapsed_ms = std::chrono::duration<double, std::milli>(end - start).count();

  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = commands_.find(id);
    if (it != commands_.end()) {
      ++it->second.stats.execution_count;
      it->second.stats.last_used_seq = ++use_seq_;
      it->second.stats.last_duration_ms = elapsed_ms;
    }
  }
  return res;
}

std::vector<CommandDescriptor> CommandRegistry::list_all() const {
  std::lock_guard<std::mutex> lock(mutex_);
  std::vector<CommandDescriptor> out;
  out.reserve(commands_.size());
  for (const auto& [_, entry] : commands_) {
    out.push_back(entry.descriptor);
  }
  std::sort(out.begin(), out.end(), [](const CommandDescriptor& a, const CommandDescriptor& b) {
    if (a.category != b.category) {
      return a.category < b.category;
    }
    return a.title < b.title;
  });
  return out;
}

std::vector<CommandDescriptor> CommandRegistry::search(const std::string& query,
                                                     std::size_t limit) const {
  struct RankedItem {
    int score;
    std::uint64_t recent_seq;
    CommandDescriptor desc;
  };

  std::vector<RankedItem> ranked;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    for (const auto& [_, entry] : commands_) {
      if (!entry.descriptor.show_in_palette) {
        continue;
      }
      const int title_score = score_subsequence(query, entry.descriptor.title);
      const int id_score = score_subsequence(query, entry.descriptor.id);
      const int cat_score = score_subsequence(query, entry.descriptor.category);
      const int best = std::max({title_score, id_score - 10, cat_score - 25});
      if (query.empty() || best > 0) {
        ranked.push_back(RankedItem{
            best + (entry.stats.execution_count > 0 ? 40 : 0),
            entry.stats.last_used_seq,
            entry.descriptor,
        });
      }
    }
  }

  std::sort(ranked.begin(), ranked.end(), [](const RankedItem& a, const RankedItem& b) {
    if (a.score != b.score) {
      return a.score > b.score;
    }
    if (a.recent_seq != b.recent_seq) {
      return a.recent_seq > b.recent_seq;
    }
    return a.desc.title < b.desc.title;
  });

  if (ranked.size() > limit) {
    ranked.resize(limit);
  }

  std::vector<CommandDescriptor> result;
  result.reserve(ranked.size());
  for (auto& item : ranked) {
    result.push_back(std::move(item.desc));
  }
  return result;
}

CommandUsageStats CommandRegistry::usage_stats(const std::string& id) const {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = commands_.find(id);
  return it == commands_.end() ? CommandUsageStats{} : it->second.stats;
}

std::size_t CommandRegistry::size() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return commands_.size();
}

}  // namespace hhr::studio::core
