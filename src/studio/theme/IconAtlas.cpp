#include "hhr/studio/theme/IconAtlas.hpp"

#include <algorithm>
#include <cctype>
#include <filesystem>

namespace hhr::studio::theme {

namespace {

std::string wrap_svg(const std::string& inner, const std::string& stroke = "#94A3B8") {
  return "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" "
         "fill=\"none\" stroke=\"" + stroke + "\" stroke-width=\"1.5\" stroke-linecap=\"round\" "
         "stroke-linejoin=\"round\">" + inner + "</svg>";
}

std::string lower_ext(const std::string& filename) {
  std::string ext = std::filesystem::path(filename).extension().string();
  for (char& c : ext) {
    c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  }
  return ext;
}

}  // namespace

IconAtlas::IconAtlas() {
  register_defaults();
}

void IconAtlas::register_defaults() {
  svgs_["folder"] = wrap_svg("<path d=\"M2 4.5h4l1.5 1.5H14v7H2z\"/>", "#94A3B8");
  svgs_["file"] = wrap_svg("<path d=\"M4 2.5h5l3 3v8H4z\"/><path d=\"M9 2.5v3h3\"/>", "#94A3B8");
  svgs_["cpp"] = wrap_svg("<path d=\"M4.5 5.5A3.5 3.5 0 1 0 4.5 10.5\"/><path d=\"M10 8h4M12 6v4\"/>", "#3B82F6");
  svgs_["hpp"] = wrap_svg("<path d=\"M4 4v8M8.5 4v8M4 8h4.5\"/><path d=\"M11 8h3M12.5 6.5v3\"/>", "#38BDF8");
  svgs_["c"] = wrap_svg("<path d=\"M10.5 5.2A3.8 3.8 0 1 0 10.5 10.8\"/>", "#3B82F6");
  svgs_["asm"] = wrap_svg("<rect x=\"3\" y=\"3\" width=\"10\" height=\"10\" rx=\"1.5\"/><path d=\"M6 6h4v4H6z\"/>", "#F59E0B");
  svgs_["cmake"] = wrap_svg("<polygon points=\"8,2 14,13 2,13\"/><path d=\"M8 2v7.5L14 13\"/>", "#EF4444");
  svgs_["py"] = wrap_svg("<path d=\"M5 6.5V4.5A1.5 1.5 0 0 1 6.5 3h3A1.5 1.5 0 0 1 11 4.5V8H6.5A1.5 1.5 0 0 0 5 9.5v2A1.5 1.5 0 0 0 6.5 13h3a1.5 1.5 0 0 0 1.5-1.5v-2\"/>", "#38BDF8");
  svgs_["rs"] = wrap_svg("<circle cx=\"8\" cy=\"8\" r=\"4.5\"/><circle cx=\"8\" cy=\"8\" r=\"1.5\"/>", "#F59E0B");
  svgs_["ts"] = wrap_svg("<rect x=\"2.5\" y=\"2.5\" width=\"11\" height=\"11\" rx=\"1.5\"/><path d=\"M5 6h4M7 6v5M10.2 10.5c.8.5 1.8.3 1.8-.6s-1.8-.9-1.8-1.9c0-.8.9-1.1 1.7-.7\"/>", "#3B82F6");
  svgs_["json"] = wrap_svg("<path d=\"M5.5 3.5c-1 0-1.5.7-1.5 1.8v1.4c0 .7-.5 1.3-1 1.3.5 0 1 .6 1 1.3v1.4c0 1.1.5 1.8 1.5 1.8\"/><path d=\"M10.5 3.5c1 0 1.5.7 1.5 1.8v1.4c0 .7.5 1.3 1 1.3-.5 0-1 .6-1 1.3v1.4c0 1.1-.5 1.8-1.5 1.8\"/>", "#F59E0B");
  svgs_["md"] = wrap_svg("<rect x=\"2\" y=\"3.5\" width=\"12\" height=\"9\" rx=\"1.2\"/><path d=\"M4.2 10V6l1.8 2 1.8-2v4M11 6v4l1.5-1.5\"/>", "#94A3B8");
  svgs_["sh"] = wrap_svg("<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.5\"/><path d=\"M4.5 6.5l2 1.5-2 1.5M8 10h3.5\"/>", "#10B981");

  // IDE chrome actions & tool window icons
  svgs_["build"] = wrap_svg("<path d=\"M9.5 3.5l3 3-6.5 6.5-3-3z\"/><path d=\"M7 6l3 3\"/>", "#F0F3F7");
  svgs_["run"] = wrap_svg("<polygon points=\"4.5,3 13,8 4.5,13\"/>", "#10B981");
  svgs_["debug"] = wrap_svg("<circle cx=\"8\" cy=\"8.5\" r=\"3.5\"/><path d=\"M6 5L4.5 3.5M10 5l1.5-1.5M3 8.5h1.5M11.5 8.5H13M4 12l1.5-1.2M12 12l-1.5-1.2\"/>", "#10B981");
  svgs_["stop"] = wrap_svg("<rect x=\"3.5\" y=\"3.5\" width=\"9\" height=\"9\" rx=\"1\"/>", "#EF4444");
  svgs_["search"] = wrap_svg("<circle cx=\"7\" cy=\"7\" r=\"4\"/><path d=\"M10 10l3.2 3.2\"/>", "#94A3B8");
  svgs_["git"] = wrap_svg("<circle cx=\"5\" cy=\"4\" r=\"1.5\"/><circle cx=\"5\" cy=\"12\" r=\"1.5\"/><circle cx=\"11\" cy=\"6.5\" r=\"1.5\"/><path d=\"M5 5.5v5M5 9.5c0-2 6-1 6-1.5\"/>", "#38BDF8");
  svgs_["agent"] = wrap_svg("<circle cx=\"8\" cy=\"4\" r=\"1.5\"/><circle cx=\"4\" cy=\"11.5\" r=\"1.5\"/><circle cx=\"12\" cy=\"11.5\" r=\"1.5\"/><path d=\"M7.2 5.2L4.8 10M8.8 5.2l2.4 4.8M5.5 11.5h5\"/>", "#FFFFFF");
  svgs_["terminal"] = svgs_["sh"];
  svgs_["problems"] = wrap_svg("<polygon points=\"8,2.5 14,13 2,13\"/><path d=\"M8 6.5v3M8 11.2v.2\"/>", "#F59E0B");
  svgs_["settings"] = wrap_svg("<circle cx=\"8\" cy=\"8\" r=\"2.2\"/><path d=\"M8 2.5v1.5M8 12v1.5M2.5 8H4M12 8h1.5M4.1 4.1l1.1 1.1M10.8 10.8l1.1 1.1M11.9 4.1l-1.1 1.1M5.2 10.8l-1.1 1.1\"/>", "#94A3B8");
}

std::string IconAtlas::svg_for_id(const std::string& icon_id) const {
  auto it = svgs_.find(icon_id);
  if (it != svgs_.end()) {
    return it->second;
  }
  return svgs_.at("file");
}

std::string IconAtlas::icon_id_for_filename(const std::string& filename) const {
  const std::string base = std::filesystem::path(filename).filename().string();
  if (base == "CMakeLists.txt") {
    return "cmake";
  }
  const std::string ext = lower_ext(base);
  if (ext == ".cpp" || ext == ".cc" || ext == ".cxx") return "cpp";
  if (ext == ".hpp" || ext == ".h" || ext == ".hh" || ext == ".hxx") return "hpp";
  if (ext == ".c") return "c";
  if (ext == ".s" || ext == ".asm" || ext == ".nasm") return "asm";
  if (ext == ".cmake") return "cmake";
  if (ext == ".py") return "py";
  if (ext == ".rs") return "rs";
  if (ext == ".ts" || ext == ".tsx" || ext == ".js" || ext == ".jsx") return "ts";
  if (ext == ".json") return "json";
  if (ext == ".md" || ext == ".markdown") return "md";
  if (ext == ".sh" || ext == ".bash" || ext == ".zsh") return "sh";
  return "file";
}

std::string IconAtlas::svg_for_filename(const std::string& filename) const {
  return svg_for_id(icon_id_for_filename(filename));
}

std::vector<std::string> IconAtlas::registered_ids() const {
  std::vector<std::string> ids;
  ids.reserve(svgs_.size());
  for (const auto& [k, _] : svgs_) {
    ids.push_back(k);
  }
  std::sort(ids.begin(), ids.end());
  return ids;
}

}  // namespace hhr::studio::theme
