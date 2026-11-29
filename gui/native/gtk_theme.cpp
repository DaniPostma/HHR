#include "gtk_theme.hpp"

namespace hhr_gui {

void apply_gtk_chrome_theme(const NativeSyms& syms, void* css_provider, void* webview, bool dark) {
  if (syms.gtk_css_provider_load_from_string && css_provider) {
    const char* css = dark
        ? "window, headerbar {"
          "  background-color: #1c1d22;"
          "  background-image: none;"
          "  color: #eceef4;"
          "  box-shadow: none;"
          "}"
          "headerbar {"
          "  border-bottom: 1px solid rgba(255, 255, 255, 0.06);"
          "  min-height: 36px;"
          "}"
          "headerbar windowcontrols button {"
          "  color: #8b91a3;"
          "  background-color: transparent;"
          "  border-radius: 6px;"
          "}"
          "headerbar windowcontrols button:hover {"
          "  background-color: rgba(255, 255, 255, 0.08);"
          "  color: #eceef4;"
          "}"
        : "window, headerbar {"
          "  background-color: #f5f4ef;"
          "  background-image: none;"
          "  color: #2b2a26;"
          "  box-shadow: none;"
          "}"
          "headerbar {"
          "  border-bottom: 1px solid rgba(31, 30, 27, 0.06);"
          "  min-height: 36px;"
          "}"
          "headerbar windowcontrols button {"
          "  color: #6b685f;"
          "  background-color: transparent;"
          "  border-radius: 6px;"
          "}"
          "headerbar windowcontrols button:hover {"
          "  background-color: rgba(31, 30, 27, 0.07);"
          "  color: #1f1e1b;"
          "}";
    syms.gtk_css_provider_load_from_string(css_provider, css);
  }
  if (webview && syms.webkit_web_view_set_background_color) {
    GdkRgba bg = dark
        ? GdkRgba{28.0 / 255.0, 29.0 / 255.0, 34.0 / 255.0, 1.0}
        : GdkRgba{245.0 / 255.0, 244.0 / 255.0, 239.0 / 255.0, 1.0};
    syms.webkit_web_view_set_background_color(webview, &bg);
  }
}

} // namespace hhr_gui
