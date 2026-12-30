# Assets, Contributors & Licenses

## Project License

- Source code, CLI, templates, Worker, and distributable bundles (`src/`, `bin/`, `dist/`, `templates/`, `worker/`): **MIT + No Capture License (MITNC-1.1)** (`SPDX-License-Identifier: LicenseRef-MITNC-1.1`, Source-Available License, Not OSI Open Source — see [LICENSE](./LICENSE)).
- Maintenance guard script and hooks (`tools/repo_maintenance_guard.py`, `tools/repo_maintenance_hooks/*`): adapted from `CyberNova2333/cybernova-repo-standards` under **Apache-2.0**.
- Original documentation prose (`docs-site/*.md`, `docs-site/en/*.md`) published via `docs.cbnv.me`: authorized under **CC BY-SA 4.0** (software and code samples retain `LicenseRef-MITNC-1.1`).
- Standalone documentation theme (`docs-site/.vitepress/theme/{Layout.vue,style.css,i18n.ts,motion.ts,toggle.ts,index.ts}`): imported from the CyberNova shared VitePress documentation theme (`CyberNova2333/pagehaven`), retaining its original **GNU AGPL-3.0-only** license (`docs-site/.vitepress/theme/LICENSE`) with applicable additional terms (`docs-site/.vitepress/theme/LICENSE-ADDITIONAL_TERMS-zh-CN.md` / `docs-site/.vitepress/theme/LICENSE-ADDITIONAL_TERMS-en.md`; summary in [`docs-site/.vitepress/theme/NOTICE.md`](./docs-site/.vitepress/theme/NOTICE.md)). Strictly isolated to `docs-site/` and excluded from the published npm package.
- Documentation site self-hosted fonts & animation helper: `IBM Plex Sans` & `JetBrains Mono` (`SIL Open Font License 1.1`, notices in `docs-site/.vitepress/theme/fonts/LICENSE-*.txt`) and `Anime.js` 4.5.0 (`MIT`, notice in `docs-site/.vitepress/theme/vendor/animejs/LICENSE.md`).
- Original documentation site icon (`docs-site/public/favicon.svg`): CyberNova (`LicenseRef-MITNC-1.1`).

## Runtime Dependencies

- Core library (`src/`, `dist/`, `bin/`, `worker/`): **0 runtime third-party dependencies**.
- Documentation build (`docs-site/`): VitePress (MIT) and Vue (MIT), used only at build time to compile static documentation snapshots.

## Contributors & AI Assistance

- Human Maintainer: `CyberNova <295488275+CyberNova2333@users.noreply.github.com>`
- AI Assistant: `Antigravity <antigravity@google.com>`
