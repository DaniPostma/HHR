# Building Native Components

The core CLI and TUI run directly on **Node.js >= 18** with no compilation step. Native builds are only needed for `hhr-studio` (C++20) and the Linux GTK4 GUI addons.

## 1. C++20 `hhr-studio`

### Requirements
- CMake >= 3.16
- C++20 compiler (`g++` or `clang++`)
- POSIX threads (`Threads::Threads`, `dl`, `util`)

### Build & Test

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
ctest --test-dir build --output-on-failure
```

This produces:
- `build/libhhr_studio_core.a` — static core library (`src/studio/*.cpp`, excluding `main.cpp`)
- `build/hhr-studio` — standalone executable
- `build/hhr_studio_tests` — C++ studio test runner (if `tests/studio/*.cpp` sources are present)

Run:

```bash
./build/hhr-studio
```

---

## 2. Native GTK4 / WebKitGTK6 GUI Addon (Linux)

Used by `hhr --gui` and `hhr --crawl --gui`.

### Requirements
- C++17 compiler (`g++` or `CXX` env var)
- GTK4 & WebKitGTK6 runtime libraries installed on the host

### Build

```bash
npm run build:gui
# Force rebuild even if up to date:
node gui/native/build.js --force
```

This compiles `gui/native/*.cpp` into `gui/native/hhr_native_gui.node` (`-std=c++17 -shared -fPIC -O2 -ldl -pthread`). The addon also auto-builds on first launch if missing or stale.

### Hack Workbench Addon

```bash
npm run build:hack
hhr --hack
```

---

## 3. Verification Pipeline

Run the full JS lint, test suite, subsystem self-checks, and manifest check:

```bash
npm run verify
```

Individual self-checks:

```bash
npm run selfcheck:vm
npm run selfcheck:search
npm run selfcheck:lsp
npm run selfcheck:shortcuts
npm run selfcheck:loader
npm run selfcheck:attach
npm run selfcheck:autosel
npm run selfcheck:diagnostics
```
