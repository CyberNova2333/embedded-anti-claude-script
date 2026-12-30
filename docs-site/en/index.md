---
layout: home

hero:
  name: Embedded Anti-Claude Script
  text: CLAUDE.md Policy + Embeddable Nginx-Style 403 Browser Guard
  tagline: Zero runtime dependencies, strict CSP compatible (including default-src 'none'), pairing repository-level anti-training terms with build-artifact browser enforcement.
  actions:
    - theme: brand
      text: Integration Guide
      link: /en/guide
    - theme: alt
      text: Architecture & Security
      link: /en/architecture
    - theme: alt
      text: CLI & API Reference
      link: /en/cli-and-api
    - theme: alt
      text: GitHub Repository
      link: https://github.com/CyberNova2333/embedded-anti-claude-script

features:
  - title: Part 1 · CLAUDE.md Prohibition Policy
    details: Ships a bilingual anti-Anthropic/Claude model-improvement clause and idempotent CLI sync preserving existing @AGENTS.md directives.
  - title: Part 2 · UA + 18 CIDRs + AS399358
    details: Matches all 5 official crawler UAs (plus Client Hints), 18 official IPv4/IPv6 ranges (including IPv4-mapped IPv6), and AS399358 with zero dependencies.
  - title: Styleless Pure-DOM Nginx 403 Page
    details: Stops page loading immediately, renders a classic Nginx 403 Forbidden page with zero inline styles, and attaches a MutationObserver against SPA overwrites.
---

## Capabilities & Explicit Boundaries

::: info What It Delivers
- **Repository-Level Anti-Training Policy**: `node bin/anti-claude.mjs sync-claude <dir>` idempotently writes or updates a bilingual prohibition block wrapped in `<!-- embedded-anti-claude:start -->` / `<!-- embedded-anti-claude:end -->` markers without disturbing existing repo rules.
- **Tiered Dual-Mode Bundles**:
  - `dist/anti-claude.min.js` (~28 KB): full dual mode combining synchronous UA / Client Hints / `<meta>` IP & ASN evaluation with an opt-in self-hosted Cloudflare Worker probe (`data-ip-endpoint`);
  - `dist/anti-claude.offline.min.js` (~23 KB): strict zero-network bundle stripped of `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, and `sendBeacon` symbols for `connect-src 'none'` and hash-pinned inline CSP sites.
- **Build Artifact Injector & Integrity Verification**: linear-time `O(N)` HTML injector handles UTF-8 BOM, HTML5 comments/bogus comments, and `<head>` RCDATA/RAWTEXT elements (`<script>`, `<style>`, `<title>`, `<noscript>`, `<noframes>`), stopping safely before `<template>` and body-opening tags while preserving `<meta charset>` prescan order; `scripts/build.mjs --check` enforces byte-for-byte bundle reproducibility, offline symbol bans, and SRI digests in `dist/anti-claude.integrity.json`.
:::

::: warning Explicit Non-Goals & Limits
- **Defense-in-Depth, Not a Standalone Perimeter**: browser JavaScript cannot block non-JS HTTP scrapers on its own; combine with `robots.txt`, edge WAF rules, Cloudflare Workers, or Nginx CIDR/UA blocks for public origins.
- **Fail-Open Network Probe**: if `data-ip-endpoint` is unreachable, times out (default 2.5 s), or is blocked by client extensions, normal visitors are never locked out while synchronous UA and `<meta>` checks remain active.
- **Zero Visitor Tracking**: the self-hosted probe Worker echoes only the caller's `{ ip, asn }` to allowlisted `Origin` hosts with `Cache-Control: no-store` and persists nothing.
:::

## 10-Second Local Check

With zero runtime dependencies (Node.js 20+), run build consistency verification and the full test suite immediately:

```sh
# Verify byte-for-byte dist/ and templates/ consistency and run all tests
npm run check

# Idempotently sync CLAUDE.md into a target repository
node bin/anti-claude.mjs sync-claude /path/to/repo

# Inject the offline guard into static HTML build output and copy the bundle
node bin/anti-claude.mjs inject-html ./dist --offline --copy-script ./dist/anti-claude.js
```

## Documentation Map

::: tip Jump by Role
- **Static Sites, GitHub Pages, Nginx & Workers**: start with the [Integration & Deployment Guide](/en/guide) to choose the right bundle mode and CSP setup;
- **Security & Threat Boundary Review**: see [Architecture & Security Model](/en/architecture) for official UA/CIDR coverage, pure-DOM 403 rendering, and DOM clobbering / ReDoS defenses;
- **CLI Flags, JS Exports & Worker Env**: browse [CLI, API & Worker Reference](/en/cli-and-api) for exact commands, programmatic exports, HTML data attributes, and Worker endpoints.
:::
