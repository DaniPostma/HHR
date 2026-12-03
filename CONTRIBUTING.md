# Contributing to HHR (`hhr-ai`)

Thanks for contributing to **HHR**! Please keep pull requests focused, well-tested, and aligned with existing code style.

## Prerequisites

- **Node.js** `>= 18` and **npm** `>= 9`
- For `hhr-studio` (optional C++20 native target): **CMake** `>= 3.16` and a C++20-compatible compiler (`g++` or `clang++`)

## Local Setup

```bash
npm ci
```

## Verification

Run the full Node.js verification suite before opening a PR:

```bash
npm run lint:all
npm test
npm run selfcheck:all
```

Optional end-to-end TUI smoke check:

```bash
npm run smoke
```

If you touch `src/studio/`, `include/`, or `tests/studio/`, build and test `hhr-studio`:

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
ctest --test-dir build --output-on-failure
```

## Pull Request Guidelines

- Keep changes scoped to one feature or fix per PR.
- Add or update tests in `tests/` (or `tests/studio/` for C++ changes) when changing behavior.
- Ensure all CI checks (`lint:all`, `test`, `selfcheck:all`, and `hhr-studio` build/ctest) pass.
- Update relevant guides in [`docs/`](./docs/README.md) when adding CLI flags, slash commands, tools, or subsystems, and keep documented names/paths grounded in verified files.
- Do not commit generated build artifacts (`build/`) or local secrets.

See [`SECURITY.md`](./SECURITY.md) for reporting security vulnerabilities privately.
