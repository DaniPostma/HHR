#pragma once

#include "hhr/studio/theme/DotPatternState.hpp"

#include <cstdint>
#include <string>
#include <vector>

namespace hhr::studio::theme {

class DotMatrixRenderer {
 public:
  DotMatrixRenderer() = default;

  DotPatternState& state() noexcept { return state_; }
  [[nodiscard]] const DotPatternState& state() const noexcept { return state_; }

  // Renders pure #000000 canvas + crisp white reactive dot-matrix into RGBA8 buffer (headless & Vulkan/Cairo upload).
  void render_rgba_buffer(std::vector<std::uint8_t>& rgba_out, int width_px, int height_px) const;

  // Generates CSS background + live JS canvas hook string synced verbatim to DesignTokens for WebKit/GTK hosts.
  [[nodiscard]] static std::string build_webkit_canvas_script();
  [[nodiscard]] static std::string build_gtk_islands_css();

 private:
  DotPatternState state_;
};

}  // namespace hhr::studio::theme
