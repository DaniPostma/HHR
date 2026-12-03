# Building Native Components

The core Node.js CLI, TUI, and headless agent run directly on **Node.js >= 18** with zero compilation step. Native builds are used for:
1. **`hhr-studio`** — Standalone C++20 desktop IDE (`CMakeLists.txt`).
2. **Linux Native GTK4 / WebKitGTK6 Node-API Addons** — `gui/native/`, `hack/native/`, and `trade/native/`.
3. **Python Tkinter Fallback** — Zero-compile desktop fallback (`gui/launcher.py`) requiring `python3-tk`.

---

## 1. C++20 `hhr-studio`

### Requirements
- **CMake** `>= 3.16` (Ninja optional; `src/cli/launch-studio.js` prefers Ninja if installed)
- **C++20 compiler** (`g++` or `clang++`)
- POSIX link libraries: `Threads::Threads`, `dl`, `util`
- **Optional runtime GUI libs**: `libgtk-4.so.1` (or `libgtk-3.so.0`), `libwebkitgtk-6.0.so.4` (or `libwebkit2gtk-4.1.so.0`), `libglib-2.0.so.0`, `libgobject-2.0.so.0` — loaded dynamically at runtime via `dlopen` (`src/studio/platform/Gtk4Abi.cpp`), so compilation never requires GTK4 `-dev` header packages.

### Build, Test & Launch

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
ctest --test-dir build --output-on-failure
```

This produces:
- `build/libhhr_studio_core.a` — Static library compiling `src/studio/**/*.cpp` (excluding `src/studio/main.cpp`)
- `build/hhr-studio` — Standalone executable
- `build/hhr_studio_tests` — C++ unit test executable (`tests/studio/*.cpp`) registered as `hhr_studio_unit_tests`

Run headless check or interactive IDE:

```bash
./build/hhr-studio --headless-check
./build/hhr-studio --project .
# Or via Node CLI (auto-builds if missing, or pass --rebuild-studio):
hhr --studio --headless-check
```

---

## 2. Native GTK4 / WebKitGTK6 Node-API Addons (Linux)

All three desktop workbenches compile self-contained C++17 Node-API shared libraries (`-std=c++17 -shared -fPIC -O2 -Wall -Wextra -ldl -pthread`) using minimal embedded N-API headers (`napi_min.h`) and runtime `dlopen` for GTK4/WebKitGTK6 (no `node-gyp` or `libgtk-4-dev` needed).

### Host Runtime Dependencies
On Debian/Ubuntu:
```bash
sudo apt-get update && sudo apt-get install -y libgtk-4-1 libwebkitgtk-6.0-4 python3-tk
```
On Fedora/RHEL:
```bash
sudo dnf install -y gtk4 webkitgtk6.0 python3-tkinter
```
Optional file-picker dialog support uses `zenity` if installed.

### Build Commands

| Workbench | Build Command | Output Binary | Auto-Build Host | Launch / Selftest |
| :--- | :--- | :--- | :--- | :--- |
| **Desktop GUI & Crawler/Forge/Swarm** | `npm run build:gui` (`node gui/native/build.js [--force]`) | `gui/native/hhr_native_gui.node` | `gui/native/native-host.js` | `hhr --gui` / `hhr --gui selftest` |
| **Hack Workbench** | `npm run build:hack` (`node hack/native/build.js [--force]`) | `hack/native/hhr_hack_gui.node` | `hack/native/hack-host.js` | `hhr --hack` / `hhr --hack selftest` |
| **Solana Trade Studio** | `node trade/native/build.js [--force]` | `trade/native/hhr_trade_gui.node` | `trade/native/trade-host.js` | `hhr --trade` / `hhr --trade --selftest` |

Each `build.js` honors `CXX` (defaults to `g++`) and skips recompilation when the `.node` binary is newer than all `.cpp`/`.hpp`/`.h` inputs unless `--force` is passed.

### Python Tkinter Fallback (`hhr --gui tk`)
```bash
hhr --gui tk
# Or invoke directly:
python3 gui/launcher.py launcher --repo-root . --cwd .
python3 gui/launcher.py selftest --repo-root .
```

---

## 3. Full Verification Pipeline

Run syntax lint, JS test suite, all subsystem self-checks, and manifest regeneration:

```bash
npm run verify
```

Individual verification targets:

```bash
npm run lint:all              # node --check across src, bin, gui, hack, tests, scripts
npm test                      # node tests/run-tests.js (core + 22 unit suites)
npm run smoke                 # bash tui-smoke.sh (pipe/PTY headless TUI smoke)
npm run selfcheck:vm          # Bytecode VM compiler, verifier & stepping self-check
npm run selfcheck:search      # Hybrid BM25F + camelCase + fuzzy search self-check
npm run selfcheck:lsp         # LspMultiplexer health snapshot
npm run selfcheck:shortcuts   # Keychord parser, CSI-u & conflict detection self-check
npm run selfcheck:loader      # Loader bars, sweep & spinner ANSI/ASCII self-check
npm run selfcheck:attach      # @file#section & secret redaction self-check
npm run selfcheck:autosel     # Adaptive tier calibration & budget self-check
npm run selfcheck:diagnostics # Workspace require health & missing module check
npm run selfcheck:all         # Runs all required self-checks above
```

See [Testing, CI & Troubleshooting](./testing-and-troubleshooting.md) for CI matrix details and common build/runtime fixes.
