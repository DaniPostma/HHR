#include "svg_icons.hpp"

namespace hhr_gui {

const std::string& svg_icons_js() {
  static const std::string js = R"JS(
  const BLOOM_SVG_LG = `
    <svg width="32" height="32" viewBox="0 0 36 36" aria-hidden="true">
      <defs>
        <linearGradient id="hhrBloomLg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#5b8cff"/><stop offset="50%" stop-color="#3651d4"/><stop offset="100%" stop-color="#222e7a"/>
        </linearGradient>
      </defs>
      <g stroke="url(#hhrBloomLg)" stroke-width="2.5" stroke-linecap="round">
        <line x1="18" y1="3" x2="18" y2="11.5"/><line x1="18" y1="24.5" x2="18" y2="33"/>
        <line x1="3" y1="18" x2="11.5" y2="18"/><line x1="24.5" y1="18" x2="33" y2="18"/>
        <line x1="7.2" y1="7.2" x2="13.2" y2="13.2"/><line x1="22.8" y1="22.8" x2="28.8" y2="28.8"/>
        <line x1="28.8" y1="7.2" x2="22.8" y2="13.2"/><line x1="13.2" y1="22.8" x2="7.2" y2="28.8"/>
        <line x1="12.2" y1="4.4" x2="15.4" y2="12.1"/><line x1="20.6" y1="23.9" x2="23.8" y2="31.6"/>
        <line x1="23.8" y1="4.4" x2="20.6" y2="12.1"/><line x1="15.4" y1="23.9" x2="12.2" y2="31.6"/>
      </g>
      <circle cx="18" cy="18" r="2.6" fill="url(#hhrBloomLg)"/>
    </svg>`;

  const BLOOM_SVG_XS = `
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="hhrBloomXs" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#5b8cff"/><stop offset="52%" stop-color="#3651d4"/><stop offset="100%" stop-color="#222e7a"/>
        </linearGradient>
      </defs>
      <g stroke="url(#hhrBloomXs)" stroke-width="2.1" stroke-linecap="round">
        <line x1="12" y1="2.5" x2="12" y2="7.5"/><line x1="12" y1="16.5" x2="12" y2="21.5"/>
        <line x1="2.5" y1="12" x2="7.5" y2="12"/><line x1="16.5" y1="12" x2="21.5" y2="12"/>
        <line x1="5.2" y1="5.2" x2="9" y2="9"/><line x1="15" y1="15" x2="18.8" y2="18.8"/>
        <line x1="18.8" y1="5.2" x2="15" y2="9"/><line x1="9" y1="15" x2="5.2" y2="18.8"/>
      </g>
      <circle cx="12" cy="12" r="1.8" fill="#3651d4"/>
    </svg>`;

  const ICON_ARROW_UP = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
  const ICON_STOP = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="3"/></svg>';
  const ICON_COPY = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  const ICON_SUN = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4m11.4-11.4 1.4-1.4"/></svg>';
  const ICON_MOON = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
)JS";
  return js;
}

} // namespace hhr_gui
