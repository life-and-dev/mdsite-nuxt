import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { compileScript, parse } from '@vue/compiler-sfc'
import { renderToString } from '@vue/server-renderer'
import { transformWithEsbuild } from 'vite'
import * as Vue from 'vue'
import type { Component } from 'vue'
import { describe, expect, it } from 'vitest'

import { resolveSidebarWidths } from '../utils/sidebar-widths'
import { withBasePath } from '../../utils/base-url'

async function renderLayout(
  viewportWidth: number,
  showToc: boolean,
  layout = { 'menu-width': 500, 'toc-width': 500 }
): Promise<string> {
  const filename = fileURLToPath(new URL('./default.vue', import.meta.url))
  const { descriptor, errors } = parse(readFileSync(filename, 'utf8'), { filename })
  expect(errors).toEqual([])
  const script = compileScript(descriptor, { id: 'default-layout', inlineTemplate: true })
  const { code } = await transformWithEsbuild(script.content, `${filename}.ts`, {
    loader: 'ts',
    format: 'cjs'
  })
  const module = { exports: {} as { default: Component } }
  const requireModule = (id: string): unknown => {
    if (id === 'vue') return Vue
    if (id === '~/utils/sidebar-widths') return { resolveSidebarWidths }
    if (id === '~~/utils/base-url') return { withBasePath }
    if (id === '~/composables/useCanonicalContent') {
      return {
        normalizeContentRoute: (path: string) => path.replace(/\/+$/, '') || '/',
        lookupCanonicalContent: async (path: string) => ({ route: path, page: null })
      }
    }
    if (id === '~/composables/useTableOfContents') {
      return { useTableOfContents: () => ({
        tocItems: Vue.ref([]), activeId: Vue.ref(''), shouldShowTOC: Vue.ref(showToc), generateTOC: () => {}
      }) }
    }
    if (id === '~/composables/useNavigationTree') {
      return { useNavigationTree: () => ({ hasMultipleMenuItems: Vue.ref(true), loadTree: () => {} }) }
    }
    throw new Error(`Unexpected component dependency: ${id}`)
  }
  const evaluate = new Function(
    'module', 'exports', 'require', 'ref', 'computed', 'watch', 'provide', 'onMounted', 'onUnmounted',
    'nextTick', 'useDisplay', 'useRoute', 'useRuntimeConfig', 'useAsyncData', code
  )
  evaluate(
    module, module.exports, requireModule, Vue.ref, Vue.computed, Vue.watch, Vue.provide, Vue.onMounted,
    Vue.onUnmounted, Vue.nextTick,
    () => ({ mdAndUp: Vue.ref(viewportWidth >= 960), width: Vue.ref(viewportWidth) }),
    () => ({ path: '/' }),
    () => ({ public: { siteConfig: { themes: { layout } } } }),
    async (_key: unknown, load: () => Promise<unknown>) => ({ data: Vue.ref(await load()) })
  )

  const app = Vue.createSSRApp(module.exports.default)
  const stub = Vue.defineComponent({
    inheritAttrs: false,
    setup(_props, { attrs, slots }) {
      return () => Vue.h('div', attrs, slots.default?.())
    }
  })
  for (const name of [
    'AppBar', 'AppNavigation', 'AppFooter', 'AppTableOfContents', 'SearchBox',
    'v-navigation-drawer', 'v-main', 'v-container', 'v-divider',
    'v-expansion-panels', 'v-expansion-panel', 'v-expansion-panel-title', 'v-expansion-panel-text'
  ]) app.component(name, stub)
  return renderToString(app)
}

describe('desktop sidebar layout', () => {
  it('renders configured widths in initial static HTML', async () => {
    const html = await renderLayout(1600, true, { 'menu-width': 256, 'toc-width': 384 })

    expect(html).toContain('--menu-width:256px;--toc-width:384px;')
  })

  it('applies scaled widths to drawers and app-bar variables', async () => {
    const html = await renderLayout(960, true)

    expect(html).toContain('--menu-width:320px;--toc-width:320px;')
    expect(html).toMatch(/<div(?=[^>]*width="320")(?=[^>]*class="desktop-drawer-left")[^>]*>/)
    expect(html).toMatch(/<div(?=[^>]*width="320")(?=[^>]*class="desktop-drawer-right")[^>]*>/)
  })

  it('releases app-bar space when the TOC is hidden', async () => {
    const html = await renderLayout(960, false)

    expect(html).toContain('--menu-width:500px;--toc-width:0px;')
    expect(html).not.toContain('desktop-drawer-right')
  })

  it('keeps the mobile drawer at its existing width', async () => {
    const html = await renderLayout(600, false)

    expect(html).toContain('width="320"')
    expect(html).not.toContain('desktop-drawer-left')
  })
})
