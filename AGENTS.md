# embedded-anti-claude-script · 仓库开发规范

## 项目定位

零运行时依赖的嵌入式防 Anthropic/Claude 工具集，包含两部分核心能力：

1. **仓库级声明（`CLAUDE.md` 模板与幂等同步工具）**：在代码仓库根目录 `CLAUDE.md` 中明确禁止将仓库内容用于训练、微调、评估或以其他方式提升 Anthropic/Claude 模型，并保留原有 `@AGENTS.md` 等规则引用。
2. **网页构建产物嵌入式 JS 防护（双模式单文件产物 + Nginx 风格 403 Forbidden 页面）**：
   - `dist/anti-claude.min.js`：完整双模式，内置 UA / Client Hints / 18 个官方 IPv4+IPv6 CIDR / `AS399358` 引擎，支持服务端/边缘注入 IP（`<meta name="anti-claude-client-ip">`）与可选自托管 Worker IP 探针（`data-ip-endpoint`）。
   - `dist/anti-claude.offline.min.js`：严格离线零网络版本（产物内不含任何 `fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource` 符号），用于 `connect-src 'none'` 的离线演示与静态产物。
   - 命中时使用纯 DOM API 构造无内联样式的经典 Nginx `403 Forbidden` 页面，兼容最严格的 `default-src 'none'` CSP，并挂载 `MutationObserver` 防止前端框架覆盖。

## 核心命令

- 构建全部产物并刷新 SHA-256 / SRI 清单：`npm run build`
- 一致性校验与全量单元测试：`npm run check`
- 仅运行单元测试：`npm test`

## 工程约束

1. 零运行时第三方依赖；核心 `src/` 与 `scripts/build.mjs` 仅使用 Node.js 内置模块与标准浏览器 API。
2. 严禁在 `dist/anti-claude.offline*.js` 中引入任何网络请求 API 符号。
3. 修改 `src/` 后必须重新运行 `npm run build` 刷新 `dist/` 与 `templates/CLAUDE.md`，并保持 `npm run check` 退出 0。
4. 遵循 CyberNova 仓库标准基线（`.github/repo-standard.json`、`.gitmessage.txt`、`tools/repo_maintenance_guard.py`）：中文 Conventional Commits 标题（≤100 字符）、`CyberNova <295488275+CyberNova2333@users.noreply.github.com>` 人类作者与 SSH 签名、按实际参与者填写协作尾注；禁止提交 `wrangler.jsonc` 等本地部署配置（仓库仅保留 `worker/wrangler.example.jsonc`）。
5. 许可证采用 **MIT + No Capture License (MITNC-1.1)**（`LicenseRef-MITNC-1.1`），修改定位或特性时同步更新根目录 `meta.json`。
6. 任何实质性代码改动交付或提交前，须完成独立只读子 Agent 对抗代码审查并闭环至零有效问题。
