#include "hhr/studio/ui/panels/ProjectTreePanel.hpp"
#include "hhr/studio/ui/HtmlEscape.hpp"
#include "hhr/studio/theme/IconAtlas.hpp"

#include <algorithm>
#include <filesystem>
#include <sstream>

namespace hhr::studio::ui::panels {

void ProjectTreePanel::load_directory(const std::string& root_dir, int max_depth) {
  root_dir_ = root_dir;
  nodes_.clear();
  std::error_code ec;
  if (root_dir.empty() || !std::filesystem::exists(root_dir, ec)) {
    return;
  }
  scan_recursive(root_dir, 0, max_depth);
}

void ProjectTreePanel::scan_recursive(const std::string& dir, int depth, int max_depth) {
  if (depth > max_depth) {
    return;
  }
  std::error_code ec;
  std::vector<std::filesystem::directory_entry> entries;
  for (const auto& ent : std::filesystem::directory_iterator(dir, ec)) {
    const std::string name = ent.path().filename().string();
    if (name == ".git" || name == "node_modules" || name == "build") {
      continue;
    }
    entries.push_back(ent);
  }

  std::sort(entries.begin(), entries.end(),
            [&](const std::filesystem::directory_entry& a,
                const std::filesystem::directory_entry& b) {
              const bool da = a.is_directory(ec);
              const bool db = b.is_directory(ec);
              if (da != db) {
                return da && !db;
              }
              return a.path().filename().string() < b.path().filename().string();
            });

  theme::IconAtlas atlas;
  for (const auto& ent : entries) {
    const bool is_dir = ent.is_directory(ec);
    const std::string name = ent.path().filename().string();
    FileTreeNode node;
    node.name = name;
    node.full_path = ent.path().string();
    node.depth = depth;
    node.is_dir = is_dir;
    node.expanded = (depth == 0 && is_dir);
    node.icon_id = is_dir ? "folder" : atlas.icon_id_for_filename(name);
    nodes_.push_back(node);
    if (is_dir && depth < max_depth) {
      scan_recursive(node.full_path, depth + 1, max_depth);
    }
  }
}

bool ProjectTreePanel::toggle_expand(const std::string& dir_path) {
  for (auto& n : nodes_) {
    if (n.full_path == dir_path && n.is_dir) {
      n.expanded = !n.expanded;
      return true;
    }
  }
  return false;
}

std::vector<FileTreeNode> ProjectTreePanel::visible_nodes() const {
  std::vector<FileTreeNode> out;
  int hidden_above_depth = -1;
  for (const auto& n : nodes_) {
    if (hidden_above_depth >= 0 && n.depth > hidden_above_depth) {
      continue;
    }
    hidden_above_depth = -1;
    out.push_back(n);
    if (n.is_dir && !n.expanded) {
      hidden_above_depth = n.depth;
    }
  }
  return out;
}

std::string ProjectTreePanel::render_html() const {
  const auto vis = visible_nodes();
  std::ostringstream oss;
  oss << "<div class=\"island panel-project\" style=\"height:100%;overflow-y:auto;padding:8px;\">"
      << "<div style=\"font-size:11px;font-weight:600;color:#94A3B8;padding:4px 6px 8px;\">PROJECT</div>";
  for (const auto& n : vis) {
    oss << "<div class=\"tree-row\" data-path=\"";
    append_escaped_html(oss, n.full_path);
    oss << "\" style=\"padding:3px 6px;"
        << "padding-left:" << (8 + n.depth * 14) << "px;font-size:12px;color:#F0F3F7;\">"
        << (n.is_dir ? (n.expanded ? "▾ " : "▸ ") : "  ");
    append_escaped_html(oss, n.name);
    oss << "</div>";
  }
  oss << "</div>";
  return oss.str();
}

}  // namespace hhr::studio::ui::panels
