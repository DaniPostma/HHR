#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace hhr::studio::assets {

enum class AssetShape {
  Squircle,
  HexBadge,
  CircleNode
};

class ProceduralAssetStudio {
 public:
  [[nodiscard]] static std::string generate_vector_svg(const std::string& label,
                                                       const std::string& primary_hex,
                                                       AssetShape shape = AssetShape::Squircle,
                                                       int size_px = 64);
  [[nodiscard]] static std::string pack_cpp_header_bytes(const std::string& symbol_name,
                                                         const std::vector<std::uint8_t>& bytes);
};

}  // namespace hhr::studio::assets
