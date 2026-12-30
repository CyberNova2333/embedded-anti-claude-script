# embedded-anti-claude-script

<p>
  <a href="./README.md">简体中文</a> | <strong>English</strong> | <a href="https://docs.cbnv.me/embedded-anti-claude-script/en/">Online Docs</a>
</p>

Zero-runtime-dependency embedded Anti-Anthropic / Anti-Claude toolkit providing two coordinated defense layers for code repositories, static web builds, and self-hosted edge services:

1. **Repository Policy (`CLAUDE.md` template & idempotent sync CLI)**: Explicitly prohibits using repository source code, documentation, tests, Git history, issues/PRs, or build outputs to train, fine-tune, evaluate, or otherwise improve Anthropic/Claude models, while preserving existing `@AGENTS.md` directives via comment markers.
2. **Embeddable Web Guard (`dist/anti-claude*.min.js` + Nginx-style `403 Forbidden` page)**:
   - Matches all **5 official crawler User-Agents** (`ClaudeBot`, `Claude-SearchBot`, `Claude-User`, `Claude-Web`, `anthropic-ai`) across both `navigator.userAgent` and `navigator.userAgentData.brands`.
   - Includes a strict, ReDoS-safe, zero-dependency **IPv4 / IPv6 CIDR & ASN engine** covering all **18 official Anthropic IPv4/IPv6 ranges** (including IPv4-mapped IPv6, `[IPv6]:port`, and `IPv4:port`) plus `AS399358`.
   - **Tiered Dual-Mode IP Detection**:
     - **Server/Edge-Injected (offline)**: reads `<meta name="anti-claude-client-ip">`, `<meta name="anti-claude-client-asn">`, `<script data-client-ip="...">`, or `window.__ANTI_CLAUDE_CLIENT__`.
     - **Self-Hosted Worker IP/ASN Probe (opt-in)**: ships a tiny read-only Cloudflare Worker (`worker/index.mjs`, deployed at `https://anti-claude-probe.cbnv.top/check`) with strict `Origin` allowlisting returning `{ ip, asn }` so static GitHub Pages sites can match IP/ASN locally without leaking visitor IPs to third parties (fails open on probe error).
     - **Strict Offline Zero-Network Bundle (`dist/anti-claude.offline.min.js`)**: strips all network/probe code (zero `fetch`/`XMLHttpRequest`/`WebSocket` symbols) for `connect-src 'none'` static builds.
   - **Authentic Pure-DOM Nginx `403 Forbidden` Page**: calls `window.stop()`, removes stylesheets/scripts/content, builds a classic styleless `<center><h1>403 Forbidden</h1></center><hr><center>nginx</center>` page using pure DOM APIs (compatible with `default-src 'none'` CSP), and installs a `MutationObserver` lock against late SPA hydration.

## Scope & Boundaries

- **What it does**: Adds client-side UA + IP/ASN defense-in-depth to static HTML builds and web apps, and standardizes anti-Anthropic-model-improvement notices across `CLAUDE.md` files.
- **What it does not replace**: Client-side JavaScript cannot intercept non-JS HTTP scrapers; pair it with `robots.txt` and edge/origin HTTP `403` enforcement (EdgeOne / Nginx / Cloudflare Workers). Normal user SDK UAs (`Anthropic/JS`, `claude-cli`) are not blocked by UA.

## Quick Start

```bash
node scripts/build.mjs
node --test tests/*.test.mjs
npm run check

# Sync CLAUDE.md policy into a repository
node bin/anti-claude.mjs sync-claude /path/to/repo

# Inject dual-mode guard with self-hosted probe
node bin/anti-claude.mjs inject-html ./dist \
  --mode=external --src=/anti-claude.js --copy-script=./dist/anti-claude.js \
  --ip-endpoint=https://anti-claude-probe.cbnv.top/check

# Inject strict offline zero-network guard (for connect-src 'none' sites)
node bin/anti-claude.mjs inject-html ./dist \
  --mode=external --offline --src=/anti-claude.js --copy-script=./dist/anti-claude.js
```

## License

**MIT + No Capture License (MITNC-1.1)** (`LicenseRef-MITNC-1.1`, Source-Available License, Not OSI Open Source) — see [LICENSE](./LICENSE) and [ASSETS_LICENSES.md](./ASSETS_LICENSES.md).
