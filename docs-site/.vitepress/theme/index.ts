// SPDX-License-Identifier: AGPL-3.0-only
// CyberNova 共享文档站主题源码（来源：CyberNova2333/pagehaven），
// 保留原 GNU AGPL-3.0-only 及适用附加条款；详见同目录 NOTICE.md。
import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import Layout from './Layout.vue'
import './style.css'

// 语言导流与切换监听统一收敛于 Layout.vue 单一挂载入口，避免与 enhanceApp 重复初始化或二次跳转。
const theme: Theme = {
  extends: DefaultTheme,
  Layout,
}

export default theme
