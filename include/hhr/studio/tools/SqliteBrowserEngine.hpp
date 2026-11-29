#pragma once

#include "hhr/studio/platform/DynLibLoader.hpp"

#include <string>
#include <vector>

namespace hhr::studio::tools {

struct SqlQueryResult {
  bool ok = false;
  std::vector<std::string> columns;
  std::vector<std::vector<std::string>> rows;
  std::string error;
};

class SqliteBrowserEngine {
 public:
  SqliteBrowserEngine();
  ~SqliteBrowserEngine();

  [[nodiscard]] bool is_driver_available() const noexcept { return lib_loaded_; }
  bool open_database(const std::string& db_path);
  void close_database();
  [[nodiscard]] bool is_open() const noexcept { return db_handle_ != nullptr; }

  [[nodiscard]] std::vector<std::string> list_tables();
  [[nodiscard]] SqlQueryResult execute_sql(const std::string& sql);

 private:
  platform::DynLibLoader lib_;
  bool lib_loaded_ = false;
  void* db_handle_ = nullptr;

  int (*sqlite3_open_fn_)(const char*, void**) = nullptr;
  int (*sqlite3_close_fn_)(void*) = nullptr;
  int (*sqlite3_prepare_v2_fn_)(void*, const char*, int, void**, const char**) = nullptr;
  int (*sqlite3_step_fn_)(void*) = nullptr;
  int (*sqlite3_finalize_fn_)(void*) = nullptr;
  int (*sqlite3_column_count_fn_)(void*) = nullptr;
  const char* (*sqlite3_column_name_fn_)(void*, int) = nullptr;
  const unsigned char* (*sqlite3_column_text_fn_)(void*, int) = nullptr;
  const char* (*sqlite3_errmsg_fn_)(void*) = nullptr;
};

}  // namespace hhr::studio::tools
