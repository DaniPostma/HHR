#pragma once

#include <cstdint>
#include <functional>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace hhr::studio::core {

struct CommandContext {
  std::string project_root;
  std::string active_file;
  std::string argument;
  bool invoked_via_palette = false;
  bool invoked_via_shortcut = false;
};

struct CommandResult {
  bool executed = false;
  bool succeeded = true;
  std::string message;
};

struct CommandDescriptor {
  std::string id;
  std::string title;
  std::string category;
  std::string description;
  std::string icon_id;
  std::string shortcut_hint;
  bool show_in_palette = true;
  std::function<bool(const CommandContext&)> can_execute;
  std::function<CommandResult(const CommandContext&)> handler;
};

struct CommandUsageStats {
  std::uint64_t execution_count = 0;
  std::uint64_t last_used_seq = 0;
  double last_duration_ms = 0.0;
};

class CommandRegistry {
 public:
  CommandRegistry() = default;

  bool register_command(CommandDescriptor descriptor);
  bool unregister_command(const std::string& id);
  [[nodiscard]] bool has_command(const std::string& id) const;
  [[nodiscard]] std::optional<CommandDescriptor> find_command(const std::string& id) const;

  CommandResult execute(const std::string& id, const CommandContext& ctx = {});
  [[nodiscard]] bool is_enabled(const std::string& id, const CommandContext& ctx = {}) const;

  [[nodiscard]] std::vector<CommandDescriptor> list_all() const;
  [[nodiscard]] std::vector<CommandDescriptor> search(const std::string& query, std::size_t limit = 40) const;
  [[nodiscard]] CommandUsageStats usage_stats(const std::string& id) const;
  [[nodiscard]] std::size_t size() const;

 private:
  struct Entry {
    CommandDescriptor descriptor;
    CommandUsageStats stats;
  };

  mutable std::mutex mutex_;
  std::unordered_map<std::string, Entry> commands_;
  std::uint64_t use_seq_ = 0;
};

}  // namespace hhr::studio::core
