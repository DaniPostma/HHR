#pragma once

#include "hhr/studio/agent/CommanderAgent.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

struct AgentMessageEntry {
  std::string role;  // "user" | "commander" | "tool"
  std::string text;
  std::string diff_preview;
};

class CommanderPanel {
 public:
  void set_model_label(std::string model_label);
  void append_message(AgentMessageEntry entry);
  void sync_tasks(std::vector<agent::SwarmTaskNode> tasks);

  [[nodiscard]] const std::vector<AgentMessageEntry>& messages() const noexcept { return messages_; }
  [[nodiscard]] const std::vector<agent::SwarmTaskNode>& tasks() const noexcept { return tasks_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::string model_label_ = "hhr-auto (local/cloud)";
  std::vector<AgentMessageEntry> messages_;
  std::vector<agent::SwarmTaskNode> tasks_;
};

}  // namespace hhr::studio::ui::panels
