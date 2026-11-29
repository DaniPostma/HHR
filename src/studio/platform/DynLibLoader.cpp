#include "hhr/studio/platform/DynLibLoader.hpp"

#include <dlfcn.h>

namespace hhr::studio::platform {

DynLibLoader::~DynLibLoader() {
  close();
}

DynLibLoader::DynLibLoader(DynLibLoader&& other) noexcept
    : handle_(other.handle_), loaded_name_(std::move(other.loaded_name_)) {
  other.handle_ = nullptr;
}

DynLibLoader& DynLibLoader::operator=(DynLibLoader&& other) noexcept {
  if (this != &other) {
    close();
    handle_ = other.handle_;
    loaded_name_ = std::move(other.loaded_name_);
    other.handle_ = nullptr;
  }
  return *this;
}

bool DynLibLoader::open(const std::vector<std::string>& candidate_names) {
  close();
  for (const auto& name : candidate_names) {
    void* h = dlopen(name.c_str(), RTLD_LAZY | RTLD_LOCAL);
    if (h) {
      handle_ = h;
      loaded_name_ = name;
      return true;
    }
  }
  return false;
}

void DynLibLoader::close() {
  if (handle_) {
    dlclose(handle_);
    handle_ = nullptr;
    loaded_name_.clear();
  }
}

void* DynLibLoader::raw_symbol(const char* name) const {
  if (!handle_ || !name) {
    return nullptr;
  }
  return dlsym(handle_, name);
}

}  // namespace hhr::studio::platform
