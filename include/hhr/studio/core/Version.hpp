#pragma once

#include <string_view>

#define HHR_STUDIO_VERSION_MAJOR 1
#define HHR_STUDIO_VERSION_MINOR 0
#define HHR_STUDIO_VERSION_PATCH 0

#define HHR_STUDIO_VERSION_STRING "1.0.0"
#define HHR_STUDIO_CODENAME "Obsidian Islands"
#define HHR_STUDIO_BANNER_VERSION "hhr-studio v1.0.0 (built on hhr core)"
#define HHR_STUDIO_BUILD_CHANNEL "release"

namespace hhr::studio {

struct StudioVersionInfo {
  int major;
  int minor;
  int patch;
  std::string_view version;
  std::string_view codename;
  std::string_view banner;
  std::string_view channel;
};

[[nodiscard]] constexpr StudioVersionInfo version_info() noexcept {
  return StudioVersionInfo{
      HHR_STUDIO_VERSION_MAJOR,
      HHR_STUDIO_VERSION_MINOR,
      HHR_STUDIO_VERSION_PATCH,
      HHR_STUDIO_VERSION_STRING,
      HHR_STUDIO_CODENAME,
      HHR_STUDIO_BANNER_VERSION,
      HHR_STUDIO_BUILD_CHANNEL,
  };
}

}  // namespace hhr::studio
