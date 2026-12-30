---
layout: home

hero:
  name: 嵌入式防 Claude 脚本
  text: CLAUDE.md 反模型提升声明 + 浏览器端 Nginx 403 拦截器
  tagline: 零运行时依赖、兼容严苛 CSP（含 default-src 'none'），支持离线/服务端注入与自托管 Cloudflare Worker IP/ASN 探针双模式。
  actions:
    - theme: brand
      text: 接入指南
      link: /guide
    - theme: alt
      text: GitHub 仓库
      link: https://github.com/CyberNova2333/embedded-anti-claude-script

features:
  - title: 第一部分：CLAUDE.md 禁止条款
    details: 提供中英双语反 Anthropic/Claude 模型训练与能力提升声明模板及幂等同步 CLI，保留仓库原有 @AGENTS.md 规则。
  - title: 第二部分：UA + 18 CIDR + AS399358
    details: 内置 5 个官方爬虫 UA（含 Client Hints）与全部 18 个官方 IPv4/IPv6 网段及 AS399358 零依赖匹配引擎，防 ReDoS。
  - title: 纯 DOM Nginx 403 Forbidden 页面
    details: 命中后立即终止页面加载并渲染无内联样式的经典 Nginx 403 页面，挂载 MutationObserver 防止 SPA 框架覆盖。
  - title: 双产物分层架构
    details: 同时提供全功能双模式产物（支持自托管 IP 探针）与严格零网络离线产物（不含任何 fetch/XHR 符号）。
---
