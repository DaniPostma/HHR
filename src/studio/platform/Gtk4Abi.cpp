#include "hhr/studio/platform/Gtk4Abi.hpp"

#include <cstdlib>

namespace hhr::studio::platform {

bool Gtk4Abi::load() {
  if (initialized) {
    return gtk_lib.is_open();
  }

  glib_lib.open({"libglib-2.0.so.0", "libglib-2.0.so"});
  gio_lib.open({"libgobject-2.0.so.0", "libgobject-2.0.so"});

  if (gtk_lib.open({"libgtk-4.so.1", "libgtk-4.so"})) {
    gtk_major = 4;
  } else if (gtk_lib.open({"libgtk-3.so.0", "libgtk-3.so"})) {
    gtk_major = 3;
  }

  webkit_lib.open({"libwebkitgtk-6.0.so.4", "libwebkit2gtk-4.1.so.0"});

  if (gtk_lib.is_open()) {
    gtk_lib.bind("gtk_init", gtk_init_fn);
    gtk_lib.bind("gtk_init_check", gtk_init_check_fn);
    gtk_lib.bind("gtk_window_new", gtk_window_new_fn);
    gtk_lib.bind("gtk_window_set_title", gtk_window_set_title_fn);
    gtk_lib.bind("gtk_window_set_default_size", gtk_window_set_default_size_fn);
    gtk_lib.bind("gtk_window_set_child", gtk_window_set_child_fn);
    gtk_lib.bind("gtk_window_present", gtk_window_present_fn);
    gtk_lib.bind("gtk_window_destroy", gtk_window_destroy_fn);
    gtk_lib.bind("gtk_css_provider_new", gtk_css_provider_new_fn);
    gtk_lib.bind("gtk_css_provider_load_from_string", gtk_css_provider_load_from_string_fn);
    gtk_lib.bind("gdk_display_get_default", gdk_display_get_default_fn);
    gtk_lib.bind("gtk_style_context_add_provider_for_display",
                 gtk_style_context_add_provider_for_display_fn);
  }

  if (webkit_lib.is_open()) {
    webkit_lib.bind("webkit_web_view_new", webkit_web_view_new_fn);
    webkit_lib.bind("webkit_web_view_load_html", webkit_web_view_load_html_fn);
    webkit_lib.bind("webkit_web_view_evaluate_javascript",
                    webkit_web_view_evaluate_javascript_fn);
  }

  if (glib_lib.is_open()) {
    glib_lib.bind("g_main_context_default", g_main_context_default_fn);
    glib_lib.bind("g_main_context_iteration", g_main_context_iteration_fn);
    glib_lib.bind("g_idle_add", g_idle_add_fn);
    glib_lib.bind("g_timeout_add", g_timeout_add_fn);
  }
  if (gio_lib.is_open()) {
    gio_lib.bind("g_signal_connect_data", g_signal_connect_data_fn);
  }

  initialized = gtk_lib.is_open();
  return initialized;
}

bool Gtk4Abi::has_display_support() const {
  const char* wayland = std::getenv("WAYLAND_DISPLAY");
  const char* x11 = std::getenv("DISPLAY");
  return (wayland && *wayland) || (x11 && *x11);
}

}  // namespace hhr::studio::platform
