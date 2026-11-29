#pragma once

#include "gtk_syms.hpp"

namespace hhr_gui {

void apply_gtk_chrome_theme(const NativeSyms& syms, void* css_provider, void* webview, bool dark);

} // namespace hhr_gui
