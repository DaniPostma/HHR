#include "hhr/studio/core/ConfigStore.hpp"

#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <sstream>

namespace hhr::studio::core {

namespace {

std::string trim(const std::string& s) {
  const auto first = s.find_first_not_of(" \t\r\n");
  if (first == std::string::npos) {
    return {};
  }
  const auto last = s.find_last_not_of(" \t\r\n");
  return s.substr(first, last - first + 1);
}

std::string escape_value(const std::string& s) {
  std::string out;
  out.reserve(s.size());
  for (char ch : s) {
    if (ch == '\\') {
      out += "\\\\";
    } else if (ch == '\n') {
      out += "\\n";
    } else if (ch == '\r') {
      out += "\\r";
    } else {
      out.push_back(ch);
    }
  }
  return out;
}

std::string unescape_value(const std::string& s) {
  std::string out;
  out.reserve(s.size());
  for (std::size_t i = 0; i < s.size(); ++i) {
    if (s[i] == '\\' && i + 1 < s.size()) {
      const char next = s[i + 1];
      if (next == '\\') {
        out.push_back('\\');
        ++i;
      } else if (next == 'n') {
        out.push_back('\n');
        ++i;
      } else if (next == 'r') {
        out.push_back('\r');
        ++i;
      } else {
        out.push_back(s[i]);
      }
    } else {
      out.push_back(s[i]);
    }
  }
  return out;
}

}  // namespace

ConfigStore::ConfigStore(std::string config_path)
    : path_(config_path.empty() ? default_config_path() : std::move(config_path)) {
  ensure_defaults();
}

std::string ConfigStore::default_config_path() {
  const char* xdg = std::getenv("XDG_CONFIG_HOME");
  if (xdg && *xdg) {
    return std::string(xdg) + "/hhr-studio/studio.conf";
  }
  const char* home = std::getenv("HOME");
  if (home && *home) {
    return std::string(home) + "/.config/hhr-studio/studio.conf";
  }
  return ".hhr-studio/studio.conf";
}

void ConfigStore::set_config_path(std::string path) {
  std::lock_guard<std::mutex> lock(mutex_);
  path_ = std::move(path);
}

std::string ConfigStore::config_path() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return path_;
}

void ConfigStore::ensure_defaults() {
  std::lock_guard<std::mutex> lock(mutex_);
  auto set_if_missing = [&](const std::string& key, const std::string& val) {
    if (values_.find(key) == values_.end()) {
      values_.emplace(key, val);
    }
  };
  set_if_missing("studio.version", "1.0.0");
  set_if_missing("ui.theme", "islands-obsidian-dark");
  set_if_missing("ui.font.family", "Inter");
  set_if_missing("ui.font.size", "13");
  set_if_missing("editor.font.family", "JetBrains Mono");
  set_if_missing("editor.font.size", "13");
  set_if_missing("editor.tab_size", "2");
  set_if_missing("editor.insert_spaces", "true");
  set_if_missing("editor.minimap", "true");
  set_if_missing("editor.vim_mode", "false");
  set_if_missing("keymap.preset", "intellij");
  set_if_missing("onboarding.completed", "false");
  set_if_missing("agent.provider", "hhr-auto");
  set_if_missing("agent.autonomy", "assisted");
  set_if_missing("background.dot_matrix.enabled", "true");
  set_if_missing("background.dot_matrix.spacing", "22");
}

bool ConfigStore::load() {
  std::lock_guard<std::mutex> lock(mutex_);
  std::ifstream in(path_);
  if (!in.is_open()) {
    return false;
  }
  std::string line;
  while (std::getline(in, line)) {
    const std::string cleaned = trim(line);
    if (cleaned.empty() || cleaned.front() == '#' || cleaned.front() == ';') {
      continue;
    }
    const auto eq = cleaned.find('=');
    if (eq == std::string::npos) {
      continue;
    }
    const std::string key = trim(cleaned.substr(0, eq));
    const std::string val = unescape_value(trim(cleaned.substr(eq + 1)));
    if (!key.empty()) {
      values_[key] = val;
    }
  }
  dirty_ = false;
  return true;
}

