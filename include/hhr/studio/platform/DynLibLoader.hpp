#pragma once

#include <string>
#include <vector>

namespace hhr::studio::platform {

class DynLibLoader {
 public:
  DynLibLoader() = default;
  ~DynLibLoader();

  DynLibLoader(const DynLibLoader&) = delete;
  DynLibLoader& operator=(const DynLibLoader&) = delete;
  DynLibLoader(DynLibLoader&& other) noexcept;
  DynLibLoader& operator=(DynLibLoader&& other) noexcept;

  bool open(const std::vector<std::string>& candidate_names);
  void close();

  [[nodiscard]] bool is_open() const noexcept { return handle_ != nullptr; }
  [[nodiscard]] const std::string& loaded_name() const noexcept { return loaded_name_; }
  [[nodiscard]] void* raw_symbol(const char* name) const;

  template <typename FnPtr>
  bool bind(const char* name, FnPtr& out) const {
    out = reinterpret_cast<FnPtr>(raw_symbol(name));
    return out != nullptr;
  }

 private:
  void* handle_ = nullptr;
  std::string loaded_name_;
};

}  // namespace hhr::studio::platform
