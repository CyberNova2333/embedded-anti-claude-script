# Integration & Deployment Guide

## 1. Sync `CLAUDE.md` Into Repositories

```bash
node bin/anti-claude.mjs sync-claude /path/to/repo
```

The command wraps the policy in `<!-- embedded-anti-claude:start -->` / `<!-- embedded-anti-claude:end -->` markers, preserving any existing `@AGENTS.md` directives.

## 2. Choose an Embed Mode

### Mode A: Connected Static Sites (Self-Hosted IP/ASN Probe)

Use `dist/anti-claude.min.js` with `data-ip-endpoint`:

```html
<script src="/anti-claude.js" data-anti-claude="1" data-ip-endpoint="https://anti-claude-probe.cbnv.top/check"></script>
```

### Mode B: Strict `connect-src 'none'` Offline Builds

Use `dist/anti-claude.offline.min.js`, which strips all network API symbols (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`):

```html
<script src="/anti-claude.js" data-anti-claude="1"></script>
```

For hash-pinned inline CSPs, read the exact `'sha256-...'` digest from `dist/anti-claude.integrity.json`.

### Mode C: Server / Edge Injected IP & ASN

Emit `<meta name="anti-claude-client-ip" content="...">` and optional `<meta name="anti-claude-client-asn" content="...">` from Nginx or Cloudflare Workers so the browser evaluates the real visitor IP synchronously with zero extra network calls.

## 3. Self-Hosted Cloudflare Worker Probe

`worker/index.mjs` exposes `GET /check` with strict `Origin` allowlisting (`cbnv.me`, `*.cbnv.me`, `cbnv.top`, `*.cbnv.top`, `smtp.magia-backend.top`), returning `{ ip, asn }` with `Cache-Control: no-store`. Unauthorized origins receive HTTP `403`.
