#include "hhr/studio/agent/CommanderAgent.hpp"

#include <algorithm>

namespace hhr::studio::agent {

std::vector<SwarmTaskNode> CommanderAgent::decompose_goal(const std::string& goal_prompt,
                                                          const std::string& project_root) {
  tasks_.clear();

  SwarmTaskNode plan;
  plan.id = "task-plan";
  plan.role = "Architect";
  plan.title = "Analyze workspace & partition goal: " + goal_prompt.substr(0, 64);
  plan.owned_paths = {project_root};
  plan.state = WorkerState::Completed;
  plan.progress_0_to_1 = 1.0;
  plan.output_summary = "Workspace indexed and partitioned into worker lanes.";

  SwarmTaskNode impl;
  impl.id = "task-implement";
  impl.role = "Systems Engineer";
  impl.title = "Implement C++/module changes";
  impl.dependencies = {"task-plan"};
  impl.state = WorkerState::Running;
  impl.progress_0_to_1 = 0.25;

  SwarmTaskNode verify;
  verify.id = "task-verify";
  verify.role = "Build & Test Verifier";
  verify.title = "Run CMake build, CTest suite & diagnostics check";
  verify.dependencies = {"task-implement"};
  verify.state = WorkerState::Queued;
  verify.progress_0_to_1 = 0.0;

  tasks_.push_back(std::move(plan));
  tasks_.push_back(std::move(impl));
  tasks_.push_back(std::move(verify));
  return tasks_;
}

bool CommanderAgent::update_task_state(const std::string& task_id,
                                       WorkerState state,
                                       double progress,
                                       const std::string& summary) {
  for (auto& t : tasks_) {
    if (t.id == task_id) {
      t.state = state;
      t.progress_0_to_1 = std::clamp(progress, 0.0, 1.0);
      if (!summary.empty()) {
        t.output_summary = summary;
      }
      return true;
    }
  }
  return false;
}

double CommanderAgent::overall_progress() const {
  if (tasks_.empty()) {
    return 0.0;
  }
  double sum = 0.0;
  for (const auto& t : tasks_) {
    sum += t.progress_0_to_1;
  }
  return sum / static_cast<double>(tasks_.size());
}

bool CommanderAgent::all_finished() const {
  if (tasks_.empty()) {
    return true;
  }
  return std::all_of(tasks_.begin(), tasks_.end(), [](const SwarmTaskNode& t) {
    return t.state == WorkerState::Completed || t.state == WorkerState::Failed;
  });
}

}  // namespace hhr::studio::agent
