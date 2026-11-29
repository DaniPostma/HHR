#include "gtk_theme.hpp"

namespace hhr_trade {

void apply_gtk_theme(const NativeSyms& syms, void* css_provider, void* webview, bool light) {
  if (syms.gtk_css_provider_load_from_string && css_provider) {
    const char* css = light
        ? "window, headerbar {"
          "  background-color: #f3f4f7;"
          "  background-image: none;"
          "  color: #141820;"
          "  box-shadow: none;"
          "}"
          "headerbar {"
          "  border-bottom: 1px solid rgba(17, 24, 39, 0.08);"
          "  min-height: 36px;"
          "}"
          "headerbar windowcontrols button {"
          "  color: #5b6474;"
          "  background-color: transparent;"
          "  border-radius: 6px;"
          "}"
          "headerbar windowcontrols button:hover {"
          "  background-color: rgba(17, 24, 39, 0.07);"
          "  color: #111827;"
          "}"
        : "window, headerbar {"
          "  background-color: #15181f;"
          "  background-image: none;"
          "  color: #d8dee9;"
          "  box-shadow: none;"
          "}"
          "headerbar {"
          "  border-bottom: 1px solid #232a36;"
          "  min-height: 36px;"
          "}"
          "headerbar windowcontrols button {"
          "  color: #7d8799;"
          "  background-color: transparent;"
          "  border-radius: 6px;"
          "}"
          "headerbar windowcontrols button:hover {"
          "  background-color: rgba(255, 255, 255, 0.08);"
          "  color: #e6ebf2;"
          "}";
    syms.gtk_css_provider_load_from_string(css_provider, css);
  }
  if (webview && syms.webkit_web_view_set_background_color) {
    GdkRgba bg = light
        ? GdkRgba{243.0 / 255.0, 244.0 / 255.0, 247.0 / 255.0, 1.0}
        : GdkRgba{14.0 / 255.0, 17.0 / 255.0, 22.0 / 255.0, 1.0};
    syms.webkit_web_view_set_background_color(webview, &bg);
  }
}

} // namespace hhr_trade
