#pragma once

#include <cstdint>
#include <vector>

namespace hhr::studio::theme {

struct DotRippleWave {
  double origin_x = 0.0;
  double origin_y = 0.0;
  double radius = 0.0;
  double max_radius = 1200.0;
  double intensity = 0.0;
  bool active = false;
};

struct DotSample {
  double x = 0.0;
  double y = 0.0;
  double alpha = 0.08;
  double radius = 0.65;
};

class DotPatternState {
 public:
  DotPatternState() = default;

  void set_viewport(int width_px, int height_px, int spacing_px = 22);
  void set_cursor_position(double x, double y, bool hovered);
  void set_agent_throughput(double normalized_activity);
  void trigger_wavefront(double origin_x, double origin_y, double strength = 1.0);
  void step(double dt_seconds);

  [[nodiscard]] double evaluate_alpha_at(double x, double y) const;
  [[nodiscard]] std::vector<DotSample> sample_visible_dots() const;

  [[nodiscard]] int viewport_width() const noexcept { return width_px_; }
  [[nodiscard]] int viewport_height() const noexcept { return height_px_; }
  [[nodiscard]] int spacing() const noexcept { return spacing_px_; }
  [[nodiscard]] double clock_seconds() const noexcept { return time_seconds_; }

 private:
  int width_px_ = 1280;
  int height_px_ = 720;
  int spacing_px_ = 22;
  double cursor_x_ = -1000.0;
  double cursor_y_ = -1000.0;
  bool cursor_hovered_ = false;
  double agent_activity_ = 0.0;
  double time_seconds_ = 0.0;
  std::vector<DotRippleWave> waves_;
};

}  // namespace hhr::studio::theme
