import { defineConfig } from 'vitepress';

export default defineConfig({
  base: '/embedded-anti-claude-script/',
  cleanUrls: true,
  lastUpdated: false,
  locales: {
    root: {
      label: '简体中文',
      lang: 'zh-CN',
      title: '嵌入式防 Claude 脚本',
      description: 'CLAUDE.md 反模型提升声明与零依赖嵌入式浏览器防 Claude 脚本（Nginx 风格 403 Forbidden 页）',
      themeConfig: {
        nav: [
          { text: '首页', link: '/' },
          { text: '接入指南', link: '/guide' },
          { text: '文档总站', link: 'https://docs.cbnv.me/' },
        ],
        sidebar: [
          {
            text: '文档导航',
            items: [
              { text: '概览与边界', link: '/' },
              { text: '集成与部署指南', link: '/guide' },
            ],
          },
        ],
        outline: { level: [2, 3], label: '本页目录' },
        docFooter: { prev: '上一篇', next: '下一篇' },
        returnToTopLabel: '回到顶部',
        sidebarMenuLabel: '菜单',
        darkModeSwitchLabel: '主题',
        footer: {
          message: 'MIT + No Capture License (MITNC-1.1)',
          copyright: 'CyberNova2333 · embedded-anti-claude-script',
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
          { text: 'Integration Guide', link: '/en/guide' },
          { text: 'Docs Portal', link: 'https://docs.cbnv.me/en/' },
        ],
        sidebar: [
          {
            text: 'Documentation',
            items: [
              { text: 'Overview & Scope', link: '/en/' },
              { text: 'Integration & Deployment', link: '/en/guide' },
            ],
          },
        ],
        outline: { level: [2, 3], label: 'On this page' },
        docFooter: { prev: 'Previous', next: 'Next' },
        returnToTopLabel: 'Return to top',
        sidebarMenuLabel: 'Menu',
        darkModeSwitchLabel: 'Appearance',
        footer: {
          message: 'MIT + No Capture License (MITNC-1.1)',
          copyright: 'CyberNova2333 · embedded-anti-claude-script',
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
