# Maintenance Scripts (`scripts/`)

Repository maintenance utilities for HHR (`hhr-ai`).

- `manifest.js` — Invoked via `npm run manifest` (and `npm run verify`). Runs `git ls-files` (excluding `manifest.json`), computes SHA-256 hashes for every tracked file, and writes `manifest.json` stamped with `package.json`'s `version` and ISO `generatedAt`.

See [Testing, CI & Troubleshooting](../docs/testing-and-troubleshooting.md).
