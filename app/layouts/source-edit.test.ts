import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from '@vue/compiler-sfc'
import { renderToString } from '@vue/server-renderer'
import { transformWithEsbuild } from 'vite'
import * as Vue from 'vue'
import type { Component } from 'vue'
import { describe, expect, it } from 'vitest'
import * as baseUrl from '../../utils/base-url'
import * as contentRoutes from '../../utils/content-routes'
import { resolveSidebarWidths } from '../utils/sidebar-widths'

interface Page {
  id: string
  title: string
  href?: string
}

interface Context {
  path: string
  pages: Page[]
  stale?: boolean
}

const prefix = 'https://github.com/example/docs/edit/main'

async function renderSite(context: Context, home = false): Promise<string> {
  const route = Vue.reactive({ path: context.path })
  const siteConfig = {
    features: { sourceEdit: prefix },
    themes: { layout: { 'menu-width': 256, 'toc-width': 256 } },
  }
  const globals: Record<string, unknown> = {
    ref: Vue.ref, computed: Vue.computed, watch: Vue.watch, provide: Vue.provide,
    inject: Vue.inject, onMounted: Vue.onMounted, onUnmounted: Vue.onUnmounted,
    nextTick: Vue.nextTick, useRoute: () => route,
    useDisplay: () => ({ mdAndUp: Vue.ref(true), width: Vue.ref(1600) }),
    useRuntimeConfig: () => ({ app: { baseURL: '/' }, public: { siteConfig } }),
    useSiteConfig: () => siteConfig,
    useAsyncData: async (_key: unknown, load: () => Promise<unknown>) => ({
      data: Vue.ref(context.stale
        ? { route: '/previous', page: { id: 'content/previous.md', title: 'Previous' } }
        : await load()),
      pending: Vue.ref(false),
    }),
    queryCollection: () => ({ path: () => ({ all: async () => context.pages }) }),
    useHead: () => {}, useContentPostProcessing: () => {},
    useAppTheme: () => ({ toggleTheme: () => {} }),
    createError: (error: object) => Object.assign(new Error('Page not found'), error),
  }
  const dependencies: Record<string, unknown> = {
    vue: Vue,
    '~~/utils/base-url': baseUrl,
    '../../utils/base-url': baseUrl,
    '../../../utils/content-routes': contentRoutes,
    '~~/utils/content-routes': contentRoutes,
    '~/utils/sidebar-widths': { resolveSidebarWidths },
    '~/composables/useTableOfContents': { useTableOfContents: () => ({
      tocItems: Vue.ref([]), activeId: Vue.ref(''), shouldShowTOC: Vue.ref(false), generateTOC: () => {},
    }) },
    '~/composables/useNavigationTree': { useNavigationTree: () => ({
      hasMultipleMenuItems: Vue.ref(false), loadTree: () => {},
    }) },
    '~/composables/useBreadcrumbs': { generateBreadcrumbs: async () => [] },
    '~/composables/useFooter': { useFooter: () => ({
      links: Vue.ref([{ path: '/about', title: 'About', type: 'link', isExternal: false }]),
    }) },
  }

  async function compile(path: string, sfc = true): Promise<Record<string, unknown>> {
    const filename = fileURLToPath(new URL(path, import.meta.url))
    const source = readFileSync(filename, 'utf8')
    let input = source
    if (sfc) {
      const { descriptor, errors } = parse(source, { filename })
      expect(errors).toEqual([])
      input = compileScript(descriptor, { id: filename, inlineTemplate: true }).content
    }
    const { code } = await transformWithEsbuild(input, `${filename}.ts`, { loader: 'ts', format: 'cjs' })
    const module = { exports: {} as Record<string, unknown> }
    const requireDependency = (id: string): unknown => {
      if (!(id in dependencies)) throw new Error(`Unexpected dependency: ${id}`)
      return dependencies[id]
    }
    new Function('module', 'exports', 'require', ...Object.keys(globals), code)(
      module, module.exports, requireDependency, ...Object.values(globals),
    )
    return module.exports
  }

  dependencies['~/composables/useCanonicalContent'] = await compile('../composables/useCanonicalContent.ts', false)
  dependencies['~/composables/useSourceEdit'] = await compile('../composables/useSourceEdit.ts', false)
  const layout = (await compile('./default.vue')).default as Component
  const page = (await compile(home ? '../pages/index.vue' : '../pages/[...slug].vue')).default as Component
  const bar = (await compile('../components/AppBar.vue')).default as Component
  const footer = (await compile('../components/AppFooter.vue')).default as Component
  const prose = (await compile('../components/content/ProseA.vue')).default as Component

  const app = Vue.createSSRApp(Vue.defineComponent({
    setup: () => () => Vue.h(layout, null, { default: () => Vue.h(page) }),
  }))
  const wrapper = Vue.defineComponent({
    inheritAttrs: false,
    setup: (_props, { attrs, slots }) => () => Vue.h('div', attrs, slots.default?.()),
  })
  for (const name of ['v-main', 'v-container', 'v-app-bar', 'v-footer', 'v-divider', 'v-icon', 'BreadcrumbNav']) {
    app.component(name, wrapper)
  }
  app.component('v-tooltip', Vue.defineComponent({
    setup: (_props, { slots }) => () => slots.activator?.({ props: {} }),
  }))
  app.component('v-btn', Vue.defineComponent({
    inheritAttrs: false,
    setup: (_props, { attrs, slots }) => () => Vue.h('a', attrs, slots.default?.()),
  }))
  app.component('NuxtLink', Vue.defineComponent({
    props: ['to', 'target'],
    setup: (props, { slots }) => () => Vue.h('a', { href: props.to, target: props.target }, slots.default?.()),
  }))
  app.component('ContentRenderer', Vue.defineComponent({
    props: ['value'],
    setup: (props) => () => Vue.h(prose, { href: props.value?.href }, () => 'Markdown link'),
  }))
  app.component('AppBar', bar)
  app.component('AppFooter', footer)
  return renderToString(app)
}

describe('source-edit integration in server-rendered layout and pages', () => {
  it('renders selected canonical source in header and footer and resolves Markdown href', async () => {
    const html = await renderSite({
      path: '/divine/texts/1-john-5-20/',
      pages: [
        { id: 'content/divine/texts/1-john-5-20/index.md', title: 'Index', href: 'wrong.md' },
        { id: 'content/divine/texts/1-john-5-20.md', title: 'Text', href: '/divine/texts/1-john-5-20/' },
      ],
    })
    expect(html.match(new RegExp(`href="${prefix}/divine/texts/1-john-5-20\\.md"`, 'g'))).toHaveLength(2)
    expect(html).not.toContain(`${prefix}/divine/texts/1-john-5-20/index.md`)
    expect(html).toContain('href="/divine/texts/1-john-5-20/"')
  })

  it('renders the root index edit href in both header and footer', async () => {
    const html = await renderSite({
      path: '/',
      pages: [{ id: 'content/index.md', title: 'Home', href: '/divine/texts/1-john-5-20/' }],
    }, true)
    expect(html.match(new RegExp(`href="${prefix}/index\\.md"`, 'g'))).toHaveLength(2)
    expect(html).toContain('href="/divine/texts/1-john-5-20/"')
  })

  it('does not render a stale source href while the current home route is unresolved', async () => {
    const html = await renderSite({ path: '/', pages: [], stale: true }, true)
    expect(html).not.toContain(`${prefix}/previous.md`)
    expect(html).not.toContain(`href="${prefix}/`)
  })
})
