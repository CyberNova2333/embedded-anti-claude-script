# embedded-anti-claude-script

<p>
  <strong>简体中文</strong> | <a href="./README.en.md">English</a> | <a href="https://docs.cbnv.me/embedded-anti-claude-script/">在线文档</a>
</p>

零运行时依赖的嵌入式防 Anthropic / Claude 访问与反训练工具集，面向静态网页构建产物、自托管边缘网关与代码仓库提供两层防护：

1. **代码仓库层（`CLAUDE.md` 声明与幂等同步工具）**：在仓库根目录 `CLAUDE.md` 中以中英双语明令禁止将代码、文档、测试、提交历史与构建产物用于训练、微调、评估或以其他方式提升 Anthropic / Claude 系列模型；通过注释标记幂等写入，不破坏仓库既有的 `@AGENTS.md` 等规则。
2. **网页构建产物层（嵌入式 JavaScript 拦截器 + Nginx 风格 `403 Forbidden` 页面）**：
   - 匹配全部 **5 个官方爬虫 UA**（`ClaudeBot`、`Claude-SearchBot`、`Claude-User`、`Claude-Web`、`anthropic-ai`，同时检查 `navigator.userAgent` 与 `navigator.userAgentData.brands`）。
   - 内置无正则回溯、零外部依赖的 **IPv4 / IPv6 CIDR 与 ASN 引擎**，完整覆盖官方发布的 **18 个 IPv4/IPv6 网段**（含 IPv4-mapped IPv6、`[IPv6]:port`、`IPv4:port`）及 `AS399358`。
   - **分层双模式来访地址检测**：
     - **服务端/边缘注入（离线可用）**：读取 `<meta name="anti-claude-client-ip">` / `<meta name="anti-claude-client-asn">`、`<script data-client-ip="...">` 或 `window.__ANTI_CLAUDE_CLIENT__`；
     - **自托管 IP/ASN 探针（联网可选）**：配套极简只读 Cloudflare Worker（`worker/index.mjs`，默认部署于 `https://anti-claude-probe.cbnv.top/check`），按白名单 `Origin` 返回来访者自身 `{ ip, asn }`，由浏览器本地执行精确 CIDR/ASN 匹配，不向第三方泄露访客 IP，探针异常时自动 fail-open 不影响正常访客；
     - **严格离线零网络产物（`dist/anti-claude.offline.min.js`）**：完全剥离探针与网络 API 符号（零 `fetch` / `XMLHttpRequest` / `WebSocket`），满足 `connect-src 'none'` 与零外链单测契约。
   - **纯 DOM 经典 Nginx `403 Forbidden` 页面**：命中后立即调用 `window.stop()`、清空原页面样式与内容，仅通过原生 DOM 构造经典居中 `403 Forbidden` + `<hr>` + `nginx` 页面（零内联 `style` / `<style>`，兼容 `default-src 'none'` CSP），并挂载 `MutationObserver` 防止前端框架二次水合覆盖。

## 明确能做与不做什么

- **能做**：为无法配置反向代理或需端到端兜底的静态站/前端产物补充浏览器侧 UA + IP/ASN 拦截；在代码仓统一维护 `CLAUDE.md` 禁训/禁提升声明；为 Nginx / EdgeOne / Cloudflare Workers 边缘硬 403 提供客户端纵深层。
- **不做**：浏览器侧 JavaScript 无法替代网络层/边缘层 HTTP `403`（不执行 JS 的纯 HTTP 抓取器需结合 `robots.txt` 与 EdgeOne / Nginx / Worker 边缘规则联合拦截）；默认不拦截普通用户自带的 `Anthropic/JS` SDK 或 `claude-cli` UA。

## 快速开始

### 构建与校验

```bash
node scripts/build.mjs
node --test tests/*.test.mjs
npm run check
```

### 同步仓库 `CLAUDE.md`

```bash
node bin/anti-claude.mjs sync-claude /path/to/your-repo
```

### 嵌入网页 HTML 构建产物

**1）允许联网校验来访 IP/ASN 的站点（外部同源脚本 + 自托管探针）：**

```bash
node bin/anti-claude.mjs inject-html ./dist \
  --mode=external \
  --src=/anti-claude.js \
  --copy-script=./dist/anti-claude.js \
  --ip-endpoint=https://anti-claude-probe.cbnv.top/check
```

**2）严格 `connect-src 'none'` 离线静态站（零网络离线产物）：**

```bash
node bin/anti-claude.mjs inject-html ./dist \
  --mode=external \
  --offline \
  --src=/anti-claude.js \
  --copy-script=./dist/anti-claude.js
```

**3）服务端 / Worker / Nginx 注入真实来访 IP 与 ASN（无需额外网络请求）：**

```html
<meta name="anti-claude-client-ip" content="160.79.104.1">
<meta name="anti-claude-client-asn" content="399358">
<script src="/anti-claude.js" data-anti-claude="1"></script>
```

## 目录结构

- `src/policy.mjs`：官方 5 个 UA、18 个 CIDR、ASN `399358` 与 `CLAUDE.md` 策略唯一事实源
- `src/ip.mjs`：零依赖、防 ReDoS 的 IPv4 / IPv6 / IPv4-mapped IPv6 CIDR 解析与匹配器
- `src/core.mjs`：UA、Client Hints、IP/ASN 与可选 Referrer 统一判定引擎
- `src/browser.mjs`：浏览器端同步/异步拦截器与纯 DOM Nginx 403 渲染器
- `src/inject.mjs`：HTML `<head>` 幂等注入器与 `CLAUDE.md` 幂等同步器
- `scripts/build.mjs`：零依赖确定性打包脚本（输出 `dist/` 与 `dist/anti-claude.integrity.json`）
- `bin/anti-claude.mjs`：CLI 工具（`sync-claude`、`inject-html`、`check-ua`、`check-ip`、`evaluate`）
- `worker/`：自托管 Cloudflare Worker 只读 IP/ASN 探针（`worker/index.mjs` 与 `worker/wrangler.example.jsonc`，默认部署于 `anti-claude-probe.cbnv.top`）
- `templates/CLAUDE.md`：生成的标准 `CLAUDE.md` 声明模板
- `docs-site/`：供 [docs.cbnv.me](https://docs.cbnv.me/embedded-anti-claude-script/) 聚合发布的 VitePress 文档源

## 许可证

**MIT + No Capture License (MITNC-1.1)**（`LicenseRef-MITNC-1.1`，Source-Available License / 非 OSI 开源许可，详见 [LICENSE](./LICENSE) 与 [ASSETS_LICENSES.md](./ASSETS_LICENSES.md)）。
