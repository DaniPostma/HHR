#pragma once

#include "napi_min.h"
#include <string>

namespace hhr_gui {

struct ProbeResult {
  bool ok = false;
  std::string backend = "gtk4-webkitgtk6";
  std::string error;
};

ProbeResult probe_gtk();

bool launch_gtk(
    const std::string& title,
    const std::string& theme,
    const std::string& html,
    int width,
    int height,
    napi_threadsafe_function tsfn_msg,
    napi_threadsafe_function tsfn_close,
    std::string& err_out);

bool eval_gtk_js(const std::string& script);
bool load_gtk_uri(const std::string& uri);
bool load_gtk_html(const std::string& html, const std::string& base_uri = "https://hhr.local/");
void set_gtk_theme(const std::string& theme);
void close_gtk();
bool is_gtk_running();

} // namespace hhr_gui
