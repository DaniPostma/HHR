#include "gtk_syms.hpp"

#include <dlfcn.h>

namespace hhr_gui {
namespace {

template <typename T>
bool resolve_sym(void* lib, const char* name, T& out) {
  out = reinterpret_cast<T>(dlsym(lib, name));
  return out != nullptr;
}

} // namespace

bool load_native_syms(NativeSyms& s, std::string& err) {
  if (s.loaded) return true;
  s.lib_glib = dlopen("libglib-2.0.so.0", RTLD_LAZY | RTLD_GLOBAL);
  s.lib_gobj = dlopen("libgobject-2.0.so.0", RTLD_LAZY | RTLD_GLOBAL);
  s.lib_gio = dlopen("libgio-2.0.so.0", RTLD_LAZY | RTLD_GLOBAL);
  s.lib_gtk = dlopen("libgtk-4.so.1", RTLD_LAZY | RTLD_GLOBAL);
  s.lib_jsc = dlopen("libjavascriptcoregtk-6.0.so.1", RTLD_LAZY | RTLD_GLOBAL);
  s.lib_webkit = dlopen("libwebkitgtk-6.0.so.4", RTLD_LAZY | RTLD_GLOBAL);

  if (!s.lib_glib || !s.lib_gobj || !s.lib_gio || !s.lib_gtk || !s.lib_jsc || !s.lib_webkit) {
    const char* dl = dlerror();
    err = std::string("Failed loading GTK4/WebKitGTK6 shared libraries: ") + (dl ? dl : "unknown");
    return false;
  }

  bool ok = true;
  ok &= resolve_sym(s.lib_gtk, "gtk_application_new", s.gtk_application_new);
  ok &= resolve_sym(s.lib_gtk, "gtk_application_window_new", s.gtk_application_window_new);
  ok &= resolve_sym(s.lib_gtk, "gtk_window_set_title", s.gtk_window_set_title);
  ok &= resolve_sym(s.lib_gtk, "gtk_window_set_default_size", s.gtk_window_set_default_size);
  ok &= resolve_sym(s.lib_gtk, "gtk_window_set_child", s.gtk_window_set_child);
  ok &= resolve_sym(s.lib_gtk, "gtk_window_present", s.gtk_window_present);
  resolve_sym(s.lib_gtk, "gtk_css_provider_new", s.gtk_css_provider_new);
  resolve_sym(s.lib_gtk, "gtk_css_provider_load_from_string", s.gtk_css_provider_load_from_string);
  resolve_sym(s.lib_gtk, "gtk_style_context_add_provider_for_display", s.gtk_style_context_add_provider_for_display);
  resolve_sym(s.lib_gtk, "gdk_display_get_default", s.gdk_display_get_default);

  ok &= resolve_sym(s.lib_webkit, "webkit_web_view_new", s.webkit_web_view_new);
  ok &= resolve_sym(s.lib_webkit, "webkit_web_view_load_html", s.webkit_web_view_load_html);
  ok &= resolve_sym(s.lib_webkit, "webkit_web_view_load_uri", s.webkit_web_view_load_uri);
  resolve_sym(s.lib_webkit, "webkit_web_view_get_uri", s.webkit_web_view_get_uri);
  ok &= resolve_sym(s.lib_webkit, "webkit_web_view_evaluate_javascript", s.webkit_web_view_evaluate_javascript);
  ok &= resolve_sym(s.lib_webkit, "webkit_web_view_get_user_content_manager", s.webkit_web_view_get_user_content_manager);
  resolve_sym(s.lib_webkit, "webkit_web_view_get_settings", s.webkit_web_view_get_settings);
  ok &= resolve_sym(s.lib_webkit, "webkit_user_content_manager_register_script_message_handler", s.webkit_user_content_manager_register_script_message_handler);
  resolve_sym(s.lib_webkit, "webkit_web_view_set_background_color", s.webkit_web_view_set_background_color);
  resolve_sym(s.lib_webkit, "webkit_settings_set_enable_developer_extras", s.webkit_settings_set_enable_developer_extras);

  ok &= resolve_sym(s.lib_jsc, "jsc_value_is_string", s.jsc_value_is_string);
  ok &= resolve_sym(s.lib_jsc, "jsc_value_to_string", s.jsc_value_to_string);

  ok &= resolve_sym(s.lib_gio, "g_application_run", s.g_application_run);
  ok &= resolve_sym(s.lib_gio, "g_application_quit", s.g_application_quit);
  ok &= resolve_sym(s.lib_gobj, "g_signal_connect_data", s.g_signal_connect_data);
  ok &= resolve_sym(s.lib_gobj, "g_object_unref", s.g_object_unref);
  ok &= resolve_sym(s.lib_glib, "g_idle_add", s.g_idle_add);
  ok &= resolve_sym(s.lib_glib, "g_free", s.g_free);

  if (!ok) {
    err = "One or more GTK4/WebKitGTK6 ABI symbols failed to resolve.";
    return false;
  }
  s.loaded = true;
  return true;
}

} // namespace hhr_gui
