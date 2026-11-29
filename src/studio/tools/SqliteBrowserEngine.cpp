#include "hhr/studio/tools/SqliteBrowserEngine.hpp"

namespace hhr::studio::tools {

namespace {
constexpr int kSqliteOk = 0;
constexpr int kSqliteRow = 100;
}  // namespace

SqliteBrowserEngine::SqliteBrowserEngine() {
  if (lib_.open({"libsqlite3.so.0", "libsqlite3.so"})) {
    lib_loaded_ = lib_.bind("sqlite3_open", sqlite3_open_fn_) &&
                  lib_.bind("sqlite3_close", sqlite3_close_fn_) &&
                  lib_.bind("sqlite3_prepare_v2", sqlite3_prepare_v2_fn_) &&
                  lib_.bind("sqlite3_step", sqlite3_step_fn_) &&
                  lib_.bind("sqlite3_finalize", sqlite3_finalize_fn_) &&
                  lib_.bind("sqlite3_column_count", sqlite3_column_count_fn_) &&
                  lib_.bind("sqlite3_column_name", sqlite3_column_name_fn_) &&
                  lib_.bind("sqlite3_column_text", sqlite3_column_text_fn_) &&
                  lib_.bind("sqlite3_errmsg", sqlite3_errmsg_fn_);
  }
}

SqliteBrowserEngine::~SqliteBrowserEngine() {
  close_database();
}

bool SqliteBrowserEngine::open_database(const std::string& db_path) {
  close_database();
  if (!lib_loaded_ || db_path.empty()) {
    return false;
  }
  void* handle = nullptr;
  if (sqlite3_open_fn_(db_path.c_str(), &handle) != kSqliteOk) {
    if (handle) sqlite3_close_fn_(handle);
    return false;
  }
  db_handle_ = handle;
  return true;
}

void SqliteBrowserEngine::close_database() {
  if (db_handle_ && sqlite3_close_fn_) {
    sqlite3_close_fn_(db_handle_);
  }
  db_handle_ = nullptr;
}

std::vector<std::string> SqliteBrowserEngine::list_tables() {
  std::vector<std::string> tables;
  const auto res = execute_sql(
      "SELECT name FROM sqlite_master WHERE type IN ('table','view') ORDER BY name;");
  if (!res.ok) {
    return tables;
  }
  for (const auto& row : res.rows) {
    if (!row.empty()) {
      tables.push_back(row.front());
    }
  }
  return tables;
}

SqlQueryResult SqliteBrowserEngine::execute_sql(const std::string& sql) {
  SqlQueryResult res;
  if (!db_handle_ || !lib_loaded_) {
    res.error = "No open SQLite database or driver missing";
    return res;
  }
  void* stmt = nullptr;
  if (sqlite3_prepare_v2_fn_(db_handle_, sql.c_str(), -1, &stmt, nullptr) != kSqliteOk) {
    res.error = sqlite3_errmsg_fn_(db_handle_);
    return res;
  }

  const int ncols = sqlite3_column_count_fn_(stmt);
  for (int i = 0; i < ncols; ++i) {
    const char* name = sqlite3_column_name_fn_(stmt, i);
    res.columns.emplace_back(name ? name : "");
  }

  while (true) {
    const int step_rc = sqlite3_step_fn_(stmt);
    if (step_rc == kSqliteRow) {
      std::vector<std::string> row;
      row.reserve(static_cast<std::size_t>(ncols));
      for (int i = 0; i < ncols; ++i) {
        const unsigned char* txt = sqlite3_column_text_fn_(stmt, i);
        row.emplace_back(txt ? reinterpret_cast<const char*>(txt) : "NULL");
      }
      res.rows.push_back(std::move(row));
    } else {
      break;
    }
  }

  sqlite3_finalize_fn_(stmt);
  res.ok = true;
  return res;
}

}  // namespace hhr::studio::tools
