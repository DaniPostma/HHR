#include "hhr/studio/docking/LayoutSerializer.hpp"

#include <filesystem>
#include <fstream>
#include <sstream>

namespace hhr::studio::docking {

bool LayoutSerializer::save(const DockManager& dock, const std::string& file_path) {
  std::error_code ec;
  const std::filesystem::path target(file_path);
  if (target.has_parent_path()) {
    std::filesystem::create_directories(target.parent_path(), ec);
    if (ec) {
      return false;
    }
  }
  std::ofstream out(target, std::ios::trunc);
  if (!out.is_open()) {
    return false;
  }
  out << "left_width=" << dock.left_width() << "\n";
  out << "right_width=" << dock.right_width() << "\n";
  out << "bottom_height=" << dock.bottom_height() << "\n";
  for (const auto& tool : dock.list_tools()) {
    out << "panel." << tool.id << "=" << static_cast<int>(tool.current_zone) << ":"
        << (tool.visible ? 1 : 0) << "\n";
  }
  return out.good();
}

bool LayoutSerializer::load(DockManager& dock, const std::string& file_path) {
  std::ifstream in(file_path);
  if (!in.is_open()) {
    return false;
  }
  std::string line;
  while (std::getline(in, line)) {
    const auto eq = line.find('=');
    if (eq == std::string::npos) {
      continue;
    }
    const std::string key = line.substr(0, eq);
    const std::string val = line.substr(eq + 1);
    if (key == "left_width") {
      dock.set_left_width(std::stoi(val));
    } else if (key == "right_width") {
      dock.set_right_width(std::stoi(val));
    } else if (key == "bottom_height") {
      dock.set_bottom_height(std::stoi(val));
    } else if (key.rfind("panel.", 0) == 0) {
      const std::string id = key.substr(6);
      const auto colon = val.find(':');
      if (colon == std::string::npos) {
        continue;
      }
      const int zone_idx = std::stoi(val.substr(0, colon));
      const bool visible = val.substr(colon + 1) == "1";
      dock.move_panel(id, static_cast<DockZone>(zone_idx));
      if (visible) {
        dock.show_panel(id);
      } else {
        dock.hide_panel(id);
      }
    }
  }
  return true;
}

}  // namespace hhr::studio::docking
