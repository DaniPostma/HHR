#include "napi_helpers.hpp"

#include <cstdlib>

namespace hhr_trade {

void js_dispatch_string(napi_env env, napi_value js_cb, void* /*ctx*/, void* data) {
  char* str = static_cast<char*>(data);
  if (env && js_cb && str) {
    napi_value global = nullptr;
    napi_value arg = nullptr;
    if (napi_get_global(env, &global) == napi_ok &&
        napi_create_string_utf8(env, str, static_cast<size_t>(-1), &arg) == napi_ok) {
      napi_value argv[1] = {arg};
      napi_call_function(env, global, js_cb, 1, argv, nullptr);
    }
  }
  std::free(str);
}

void js_dispatch_close(napi_env env, napi_value js_cb, void* /*ctx*/, void* /*data*/) {
  if (env && js_cb) {
    napi_value global = nullptr;
    if (napi_get_global(env, &global) == napi_ok) {
      napi_call_function(env, global, js_cb, 0, nullptr, nullptr);
    }
  }
}

std::string read_str_value(napi_env env, napi_value val, const std::string& fallback) {
  if (!val) return fallback;
  napi_valuetype t = napi_undefined;
  if (napi_typeof(env, val, &t) != napi_ok || t != napi_string) return fallback;
  size_t len = 0;
  napi_get_value_string_utf8(env, val, nullptr, 0, &len);
  std::string out(len, '\0');
  if (len > 0) napi_get_value_string_utf8(env, val, &out[0], len + 1, &len);
  return out;
}

std::string read_str_prop(napi_env env, napi_value obj, const char* key, const std::string& fallback) {
  napi_value prop = nullptr;
  if (napi_get_named_property(env, obj, key, &prop) != napi_ok || !prop) return fallback;
  return read_str_value(env, prop, fallback);
}

int read_int_prop(napi_env env, napi_value obj, const char* key, int fallback) {
  napi_value prop = nullptr;
  if (napi_get_named_property(env, obj, key, &prop) != napi_ok || !prop) return fallback;
  napi_valuetype t = napi_undefined;
  if (napi_typeof(env, prop, &t) != napi_ok || t != napi_number) return fallback;
  int32_t out = fallback;
  napi_get_value_int32(env, prop, &out);
  return out;
}

} // namespace hhr_trade
