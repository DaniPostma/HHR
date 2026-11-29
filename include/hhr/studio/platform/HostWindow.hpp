#pragma once

#include "hhr/studio/platform/Gtk4Abi.hpp"
#include "hhr/studio/theme/DotMatrixRenderer.hpp"

#include <atomic>
#include <functional>
#include <string>

namespace hhr::studio::platform {

struct HostWindowConfig {
  std::string title = "hhr-studio v1.0.0";
  int width_px = 1440;
  int height_px = 900;
  bool headless = false;
};

class HostWindow {
 public:
  using CloseCallback = std::function<void()>;
  using ScriptMessageCallback = std::function<void(const std::string& payload)>;

  HostWindow() = default;
  ~HostWindow();

  bool initialize(const HostWindowConfig& cfg);
  bool load_html_shell(const std::string& html_document);
  bool evaluate_js(const std::string& script);
  void present();
  void pump_events_once(bool blocking = false);
  void run_event_loop();
  void request_close();

  void set_on_close(CloseCallback cb) { on_close_ = std::move(cb); }
  [[nodiscard]] bool is_open() const noexcept { return open_.load(); }
  [[nodiscard]] bool is_native_gui_active() const noexcept { return native_active_; }
  [[nodiscard]] bool has_webkit_surface() const noexcept { return webview_ != nullptr; }
  [[nodiscard]] std::string backend_summary() const;

 private:
  static void on_destroy_cb(void* widget, void* user_data);

  Gtk4Abi abi_;
  HostWindowConfig config_;
  void* gtk_window_ = nullptr;
  void* webview_ = nullptr;
  void* css_provider_ = nullptr;
  std::atomic<bool> open_{false};
  bool native_active_ = false;
  CloseCallback on_close_;
};

}  // namespace hhr::studio::platform
