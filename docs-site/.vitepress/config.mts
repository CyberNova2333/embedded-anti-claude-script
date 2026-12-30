import { defineConfig } from 'vitepress';

export default defineConfig({
  base: '/',
  cleanUrls: true,
  lastUpdated: false,
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
  ],
  locales: {
    root: {
      label: '简体中文',
      lang: 'zh-CN',
      title: '嵌入式防 Claude 脚本',
      description: 'CLAUDE.md 反模型提升声明与零依赖嵌入式浏览器防 Claude 守卫（Nginx 风格 403 Forbidden 页）',
      themeConfig: {
        nav: [
          { text: '首页', link: '/' },
          { text: '集成指南', link: '/guide' },
          { text: '架构与安全', link: '/architecture' },
          { text: 'CLI 与 API', link: '/cli-and-api' },
          { text: '文档总站', link: 'https://docs.cbnv.me/' },
        ],
        sidebar: [
          {
            text: '快速上手',
            items: [
              { text: '项目概览与能力边界', link: '/' },
              { text: '集成与部署指南', link: '/guide' },
            ],
          },
          {
            text: '原理与参考',
            items: [
              { text: '架构与安全模型', link: '/architecture' },
              { text: 'CLI、API 与 Worker 参考', link: '/cli-and-api' },
            ],
          },
        ],
        outline: { level: [2, 3], label: '本页目录' },
        docFooter: { prev: '上一篇', next: '下一篇' },
        returnToTopLabel: '回到顶部',
        sidebarMenuLabel: '菜单',
        darkModeSwitchLabel: '主题',
        footer: {
          message: '软件代码适用 MITNC-1.1（LicenseRef-MITNC-1.1）· 共享文档主题保留原 AGPLv3 许可',
          copyright: 'Copyright © 2026 CyberNova · embedded-anti-claude-script',
        },
      },
    },
    en: {
      label: 'English',
      lang: 'en-US',
      link: '/en/',
      title: 'Embedded Anti-Claude Script',
      description: 'CLAUDE.md anti-model-improvement policy and zero-dependency browser Anti-Claude guard with Nginx-style 403 Forbidden page.',
      themeConfig: {
        nav: [
          { text: 'Home', link: '/en/' },
          { text: 'Guide', link: '/en/guide' },
          { text: 'Architecture', link: '/en/architecture' },
          { text: 'CLI & API', link: '/en/cli-and-api' },
          { text: 'Docs Portal', link: 'https://docs.cbnv.me/en/' },
        ],
        sidebar: [
          {
            text: 'Getting Started',
            items: [
              { text: 'Overview & Scope', link: '/en/' },
              { text: 'Integration & Deployment', link: '/en/guide' },
            ],
          },
          {
            text: 'Internals & Reference',
            items: [
              { text: 'Architecture & Security Model', link: '/en/architecture' },
              { text: 'CLI, API & Worker Reference', link: '/en/cli-and-api' },
            ],
          },
        ],
        outline: { level: [2, 3], label: 'On this page' },
        docFooter: { prev: 'Previous', next: 'Next' },
        returnToTopLabel: 'Return to top',
        sidebarMenuLabel: 'Menu',
        darkModeSwitchLabel: 'Appearance',
        footer: {
          message: 'Software under MITNC-1.1 (LicenseRef-MITNC-1.1) · Shared docs theme retains original AGPLv3 license',
          copyright: 'Copyright © 2026 CyberNova · embedded-anti-claude-script',
        },
      },
    },
  },
  themeConfig: {
    search: { provider: 'local' },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/CyberNova2333/embedded-anti-claude-script' },
    ],
  },
});
