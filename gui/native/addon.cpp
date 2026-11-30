#include "napi_min.h"

#include "app_bundle.hpp"
#include "gtk_chrome.hpp"
#include "napi_helpers.hpp"
#include "syntax_diff.hpp"

#include <string>
#include <vector>

namespace {

napi_value fn_probe(napi_env env, napi_callback_info /*info*/) {
  auto res = hhr_gui::probe_gtk();
  napi_value obj = nullptr;
  napi_create_object(env, &obj);

  napi_value v_ok = nullptr;
  napi_get_boolean(env, res.ok, &v_ok);
  napi_set_named_property(env, obj, "ok", v_ok);

  napi_value v_backend = nullptr;
  napi_create_string_utf8(env, res.backend.c_str(), static_cast<size_t>(-1), &v_backend);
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
  std::string title = hhr_gui::read_str_prop(env, opts, "title", "HHR");
  std::string theme = hhr_gui::read_str_prop(env, opts, "theme", "light");
  std::string html = hhr_gui::read_str_prop(env, opts, "html", "");
  if (html.empty()) html = hhr_gui::build_app_html();
  int width = hhr_gui::read_int_prop(env, opts, "width", 1240);
  int height = hhr_gui::read_int_prop(env, opts, "height", 840);

  napi_value res_name = nullptr;
  napi_create_string_utf8(env, "hhrNativeGui", static_cast<size_t>(-1), &res_name);

  napi_threadsafe_function tsfn_msg = nullptr;
  napi_threadsafe_function tsfn_close = nullptr;

  napi_value cb_msg = nullptr;
  if (napi_get_named_property(env, opts, "onMessage", &cb_msg) == napi_ok && cb_msg) {
    napi_valuetype t = napi_undefined;
    if (napi_typeof(env, cb_msg, &t) == napi_ok && t == napi_function) {
      napi_create_threadsafe_function(
          env, cb_msg, nullptr, res_name, 0, 1, nullptr, nullptr, nullptr, hhr_gui::js_dispatch_string, &tsfn_msg);
    }
  }

  napi_value cb_close = nullptr;
  if (napi_get_named_property(env, opts, "onClose", &cb_close) == napi_ok && cb_close) {
    napi_valuetype t = napi_undefined;
    if (napi_typeof(env, cb_close, &t) == napi_ok && t == napi_function) {
      napi_create_threadsafe_function(
          env, cb_close, nullptr, res_name, 0, 1, nullptr, nullptr, nullptr, hhr_gui::js_dispatch_close, &tsfn_close);
    }
  }

  std::string err;
  if (!hhr_gui::launch_gtk(title, theme, html, width, height, tsfn_msg, tsfn_close, err)) {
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
  bool ok = argc >= 1 && hhr_gui::eval_gtk_js(hhr_gui::read_str_value(env, argv[0]));
  napi_value out = nullptr;
  napi_get_boolean(env, ok, &out);
  return out;
}

napi_value fn_load_uri(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {nullptr};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  bool ok = argc >= 1 && hhr_gui::load_gtk_uri(hhr_gui::read_str_value(env, argv[0]));
  napi_value out = nullptr;
  napi_get_boolean(env, ok, &out);
  return out;
}

napi_value fn_load_html(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2] = {nullptr, nullptr};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string html = argc >= 1 ? hhr_gui::read_str_value(env, argv[0]) : "";
  std::string base_uri = argc >= 2 ? hhr_gui::read_str_value(env, argv[1], "https://hhr.local/") : "https://hhr.local/";
  bool ok = argc >= 1 && hhr_gui::load_gtk_html(html, base_uri);
  napi_value out = nullptr;
  napi_get_boolean(env, ok, &out);
  return out;
}

napi_value fn_set_theme(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {nullptr};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string theme = argc >= 1 ? hhr_gui::read_str_value(env, argv[0], "light") : "light";
  hhr_gui::set_gtk_theme(theme);
  napi_value v_true = nullptr;
  napi_get_boolean(env, true, &v_true);
  return v_true;
}

napi_value fn_close(napi_env env, napi_callback_info /*info*/) {
  hhr_gui::close_gtk();
  napi_value undef = nullptr;
  napi_get_undefined(env, &undef);
  return undef;
}

napi_value fn_render_html(napi_env env, napi_callback_info /*info*/) {
  const std::string html = hhr_gui::build_app_html();
  napi_value out = nullptr;
  napi_create_string_utf8(env, html.c_str(), html.size(), &out);
  return out;
}

napi_value fn_highlight_code(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2] = {nullptr, nullptr};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string code = argc >= 1 ? hhr_gui::read_str_value(env, argv[0]) : "";
  std::string lang = argc >= 2 ? hhr_gui::read_str_value(env, argv[1]) : "";
  std::string html = hhr_gui::highlight_code_block(code, lang);
  napi_value out = nullptr;
  napi_create_string_utf8(env, html.c_str(), html.size(), &out);
  return out;
}

napi_value fn_render_diff_html(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3] = {nullptr, nullptr, nullptr};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string raw = argc >= 1 ? hhr_gui::read_str_value(env, argv[0]) : "";
  std::string title = argc >= 2 ? hhr_gui::read_str_value(env, argv[1], "diff") : "diff";
  bool expanded = false;
  if (argc >= 3 && argv[2]) napi_get_value_bool(env, argv[2], &expanded);

  std::vector<std::string> lines;
  size_t pos = 0;
  while (pos <= raw.size()) {
    size_t nl = raw.find('\n', pos);
    if (nl == std::string::npos) {
      std::string l = raw.substr(pos);
      if (!l.empty() && l.back() == '\r') l.pop_back();
      lines.push_back(l);
      break;
    }
    std::string l = raw.substr(pos, nl - pos);
    if (!l.empty() && l.back() == '\r') l.pop_back();
    lines.push_back(l);
    pos = nl + 1;
  }

  auto rendered = hhr_gui::render_diff_html(lines, title, expanded);
  napi_value obj = nullptr;
  napi_create_object(env, &obj);

  napi_value v_add = nullptr, v_del = nullptr, v_html = nullptr;
  napi_create_int32(env, rendered.added, &v_add);
  napi_create_int32(env, rendered.removed, &v_del);
  napi_create_string_utf8(env, rendered.html.c_str(), rendered.html.size(), &v_html);
  napi_set_named_property(env, obj, "added", v_add);
  napi_set_named_property(env, obj, "removed", v_del);
  napi_set_named_property(env, obj, "html", v_html);
  return obj;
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
  bind("loadUri", fn_load_uri);
  bind("loadHtml", fn_load_html);
  bind("setTheme", fn_set_theme);
  bind("close", fn_close);
  bind("renderHtml", fn_render_html);
  bind("highlightCode", fn_highlight_code);
  bind("renderDiffHtml", fn_render_diff_html);
  return exports;
}
