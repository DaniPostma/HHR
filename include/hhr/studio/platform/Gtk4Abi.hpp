#pragma once

#include "hhr/studio/platform/DynLibLoader.hpp"

#include <cstdint>
#include <string>

namespace hhr::studio::platform {

struct GtkWidget;
struct GObject;
struct GtkCssProvider;
struct GdkDisplay;

// Minimal ABI-safe dynamic binding table loaded at runtime via dlopen (zero -dev headers required).
struct Gtk4Abi {
  DynLibLoader gtk_lib;
  DynLibLoader webkit_lib;
  DynLibLoader gio_lib;
  DynLibLoader glib_lib;

  bool initialized = false;
  int gtk_major = 0;

  void (*gtk_init_fn)() = nullptr;
  bool (*gtk_init_check_fn)() = nullptr;
  void* (*gtk_window_new_fn)() = nullptr;
  void (*gtk_window_set_title_fn)(void*, const char*) = nullptr;
  void (*gtk_window_set_default_size_fn)(void*, int, int) = nullptr;
  void (*gtk_window_set_child_fn)(void*, void*) = nullptr;
  void (*gtk_window_present_fn)(void*) = nullptr;
  void (*gtk_window_destroy_fn)(void*) = nullptr;
  void* (*gtk_css_provider_new_fn)() = nullptr;
  void (*gtk_css_provider_load_from_string_fn)(void*, const char*) = nullptr;
  void* (*gdk_display_get_default_fn)() = nullptr;
  void (*gtk_style_context_add_provider_for_display_fn)(void*, void*, unsigned int) = nullptr;
  void* (*webkit_web_view_new_fn)() = nullptr;
  void (*webkit_web_view_load_html_fn)(void*, const char*, const char*) = nullptr;
  void (*webkit_web_view_evaluate_javascript_fn)(void*, const char*, std::ptrdiff_t, const char*,
                                                 const char*, void*, void*, void*) = nullptr;
  void* (*g_main_context_default_fn)() = nullptr;
  int (*g_main_context_iteration_fn)(void*, int) = nullptr;
  unsigned int (*g_idle_add_fn)(int (*)(void*), void*) = nullptr;
  unsigned int (*g_timeout_add_fn)(unsigned int, int (*)(void*), void*) = nullptr;
  unsigned long (*g_signal_connect_data_fn)(void*, const char*, void (*)(), void*, void (*)(void*, void*), int) = nullptr;

  bool load();
  [[nodiscard]] bool has_display_support() const;
  [[nodiscard]] bool has_webkit_support() const noexcept { return webkit_web_view_new_fn != nullptr; }
};

}  // namespace hhr::studio::platform
