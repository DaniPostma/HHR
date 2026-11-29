#include "hhr/studio/theme/DotMatrixRenderer.hpp"
#include "hhr/studio/theme/DesignTokens.hpp"

#include <algorithm>
#include <cmath>
#include <sstream>

namespace hhr::studio::theme {

void DotMatrixRenderer::render_rgba_buffer(std::vector<std::uint8_t>& rgba_out,
                                           int width_px,
                                           int height_px) const {
  const int w = std::max(1, width_px);
  const int h = std::max(1, height_px);
  rgba_out.assign(static_cast<std::size_t>(w) * static_cast<std::size_t>(h) * 4U, 0U);

  // Fill pure #000000 obsidian canvas with full opaque alpha (0,0,0,255).
  for (std::size_t i = 3; i < rgba_out.size(); i += 4) {
    rgba_out[i] = 255;
  }

  DotPatternState local = state_;
  local.set_viewport(w, h, state_.spacing());
  const auto dots = local.sample_visible_dots();

  for (const auto& dot : dots) {
    const int cx = static_cast<int>(std::llround(dot.x));
    const int cy = static_cast<int>(std::llround(dot.y));
    const std::uint8_t lum = static_cast<std::uint8_t>(std::clamp(dot.alpha * 255.0, 8.0, 255.0));

    auto plot = [&](int px, int py, std::uint8_t val) {
      if (px < 0 || px >= w || py < 0 || py >= h) {
        return;
      }
      const std::size_t idx = (static_cast<std::size_t>(py) * static_cast<std::size_t>(w) +
                               static_cast<std::size_t>(px)) * 4U;
      const std::uint8_t peak = std::max(rgba_out[idx], val);
      rgba_out[idx] = peak;
      rgba_out[idx + 1] = peak;
      rgba_out[idx + 2] = peak;
    };

    plot(cx, cy, lum);
    // Crisp 1.3px subpixel halo only when illuminated by cursor or wavefront.
    if (dot.alpha > 0.18) {
      const std::uint8_t fringe = static_cast<std::uint8_t>(lum / 3);
      plot(cx + 1, cy, fringe);
      plot(cx, cy + 1, fringe);
    }
  }
}

std::string DotMatrixRenderer::build_webkit_canvas_script() {
  std::ostringstream oss;
  oss << R"(
(function() {
  const existing = document.getElementById('hhr-dot-matrix-canvas');
  if (existing) return;
  const canvas = document.createElement('canvas');
  canvas.id = 'hhr-dot-matrix-canvas';
  Object.assign(canvas.style, {
    position: 'fixed', inset: '0', width: '100vw', height: '100vh',
    pointerEvents: 'none', zIndex: '0', background: '#000000'
  });
  document.documentElement.style.background = '#000000';
  document.body.style.background = '#000000';
  document.body.prepend(canvas);

  const ctx = canvas.getContext('2d');
  const spacing = )" << DesignTokens::dot_spacing_px << R"(;
  const radius = )" << DesignTokens::dot_radius_px << R"(;
  let cursorX = -9999, cursorY = -9999, hovered = false;
  let activity = 0.0, t = 0.0;
  const waves = [];

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', (e) => { cursorX = e.clientX; cursorY = e.clientY; hovered = true; });
  window.addEventListener('pointerleave', () => { hovered = false; });
  window.__hhrDotWave = (x, y, s = 1.0) => waves.push({ x, y, r: 8, s });
  window.__hhrSetActivity = (v) => { activity = Math.max(0, Math.min(1, Number(v) || 0)); };
  resize();

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now; t += dt;
    for (let i = waves.length - 1; i >= 0; --i) {
      waves[i].r += (360 + activity * 260) * dt;
      waves[i].s *= Math.exp(-1.15 * dt);
      if (waves[i].s < 0.02) waves.splice(i, 1);
    }
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);
    const cols = Math.ceil(window.innerWidth / spacing) + 1;
    const rows = Math.ceil(window.innerHeight / spacing) + 1;
    for (let r = 0; r < rows; ++r) {
      const y = spacing * 0.5 + r * spacing;
      for (let c = 0; c < cols; ++c) {
        const x = spacing * 0.5 + c * spacing;
        let a = )" << DesignTokens::dot_base_alpha << R"(;
        if (hovered) {
          const d2 = (x - cursorX) * (x - cursorX) + (y - cursorY) * (y - cursorY);
          a += Math.exp(-d2 / (2 * 63 * 63)) * 0.34;
        }
        const phase = (((c * 374761393 + r * 668265263) ^ 0x5bd1e995) & 255) * 0.0246;
        const sh = 0.5 + 0.5 * Math.sin(t * 1.45 + phase);
        if (sh > 0.90) a += (sh - 0.90) * 1.1;
        if (activity > 0.01) {
          const sw = Math.sin(x * 0.014 + y * 0.008 - t * (3.2 + activity * 4.5));
          if (sw > 0.25) a += (sw - 0.25) * 0.16 * activity;
        }
        for (const w of waves) {
          const band = Math.abs(Math.hypot(x - w.x, y - w.y) - w.r);
          if (band < 72) a += Math.exp(-(band * band) / 1152) * w.s * 0.26;
        }
        ctx.fillStyle = 'rgba(255,255,255,' + Math.min(0.58, a).toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, 6.2831853);
        ctx.fill();
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
)";
  return oss.str();
}

std::string DotMatrixRenderer::build_gtk_islands_css() {
  return R"(
window, .studio-obsidian-root {
  background-color: #000000;
  color: #F0F3F7;
  font-family: "Inter", sans-serif;
  font-size: 13px;
}
.studio-island {
  background-color: #0B0D10;
  border: 1px solid #1C2128;
  border-radius: 10px;
}
.studio-island:focus-within {
  border-color: #2D3542;
}
.studio-editor-surface {
  background-color: #07080A;
  color: #F0F3F7;
  font-family: "JetBrains Mono", monospace;
  font-size: 13px;
}
.studio-popup {
  background-color: #12151B;
  border: 1px solid #2D3542;
  border-radius: 8px;
}
.studio-btn {
  background-color: #0E1116;
  color: #F0F3F7;
  border: 1px solid #1C2128;
  border-radius: 6px;
  padding: 4px 10px;
}
.studio-btn:hover {
  background-color: #171B22;
  border-color: #2D3542;
}
.studio-btn-primary {
  background-color: #3B82F6;
  color: #FFFFFF;
  border: 1px solid #3B82F6;
  border-radius: 6px;
  padding: 4px 12px;
}
)";
}

}  // namespace hhr::studio::theme
