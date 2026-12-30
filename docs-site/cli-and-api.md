# CLI、API 与 Worker 参考

## 1. 命令行接口（`bin/anti-claude.mjs`）

包内暴露可执行命令 `anti-claude`（或直接运行 `node bin/anti-claude.mjs`）：

| 子命令 | 说明 | 常用选项 |
| :--- | :--- | :--- |
| `sync-claude <dir>` | 在目标仓库根目录幂等写入/更新 `CLAUDE.md` 禁止声明（保留原内容） | `--dry-run`、`--help` |
| `inject-html <target>` | 向单个 HTML 文件或递归目录注入防 Claude `<script>` 标签 | `--mode external\|inline`、`--offline`、`--src <path>`、`--ip-endpoint <url>`、`--copy-script <dest>`、`--check-referrer`、`--server-label <text>`、`--nonce <value>`、`--integrity <sri>`、`--dry-run` |
| `check-ua <user-agent>` | 测试指定 User-Agent 是否命中官方 Anthropic/Claude 规则（命中退出码 `1`，放行 `0`） | `--help` |
| `check-ip <ip>` | 使用内置 18 个官方 CIDR 与可选 ASN 测试来访地址是否命中（命中退出码 `1`，放行 `0`） | `--asn <asn>`、`--help` |
| `evaluate` | 综合评估 UA、IP、ASN 与可选 Referrer，输出 JSON 判定结果（命中退出码 `1`，放行 `0`） | `--ua <string>`、`--ip <ip>`、`--asn <asn>`、`--referrer <url>`、`--check-referrer` |

> CLI 符号链接防御：直接目标路径与 `--copy-script` 输出路径通过 `lstatSync` 拒绝符号链接（fail-closed）；递归遍历目录时跳过符号链接条目而不跟随。

## 2. 浏览器 HTML 属性与全局注入接口

### `<script>` 数据属性

| 属性 | 类型 | 说明 |
| :--- | :--- | :--- |
| `data-anti-claude="1"` | 推荐标识 | 标识防 Claude 守卫脚本节点；在 `document.currentScript` 为 `null` 时作为运行时回退查找目标（HTML 注入器幂等更新依赖 `<!-- anti-claude:start -->` / `<!-- anti-claude:end -->` 注释标记） |
| `data-ip-endpoint` | HTTPS URL 或单斜杠同源路径（可选） | 仅完整版生效；指定自托管 IP/ASN 探针端点（如 `https://anti-claude-probe.cbnv.top/check` 或同源 `/check`，拒绝 `//` 与非 HTTPS 外部地址） |
| `data-client-ip` | IPv4/IPv6（可选） | 在 `<script>` 标签直接传入服务端/边缘获取的客户端 IP |
| `data-client-asn` | 整数/ASN（可选） | 在 `<script>` 标签直接传入服务端/边缘获取的客户端 ASN |
| `data-timeout-ms` | 正整数（可选） | 探针请求超时毫秒数，默认 `2500`，内部按安全上下界收敛 |
| `data-check-referrer` | `"1"`（可选） | 显式开启后额外检查 `document.referrer` 是否来自官方 Anthropic/Claude 域 |
| `data-server-label` | 字符串（可选） | 自定义 403 页面底部服务器标识（默认 `nginx`） |

### 服务端/边缘注入 `<meta>` 标签

```html
<meta name="anti-claude-client-ip" content="203.0.113.10">
<meta name="anti-claude-client-asn" content="399358">
```

支持同步零网络完成地址判定，适合 Cloudflare Workers、Nginx `sub_filter` 或 SSR 网关。

## 3. ESM 编程接口（`package.json#exports`）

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

| 子路径 | 导出内容 |
| :--- | :--- |
| `.` | 汇总导出 `policy`、`ip`、`core`、`browser`、`inject` |
| `./policy` | 官方 UA、18 CIDR、ASN 常量与 `CLAUDE_MD_BLOCK`、`POLICY_VERSION` |
| `./ip` | IPv4/IPv6 解析与 `matchAnthropicIp(ip, extraCidrs)` |
| `./core` | `matchUserAgent`、`matchClientAddress`、`evaluateAccess` |
| `./inject` | `injectIntoHtml`、`syncClaudeMd` |
| `./worker` | Cloudflare Worker 默认处理器与 `isAllowedOrigin` |
| `./dist/anti-claude*.js` | 可直接复制或内联的 4 个浏览器产物及 `./dist/anti-claude.integrity.json` |

## 4. 自托管 Cloudflare Worker 探针（`worker/index.mjs`）

| 路由 | 行为 |
| :--- | :--- |
| `GET /check` | 校验请求头 `Origin` 是否命中内置默认白名单（`cbnv.me`、`*.cbnv.me`、`cbnv.top`、`*.cbnv.top`、`smtp.magia-backend.top`）或 `ALLOWED_ORIGINS` 额外精确 `https://` 源；通过则返回 `200` + `application/json`（`{ "ip": "...", "asn": ... }`）与 `Cache-Control: no-store`，否则返回 `403` |
| `OPTIONS /check` | 返回白名单受限 CORS 预检响应 |
| `GET / HEAD /robots.txt` | 返回禁止 5 个官方 Claude 爬虫及 `User-agent: *` 抓取的 `robots.txt` |

部署时复制 `worker/wrangler.example.jsonc` 为本地未跟踪文件 `worker/wrangler.jsonc`（已列入 `.gitignore` 与维护护栏拦截名单）。`vars.ALLOWED_ORIGINS` 为**增量追加**配置，仅匹配逗号分隔的精确 `https://` 源（忽略通配符），不会关闭内置默认白名单。
