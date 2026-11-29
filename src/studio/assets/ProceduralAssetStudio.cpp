#include "hhr/studio/assets/ProceduralAssetStudio.hpp"

#include <iomanip>
#include <sstream>

namespace hhr::studio::assets {

std::string ProceduralAssetStudio::generate_vector_svg(const std::string& label,
                                                         const std::string& primary_hex,
                                                         AssetShape shape,
                                                         int size_px) {
  std::ostringstream oss;
  const std::string color = primary_hex.empty() ? "#3B82F6" : primary_hex;
  oss << "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" << size_px
      << "\" height=\"" << size_px << "\" viewBox=\"0 0 64 64\" fill=\"none\">";
  if (shape == AssetShape::Squircle) {
    oss << "<rect x=\"4\" y=\"4\" width=\"56\" height=\"56\" rx=\"14\" fill=\"#0B0D10\" stroke=\""
        << color << "\" stroke-width=\"2\"/>";
  } else if (shape == AssetShape::HexBadge) {
    oss << "<polygon points=\"32,4 56,18 56,46 32,60 8,46 8,18\" fill=\"#0B0D10\" stroke=\""
        << color << "\" stroke-width=\"2\"/>";
  } else {
    oss << "<circle cx=\"32\" cy=\"32\" r=\"26\" fill=\"#0B0D10\" stroke=\"" << color
        << "\" stroke-width=\"2\"/>";
  }
  const std::string glyph = label.empty() ? "H" : label.substr(0, 2);
  oss << "<text x=\"32\" y=\"37\" text-anchor=\"middle\" fill=\"#FFFFFF\" "
      << "font-family=\"Inter,sans-serif\" font-size=\"18\" font-weight=\"700\">"
      << glyph << "</text></svg>";
  return oss.str();
}

std::string ProceduralAssetStudio::pack_cpp_header_bytes(const std::string& symbol_name,
                                                         const std::vector<std::uint8_t>& bytes) {
  std::ostringstream oss;
  const std::string sym = symbol_name.empty() ? "kAssetBytes" : symbol_name;
  oss << "#pragma once\n#include <cstdint>\n\ninline constexpr std::uint8_t " << sym << "[] = {\n";
  for (std::size_t i = 0; i < bytes.size(); ++i) {
    if (i % 12 == 0) oss << "  ";
    oss << "0x" << std::hex << std::setw(2) << std::setfill('0')
        << static_cast<unsigned>(bytes[i]);
    if (i + 1 < bytes.size()) oss << ", ";
    if ((i + 1) % 12 == 0 || i + 1 == bytes.size()) oss << "\n";
  }
  oss << "};\n";
  return oss.str();
}

}  // namespace hhr::studio::assets
