## Summary
Brief description of the change and why it is needed.

## Changes
- ...

## Verification
- [ ] `npm run lint:all`
- [ ] `npm test`
- [ ] `npm run selfcheck:all`
- [ ] `cmake -S . -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j && ctest --test-dir build --output-on-failure` (if touching `src/studio/`, `include/`, or `tests/studio/`)
