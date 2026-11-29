#pragma once

#include "hhr/studio/docking/DockManager.hpp"

#include <string>

namespace hhr::studio::docking {

class LayoutSerializer {
 public:
  static bool save(const DockManager& dock, const std::string& file_path);
  static bool load(DockManager& dock, const std::string& file_path);
};

}  // namespace hhr::studio::docking
