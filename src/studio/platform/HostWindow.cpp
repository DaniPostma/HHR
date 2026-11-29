#include "hhr/studio/platform/HostWindow.hpp"
#include "hhr/studio/theme/DotMatrixRenderer.hpp"

#include <sstream>

namespace hhr::studio::platform {

HostWindow::~HostWindow() {
  request_close();
}

void HostWindow::on_destroy_cb(void*, void* user_data) {
  auto* self = static_cast<HostWindow*>(user_data);
  if (!self) {
    return;
  }
  self->open_.store(false);
  self->gtk_window_ = nullptr;
  self->webview_ = nullptr;
  if (self->on_close_) {
    self->on_close_();
  }
}

bool HostWindow::initialize(const HostWindowConfig& cfg) {
  config_ = cfg;
  if (cfg.headless) {
    native_active_ = false;
    open_.store(true);
    return true;
  }

  if (!abi_.load() || !abi_.has_display_support()) {
    native_active_ = false;
    return false;
  }

  if (abi_.gtk_init_check_fn && !abi_.gtk_init_check_fn()) {
    native_active_ = false;
    return false;
  }
  if (!abi_.gtk_init_check_fn && abi_.gtk_init_fn) {
    abi_.gtk_init_fn();
  }

  if (!abi_.gtk_window_new_fn) {
    native_active_ = false;
    return false;
  }

  gtk_window_ = abi_.gtk_window_new_fn();
  if (!gtk_window_) {
    native_active_ = false;
    return false;
  }

  if (abi_.gtk_window_set_title_fn) {
    abi_.gtk_window_set_title_fn(gtk_window_, cfg.title.c_str());
  }
  if (abi_.gtk_window_set_default_size_fn) {
    abi_.gtk_window_set_default_size_fn(gtk_window_, cfg.width_px, cfg.height_px);
  }

  // Enforce obsidian #000000 window chrome immediately to avoid any flash of bright background.
  if (abi_.gtk_css_provider_new_fn && abi_.gtk_css_provider_load_from_string_fn &&
      abi_.gdk_display_get_default_fn && abi_.gtk_style_context_add_provider_for_display_fn) {
    css_provider_ = abi_.gtk_css_provider_new_fn();
    if (css_provider_) {
      const std::string css = hhr::studio::theme::DotMatrixRenderer::build_gtk_islands_css();
      abi_.gtk_css_provider_load_from_string_fn(css_provider_, css.c_str());
      void* display = abi_.gdk_display_get_default_fn();
      if (display) {
        abi_.gtk_style_context_add_provider_for_display_fn(display, css_provider_, 800U);
      }
    }
  }

  if (abi_.has_webkit_support() && abi_.gtk_window_set_child_fn) {
    webview_ = abi_.webkit_web_view_new_fn();
    if (webview_) {
      abi_.gtk_window_set_child_fn(gtk_window_, webview_);
    }
  }

  if (abi_.g_signal_connect_data_fn) {
    abi_.g_signal_connect_data_fn(
        gtk_window_, "destroy", reinterpret_cast<void (*)()>(&HostWindow::on_destroy_cb), this,
        nullptr, 0);
  }

  native_active_ = true;
  open_.store(true);
  return true;
}

bool HostWindow::load_html_shell(const std::string& html_document) {
  if (!native_active_ || !webview_ || !abi_.webkit_web_view_load_html_fn) {
    return false;
  }
  abi_.webkit_web_view_load_html_fn(webview_, html_document.c_str(), "https://hhr-studio.local/");
  return true;
}

bool HostWindow::evaluate_js(const std::string& script) {
  if (!native_active_ || !webview_ || !abi_.webkit_web_view_evaluate_javascript_fn) {
    return false;
  }
  abi_.webkit_web_view_evaluate_javascript_fn(
      webview_, script.c_str(), static_cast<std::ptrdiff_t>(script.size()), nullptr, nullptr,
      nullptr, nullptr, nullptr);
  return true;
}

void HostWindow::present() {
  if (native_active_ && gtk_window_ && abi_.gtk_window_present_fn) {
    abi_.gtk_window_present_fn(gtk_window_);
  }
}

void HostWindow::pump_events_once(bool blocking) {
  if (!native_active_ || !abi_.g_main_context_default_fn || !abi_.g_main_context_iteration_fn) {
    return;
  }
  void* ctx = abi_.g_main_context_default_fn();
  if (ctx) {
    abi_.g_main_context_iteration_fn(ctx, blocking ? 1 : 0);
  }
}

void HostWindow::run_event_loop() {
  if (!native_active_) {
    return;
  }
  present();
  while (open_.load()) {
    pump_events_once(true);
  }
}

void HostWindow::request_close() {
  const bool was_open = open_.exchange(false);
  if (was_open && native_active_ && gtk_window_ && abi_.gtk_window_destroy_fn) {
    abi_.gtk_window_destroy_fn(gtk_window_);
  }
  gtk_window_ = nullptr;
  webview_ = nullptr;
}

std::string HostWindow::backend_summary() const {
  std::ostringstream oss;
  if (config_.headless) {
    oss << "headless-software(rgba+dom)";
    return oss.str();
  }
  if (!abi_.initialized) {
    oss << "uninitialized";
    return oss.str();
  }
  oss << "gtk" << abi_.gtk_major;
  if (abi_.has_webkit_support()) {
    oss << "+webkitgtk";
  }
  oss << (abi_.has_display_support() ? "(display)" : "(no-display)");
  return oss.str();
}

}  // namespace hhr::studio::platform
