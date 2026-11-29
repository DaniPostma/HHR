#pragma once

#include "napi_min.h"
#include <string>

namespace hhr_trade {

void js_dispatch_string(napi_env env, napi_value js_cb, void* ctx, void* data);
void js_dispatch_close(napi_env env, napi_value js_cb, void* ctx, void* data);

std::string read_str_value(napi_env env, napi_value val, const std::string& fallback = "");
std::string read_str_prop(napi_env env, napi_value obj, const char* key, const std::string& fallback);
int read_int_prop(napi_env env, napi_value obj, const char* key, int fallback);

} // namespace hhr_trade
