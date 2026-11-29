#pragma once

#include "gtk_syms.hpp"

namespace hhr_hack {

void apply_gtk_theme(const NativeSyms& syms, void* css_provider, void* webview, bool light);

} // namespace hhr_hack
