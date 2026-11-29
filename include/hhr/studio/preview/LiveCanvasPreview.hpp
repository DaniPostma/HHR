#pragma once

#include <string>
#include <vector>

namespace hhr::studio::preview {

struct PreviewViewport {
  std::string preset_name = "Desktop 1440x900";
  int width_px = 1440;
  int height_px = 900;
};

struct VisualNodeBox {
  std::string id;
  std::string tag;
  int x = 0;
  int y = 0;
  int width = 0;
  int height = 0;
};

class LiveCanvasPreview {
 public:
  void set_viewport(PreviewViewport vp);
  void set_document_html(std::string html);
  void inspect_nodes(std::vector<VisualNodeBox> nodes);

  [[nodiscard]] const PreviewViewport& viewport() const noexcept { return viewport_; }
  [[nodiscard]] const std::vector<VisualNodeBox>& nodes() const noexcept { return nodes_; }
  [[nodiscard]] std::string render_host_frame() const;

 private:
  PreviewViewport viewport_;
  std::string document_html_;
  std::vector<VisualNodeBox> nodes_;
};

}  // namespace hhr::studio::preview
