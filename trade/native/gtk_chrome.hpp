#pragma once

#include "napi_min.h"
#include <string>

namespace hhr_trade {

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
void set_gtk_theme_mode(const std::string& theme);
void close_gtk();

} // namespace hhr_trade
