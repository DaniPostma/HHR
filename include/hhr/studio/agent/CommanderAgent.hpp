#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace hhr::studio::agent {

enum class WorkerState {
  Queued,
  Running,
  Completed,
  Failed
};

struct SwarmTaskNode {
  std::string id;
  std::string role;
  std::string title;
  std::vector<std::string> owned_paths;
  std::vector<std::string> dependencies;
  WorkerState state = WorkerState::Queued;
  double progress_0_to_1 = 0.0;
  std::uint64_t tokens_spent = 0;
  std::string output_summary;
};

class CommanderAgent {
 public:
  std::vector<SwarmTaskNode> decompose_goal(const std::string& goal_prompt,
                                            const std::string& project_root);
  bool update_task_state(const std::string& task_id,
                         WorkerState state,
                         double progress,
                         const std::string& summary = {});
  [[nodiscard]] const std::vector<SwarmTaskNode>& tasks() const noexcept { return tasks_; }
  [[nodiscard]] double overall_progress() const;
  [[nodiscard]] bool all_finished() const;

 private:
  std::vector<SwarmTaskNode> tasks_;
};

}  // namespace hhr::studio::agent
