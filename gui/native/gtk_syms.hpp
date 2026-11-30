#pragma once

namespace hhr_gui {

struct GdkRgba {
  double red;
  double green;
  double blue;
  double alpha;
};

using GtkAppNewFn = void* (*)(const char* app_id, int flags);
using GtkAppWinNewFn = void* (*)(void* app);
using GtkWinSetTitleFn = void (*)(void* win, const char* title);
using GtkWinSetSizeFn = void (*)(void* win, int width, int height);
using GtkWinSetChildFn = void (*)(void* win, void* child);
using GtkWinPresentFn = void (*)(void* win);
using GtkCssProviderNewFn = void* (*)();
using GtkCssLoadStrFn = void (*)(void* provider, const char* css);
using GtkAddCssDisplayFn = void (*)(void* display, void* provider, unsigned int priority);
using GdkDisplayDefaultFn = void* (*)();

using WebKitNewFn = void* (*)();
using WebKitLoadHtmlFn = void (*)(void* view, const char* content, const char* base_uri);
using WebKitLoadUriFn = void (*)(void* view, const char* uri);
using WebKitGetUriFn = const char* (*)(void* view);
using WebKitEvalJsFn = void (*)(
    void* view, const char* script, long len, const char* world, const char* source, void* cancel, void* cb, void* data);
using WebKitGetUcmFn = void* (*)(void* view);
using WebKitGetSettingsFn = void* (*)(void* view);
using WebKitRegHandlerFn = int (*)(void* ucm, const char* name, const char* world);
using WebKitSetBgColorFn = void (*)(void* view, const GdkRgba* rgba);
using WebKitSetDevExtrasFn = void (*)(void* settings, int enabled);

using JscIsStringFn = int (*)(void* val);
using JscToStringFn = char* (*)(void* val);

using GAppRunFn = int (*)(void* app, int argc, char** argv);
using GAppQuitFn = void (*)(void* app);
using GSignalConnectFn = unsigned long (*)(void* instance, const char* sig, void (*cb)(), void* data, void* destroy, int flags);
using GIdleAddFn = unsigned int (*)(int (*cb)(void*), void* data);
using GFreeFn = void (*)(void* mem);
using GObjectUnrefFn = void (*)(void* obj);

struct NativeSyms {
  void* lib_gtk = nullptr;
  void* lib_webkit = nullptr;
  void* lib_jsc = nullptr;
  void* lib_gio = nullptr;
  void* lib_gobj = nullptr;
  void* lib_glib = nullptr;

  GtkAppNewFn gtk_application_new = nullptr;
  GtkAppWinNewFn gtk_application_window_new = nullptr;
  GtkWinSetTitleFn gtk_window_set_title = nullptr;
  GtkWinSetSizeFn gtk_window_set_default_size = nullptr;
  GtkWinSetChildFn gtk_window_set_child = nullptr;
  GtkWinPresentFn gtk_window_present = nullptr;
  GtkCssProviderNewFn gtk_css_provider_new = nullptr;
  GtkCssLoadStrFn gtk_css_provider_load_from_string = nullptr;
  GtkAddCssDisplayFn gtk_style_context_add_provider_for_display = nullptr;
  GdkDisplayDefaultFn gdk_display_get_default = nullptr;

  WebKitNewFn webkit_web_view_new = nullptr;
  WebKitLoadHtmlFn webkit_web_view_load_html = nullptr;
  WebKitLoadUriFn webkit_web_view_load_uri = nullptr;
  WebKitGetUriFn webkit_web_view_get_uri = nullptr;
  WebKitEvalJsFn webkit_web_view_evaluate_javascript = nullptr;
  WebKitGetUcmFn webkit_web_view_get_user_content_manager = nullptr;
  WebKitGetSettingsFn webkit_web_view_get_settings = nullptr;
  WebKitRegHandlerFn webkit_user_content_manager_register_script_message_handler = nullptr;
  WebKitSetBgColorFn webkit_web_view_set_background_color = nullptr;
  WebKitSetDevExtrasFn webkit_settings_set_enable_developer_extras = nullptr;

  JscIsStringFn jsc_value_is_string = nullptr;
  JscToStringFn jsc_value_to_string = nullptr;

  GAppRunFn g_application_run = nullptr;
  GAppQuitFn g_application_quit = nullptr;
  GSignalConnectFn g_signal_connect_data = nullptr;
  GIdleAddFn g_idle_add = nullptr;
  GFreeFn g_free = nullptr;
  GObjectUnrefFn g_object_unref = nullptr;
  bool loaded = false;
};

} // namespace hhr_gui

#include <string>

namespace hhr_gui {
bool load_native_syms(NativeSyms& syms, std::string& err);
} // namespace hhr_gui
