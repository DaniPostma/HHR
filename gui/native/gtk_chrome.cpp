#include "gtk_chrome.hpp"

#include "gtk_syms.hpp"
#include "gtk_theme.hpp"

#include <atomic>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <thread>

namespace hhr_gui {
namespace {

struct AppState {
  NativeSyms syms;
  std::thread ui_thread;
  std::atomic<bool> running{false};
  void* gtk_app = nullptr;
  void* webview = nullptr;
  void* css_provider = nullptr;
  std::string title = "HHR";
  std::string theme = "light";
  std::string html;
  int width = 1240;
  int height = 840;
  napi_threadsafe_function tsfn_msg = nullptr;
  napi_threadsafe_function tsfn_close = nullptr;
};

AppState g_app;

void on_script_message(void* /*ucm*/, void* jsc_value, void* /*user_data*/) {
  if (!jsc_value || !g_app.tsfn_msg) return;
  if (!g_app.syms.jsc_value_is_string(jsc_value)) return;
  char* txt = g_app.syms.jsc_value_to_string(jsc_value);
  if (!txt) return;
  char* copy = strdup(txt);
  g_app.syms.g_free(txt);
  if (copy) {
    if (napi_call_threadsafe_function(g_app.tsfn_msg, copy, napi_tsfn_nonblocking) != napi_ok) {
      std::free(copy);
    }
  }
}

std::string json_escape_str(const char* raw) {
  if (!raw) return "";
  std::string out;
  for (const unsigned char* p = reinterpret_cast<const unsigned char*>(raw); *p; ++p) {
    unsigned char ch = *p;
    if (ch == '"' || ch == '\\') {
      out.push_back('\\');
      out.push_back(static_cast<char>(ch));
    } else if (ch == '\n') {
      out += "\\n";
    } else if (ch == '\r') {
      out += "\\r";
    } else if (ch == '\t') {
      out += "\\t";
    } else if (ch >= 0x20) {
      out.push_back(static_cast<char>(ch));
    }
  }
  return out;
}

void on_load_changed(void* webview, int load_event, void* /*user_data*/) {
  // WEBKIT_LOAD_FINISHED == 3 in WebKitGTK 6 WebKitLoadEvent enum
  if (load_event != 3 || !webview || !g_app.tsfn_msg) return;
  const char* uri = g_app.syms.webkit_web_view_get_uri ? g_app.syms.webkit_web_view_get_uri(webview) : nullptr;
  std::string payload = std::string("{\"op\":\"page_loaded\",\"url\":\"") + json_escape_str(uri) + "\"}";
  char* copy = strdup(payload.c_str());
  if (copy) {
    if (napi_call_threadsafe_function(g_app.tsfn_msg, copy, napi_tsfn_nonblocking) != napi_ok) {
      std::free(copy);
    }
  }
}

void on_gtk_activate(void* app, void* /*user_data*/) {
  auto& s = g_app.syms;
  const bool dark = (g_app.theme == "dark");
  if (s.gtk_css_provider_new && s.gtk_css_provider_load_from_string &&
      s.gtk_style_context_add_provider_for_display && s.gdk_display_get_default) {
    if (void* display = s.gdk_display_get_default()) {
      if (!g_app.css_provider) {
        g_app.css_provider = s.gtk_css_provider_new();
      }
      if (g_app.css_provider) {
        s.gtk_style_context_add_provider_for_display(display, g_app.css_provider, 600);
        apply_gtk_chrome_theme(s, g_app.css_provider, nullptr, dark);
      }
    }
  }

  void* win = s.gtk_application_window_new(app);
  s.gtk_window_set_title(win, g_app.title.c_str());
  s.gtk_window_set_default_size(win, g_app.width, g_app.height);

  void* webview = s.webkit_web_view_new();
  g_app.webview = webview;
  apply_gtk_chrome_theme(s, g_app.css_provider, webview, dark);

  if (s.webkit_web_view_get_settings && s.webkit_settings_set_enable_developer_extras) {
    if (void* wset = s.webkit_web_view_get_settings(webview)) {
      s.webkit_settings_set_enable_developer_extras(wset, 0);
    }
  }

  void* ucm = s.webkit_web_view_get_user_content_manager(webview);
  s.webkit_user_content_manager_register_script_message_handler(ucm, "hhrBridge", nullptr);
  s.g_signal_connect_data(
      ucm,
      "script-message-received::hhrBridge",
      reinterpret_cast<void (*)()>(on_script_message),
      nullptr,
      nullptr,
      0);
  s.g_signal_connect_data(
      webview,
      "load-changed",
      reinterpret_cast<void (*)()>(on_load_changed),
      nullptr,
      nullptr,
      0);

  s.gtk_window_set_child(win, webview);
  s.webkit_web_view_load_html(webview, g_app.html.c_str(), "https://hhr.local/");
  s.gtk_window_present(win);
}

struct LoadHtmlPayload {
  std::string html;
  std::string base_uri;
};

int idle_eval_cb(void* data) {
  char* script = static_cast<char*>(data);
  if (script && g_app.webview && g_app.running.load()) {
    g_app.syms.webkit_web_view_evaluate_javascript(
        g_app.webview, script, -1, nullptr, nullptr, nullptr, nullptr, nullptr);
  }
  std::free(script);
  return 0;
}

int idle_load_uri_cb(void* data) {
  char* uri = static_cast<char*>(data);
  if (uri && g_app.webview && g_app.running.load() && g_app.syms.webkit_web_view_load_uri) {
    g_app.syms.webkit_web_view_load_uri(g_app.webview, uri);
  }
  std::free(uri);
  return 0;
}

int idle_load_html_cb(void* data) {
  auto* payload = static_cast<LoadHtmlPayload*>(data);
  if (payload) {
    if (g_app.webview && g_app.running.load() && g_app.syms.webkit_web_view_load_html) {
      const char* base = payload->base_uri.empty() ? "https://hhr.local/" : payload->base_uri.c_str();
      g_app.syms.webkit_web_view_load_html(g_app.webview, payload->html.c_str(), base);
    }
    delete payload;
  }
  return 0;
}

int idle_quit_cb(void* /*data*/) {
  if (g_app.gtk_app) {
    g_app.syms.g_application_quit(g_app.gtk_app);
  }
  return 0;
}

int idle_set_theme_cb(void* data) {
  const bool dark = (reinterpret_cast<uintptr_t>(data) != 0);
  g_app.theme = dark ? "dark" : "light";
  if (g_app.running.load()) {
    apply_gtk_chrome_theme(g_app.syms, g_app.css_provider, g_app.webview, dark);
  }
  return 0;
}

} // namespace

ProbeResult probe_gtk() {
  ProbeResult res;
  res.ok = load_native_syms(g_app.syms, res.error);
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
  if (!load_native_syms(g_app.syms, err_out)) return false;
  if (g_app.running.load()) {
    err_out = "Native GUI window is already running";
    return false;
  }

  g_app.title = title;
  g_app.theme = (theme == "dark") ? "dark" : "light";
  g_app.html = html;
  g_app.width = width;
  g_app.height = height;
  g_app.tsfn_msg = tsfn_msg;
  g_app.tsfn_close = tsfn_close;

  g_app.running.store(true);
  if (g_app.ui_thread.joinable()) g_app.ui_thread.join();

  g_app.ui_thread = std::thread([]() {
    auto& s = g_app.syms;
    void* app = s.gtk_application_new("nl.danipostma.hhr.gui", 32);
    g_app.gtk_app = app;
    s.g_signal_connect_data(
        app, "activate", reinterpret_cast<void (*)()>(on_gtk_activate), nullptr, nullptr, 0);
    s.g_application_run(app, 0, nullptr);
    g_app.running.store(false);
    g_app.webview = nullptr;
    g_app.gtk_app = nullptr;
    if (g_app.css_provider) {
      s.g_object_unref(g_app.css_provider);
      g_app.css_provider = nullptr;
    }
    s.g_object_unref(app);

    if (g_app.tsfn_close) {
      napi_call_threadsafe_function(g_app.tsfn_close, nullptr, napi_tsfn_nonblocking);
      napi_release_threadsafe_function(g_app.tsfn_close, napi_tsfn_release);
      g_app.tsfn_close = nullptr;
    }
    if (g_app.tsfn_msg) {
      napi_release_threadsafe_function(g_app.tsfn_msg, napi_tsfn_release);
      g_app.tsfn_msg = nullptr;
    }
  });

  return true;
}

bool eval_gtk_js(const std::string& script) {
  if (!g_app.running.load() || !g_app.syms.loaded) return false;
  char* copy = strdup(script.c_str());
  if (!copy) return false;
  g_app.syms.g_idle_add(idle_eval_cb, copy);
  return true;
}

bool load_gtk_uri(const std::string& uri) {
  if (!g_app.running.load() || !g_app.syms.loaded || !g_app.syms.webkit_web_view_load_uri) return false;
  char* copy = strdup(uri.c_str());
  if (!copy) return false;
  g_app.syms.g_idle_add(idle_load_uri_cb, copy);
  return true;
}

bool load_gtk_html(const std::string& html, const std::string& base_uri) {
  if (!g_app.running.load() || !g_app.syms.loaded || !g_app.syms.webkit_web_view_load_html) return false;
  auto* payload = new LoadHtmlPayload{html, base_uri};
  g_app.syms.g_idle_add(idle_load_html_cb, payload);
  return true;
}

void set_gtk_theme(const std::string& theme) {
  std::string next = (theme == "dark") ? "dark" : "light";
  g_app.theme = next;
  if (g_app.running.load() && g_app.syms.loaded) {
    g_app.syms.g_idle_add(idle_set_theme_cb, reinterpret_cast<void*>(static_cast<uintptr_t>(next == "dark" ? 1 : 0)));
  }
}

void close_gtk() {
  if (g_app.running.load() && g_app.syms.loaded) {
    g_app.syms.g_idle_add(idle_quit_cb, nullptr);
  }
  if (g_app.ui_thread.joinable()) {
    g_app.ui_thread.join();
  }
}

bool is_gtk_running() {
  return g_app.running.load();
}

} // namespace hhr_gui
