# 架构与安全模型

## 1. 检测信号与官方特征集

核心判定引擎位于 `src/policy.mjs`、`src/ip.mjs` 与 `src/core.mjs`，采用零第三方依赖纯标准 JavaScript 实现，覆盖三类信号：

| 信号维度 | 匹配内容 | 说明 |
| :--- | :--- | :--- |
| **User-Agent / Client Hints** | `ClaudeBot`、`Claude-SearchBot`、`Claude-User`、`Claude-Web`、`anthropic-ai` | 大小写不敏感子串匹配（仅匹配 5 个官方爬虫标识，避免误伤仅含 `claude` 字样的普通 SDK/文档路径） |
| **官方 IPv4 / IPv6 CIDR（共 18 段）** | Anthropic 官方公布的全部出站抓取/检索网段 | 严格解析 IPv4（含拒绝前导零/越界八位组）与 IPv6（含压缩 `::` 与 IPv4-mapped IPv6 `::ffff:a.b.c.d`） |
| **自治系统号（ASN）** | `AS399358` | 接受整型 `399358`、字符串 `"399358"` 或 `"AS399358"`（自动做严格正整数边界校验，拒绝布尔值与非法字符串） |

## 2. 双模式运行与严格离线边界

为适配不同 CSP 策略与静态托管场景，构建器 `scripts/build.mjs` 从同一份源码编译出两套互不干扰的产物：

1. **完整双模式（`dist/anti-claude.js` / `dist/anti-claude.min.js`）**：
   - **同步阶段**：脚本加载即刻检查 `navigator.userAgent`、`navigator.userAgentData.brands`、`window.__ANTI_CLAUDE_CLIENT__` 以及页面 `<meta name="anti-claude-client-ip">` / `<meta name="anti-claude-client-asn">`，命中即阻断；
   - **延迟元标签复核**：若 `<meta>` 位于脚本之后，在 `DOMContentLoaded` 阶段自动补查一次；
   - **异步探针阶段**：当 `<script>` 声明合法 HTTPS URL 或单斜杠同源绝对路径（如 `/check`，拒绝 `//`）的 `data-ip-endpoint` 时，以 `credentials: 'omit'`、`redirect: 'error'`、流式响应体上限与默认 2.5 秒超时请求 `{ ip, asn }`，在浏览器本地完成 CIDR / ASN 匹配。
2. **严格零外链离线模式（`dist/anti-claude.offline.js` / `dist/anti-claude.offline.min.js`）**：
   - 构建阶段剥离所有网络探测分支，并通过词法符号守卫与语法校验确认产物内不含 `fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`sendBeacon` 符号；
   - 完全兼容 `default-src 'none'; connect-src 'none'` 与基于 SHA-256 哈希的内联脚本 CSP。

## 3. 纯 DOM Nginx 403 渲染与防绕过设计

命中规则后，`src/browser.mjs` 执行以下收敛动作：

- 立即调用 `window.stop()` 终止后续网络资源加载；
- 清空并重建 `document.documentElement`（同时兼容 HTML 与 XHTML 文档命名空间），仅用纯 DOM API（`createElement` / `appendChild` / `textContent`）构建无任何内联 `<style>` 或 `style=""` 属性的经典 Nginx `403 Forbidden` 页面（`<center><h1>403 Forbidden</h1></center><hr><center>nginx</center>`），在 `style-src 'none'` 下零 CSP 违规；
- 将 `MutationObserver` 保存在私有闭包中，持续守护 `documentElement` 与子节点，防止前端 SPA 框架水合或异步挂载将 403 页面覆盖回去；
- 对 `document.currentScript`、`window.__ANTI_CLAUDE_BLOCKED__` 与 `window.__ANTI_CLAUDE_CLIENT__` 实施防御性类型检验，抵御 DOM Clobbering；
- 探针 URL 校验严格遵循 WHATWG URL 解析规范，拒绝反斜杠路径穿越、嵌含凭证（`user:pass@`）、非 HTTPS 协议及非预期重定向。

## 4. HTML 注入器安全性与复杂度保证

`src/inject.mjs` 采用单遍线性时间 `O(N)` 状态机扫描静态 HTML：

- 正确处理 UTF-8 BOM、HTML5 注释（`<!-- ... -->`、`<!-->`、`--!>`）与畸形注释，跳过 `<head>` 原始文本/RCDATA 元素（`<script>`、`<style>`、`<title>`、`<noscript>`、`<noframes>`），并在遇到 `<template>` 或正文起始标签前提前收敛，避免把示例字符串误判为真实 `<head>`；
- 自动将守卫脚本放置在 `<meta charset>`（及 `http-equiv="Content-Type"`、`anti-claude-*` 元标签）之后以保障 HTML5 前 1024 字节编码预扫，同时早于业务脚本执行；
- 空白修剪使用双指针 ASCII 码扫描，杜绝大空白输入下的二次方 ReDoS；
- 幂等标记（`<!-- anti-claude:start -->` / `<!-- anti-claude:end -->`）支持重复注入与原地升级，并在检测到损坏/重复标记或标记内多余脚本时 fail-closed 报错。

## 5. 许可隔离说明

- 本仓库软件源码（`src/`、`bin/`、`dist/`、`templates/`、`worker/`）采用 **MIT + No Capture License (MITNC-1.1)**（`LicenseRef-MITNC-1.1`），npm 发包清单（`package.json#files`）严格排除 `docs-site/` 与本地 `worker/wrangler.jsonc`；
- 独立文档站 `docs-site/` 复用的 CyberNova 共享 VitePress 主题保留其原 `AGPL-3.0-only` 与字体/动效许可，详见根目录 `ASSETS_LICENSES.md` 与 `docs-site/.vitepress/theme/NOTICE.md`。
