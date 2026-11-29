#include "hhr/studio/ui/panels/CommanderPanel.hpp"

#include <sstream>

namespace hhr::studio::ui::panels {

void CommanderPanel::set_model_label(std::string model_label) {
  if (!model_label.empty()) {
    model_label_ = std::move(model_label);
  }
}

void CommanderPanel::append_message(AgentMessageEntry entry) {
  messages_.push_back(std::move(entry));
}

void CommanderPanel::sync_tasks(std::vector<agent::SwarmTaskNode> tasks) {
  tasks_ = std::move(tasks);
}

std::string CommanderPanel::render_html() const {
  std::ostringstream oss;
  oss << "<div class=\"island panel-commander\" style=\"padding:10px;display:flex;flex-direction:column;gap:8px;\">"
      << "<div style=\"display:flex;justify-content:space-between;font-size:11px;color:#94A3B8;\">"
      << "<strong style=\"color:#FFFFFF;\">AI COMMANDER</strong>"
      << "<span style=\"color:#38BDF8;\">" << model_label_ << "</span></div>";

  if (!tasks_.empty()) {
    oss << "<div style=\"border:1px solid #1C2128;border-radius:6px;padding:6px;background:#07080A;\">";
    for (const auto& t : tasks_) {
      const char* color = t.state == agent::WorkerState::Completed ? "#10B981"
                          : t.state == agent::WorkerState::Running ? "#3B82F6"
                          : t.state == agent::WorkerState::Failed  ? "#EF4444"
                                                                   : "#5A6577";
      oss << "<div style=\"font-size:11px;color:#F0F3F7;padding:2px 0;\">"
          << "<span style=\"color:" << color << ";\">●</span> [" << t.role << "] " << t.title << "</div>";
    }
    oss << "</div>";
  }

  for (const auto& m : messages_) {
    oss << "<div style=\"padding:8px;border-radius:6px;background:#07080A;border:1px solid #1C2128;\">"
        << "<div style=\"font-size:10px;color:#3B82F6;margin-bottom:3px;\">" << m.role << "</div>"
        << "<div style=\"font-size:12px;color:#F0F3F7;\">" << m.text << "</div></div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