bool ConfigStore::save() const {
  std::lock_guard<std::mutex> lock(mutex_);
  std::error_code ec;
  const std::filesystem::path target(path_);
  if (target.has_parent_path()) {
    std::filesystem::create_directories(target.parent_path(), ec);
    if (ec) {
      return false;
    }
  }

  const std::string tmp_path = path_ + ".tmp";
  {
    std::ofstream out(tmp_path, std::ios::trunc);
    if (!out.is_open()) {
      return false;
    }
    out << "# hhr-studio v1.0.0 configuration\n";
    for (const auto& [k, v] : values_) {
      out << k << " = " << escape_value(v) << "\n";
    }
    out.flush();
    if (!out.good()) {
      return false;
    }
  }

  std::filesystem::rename(tmp_path, target, ec);
  if (ec) {
    return false;
  }
  dirty_ = false;
  return true;
}

void ConfigStore::set_string(const std::string& key, const std::string& value) {
  std::vector<ChangeCallback> listeners_copy;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = values_.find(key);
    if (it != values_.end() && it->second == value) {
      return;
    }
    values_[key] = value;
    dirty_ = true;
    listeners_copy = listeners_;
  }
  for (const auto& cb : listeners_copy) {
    if (cb) {
      cb(key, value);
    }
  }
}

void ConfigStore::set_int(const std::string& key, int value) {
  set_string(key, std::to_string(value));
}

void ConfigStore::set_double(const std::string& key, double value) {
  std::ostringstream oss;
  oss << value;
  set_string(key, oss.str());
}

void ConfigStore::set_bool(const std::string& key, bool value) {
  set_string(key, value ? "true" : "false");
}

void ConfigStore::set_string_list(const std::string& key, const std::vector<std::string>& values) {
  std::string joined;
  for (std::size_t i = 0; i < values.size(); ++i) {
    if (i > 0) {
      joined.push_back('|');
    }
    for (char ch : values[i]) {
      if (ch == '|' || ch == '\\') {
        joined.push_back('\\');
      }
      joined.push_back(ch);
    }
  }
  set_string(key, joined);
}

std::string ConfigStore::get_string(const std::string& key, const std::string& fallback) const {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = values_.find(key);
  return it == values_.end() ? fallback : it->second;
}

int ConfigStore::get_int(const std::string& key, int fallback) const {
  const std::string val = get_string(key);
  if (val.empty()) {
    return fallback;
  }
  try {
    return std::stoi(val);
  } catch (...) {
    return fallback;
  }
}

double ConfigStore::get_double(const std::string& key, double fallback) const {
  const std::string val = get_string(key);
  if (val.empty()) {
    return fallback;
  }
  try {
    return std::stod(val);
  } catch (...) {
    return fallback;
  }
}

bool ConfigStore::get_bool(const std::string& key, bool fallback) const {
  const std::string val = get_string(key);
  if (val == "true" || val == "1" || val == "yes") {
    return true;
  }
  if (val == "false" || val == "0" || val == "no") {
    return false;
  }
  return fallback;
}

std::vector<std::string> ConfigStore::get_string_list(const std::string& key) const {
  const std::string raw = get_string(key);
  std::vector<std::string> out;
  if (raw.empty()) {
    return out;
  }
  std::string cur;
  bool escaped = false;
  for (char ch : raw) {
    if (escaped) {
      cur.push_back(ch);
      escaped = false;
    } else if (ch == '\\') {
      escaped = true;
    } else if (ch == '|') {
      out.push_back(cur);
      cur.clear();
    } else {
      cur.push_back(ch);
    }
  }
  out.push_back(cur);
  return out;
}

bool ConfigStore::contains(const std::string& key) const {
  std::lock_guard<std::mutex> lock(mutex_);
  return values_.find(key) != values_.end();
}

bool ConfigStore::remove(const std::string& key) {
  std::lock_guard<std::mutex> lock(mutex_);
  const bool erased = values_.erase(key) > 0;
  if (erased) {
    dirty_ = true;
  }
  return erased;
}

std::map<std::string, std::string> ConfigStore::snapshot() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return values_;
}

bool ConfigStore::is_dirty() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return dirty_;
}

void ConfigStore::on_change(ChangeCallback cb) {
  std::lock_guard<std::mutex> lock(mutex_);
  listeners_.push_back(std::move(cb));
}

}  // namespace hhr::studio::core
