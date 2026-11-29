#include "napi_min.h"

#include "gtk_chrome.hpp"
#include "napi_helpers.hpp"
#include "trade_bundle.hpp"

#include <string>

namespace {

napi_value fn_probe(napi_env env, napi_callback_info /*info*/) {
  auto res = hhr_trade::probe_gtk();
  napi_value obj = nullptr;
  napi_create_object(env, &obj);

  napi_value v_ok = nullptr, v_backend = nullptr;
  napi_get_boolean(env, res.ok, &v_ok);
  napi_create_string_utf8(env, res.backend.c_str(), static_cast<size_t>(-1), &v_backend);
  napi_set_named_property(env, obj, "ok", v_ok);
  napi_set_named_property(env, obj, "backend", v_backend);
  if (!res.ok) {
    napi_value v_err = nullptr;
    napi_create_string_utf8(env, res.error.c_str(), static_cast<size_t>(-1), &v_err);
    napi_set_named_property(env, obj, "error", v_err);
  }
  return obj;
}

napi_value fn_launch(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {nullptr};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 1) {
    napi_throw_error(env, nullptr, "launch(options) requires an options object");
    return nullptr;
  }

  napi_value opts = argv[0];
  std::string title = hhr_trade::read_str_prop(env, opts, "title", "hhr --trade");
  std::string theme = hhr_trade::read_str_prop(env, opts, "theme", "light");
  std::string html = hhr_trade::read_str_prop(env, opts, "html", "");
  if (html.empty()) html = hhr_trade::build_trade_html();
  int width = hhr_trade::read_int_prop(env, opts, "width", 1380);
  int height = hhr_trade::read_int_prop(env, opts, "height", 880);

  napi_value res_name = nullptr;
  napi_create_string_utf8(env, "hhrTradeNativeGui", static_cast<size_t>(-1), &res_name);

  napi_threadsafe_function tsfn_msg = nullptr;
  napi_threadsafe_function tsfn_close = nullptr;

  napi_value cb_msg = nullptr;
  if (napi_get_named_property(env, opts, "onMessage", &cb_msg) == napi_ok && cb_msg) {
    napi_valuetype t = napi_undefined;
    if (napi_typeof(env, cb_msg, &t) == napi_ok && t == napi_function) {
      napi_create_threadsafe_function(
          env, cb_msg, nullptr, res_name, 0, 1, nullptr, nullptr, nullptr, hhr_trade::js_dispatch_string, &tsfn_msg);
    }
  }

  napi_value cb_close = nullptr;
  if (napi_get_named_property(env, opts, "onClose", &cb_close) == napi_ok && cb_close) {
    napi_valuetype t = napi_undefined;
    if (napi_typeof(env, cb_close, &t) == napi_ok && t == napi_function) {
      napi_create_threadsafe_function(
          env, cb_close, nullptr, res_name, 0, 1, nullptr, nullptr, nullptr, hhr_trade::js_dispatch_close, &tsfn_close);
    }
  }

  std::string err;
  if (!hhr_trade::launch_gtk(title, theme, html, width, height, tsfn_msg, tsfn_close, err)) {
    if (tsfn_msg) napi_release_threadsafe_function(tsfn_msg, napi_tsfn_release);
    if (tsfn_close) napi_release_threadsafe_function(tsfn_close, napi_tsfn_release);
    napi_throw_error(env, nullptr, err.c_str());
    return nullptr;
  }

  napi_value v_true = nullptr;
  napi_get_boolean(env, true, &v_true);
  return v_true;
}

napi_value fn_eval_js(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {nullptr};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  bool ok = argc >= 1 && hhr_trade::eval_gtk_js(hhr_trade::read_str_value(env, argv[0]));
  napi_value out = nullptr;
  napi_get_boolean(env, ok, &out);
  return out;
}

napi_value fn_set_theme(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {nullptr};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string theme = argc >= 1 ? hhr_trade::read_str_value(env, argv[0], "light") : "light";
  hhr_trade::set_gtk_theme_mode(theme);
  napi_value out = nullptr;
  napi_get_undefined(env, &out);
  return out;
}

napi_value fn_close(napi_env env, napi_callback_info /*info*/) {
  hhr_trade::close_gtk();
  napi_value out = nullptr;
  napi_get_undefined(env, &out);
  return out;
}

napi_value fn_render_html(napi_env env, napi_callback_info /*info*/) {
  std::string html = hhr_trade::build_trade_html();
  napi_value out = nullptr;
  napi_create_string_utf8(env, html.c_str(), html.size(), &out);
  return out;
}

} // namespace

extern "C" __attribute__((visibility("default")))
napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  auto bind = [&](const char* name, napi_callback fn) {
    napi_value f = nullptr;
    napi_create_function(env, name, static_cast<size_t>(-1), fn, nullptr, &f);
    napi_set_named_property(env, exports, name, f);
  };
  bind("probe", fn_probe);
  bind("launch", fn_launch);
  bind("evalJs", fn_eval_js);
  bind("setTheme", fn_set_theme);
  bind("close", fn_close);
  bind("renderHtml", fn_render_html);
  return exports;
}
