#include "crypto_codec.hpp"

#include <array>
#include <cmath>

namespace hhr_hack {

ByteTelemetry inspect_bytes_cpp(const std::string& raw) {
  ByteTelemetry out;
  out.bytes = static_cast<int>(raw.size());
  if (raw.empty()) return out;

  std::array<int, 256> freq{};
  const char hex_digits[] = "0123456789abcdef";
  const size_t cap = raw.size() > 64 ? 64 : raw.size();

  for (size_t i = 0; i < raw.size(); ++i) {
    unsigned char uc = static_cast<unsigned char>(raw[i]);
    freq[uc]++;
    if (i < cap) {
      if (!out.hex_preview.empty()) out.hex_preview.push_back(' ');
      out.hex_preview.push_back(hex_digits[(uc >> 4) & 0x0F]);
      out.hex_preview.push_back(hex_digits[uc & 0x0F]);
      out.ascii_preview.push_back((uc >= 0x20 && uc <= 0x7E) ? static_cast<char>(uc) : '.');
    }
  }

  double ent = 0.0;
  const double total = static_cast<double>(raw.size());
  for (int count : freq) {
    if (count == 0) continue;
    double p = static_cast<double>(count) / total;
    ent -= p * std::log2(p);
  }
  out.entropy = ent;
  return out;
}

const std::string& crypto_codec_html() {
  static const std::string html = R"HTML(
      <section class="pane" id="pane-codec">
        <div class="panel" style="flex:1;min-height:0">
          <div class="panel-head">
            <div class="panel-title"><span>Offline Codec, JWT &amp; Hash Inspector</span></div>
            <div class="panel-acts">
              <span class="pill blue" id="codecEntropy">0 bytes</span>
            </div>
          </div>
          <div class="panel-body">
            <textarea class="inp" id="codecIn" rows="4" style="width:100%;resize:vertical;margin-bottom:10px" placeholder="Paste Base64, Hex, URL-encoded payload, JWT token, or raw text…"></textarea>
            <div class="toolbar-row">
              <button class="btn emerald" data-codec="jwt_decode">Decode JWT</button>
              <button class="btn" data-codec="b64_decode">Base64 Decode</button>
              <button class="btn" data-codec="b64_encode">Base64 Encode</button>
              <button class="btn" data-codec="hex_decode">Hex Decode</button>
              <button class="btn" data-codec="hex_encode">Hex Encode</button>
              <button class="btn" data-codec="url_decode">URL Decode</button>
              <button class="btn" data-codec="sha256">SHA-256</button>
            </div>
            <pre class="out-pre" id="codecOut">Decoded output will appear here.</pre>
          </div>
        </div>
      </section>
)HTML";
  return html;
}

const std::string& crypto_codec_js() {
  static const std::string js = R"JS(
  $('pane-codec').querySelectorAll('[data-codec]').forEach((btn) => {
    btn.onclick = () => {
      const codec = btn.getAttribute('data-codec');
      const input = $('codecIn').value;
      $('codecEntropy').textContent = `${input.length} chars`;
      postHack({ op: 'hack_codec', codec, input });
    };
  });
)JS";
  return js;
}

} // namespace hhr_hack
