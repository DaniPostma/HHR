#pragma once

#include <string>
#include <vector>

namespace hhr::studio::ui::panels {

struct FileTreeNode {
  std::string name;
  std::string full_path;
  std::string icon_id;
  int depth = 0;
  bool is_dir = false;
  bool expanded = false;
};

class ProjectTreePanel {
 public:
  void load_directory(const std::string& root_dir, int max_depth = 3);
  bool toggle_expand(const std::string& dir_path);
  [[nodiscard]] std::vector<FileTreeNode> visible_nodes() const;
  [[nodiscard]] std::size_t total_nodes() const noexcept { return nodes_.size(); }
  [[nodiscard]] std::string render_html() const;

 private:
  void scan_recursive(const std::string& dir, int depth, int max_depth);

  std::string root_dir_;
  std::vector<FileTreeNode> nodes_;
};

}  // namespace hhr::studio::ui::panels
