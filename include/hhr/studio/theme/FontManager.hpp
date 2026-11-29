#pragma once

#include <string>
#include <vector>

namespace hhr::studio::theme {

struct FontSpec {
  std::string family;
  int size_px = 13;
  int weight = 400;
  bool tabular_nums = true;
};

class FontManager {
 public:
  FontManager();

  void set_ui_font(const std::string& family, int size_px);
  void set_editor_font(const std::string& family, int size_px);

  [[nodiscard]] FontSpec ui_font() const noexcept { return ui_font_; }
  [[nodiscard]] FontSpec editor_font() const noexcept { return editor_font_; }
  [[nodiscard]] FontSpec heading_font() const noexcept;
  [[nodiscard]] FontSpec caption_font() const noexcept;

  [[nodiscard]] std::vector<std::string> probe_installed_fonts() const;
  [[nodiscard]] bool is_font_available(const std::string& family) const;

 private:
  FontSpec ui_font_;
  FontSpec editor_font_;
};

}  // namespace hhr::studio::theme
