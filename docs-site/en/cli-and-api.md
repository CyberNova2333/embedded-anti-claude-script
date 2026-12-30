# CLI, API & Worker Reference

## 1. Command-Line Interface (`bin/anti-claude.mjs`)

Exposed as `anti-claude` (or invoked directly via `node bin/anti-claude.mjs`):

| Command | Purpose | Common Flags |
| :--- | :--- | :--- |
| `sync-claude <dir>` | Idempotently write or update the `CLAUDE.md` policy block while preserving existing directives | `--dry-run`, `--help` |
| `inject-html <target>` | Inject the guard `<script>` tag into an HTML file or directory tree | `--mode external\|inline`, `--offline`, `--src <path>`, `--ip-endpoint <url>`, `--copy-script <dest>`, `--check-referrer`, `--server-label <text>`, `--nonce <value>`, `--integrity <sri>`, `--dry-run` |
| `check-ua <user-agent>` | Test a User-Agent string against official Anthropic/Claude tokens (exit `1` if blocked, `0` if allowed) | `--help` |
| `check-ip <ip>` | Test an IPv4/IPv6 address and optional ASN against the 18 official CIDRs (exit `1` if blocked, `0` if allowed) | `--asn <asn>`, `--help` |
| `evaluate` | Evaluate UA, IP, ASN, and optional Referrer together and print JSON (exit `1` if blocked, `0` if allowed) | `--ua <string>`, `--ip <ip>`, `--asn <asn>`, `--referrer <url>`, `--check-referrer` |

> CLI symlink defenses: direct target and `--copy-script` paths fail closed on symlinks via `lstatSync`, while recursive directory scans skip symlink entries without following them.

## 2. Browser HTML Attributes & Server Injection

### `<script>` Data Attributes

| Attribute | Type | Description |
| :--- | :--- | :--- |
| `data-anti-claude="1"` | Recommended marker | Identifies the guard script tag as a runtime fallback when `document.currentScript` is `null` (idempotent HTML injector updates rely on `<!-- anti-claude:start -->` / `<!-- anti-claude:end -->` comment markers) |
| `data-ip-endpoint` | HTTPS URL or single-slash same-origin path (optional) | Full bundle only; points to a self-hosted read-only IP/ASN probe (e.g., `https://anti-claude-probe.cbnv.top/check` or `/check`; rejects `//` and non-HTTPS external origins) |
| `data-client-ip` | IPv4/IPv6 (optional) | Pass server/edge-observed client IP directly on the `<script>` tag |
| `data-client-asn` | Integer/ASN (optional) | Pass server/edge-observed client ASN directly on the `<script>` tag |
| `data-timeout-ms` | Positive integer (optional) | Probe fetch timeout in ms (default `2500`, clamped to safe bounds) |
| `data-check-referrer` | `"1"` (optional) | Opt-in check for official Anthropic/Claude referrer origins |
| `data-server-label` | String (optional) | Customize the footer server label on the 403 page (default `nginx`) |

### Server / Edge `<meta>` Injection

```html
<meta name="anti-claude-client-ip" content="203.0.113.10">
<meta name="anti-claude-client-asn" content="399358">
```

Enables zero-latency synchronous IP/ASN enforcement in Cloudflare Workers, Nginx `sub_filter`, or SSR gateways.

## 3. ESM Exports (`package.json#exports`)

```js
import {
  CLAUDE_MD_BLOCK,
  matchUserAgent,
  matchAnthropicIp,
  evaluateAccess,
  injectIntoHtml,
  syncClaudeMd,
} from '@cybernova2333/embedded-anti-claude-script';
```

| Subpath | Exports |
| :--- | :--- |
| `.` | Barrel export of `policy`, `ip`, `core`, `browser`, and `inject` |
| `./policy` | Official UA, 18 CIDR, ASN constants, `CLAUDE_MD_BLOCK`, `POLICY_VERSION` |
| `./ip` | IPv4/IPv6 parsers and `matchAnthropicIp(ip, extraCidrs)` |
| `./core` | `matchUserAgent`, `matchClientAddress`, `evaluateAccess` |
| `./inject` | `injectIntoHtml`, `syncClaudeMd` |
| `./worker` | Cloudflare Worker default handler and `isAllowedOrigin` |
| `./dist/anti-claude*.js` | All 4 distributable browser bundles plus `./dist/anti-claude.integrity.json` |

## 4. Self-Hosted Cloudflare Worker Probe (`worker/index.mjs`)

| Route | Behavior |
| :--- | :--- |
| `GET /check` | Validates request `Origin` against the built-in default allowlist (`cbnv.me`, `*.cbnv.me`, `cbnv.top`, `*.cbnv.top`, `smtp.magia-backend.top`) plus any exact `https://` origins in `ALLOWED_ORIGINS`; returns `200` JSON `{ "ip": "...", "asn": ... }` with `Cache-Control: no-store`, or `403` when disallowed |
| `OPTIONS /check` | Allowlisted CORS preflight response |
| `GET / HEAD /robots.txt` | Serves `Disallow: /` for all 5 official Claude crawlers as well as `User-agent: *` |

Copy `worker/wrangler.example.jsonc` to gitignored `worker/wrangler.jsonc` for local deployment. `vars.ALLOWED_ORIGINS` is **additive** to the built-in default allowlist and matches comma-separated exact `https://` origins only (wildcards in `ALLOWED_ORIGINS` are ignored).
