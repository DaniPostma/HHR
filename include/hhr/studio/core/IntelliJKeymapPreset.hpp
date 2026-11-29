#pragma once

#include "hhr/studio/core/KeymapRegistry.hpp"

namespace hhr::studio::core {

class IntelliJKeymapPreset {
 public:
  static void apply(KeymapRegistry& registry);
};

}  // namespace hhr::studio::core
