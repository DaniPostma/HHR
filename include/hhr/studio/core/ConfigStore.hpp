#pragma once

#include <functional>
#include <map>
#include <mutex>
#include <string>
#include <vector>

namespace hhr::studio::core {

class ConfigStore {
 public:
  using ChangeCallback = std::function<void(const std::string& key, const std::string& value)>;

  explicit ConfigStore(std::string config_path = {});

  [[nodiscard]] static std::string default_config_path();
  void set_config_path(std::string path);
  [[nodiscard]] std::string config_path() const;

  bool load();
  bool save() const;

  void set_string(const std::string& key, const std::string& value);
  void set_int(const std::string& key, int value);
  void set_double(const std::string& key, double value);
  void set_bool(const std::string& key, bool value);
  void set_string_list(const std::string& key, const std::vector<std::string>& values);

  [[nodiscard]] std::string get_string(const std::string& key, const std::string& fallback = {}) const;
  [[nodiscard]] int get_int(const std::string& key, int fallback = 0) const;
  [[nodiscard]] double get_double(const std::string& key, double fallback = 0.0) const;
  [[nodiscard]] bool get_bool(const std::string& key, bool fallback = false) const;
  [[nodiscard]] std::vector<std::string> get_string_list(const std::string& key) const;

  [[nodiscard]] bool contains(const std::string& key) const;
  bool remove(const std::string& key);
  [[nodiscard]] std::map<std::string, std::string> snapshot() const;
  [[nodiscard]] bool is_dirty() const;

  void on_change(ChangeCallback cb);
  void ensure_defaults();

 private:
  std::string path_;
  mutable std::mutex mutex_;
  std::map<std::string, std::string> values_;
  mutable bool dirty_ = false;
  std::vector<ChangeCallback> listeners_;
};

}  // namespace hhr::studio::core
