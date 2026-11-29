#include "trade_bundle.hpp"

#include "trade_app_script.hpp"
#include "trade_chart_script.hpp"
#include "trade_styles.hpp"
#include "trade_views.hpp"

namespace hhr_trade {

std::string build_trade_html() {
  std::string out;
  out.reserve(96 * 1024);
  out += "<!doctype html>\n<html lang=\"en\">\n<head>\n"
         "  <meta charset=\"utf-8\">\n"
         "  <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n"
         "  <title>hhr --trade · Autonomous AI Solana Terminal</title>\n";
  append_trade_styles(out);
  out += "</head>\n<body>\n";
  append_trade_views(out);
  append_trade_chart_script(out);
  append_trade_app_script(out);
  out += "</body>\n</html>\n";
  return out;
}

} // namespace hhr_trade
