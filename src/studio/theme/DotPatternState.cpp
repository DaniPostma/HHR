#include "hhr/studio/theme/DotPatternState.hpp"
#include "hhr/studio/theme/DesignTokens.hpp"

#include <algorithm>
#include <cmath>

namespace hhr::studio::theme {

namespace {

double hash_grid(int gx, int gy) noexcept {
  std::uint32_t h = static_cast<std::uint32_t>(gx * 374761393 + gy * 668265263);
  h = (h ^ (h >> 13)) * 1274126177U;
  h ^= (h >> 16);
  return static_cast<double>(h & 0xFFFFU) / 65535.0;
}

}  // namespace

void DotPatternState::set_viewport(int width_px, int height_px, int spacing_px) {
  width_px_ = std::max(1, width_px);
  height_px_ = std::max(1, height_px);
  spacing_px_ = std::clamp(spacing_px, 12, 48);
}

void DotPatternState::set_cursor_position(double x, double y, bool hovered) {
  cursor_x_ = x;
  cursor_y_ = y;
  cursor_hovered_ = hovered;
}

void DotPatternState::set_agent_throughput(double normalized_activity) {
  agent_activity_ = std::clamp(normalized_activity, 0.0, 1.0);
}

void DotPatternState::trigger_wavefront(double origin_x, double origin_y, double strength) {
  DotRippleWave wave;
  wave.origin_x = origin_x;
  wave.origin_y = origin_y;
  wave.radius = 8.0;
  wave.max_radius = std::hypot(static_cast<double>(width_px_), static_cast<double>(height_px_)) + 120.0;
  wave.intensity = std::clamp(strength, 0.1, 1.0);
  wave.active = true;
  waves_.push_back(wave);
  if (waves_.size() > 6) {
    waves_.erase(waves_.begin());
  }
}

void DotPatternState::step(double dt_seconds) {
  const double dt = std::clamp(dt_seconds, 0.0, 0.1);
  time_seconds_ += dt;

  const double speed = 360.0 + agent_activity_ * 260.0;
  for (auto& wave : waves_) {
    if (!wave.active) {
      continue;
    }
    wave.radius += speed * dt;
    wave.intensity *= std::exp(-1.15 * dt);
    if (wave.radius > wave.max_radius || wave.intensity < 0.015) {
      wave.active = false;
    }
  }
  waves_.erase(std::remove_if(waves_.begin(), waves_.end(),
                              [](const DotRippleWave& w) { return !w.active; }),
               waves_.end());
}

double DotPatternState::evaluate_alpha_at(double x, double y) const {
  double alpha = DesignTokens::dot_base_alpha;

  // Cursor proximity Gaussian radial halo (140px default falloff).
  if (cursor_hovered_) {
    const double dx = x - cursor_x_;
    const double dy = y - cursor_y_;
    const double dist2 = dx * dx + dy * dy;
    const double sigma = DesignTokens::dot_cursor_radius_px * 0.45;
    const double falloff = std::exp(-dist2 / (2.0 * sigma * sigma));
    alpha += falloff * (DesignTokens::dot_cursor_peak_alpha - DesignTokens::dot_base_alpha);
  }

  // Idle subtle staggered raindrop shimmer + ambient directional wave under AI/build activity.
  const int gx = static_cast<int>(std::llround(x / static_cast<double>(spacing_px_)));
  const int gy = static_cast<int>(std::llround(y / static_cast<double>(spacing_px_)));
  const double phase = hash_grid(gx, gy) * 6.28318530718;
  const double shimmer = 0.5 + 0.5 * std::sin(time_seconds_ * 1.45 + phase);
  if (shimmer > 0.90) {
    alpha += (shimmer - 0.90) * 1.1;
  }

  if (agent_activity_ > 0.01) {
    const double sweep =
        std::sin((x * 0.014 + y * 0.008) - time_seconds_ * (3.2 + agent_activity_ * 4.5));
    if (sweep > 0.25) {
      alpha += (sweep - 0.25) * 0.16 * agent_activity_;
    }
  }

  // Discrete ring ripples triggered by compiler runs / agent milestones.
  for (const auto& wave : waves_) {
    const double dist = std::hypot(x - wave.origin_x, y - wave.origin_y);
    const double band = std::abs(dist - wave.radius);
    if (band < 72.0) {
      const double ring = std::exp(-(band * band) / (2.0 * 24.0 * 24.0));
      alpha += ring * wave.intensity * (DesignTokens::dot_wave_peak_alpha - DesignTokens::dot_base_alpha);
    }
  }

  return std::clamp(alpha, 0.04, 0.58);
}

std::vector<DotSample> DotPatternState::sample_visible_dots() const {
  std::vector<DotSample> dots;
  const int cols = (width_px_ / spacing_px_) + 2;
  const int rows = (height_px_ / spacing_px_) + 2;
  dots.reserve(static_cast<std::size_t>(cols * rows));

  const double offset = static_cast<double>(spacing_px_) * 0.5;
  for (int r = 0; r < rows; ++r) {
    const double y = offset + static_cast<double>(r * spacing_px_);
    if (y > static_cast<double>(height_px_)) {
      break;
    }
    for (int c = 0; c < cols; ++c) {
      const double x = offset + static_cast<double>(c * spacing_px_);
      if (x > static_cast<double>(width_px_)) {
        break;
      }
      dots.push_back(DotSample{x, y, evaluate_alpha_at(x, y), DesignTokens::dot_radius_px});
    }
  }
  return dots;
}

}  // namespace hhr::studio::theme
