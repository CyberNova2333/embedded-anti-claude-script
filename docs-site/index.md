---
layout: home

hero:
  name: 嵌入式防 Claude 脚本
  text: CLAUDE.md 反模型提升声明 + 浏览器端 Nginx 403 守卫
  tagline: 零运行时依赖、兼容最严苛 CSP（含 default-src 'none'），同时覆盖仓库级反训练声明与网页构建产物嵌入式拦截。
  actions:
    - theme: brand
      text: 集成与部署指南
      link: /guide
    - theme: alt
      text: 架构与安全模型
      link: /architecture
    - theme: alt
      text: CLI 与 API 参考
      link: /cli-and-api
    - theme: alt
      text: GitHub 仓库
      link: https://github.com/CyberNova2333/embedded-anti-claude-script

features:
  - title: 第一部分 · CLAUDE.md 禁止条款
    details: 提供中英双语反 Anthropic/Claude 模型训练与能力提升声明模板及幂等同步 CLI，无损保留仓库既有 @AGENTS.md 等规则。
  - title: 第二部分 · UA + 18 CIDR + AS399358
    details: 内置全部 5 个官方爬虫 UA（含 Client Hints）、18 个官方 IPv4/IPv6 网段（含 IPv4-mapped IPv6）与 AS399358 零依赖匹配内核。
  - title: 纯 DOM 经典 Nginx 403 拦截页
    details: 命中后立即终止加载并构造无内联样式的 Nginx 风格 403 Forbidden 页面，挂载 MutationObserver 防止 SPA 框架回写覆盖。
---

## 能力定位与明确边界

::: info 能做到什么程度（已实现能力）
- **仓库级反模型提升政策**：通过 `node bin/anti-claude.mjs sync-claude <dir>` 在目标仓库根目录幂等写入由 `<!-- embedded-anti-claude:start -->` / `<!-- embedded-anti-claude:end -->` 包裹的中英双语声明，不覆盖已有规则。
- **分级双产物静态嵌入**：
  - `dist/anti-claude.min.js`（约 28 KB）：完整双模式，同步校验 UA / Client Hints / 页面 `<meta>` 注入 IP 与 ASN，异步按需调用自托管只读 Cloudflare Worker 探针（`data-ip-endpoint`）进行客户端 IP/ASN 核对；
  - `dist/anti-claude.offline.min.js`（约 23 KB）：严格零外链离线产物，不含任何 `fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource` / `sendBeacon` 符号，专供 `connect-src 'none'` 与内联 CSP Hash 站点。
- **构建产物自动注入与 SRI 校验**：线性时间 `O(N)` HTML 注入器处理 UTF-8 BOM、HTML5 注释/畸形注释与 `<head>` 原始文本/RCDATA 元素（`<script>` / `<style>` / `<title>` / `<noscript>` / `<noframes>`），在 `<template>` 与正文起始标签前安全收敛并自动定位 `<meta charset>` 之后；`scripts/build.mjs --check` 校验产物字节一致、离线符号禁令与 `dist/anti-claude.integrity.json` 哈希清单。
:::

::: warning 明确不能做什么（安全边界与非目标）
- **浏览器脚本是纵深防御而非唯一边界**：仅靠前端 JS 无法阻断不执行 JavaScript 的纯 HTTP 抓取器；面向公开站点应与 `robots.txt`、边缘 WAF / Cloudflare Workers / Nginx 规则协同使用。
- **网络探针默认 Fail-Open**：当 `data-ip-endpoint` 不可达、超时（默认 2.5 秒）或被浏览器拦截时，脚本不会误伤正常访客，继续保留同步 UA 与 `<meta>` 拦截能力。
- **不收集或上报访客数据**：自托管 Worker 仅在白名单 `Origin` 下向浏览器回显调用方自身的 `{ ip, asn }`，响应头强制 `Cache-Control: no-store`，不写入任何日志或持久化存储。
:::

## 10 秒本地验证

零第三方运行时依赖，仅需 Node.js 20+ 即可直接构建、校验并运行全量测试：

```sh
# 校验全部 dist/ 与 templates/ 产物字节一致性并运行全量单测
npm run check

# 幂等同步 CLAUDE.md 至目标仓库
node bin/anti-claude.mjs sync-claude /path/to/repo

# 向静态构建输出目录批量注入离线防 Claude 守卫并复制脚本
node bin/anti-claude.mjs inject-html ./dist --offline --copy-script ./dist/anti-claude.js
```

## 文档分层导航

::: tip 按使用场景快速查阅
- **快速接入静态站 / GitHub Pages / Nginx / Workers**：阅读 [集成与部署指南](/guide)，对照三种嵌入模式选择最适合的产物与 CSP 配置；
- **安全模型与边界审计**：阅读 [架构与安全模型](/architecture)，查看官方 UA/CIDR 清单、纯 DOM 403 渲染机制与防 DOM Clobbering / ReDoS 防御；
- **命令行参数与编程接口**：阅读 [CLI、API 与 Worker 参考](/cli-and-api)，查阅子命令参数、ESM 导出函数、HTML 属性与 Worker 环境变量。
:::
