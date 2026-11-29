#pragma once

#include "hhr/studio/execution/GdbMiDriver.hpp"

#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

class DebugVariablesPanel {
 public:
  void set_variables(std::vector<execution::DebugVariable> vars);
  void clear();
  [[nodiscard]] const std::vector<execution::DebugVariable>& variables() const noexcept { return vars_; }
  [[nodiscard]] std::string render_html() const;

 private:
  std::vector<execution::DebugVariable> vars_;
};

}  // namespace hhr::studio::ui::panels
