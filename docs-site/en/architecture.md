# Architecture & Security Model

## 1. Detection Signals & Official Ruleset

The decision engine in `src/policy.mjs`, `src/ip.mjs`, and `src/core.mjs` has zero third-party runtime dependencies and evaluates three signal classes:

| Signal | Coverage | Notes |
| :--- | :--- | :--- |
| **User-Agent / Client Hints** | `ClaudeBot`, `Claude-SearchBot`, `Claude-User`, `Claude-Web`, `anthropic-ai` | Case-insensitive substring matching against the 5 specific official crawler tokens, avoiding false positives on bare `claude` SDK or doc strings |
| **Official IPv4 / IPv6 CIDRs (18 ranges)** | All published Anthropic outbound crawler & retrieval ranges | Strict IPv4 (rejects leading zeros / out-of-range octets) and IPv6 parsing (including `::` compression and IPv4-mapped IPv6 `::ffff:a.b.c.d`) |
| **Autonomous System Number (ASN)** | `AS399358` | Accepts integer `399358`, `"399358"`, or `"AS399358"` with strict integer bounds (rejects booleans and malformed strings) |

## 2. Dual-Mode Bundles & Strict Offline Boundary

`scripts/build.mjs` compiles two distinct artifact tiers from a single source tree:

1. **Full Dual Mode (`dist/anti-claude.js` / `dist/anti-claude.min.js`)**:
   - **Synchronous pass**: immediately checks `navigator.userAgent`, `navigator.userAgentData.brands`, `window.__ANTI_CLAUDE_CLIENT__`, and `<meta name="anti-claude-client-ip">` / `<meta name="anti-claude-client-asn">` on script execution;
   - **Late-meta re-check**: re-evaluates `<meta>` tags on `DOMContentLoaded` if they appear after the script tag;
   - **Opt-in async probe**: when `data-ip-endpoint` is set to a valid HTTPS URL or a same-origin single-slash path (e.g., `/check`, rejecting `//`), fetches `{ ip, asn }` with `credentials: 'omit'`, `redirect: 'error'`, bounded streaming body size, and a default 2.5 s timeout, then evaluates CIDRs and ASN locally in the browser.
2. **Strict Zero-Network Offline Mode (`dist/anti-claude.offline.js` / `dist/anti-claude.offline.min.js`)**:
   - Strips all probe code paths and asserts during `scripts/build.mjs --check` that no `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, or `sendBeacon` symbols appear anywhere in the bundle;
   - Fully compatible with `default-src 'none'; connect-src 'none'` and hash-pinned inline script CSPs.

## 3. Pure-DOM Nginx 403 Renderer & Anti-Bypass Hardening

When a visitor matches, `src/browser.mjs`:

- Calls `window.stop()` to halt further subresource loading;
- Rebuilds `document.documentElement` (supporting both HTML and XHTML namespaces) using pure DOM calls (`createElement`, `appendChild`, `textContent`) with zero `<style>` tags or inline `style` attributes, rendering the classic Nginx `403 Forbidden` page without triggering `style-src 'none'` violations;
- Holds a private `MutationObserver` inside a closure to prevent SPA hydration or async renders from overwriting the 403 screen;
- Guards against DOM clobbering on `document.currentScript`, `window.__ANTI_CLAUDE_BLOCKED__`, and `window.__ANTI_CLAUDE_CLIENT__`;
- Validates probe URLs with WHATWG URL semantics, rejecting backslash smuggling, embedded credentials, non-HTTPS schemes, and redirects.

## 4. HTML Injector Complexity & Safety Guarantees

`src/inject.mjs` uses a single-pass `O(N)` state machine:

- Handles UTF-8 BOM, HTML5 comments (`<!-- ... -->`, `<!-->`, `--!>`) and bogus comments, skips `<head>` RCDATA/RAWTEXT elements (`<script>`, `<style>`, `<title>`, `<noscript>`, `<noframes>`), and stops cleanly before `<template>` or body-opening tags;
- Places the injected script after `<meta charset>` (and `http-equiv="Content-Type"` / `anti-claude-*` meta tags) to preserve HTML5's 1024-byte charset prescan while executing ahead of application bundles;
- Uses two-pointer ASCII whitespace trimming to eliminate quadratic ReDoS on adversarial whitespace;
- Supports idempotent marker replacement (`<!-- anti-claude:start -->` / `<!-- anti-claude:end -->`) and fails closed on corrupted/duplicated markers or extra scripts inside marker blocks.

## 5. Licensing Isolation

- The software package (`src/`, `bin/`, `dist/`, `templates/`, `worker/`) is licensed under **MIT + No Capture License (MITNC-1.1)** (`LicenseRef-MITNC-1.1`), and `package.json#files` strictly excludes `docs-site/` and local `worker/wrangler.jsonc`;
- The standalone `docs-site/` build imports the CyberNova shared VitePress theme under its original `AGPL-3.0-only` license (with font OFL-1.1 and Anime.js MIT notices preserved in `ASSETS_LICENSES.md` and `docs-site/.vitepress/theme/NOTICE.md`).
