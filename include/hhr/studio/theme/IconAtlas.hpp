#pragma once

#include <string>
#include <unordered_map>
#include <vector>

namespace hhr::studio::theme {

class IconAtlas {
 public:
  IconAtlas();

  [[nodiscard]] std::string svg_for_id(const std::string& icon_id) const;
  [[nodiscard]] std::string svg_for_filename(const std::string& filename) const;
  [[nodiscard]] std::string icon_id_for_filename(const std::string& filename) const;
  [[nodiscard]] std::vector<std::string> registered_ids() const;

 private:
  void register_defaults();
  std::unordered_map<std::string, std::string> svgs_;
};

}  // namespace hhr::studio::theme
