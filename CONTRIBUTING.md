# Contributing

1. Run `npm run check` (`node scripts/build.mjs --check && node --test tests/*.test.mjs`) before submitting changes.
2. Keep core runtime (`src/`, `dist/`, `bin/`, `worker/`) zero-dependency.
3. Preserve the zero-network invariant of `dist/anti-claude.offline*.js` and strict CSP compatibility (no `eval`, no `innerHTML`, no inline styles in the 403 renderer).
4. Use signed commits targeting GitHub `main`.
