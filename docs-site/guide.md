# 集成与部署指南

## 一、同步仓库 `CLAUDE.md`

在目标仓库根目录运行 CLI，即可幂等写入或更新中英双语禁止声明（自动保留既有 `@AGENTS.md` 等正文）：

```bash
node bin/anti-claude.mjs sync-claude /path/to/repo
```

## 二、选择适合的网页嵌入模式

### 模式 1：联网站点（自托管 IP/ASN 探针）

适用于允许跨域访问自托管只读端点（如 `https://anti-claude-probe.cbnv.top/check`）的静态站点：

```html
<script src="/anti-claude.js" data-anti-claude="1" data-ip-endpoint="https://anti-claude-probe.cbnv.top/check"></script>
```

- 同步阶段立即校验 `navigator.userAgent`、`navigator.userAgentData.brands` 及页面注入 IP/ASN；
- 异步阶段以 `credentials: 'omit'`、2.5 秒超时向自托管探针请求 `{ ip, asn }` 并在浏览器本地执行 18 CIDR + `AS399358` 精确匹配；网络异常时自动 fail-open。

### 模式 2：严格 `connect-src 'none'` 离线站点

使用零网络构建产物 `dist/anti-claude.offline.min.js`，产物内不包含任何 `fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource` 符号：

```html
<script src="/anti-claude.js" data-anti-claude="1"></script>
```

若页面启用了严格 `script-src 'sha256-...'`，可内联 `dist/anti-claude.offline.min.js` 并从 `dist/anti-claude.integrity.json` 读取精确 CSP 哈希。

### 模式 3：Nginx / Cloudflare Worker 服务端注入

在边缘或源站响应 HTML 中写入：

```html
<meta name="anti-claude-client-ip" content="真实来访IP">
<meta name="anti-claude-client-asn" content="真实ASN">
<script src="/anti-claude.js" data-anti-claude="1"></script>
```

浏览器将在同步阶段零延迟完成来访地址匹配并渲染 Nginx 风格 `403 Forbidden` 页面。

## 三、自托管 IP/ASN 探针 Worker

`worker/index.mjs` 与 `worker/wrangler.example.jsonc` 提供极简只读 Cloudflare Worker（部署时复制为本地 `worker/wrangler.jsonc` 或显式传 `-c`）：

- `GET /check`：仅对白名单 `Origin`（`cbnv.me`、`*.cbnv.me`、`cbnv.top`、`*.cbnv.top`、`smtp.magia-backend.top`）返回 CORS 头与 `{ "ip": "...", "asn": ... }`，响应头强制 `Cache-Control: no-store`；未授权 `Origin` 返回 `403`。
- `GET /robots.txt`：返回针对 5 个官方 Claude 爬虫的 `Disallow: /` 规则。
