#include "gtk_chrome.hpp"

#include "gtk_syms.hpp"
#include "gtk_theme.hpp"

#include <atomic>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <thread>

namespace hhr_trade {
namespace {

struct HackAppState {
  NativeSyms syms;
  std::thread ui_thread;
  std::atomic<bool> running{false};
  void* gtk_app = nullptr;
  void* webview = nullptr;
  void* css_provider = nullptr;
  std::string title = "HHR · Hack";
  std::string theme = "dark";
  std::string html;
  int width = 1280;
  int height = 840;
  napi_threadsafe_function tsfn_msg = nullptr;
  napi_threadsafe_function tsfn_close = nullptr;
};

HackAppState g_hack;

void on_script_message(void* /*ucm*/, void* jsc_value, void* /*user_data*/) {
  if (!jsc_value || !g_hack.tsfn_msg) return;
  if (!g_hack.syms.jsc_value_is_string(jsc_value)) return;
  char* txt = g_hack.syms.jsc_value_to_string(jsc_value);
  if (!txt) return;
  char* copy = strdup(txt);
  g_hack.syms.g_free(txt);
  if (copy) {
    if (napi_call_threadsafe_function(g_hack.tsfn_msg, copy, napi_tsfn_nonblocking) != napi_ok) {
      std::free(copy);
    }
  }
}

void on_gtk_activate(void* app, void* /*user_data*/) {
  auto& s = g_hack.syms;
  const bool light = (g_hack.theme == "light");
  if (s.gtk_css_provider_new && s.gtk_css_provider_load_from_string &&
      s.gtk_style_context_add_provider_for_display && s.gdk_display_get_default) {
    if (void* display = s.gdk_display_get_default()) {
      if (!g_hack.css_provider) g_hack.css_provider = s.gtk_css_provider_new();
      if (g_hack.css_provider) {
        s.gtk_style_context_add_provider_for_display(display, g_hack.css_provider, 600);
        apply_gtk_theme(s, g_hack.css_provider, nullptr, light);
      }
    }
  }

  void* win = s.gtk_application_window_new(app);
  s.gtk_window_set_title(win, g_hack.title.c_str());
  s.gtk_window_set_default_size(win, g_hack.width, g_hack.height);

  void* webview = s.webkit_web_view_new();
  g_hack.webview = webview;
  apply_gtk_theme(s, g_hack.css_provider, webview, light);

  if (s.webkit_web_view_get_settings && s.webkit_settings_set_enable_developer_extras) {
    if (void* wset = s.webkit_web_view_get_settings(webview)) {
      s.webkit_settings_set_enable_developer_extras(wset, 0);
    }
  }

  void* ucm = s.webkit_web_view_get_user_content_manager(webview);
  s.webkit_user_content_manager_register_script_message_handler(ucm, "hhrHackBridge", nullptr);
  s.g_signal_connect_data(
      ucm,
      "script-message-received::hhrHackBridge",
      reinterpret_cast<void (*)()>(on_script_message),
      nullptr,
      nullptr,
      0);

  s.gtk_window_set_child(win, webview);
  s.webkit_web_view_load_html(webview, g_hack.html.c_str(), "https://hack.hhr.local/");
  s.gtk_window_present(win);
}

int idle_eval_cb(void* data) {
  char* script = static_cast<char*>(data);
  if (script && g_hack.webview && g_hack.running.load()) {
    g_hack.syms.webkit_web_view_evaluate_javascript(
        g_hack.webview, script, -1, nullptr, nullptr, nullptr, nullptr, nullptr);
  }
  std::free(script);
  return 0;
}

int idle_quit_cb(void* /*data*/) {
  if (g_hack.gtk_app) g_hack.syms.g_application_quit(g_hack.gtk_app);
  return 0;
}

int idle_theme_cb(void* data) {
  const bool light = (reinterpret_cast<uintptr_t>(data) != 0);
  g_hack.theme = light ? "light" : "dark";
  if (g_hack.running.load()) {
    apply_gtk_theme(g_hack.syms, g_hack.css_provider, g_hack.webview, light);
  }
  return 0;
}

} // namespace

ProbeResult probe_gtk() {
  ProbeResult res;
  res.ok = load_native_syms(g_hack.syms, res.error);
  return res;
}

bool launch_gtk(
    const std::string& title,
    const std::string& theme,
    const std::string& html,
    int width,
    int height,
    napi_threadsafe_function tsfn_msg,
    napi_threadsafe_function tsfn_close,
    std::string& err_out) {
  if (!load_native_syms(g_hack.syms, err_out)) return false;
  if (g_hack.running.load()) {
    err_out = "HHR Hack window is already running";
    return false;
  }

  g_hack.title = title;
  g_hack.theme = (theme == "light") ? "light" : "dark";
  g_hack.html = html;
  g_hack.width = width;
  g_hack.height = height;
  g_hack.tsfn_msg = tsfn_msg;
  g_hack.tsfn_close = tsfn_close;

  g_hack.running.store(true);
  if (g_hack.ui_thread.joinable()) g_hack.ui_thread.join();

  g_hack.ui_thread = std::thread([]() {
    auto& s = g_hack.syms;
    void* app = s.gtk_application_new("nl.danipostma.hhr.trade", 32);
    g_hack.gtk_app = app;
    s.g_signal_connect_data(
        app, "activate", reinterpret_cast<void (*)()>(on_gtk_activate), nullptr, nullptr, 0);
    s.g_application_run(app, 0, nullptr);
    g_hack.running.store(false);
    g_hack.webview = nullptr;
    g_hack.gtk_app = nullptr;
    if (g_hack.css_provider) {
      s.g_object_unref(g_hack.css_provider);
      g_hack.css_provider = nullptr;
    }
    s.g_object_unref(app);

    if (g_hack.tsfn_close) {
      napi_call_threadsafe_function(g_hack.tsfn_close, nullptr, napi_tsfn_nonblocking);
      napi_release_threadsafe_function(g_hack.tsfn_close, napi_tsfn_release);
      g_hack.tsfn_close = nullptr;
    }
    if (g_hack.tsfn_msg) {
      napi_release_threadsafe_function(g_hack.tsfn_msg, napi_tsfn_release);
      g_hack.tsfn_msg = nullptr;
    }
  });

  return true;
}

bool eval_gtk_js(const std::string& script) {
  if (!g_hack.running.load() || !g_hack.syms.loaded) return false;
  char* copy = strdup(script.c_str());
  if (!copy) return false;
  g_hack.syms.g_idle_add(idle_eval_cb, copy);
  return true;
}

void set_gtk_theme_mode(const std::string& theme) {
  std::string next = (theme == "light") ? "light" : "dark";
  g_hack.theme = next;
  if (g_hack.running.load() && g_hack.syms.loaded) {
    g_hack.syms.g_idle_add(idle_theme_cb, reinterpret_cast<void*>(static_cast<uintptr_t>(next == "light" ? 1 : 0)));
  }
}

void close_gtk() {
  if (g_hack.running.load() && g_hack.syms.loaded) {
    g_hack.syms.g_idle_add(idle_quit_cb, nullptr);
  }
  if (g_hack.ui_thread.joinable()) {
    g_hack.ui_thread.join();
  }
}

} // namespace hhr_trade
