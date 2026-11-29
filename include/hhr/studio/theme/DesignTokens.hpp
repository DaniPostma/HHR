#pragma once

#include <cstdint>
#include <string_view>

namespace hhr::studio::theme {

struct RgbaColor {
  std::uint8_t r = 0;
  std::uint8_t g = 0;
  std::uint8_t b = 0;
  std::uint8_t a = 255;

  [[nodiscard]] constexpr double r_f() const noexcept { return static_cast<double>(r) / 255.0; }
  [[nodiscard]] constexpr double g_f() const noexcept { return static_cast<double>(g) / 255.0; }
  [[nodiscard]] constexpr double b_f() const noexcept { return static_cast<double>(b) / 255.0; }
  [[nodiscard]] constexpr double a_f() const noexcept { return static_cast<double>(a) / 255.0; }
};

struct DesignTokens {
  // Primary obsidian dot-matrix canvas & Android Studio Islands Dark surfaces
  static constexpr RgbaColor canvas_obsidian{0x00, 0x00, 0x00, 0xFF};
  static constexpr RgbaColor island_base{0x0B, 0x0D, 0x10, 0xFF};
  static constexpr RgbaColor island_elevated{0x0E, 0x11, 0x16, 0xFF};
  static constexpr RgbaColor editor_surface{0x07, 0x08, 0x0A, 0xFF};
  static constexpr RgbaColor popup_surface{0x12, 0x15, 0x1B, 0xFF};
  static constexpr RgbaColor hover_surface{0x17, 0x1B, 0x22, 0xFF};
  static constexpr RgbaColor selection_fill{0x1E, 0x29, 0x3B, 0xFF};

  // Hairline island borders & dividers
  static constexpr RgbaColor border_subtle{0x1C, 0x21, 0x28, 0xFF};
  static constexpr RgbaColor border_focus{0x2D, 0x35, 0x42, 0xFF};
  static constexpr RgbaColor border_active_accent{0x3B, 0x82, 0xF6, 0xFF};

  // Typography hierarchy
  static constexpr RgbaColor text_primary{0xF0, 0xF3, 0xF7, 0xFF};
  static constexpr RgbaColor text_secondary{0x94, 0xA3, 0xB8, 0xFF};
  static constexpr RgbaColor text_muted{0x5A, 0x65, 0x77, 0xFF};
  static constexpr RgbaColor text_bright_white{0xFF, 0xFF, 0xFF, 0xFF};

  // Semantic accents
  static constexpr RgbaColor accent_primary{0xFF, 0xFF, 0xFF, 0xFF};
  static constexpr RgbaColor accent_blue{0x3B, 0x82, 0xF6, 0xFF};
  static constexpr RgbaColor accent_green{0x10, 0xB9, 0x81, 0xFF};
  static constexpr RgbaColor accent_amber{0xF5, 0x9E, 0x0B, 0xFF};
  static constexpr RgbaColor accent_red{0xEF, 0x44, 0x44, 0xFF};
  static constexpr RgbaColor accent_cyan{0x38, 0xBD, 0xF8, 0xFF};

  // Reactive dot-matrix white luminance tokens
  static constexpr RgbaColor dot_white{0xFF, 0xFF, 0xFF, 0xFF};
  static constexpr double dot_base_alpha = 0.08;
  static constexpr double dot_cursor_peak_alpha = 0.42;
  static constexpr double dot_wave_peak_alpha = 0.34;
  static constexpr double dot_cursor_radius_px = 140.0;
  static constexpr int dot_spacing_px = 22;
  static constexpr double dot_radius_px = 0.65;

  // Spatial 4px rhythm & JetBrains New UI Islands metrics
  static constexpr int unit_px = 4;
  static constexpr int island_gap_px = 8;
  static constexpr int island_radius_px = 10;
  static constexpr int control_radius_px = 6;
  static constexpr int top_toolbar_height_px = 40;
  static constexpr int status_bar_height_px = 26;
  static constexpr int tool_stripe_width_px = 38;
  static constexpr int tab_height_px = 32;

  static constexpr std::string_view ui_font_family = "Inter";
  static constexpr std::string_view mono_font_family = "JetBrains Mono";
  static constexpr int ui_font_size_px = 13;
  static constexpr int mono_font_size_px = 13;
};

}  // namespace hhr::studio::theme
