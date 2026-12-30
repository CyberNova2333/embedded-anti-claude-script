---
layout: home

hero:
  name: Embedded Anti-Claude Script
  text: CLAUDE.md Policy + Embeddable Nginx-Style 403 Browser Guard
  tagline: Zero runtime dependencies, strict CSP compatible (including default-src 'none'), with offline/server-injected mode and self-hosted Cloudflare Worker IP/ASN probe.
  actions:
    - theme: brand
      text: Integration Guide
      link: /en/guide
    - theme: alt
      text: GitHub Repository
      link: https://github.com/CyberNova2333/embedded-anti-claude-script

features:
  - title: Part 1 — CLAUDE.md Prohibition Policy
    details: Bilingual anti-Anthropic model-improvement clause and idempotent CLI sync preserving existing @AGENTS.md directives.
  - title: Part 2 — UA + 18 CIDRs + AS399358
    details: Matches all 5 official crawler UAs (plus Client Hints), 18 official IPv4/IPv6 ranges (including IPv4-mapped IPv6), and AS399358.
  - title: Pure-DOM Nginx 403 Forbidden Renderer
    details: Calls window.stop(), strips page styles/content, renders a classic styleless Nginx 403 page, and locks DOM with MutationObserver.
  - title: Dual-Mode & Zero-Network Bundles
    details: Ships both a dual-mode bundle with opt-in IP probe and a strict offline zero-network bundle with zero fetch/XHR tokens.
---
